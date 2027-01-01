#!/bin/sh
# 启动本地前端，并把 /api 代理到指定后端。
# 用法：
#   ./scripts/start-web.sh
#   ./scripts/start-web.sh https://hahadeng.cn
#   ./scripts/start-web.sh http://localhost:8000
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
BACKEND_URL=${1:-https://hahadeng.cn}
FRONTEND_URL=http://localhost:3000

case "$BACKEND_URL" in
  http://*|https://*) ;;
  *)
    printf '%s\n' "后端地址需要是 http:// 或 https:// URL，例如 https://hahadeng.cn" >&2
    exit 1
    ;;
esac

printf '%s\n' "Frontend: ${FRONTEND_URL}"
printf '%s\n' "API proxy: ${BACKEND_URL}"

cd "$ROOT/web"
export VITE_DEV_API_PROXY_TARGET="$BACKEND_URL"
exec corepack pnpm run dev
