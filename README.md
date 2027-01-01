# 市场日记 · 研究终端

- [`web/`](web/README.md) 是 Vben Admin 前端，使用 Node.js 22.18.x 和 pnpm 11.16.x。
- [`api/`](api/README.md) 是 Trading Cloud FastAPI 后端，使用 Python 3.14 和 uv。

从仓库根目录进入对应子目录执行开发命令。需要同时修改前后端时，可以从根目录提交两边的变更。

## 前端

```bash
cd web
corepack pnpm install --frozen-lockfile
corepack pnpm run dev
```

访问 `http://localhost:3000`。开发服务器默认把 `/api` 请求转发到 `http://localhost:8000`。在 `web/` 下运行 `corepack pnpm test` 或 `corepack pnpm run build`。

## 后端

在 `api/` 下按[本地开发文档](api/docs/LOCAL_DEVELOPMENT.md)准备 `.env`、PostgreSQL 和 MinIO，再从仓库根目录运行：

```bash
cd api
uv sync --locked --dev
uv run alembic upgrade head
uv run fastapi dev app/main.py --host localhost --port 8000
```

API 地址为 `http://localhost:8000`。在 `api/` 下运行 `uv run python -m pytest`。
