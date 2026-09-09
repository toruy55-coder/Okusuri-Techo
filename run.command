#!/bin/bash
# お薬手帳 — ダブルクリックで起動します
cd "$(dirname "$0")" || exit 1
set -e

PORT=8080
URL="http://localhost:${PORT}"

echo "お薬手帳を起動しています…"

cleanup() {
  if [ -n "${SERVER_PID:-}" ] && kill -0 "$SERVER_PID" >/dev/null 2>&1; then
    kill "$SERVER_PID" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

python3 -m http.server "$PORT" >/dev/null 2>&1 &
SERVER_PID=$!

sleep 1
open "$URL"

echo "ブラウザで ${URL} を開きました。"
echo "このウィンドウを閉じるとサーバーが停止します。終了するには Ctrl+C を押してください。"

wait "$SERVER_PID"
