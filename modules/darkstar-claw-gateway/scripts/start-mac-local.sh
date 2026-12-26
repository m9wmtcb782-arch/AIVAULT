#!/usr/bin/env bash
# 暗星 Claw Gateway 本機啟動腳本（2019 Intel Mac 用）。
# 這個檔案只保存在儲存庫中。請由使用者自行在 Mac 上執行。
set -euo pipefail

HOST="127.0.0.1"
PORT="18789"
DATA_DIR="${DATA_DIR:-$HOME/.darkstar-claw-data}"
export OLLAMA_NUM_THREAD=2
export DARKSTAR_RESOURCE_GUARD="${DARKSTAR_RESOURCE_GUARD:-1}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI="$SCRIPT_DIR/../cli.mjs"

mkdir -p "$DATA_DIR"
chmod 700 "$DATA_DIR" || true

TOKEN_FILE="$DATA_DIR/.gateway-token"
if [ ! -s "$TOKEN_FILE" ]; then
  umask 077
  node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > "$TOKEN_FILE"
fi
chmod 600 "$TOKEN_FILE"
TOKEN="$(cat "$TOKEN_FILE")"

echo "暗星 Claw Gateway 將綁定 ${HOST}:${PORT}。"
echo "資料目錄：$DATA_DIR"
echo "OLLAMA_NUM_THREAD=$OLLAMA_NUM_THREAD"
echo "權杖已保存在 $TOKEN_FILE（權限 600），不會顯示在畫面上。"

if [ "$(uname -s)" = "Darwin" ]; then
  if command -v vm_stat >/dev/null 2>&1; then
    vm_stat | head -n 5 || true
  fi
  if command -v sysctl >/dev/null 2>&1; then
    sysctl -n vm.swapusage 2>/dev/null || true
  fi
else
  echo "目前不是 macOS，略過 vm_stat 與 sysctl 檢查。"
fi

echo "2019 Intel Mac 安全提醒：請維持 Ollama 執行緒為 2。若記憶體不足、swap 偏高或機身過熱，請先停止長時間推論。"
echo "iPhone 若要經 Tailscale 以 HTTPS 連線，可在確認後自行執行："
echo "# tailscale serve --bg https / http://127.0.0.1:18789"

exec node "$CLI" --serve --host "$HOST" --port "$PORT" --data-dir "$DATA_DIR" --token "$TOKEN" "$@"
