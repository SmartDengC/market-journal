#!/bin/sh
# 启动本地 Trading Cloud 后端（FastAPI）。
# 用法：./scripts/start-api.sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
API_URL=http://localhost:8000

printf '%s\n' "API: ${API_URL}"
printf '%s\n' "Swagger: ${API_URL}/docs"

cd "$ROOT/api"
exec uv run fastapi dev app/main.py --host localhost --port 8000
