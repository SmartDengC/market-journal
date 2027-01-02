import uuid
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import FastAPI, Response
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings, get_settings
from app.database import get_db
from app.errors import ApiError, install_error_handlers
from app.routers import auth as auth_router
from app.schemas import AccountUpdate, LoginInput, PasswordChangeInput
from app.security import current_session, require_origin


def login_input() -> LoginInput:
    return LoginInput(username="admin", key_id="a" * 64, encrypted_password="ciphertext")


def password_input(current: str = "current", new: str = "next") -> PasswordChangeInput:
    return PasswordChangeInput(
        key_id="a" * 64,
        encrypted_current_password=current,
        encrypted_new_password=new,
    )


def patch_login(
    monkeypatch: pytest.MonkeyPatch,
    stored: dict[str, str],
    *,
    verify: object = True,
) -> tuple[Mock, AsyncMock]:
    password_hash = Mock()
    password_hash.verify.return_value = verify
    password_hash.hash.return_value = "$argon2id$new"
    create_session = AsyncMock(return_value=(None, "session-token"))
    monkeypatch.setattr(auth_router, "get_password_hash", lambda: password_hash)
    monkeypatch.setattr(auth_router, "create_session", create_session)
    monkeypatch.setattr(auth_router, "get_login_encryption_key", lambda _: object())
    monkeypatch.setattr(auth_router, "decrypt_password", lambda *_args, **_kwargs: "secret")
    monkeypatch.setattr(auth_router, "read_setting_values", AsyncMock(return_value=stored))
    monkeypatch.setattr(auth_router.asyncio, "sleep", AsyncMock())
    return password_hash, create_session


@pytest.mark.asyncio
async def test_login_sets_a_two_hour_cookie(monkeypatch: pytest.MonkeyPatch) -> None:
    _password_hash, create_session = patch_login(monkeypatch, {})
    response = Response()

    await auth_router.login(
        login_input(),
        response,
        AsyncMock(),
        Settings(admin_username="admin", admin_password_hash="configured", session_hours=2),
    )

    assert "Max-Age=7200" in response.headers["set-cookie"]
    create_session.assert_awaited_once()
    assert create_session.await_args is not None
    assert create_session.await_args.args[2] == 2


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("stored", "expected_hours", "expected_hash"),
    [
        ({}, 2, "env-hash"),
        ({"admin_password_hash": "db-hash"}, 2, "db-hash"),
        ({"session_hours": "5"}, 5, "env-hash"),
        ({"session_hours": "1"}, 1, "env-hash"),
        ({"session_hours": "720"}, 720, "env-hash"),
        ({"session_hours": "721"}, 2, "env-hash"),
        ({"session_hours": "0"}, 2, "env-hash"),
        ({"session_hours": "nope"}, 2, "env-hash"),
        ({"admin_password_hash": "db-hash", "session_hours": "8"}, 8, "db-hash"),
    ],
)
async def test_login_prefers_database_hash_and_session_hours(
    monkeypatch: pytest.MonkeyPatch,
    stored: dict[str, str],
    expected_hours: int,
    expected_hash: str,
) -> None:
    password_hash, create_session = patch_login(monkeypatch, stored)
    response = Response()

    await auth_router.login(
        login_input(),
        response,
        AsyncMock(),
        Settings(admin_username="admin", admin_password_hash="env-hash", session_hours=2),
    )

    password_hash.verify.assert_called_once_with("secret", expected_hash)
    assert create_session.await_args is not None
    assert create_session.await_args.args[2] == expected_hours
    assert f"Max-Age={expected_hours * 60 * 60}" in response.headers["set-cookie"]


@pytest.mark.asyncio
async def test_login_without_any_password_hash_is_unavailable(monkeypatch: pytest.MonkeyPatch) -> None:
    patch_login(monkeypatch, {})

    with pytest.raises(ApiError, match="管理员密码尚未配置") as error:
        await auth_router.login(
            login_input(),
            Response(),
            AsyncMock(),
            Settings(admin_username="admin", admin_password_hash="", session_hours=2),
        )

    assert error.value.status_code == 503


@pytest.mark.asyncio
async def test_update_account_stores_session_hours_for_later_logins(monkeypatch: pytest.MonkeyPatch) -> None:
    db = AsyncMock()
    monkeypatch.setattr(
        auth_router,
        "read_setting_values",
        AsyncMock(return_value={"admin_password_hash": "db-hash"}),
    )

    view = await auth_router.update_account(
        AccountUpdate(session_hours=12),
        Mock(),
        db,
        Settings(admin_username="dengcong", admin_password_hash="env-hash", session_hours=2),
    )

    db.commit.assert_awaited_once()
    params = db.execute.await_args.args[0].compile().params
    assert params["key"] == "session_hours"
    assert "12" in params.values()
    assert view.username == "dengcong"
    assert view.session_hours == 12
    assert view.password_overridden is True
    assert "password_hash" not in view.model_dump()


@pytest.mark.asyncio
async def test_account_view_uses_env_defaults_and_is_not_cached(monkeypatch: pytest.MonkeyPatch) -> None:
    response = Response()
    monkeypatch.setattr(auth_router, "read_setting_values", AsyncMock(return_value={}))

    view = await auth_router.account(
        response,
        Mock(),
        AsyncMock(),
        Settings(admin_username="admin", admin_password_hash="env-hash", session_hours=4),
    )

    assert response.headers["cache-control"] == "private, no-store"
    assert view.model_dump(by_alias=True) == {
        "username": "admin",
        "sessionHours": 4,
        "passwordOverridden": False,
    }


def test_account_update_rejects_session_hours_outside_one_to_720() -> None:
    with pytest.raises(ValidationError):
        AccountUpdate(session_hours=0)
    with pytest.raises(ValidationError):
        AccountUpdate(session_hours=721)
    assert AccountUpdate(session_hours=1).session_hours == 1
    assert AccountUpdate(session_hours=720).session_hours == 720


@pytest.mark.asyncio
@pytest.mark.parametrize("new_password", ["a" * 7, "a" * 21])
async def test_change_password_rejects_length_after_the_current_password_matches(
    monkeypatch: pytest.MonkeyPatch,
    new_password: str,
) -> None:
    db = AsyncMock()
    password_hash = Mock()
    password_hash.verify.return_value = True
    monkeypatch.setattr(auth_router, "get_password_hash", lambda: password_hash)
    monkeypatch.setattr(
        auth_router,
        "read_setting_values",
        AsyncMock(return_value={"admin_password_hash": "db-hash"}),
    )
    monkeypatch.setattr(
        auth_router,
        "decrypt_submitted_password",
        lambda _settings, _key_id, encrypted: {"current": "old-password", "next": new_password}[encrypted],
    )

    with pytest.raises(ApiError, match="8-20") as error:
        await auth_router.change_password(
            password_input(),
            Mock(),
            db,
            Settings(admin_password_hash="env-hash"),
        )

    assert error.value.status_code == 400
    db.execute.assert_not_awaited()
    db.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_change_password_rejects_the_wrong_current_password(monkeypatch: pytest.MonkeyPatch) -> None:
    db = AsyncMock()
    password_hash = Mock()
    password_hash.verify.return_value = False
    monkeypatch.setattr(auth_router, "get_password_hash", lambda: password_hash)
    monkeypatch.setattr(auth_router, "read_setting_values", AsyncMock(return_value={}))
    monkeypatch.setattr(
        auth_router,
        "decrypt_submitted_password",
        lambda _settings, _key_id, encrypted: {"current": "wrong", "next": "correct-password"}[encrypted],
    )

    with pytest.raises(ApiError, match="当前密码不正确") as error:
        await auth_router.change_password(
            password_input(),
            Mock(),
            db,
            Settings(admin_username="admin", admin_password_hash="env-hash", session_hours=2),
        )

    assert error.value.status_code == 401
    password_hash.verify.assert_called_once_with("wrong", "env-hash")
    password_hash.hash.assert_not_called()
    db.execute.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("new_password", ["a" * 8, "a" * 20])
async def test_change_password_stores_the_hash_and_drops_other_sessions(
    monkeypatch: pytest.MonkeyPatch,
    new_password: str,
) -> None:
    db = AsyncMock()
    session = Mock()
    session.id = uuid.uuid4()
    password_hash = Mock()
    password_hash.verify.return_value = True
    password_hash.hash.return_value = "$argon2id$new"
    monkeypatch.setattr(auth_router, "get_password_hash", lambda: password_hash)
    monkeypatch.setattr(
        auth_router,
        "read_setting_values",
        AsyncMock(return_value={"session_hours": "6"}),
    )
    monkeypatch.setattr(
        auth_router,
        "decrypt_submitted_password",
        lambda _settings, _key_id, encrypted: {"current": "old-password", "next": new_password}[encrypted],
    )

    view = await auth_router.change_password(
        password_input(),
        session,
        db,
        Settings(admin_username="admin", admin_password_hash="env-hash", session_hours=2),
    )

    password_hash.hash.assert_called_once_with(new_password)
    assert db.execute.await_count == 2
    stored = db.execute.await_args_list[0].args[0].compile().params
    removed = db.execute.await_args_list[1].args[0].compile().params
    assert stored["key"] == "admin_password_hash"
    assert stored["value"] == "$argon2id$new"
    assert new_password not in stored.values()
    assert session.id in removed.values()
    db.commit.assert_awaited_once()
    assert view.password_overridden is True
    assert view.session_hours == 6
    assert "argon2" not in view.model_dump_json()


def test_account_routes_require_a_session_and_mutations_check_origin() -> None:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(auth_router.router)
    app.dependency_overrides[get_db] = lambda: None
    app.dependency_overrides[get_settings] = lambda: Settings(
        admin_username="admin",
        admin_password_hash="configured",
        frontend_origins="http://localhost:3000",
        session_hours=2,
    )
    client = TestClient(app)
    headers = {"Origin": "http://localhost:3000"}

    account = client.get("/api/auth/account")
    update = client.put("/api/auth/account", headers=headers, json={"sessionHours": 4})
    password = client.post(
        "/api/auth/password",
        headers=headers,
        json={
            "keyId": "a" * 64,
            "encryptedCurrentPassword": "current",
            "encryptedNewPassword": "next",
        },
    )

    assert account.status_code == 401
    assert account.json()["message"] == "请先登录"
    assert update.status_code == 401
    assert password.status_code == 401

    def calls(path: str, method: str) -> set[object]:
        route = next(
            item
            for item in auth_router.router.routes
            if isinstance(item, APIRoute) and item.path == path and method in (item.methods or set())
        )
        found: set[object] = set()
        stack = list(route.dependant.dependencies)
        while stack:
            dependant = stack.pop()
            found.add(dependant.call)
            stack.extend(dependant.dependencies)
        return found

    assert current_session in calls("/api/auth/account", "GET")
    assert current_session in calls("/api/auth/account", "PUT")
    assert require_origin in calls("/api/auth/account", "PUT")
    assert current_session in calls("/api/auth/password", "POST")
    assert require_origin in calls("/api/auth/password", "POST")
