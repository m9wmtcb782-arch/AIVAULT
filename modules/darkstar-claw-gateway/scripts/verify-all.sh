#!/usr/bin/env bash
# 從儲存庫根目錄執行：./modules/darkstar-claw-gateway/scripts/verify-all.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"

echo "== node --test =="
node --test tests/darkstar-claw-*.test.mjs modules/darkstar-claw-gateway/tests/*.test.mjs

echo "== deno check =="
count=0
while IFS= read -r file; do
  deno check "$file" >/dev/null
  count=$((count + 1))
done < <({ find modules/darkstar-claw-gateway -name '*.mjs'; ls tests/darkstar-claw-*.test.mjs modules/darkstar-claw-gateway/tests/*.test.mjs; } | LC_ALL=C sort -u)
echo "deno check passed: $count"

echo "== bash -n =="
shcount=0
for file in modules/darkstar-claw-gateway/scripts/*.sh; do
  bash -n "$file"
  shcount=$((shcount + 1))
done
echo "bash -n passed: $shcount"

echo "== node_modules =="
nm=$(find modules/darkstar-claw-gateway -name node_modules | wc -l)
echo "node_modules: $nm"
if [ "$nm" -ne 0 ]; then
  exit 1
fi
echo "verify-all: OK"
