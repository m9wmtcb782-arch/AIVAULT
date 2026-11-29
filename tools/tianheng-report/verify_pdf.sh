#!/usr/bin/env bash
# 驗證產出的 PDF：中文可抽、12 章齊全、頁碼存在、字型內嵌；並把前幾頁轉成 PNG 供目視檢查。
set -euo pipefail
PDF="${1:?usage: verify_pdf.sh report.pdf [png_dir]}"; OUT="${2:-/tmp/tianheng-pdf-pages}"
pdfinfo "$PDF" | grep -E "Pages|Producer"
pdffonts "$PDF" | awk 'NR>2 && $0 ~ /CJK/ {print "font:", $1, "emb=" $(NF-4)}' | sort -u
TXT=$(mktemp); pdftotext -layout "$PDF" "$TXT"
for i in $(seq 1 12); do c=$(grep -c "第${i}章" "$TXT" || true); echo "第${i}章: $c"; [ "$c" -ge 1 ] || { echo "MISSING 第${i}章"; exit 1; }; done
P=$(grep -c "頁／共" "$TXT" || true); echo "頁碼行數: $P"; [ "$P" -ge 1 ]
CJK=$(grep -oP "[\x{4e00}-\x{9fff}]" "$TXT" | wc -l); echo "中文字數: $CJK"; [ "$CJK" -gt 500 ]
mkdir -p "$OUT"; pdftoppm -r 70 -png -f 1 -l 4 "$PDF" "$OUT/page"; ls "$OUT"
echo "PDF_VERIFY_OK"
