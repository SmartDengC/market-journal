from __future__ import annotations

import asyncio
from collections.abc import Mapping
from dataclasses import dataclass
from time import monotonic
from typing import Annotated

from fastapi import APIRouter, Depends, Response
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.database import get_db
from app.errors import ApiError
from app.login_crypto import (
    LOGIN_ENCRYPTION_ALGORITHM,
    LoginEncryptionError,
    LoginEncryptionKeyMismatch,
    LoginEncryptionNotConfigured,
    decrypt_password,
    get_login_encryption_key,
)
from app.models import AuthSession, TradingSetting
from app.schemas import (
    AccountUpdate,
    AccountView,
    LoginEncryptionKeyView,
    LoginInput,
    PasswordChangeInput,
    SessionView,
    UserView,
)
from app.security import create_session, current_session, get_password_hash, require_origin

router = APIRouter(prefix="/api/auth", tags=["auth"])

PASSWORD_HASH_SETTING = "admin_password_hash"
SESSION_HOURS_SETTING = "session_hours"
ACCOUNT_SETTING_KEYS = (PASSWORD_HASH_SETTING, SESSION_HOURS_SETTING)
PASSWORD_MIN_LENGTH = 8
PASSWORD_MAX_LENGTH = 20


@dataclass(frozen=True)
class EffectiveAccount:
    username: str
    password_hash: str
    session_hours: int
    password_overridden: bool


def resolve_account(settings: Settings, values: Mapping[str, str]) -> EffectiveAccount:
    stored_hash = values.get(PASSWORD_HASH_SETTING, "").strip()
    hours = settings.session_hours
    raw_hours = values.get(SESSION_HOURS_SETTING, "").strip()
    if raw_hours:
        try:
            parsed = int(raw_hours)
        except ValueError:
            parsed = 0
        if 1 <= parsed <= 720:
            hours = parsed
    return EffectiveAccount(
        username=settings.admin_username,
        password_hash=stored_hash or settings.admin_password_hash,
        session_hours=hours,
        password_overridden=bool(stored_hash),
    )


def account_view(account: EffectiveAccount) -> AccountView:
    return AccountView(
        username=account.username,
        session_hours=account.session_hours,
        password_overridden=account.password_overridden,
    )


async def read_setting_values(db: AsyncSession, keys: tuple[str, ...]) -> dict[str, str]:
    rows = (
        await db.execute(select(TradingSetting.key, TradingSetting.value).where(TradingSetting.key.in_(keys)))
    ).all()
    return {key: value for key, value in rows}


async def write_setting(db: AsyncSession, key: str, value: str) -> None:
    await db.execute(
        insert(TradingSetting)
        .values(key=key, value=value)
        .on_conflict_do_update(
            index_elements=[TradingSetting.key],
            set_={"value": value, "updated_at": func.now()},
        )
    )


def decrypt_submitted_password(settings: Settings, key_id: str, encrypted_password: str) -> str:
    try:
        encryption_key = get_login_encryption_key(settings)
    except LoginEncryptionNotConfigured as error:
        raise ApiError(503, str(error)) from error
    try:
        return decrypt_password(
            encryption_key,
            algorithm=LOGIN_ENCRYPTION_ALGORITHM,
            key_id=key_id,
            encrypted_password=encrypted_password,
        )
    except LoginEncryptionKeyMismatch as error:
        raise ApiError(409, str(error)) from error
    except LoginEncryptionError as error:
        raise ApiError(400, "密码无法解密，请重试") from error


@router.get("/encryption-key", response_model=LoginEncryptionKeyView)
async def encryption_key(
    response: Response,
    settings: Annotated[Settings, Depends(get_settings)],
) -> LoginEncryptionKeyView:
    try:
        key = get_login_encryption_key(settings)
    except LoginEncryptionNotConfigured as error:
        raise ApiError(503, str(error)) from error
    response.headers["Cache-Control"] = "private, no-store"
    return LoginEncryptionKeyView(
        algorithm=LOGIN_ENCRYPTION_ALGORITHM,
        key_id=key.key_id,
        public_key=key.public_key,
    )


@router.post("/login", response_model=SessionView, dependencies=[Depends(require_origin)])
async def login(
    payload: LoginInput,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> SessionView:
    started = monotonic()
    try:
        encryption_key = get_login_encryption_key(settings)
    except LoginEncryptionNotConfigured as error:
        raise ApiError(503, str(error)) from error

    password = ""
    try:
        password = decrypt_password(
            encryption_key,
            algorithm=LOGIN_ENCRYPTION_ALGORITHM,
            key_id=payload.key_id,
            encrypted_password=payload.encrypted_password,
        )
    except LoginEncryptionKeyMismatch as error:
        raise ApiError(409, str(error)) from error
    except LoginEncryptionError:
        password = ""

    account = resolve_account(settings, await read_setting_values(db, ACCOUNT_SETTING_KEYS))
    valid = bool(account.password_hash) and payload.username == account.username
    if valid and password:
        try:
            valid = get_password_hash().verify(password, account.password_hash)
        except Exception:
            valid = False
    remaining = 0.35 - (monotonic() - started)
    if remaining > 0:
        await asyncio.sleep(remaining)
    if not account.password_hash:
        raise ApiError(503, "管理员密码尚未配置")
    if not valid:
        raise ApiError(401, "账号或密码错误")
    _, token = await create_session(db, payload.username, account.session_hours)
    response.set_cookie(
        settings.session_cookie,
        token,
        max_age=account.session_hours * 60 * 60,
        httponly=True,
        secure=settings.session_secure,
        samesite="lax",
        path="/",
        domain=settings.session_cookie_domain,
    )
    return SessionView(logged_in=True, user=UserView(username=payload.username))


@router.get("/account", response_model=AccountView)
async def account(
    response: Response,
    _session: Annotated[AuthSession, Depends(current_session)],
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> AccountView:
    response.headers["Cache-Control"] = "private, no-store"
    values = await read_setting_values(db, ACCOUNT_SETTING_KEYS)
    return account_view(resolve_account(settings, values))


@router.put("/account", response_model=AccountView, dependencies=[Depends(require_origin)])
async def update_account(
    payload: AccountUpdate,
    _session: Annotated[AuthSession, Depends(current_session)],
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> AccountView:
    values = await read_setting_values(db, ACCOUNT_SETTING_KEYS)
    await write_setting(db, SESSION_HOURS_SETTING, str(payload.session_hours))
    await db.commit()
    values[SESSION_HOURS_SETTING] = str(payload.session_hours)
    return account_view(resolve_account(settings, values))


@router.post("/password", response_model=AccountView, dependencies=[Depends(require_origin)])
async def change_password(
    payload: PasswordChangeInput,
    session: Annotated[AuthSession, Depends(current_session)],
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> AccountView:
    current_password = decrypt_submitted_password(
        settings, payload.key_id, payload.encrypted_current_password
    )
    new_password = decrypt_submitted_password(settings, payload.key_id, payload.encrypted_new_password)
    values = await read_setting_values(db, ACCOUNT_SETTING_KEYS)
    account = resolve_account(settings, values)
    if not account.password_hash:
        raise ApiError(503, "管理员密码尚未配置")
    try:
        matches = get_password_hash().verify(current_password, account.password_hash)
    except Exception:
        matches = False
    if not matches:
        raise ApiError(401, "当前密码不正确")
    if not PASSWORD_MIN_LENGTH <= len(new_password) <= PASSWORD_MAX_LENGTH:
        raise ApiError(400, f"新密码长度须为 {PASSWORD_MIN_LENGTH}-{PASSWORD_MAX_LENGTH} 位")
    hashed = get_password_hash().hash(new_password)
    await write_setting(db, PASSWORD_HASH_SETTING, hashed)
    await db.execute(delete(AuthSession).where(AuthSession.id != session.id))
    await db.commit()
    values[PASSWORD_HASH_SETTING] = hashed
    return account_view(resolve_account(settings, values))


@router.get("/session", response_model=SessionView)
async def session_view(session: Annotated[AuthSession, Depends(current_session)]) -> SessionView:
    return SessionView(logged_in=True, user=UserView(username=session.username))


@router.post("/logout", dependencies=[Depends(require_origin)])
async def logout(
    response: Response,
    session: Annotated[AuthSession, Depends(current_session)],
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, bool]:
    await db.execute(delete(AuthSession).where(AuthSession.id == session.id))
    await db.commit()
    response.delete_cookie(
        settings.session_cookie,
        path="/",
        secure=settings.session_secure,
        httponly=True,
        samesite="lax",
        domain=settings.session_cookie_domain,
    )
    return {"loggedIn": False}
