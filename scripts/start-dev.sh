#!/bin/sh
# 同时启动本地后端和前端，就绪后打印前端访问地址。
# 用法：./scripts/start-dev.sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
FRONTEND_URL=http://localhost:3000
API_PID=
WEB_PID=

cleanup() {
  status=$?
  trap - EXIT INT TERM
  if [ -n "$WEB_PID" ]; then
    kill "$WEB_PID" 2>/dev/null || true
  fi
  if [ -n "$API_PID" ]; then
    kill "$API_PID" 2>/dev/null || true
  fi
  wait 2>/dev/null || true
  exit "$status"
}

trap cleanup EXIT INT TERM

"$ROOT/scripts/start-api.sh" &
API_PID=$!

"$ROOT/scripts/start-web.sh" "http://localhost:8000" &
WEB_PID=$!

i=0
while [ "$i" -lt 120 ]; do
  if curl -sf -o /dev/null --connect-timeout 1 "$FRONTEND_URL"; then
    printf '\n%s\n' "$FRONTEND_URL"
    wait
    exit 0
  fi
  if ! kill -0 "$WEB_PID" 2>/dev/null; then
    printf '%s\n' "前端启动失败" >&2
    exit 1
  fi
  if ! kill -0 "$API_PID" 2>/dev/null; then
    printf '%s\n' "后端启动失败" >&2
    exit 1
  fi
  i=$((i + 1))
  sleep 0.5
done

printf '%s\n' "等待前端超时，仍可尝试访问 ${FRONTEND_URL}" >&2
printf '\n%s\n' "$FRONTEND_URL"
wait
