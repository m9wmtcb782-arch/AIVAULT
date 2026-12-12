/**
 * 天衡｜在瀏覽器內把報告 HTML 直接轉成 PDF（免費、離線可用，不需 CDN）。
 * 用本機放置的 pdf-lib + fontkit + Noto Sans TC 子集字型，中文可選取、可搜尋，不會變亂碼。
 * 只排版本來就在報告 HTML 裡的內容，不新增、不改寫任何數字或文字。
 */
const VENDOR = new URL('../vendor/', import.meta.url);
let libsP = null;
async function loadLibs() {
  if (!libsP) libsP = (async () => {
    const pdf = await import(new URL('pdf-lib.esm.min.js', VENDOR).href);
    if (!globalThis.fontkit) {
      await new Promise((res, rej) => { const s = document.createElement('script'); s.src = new URL('fontkit.umd.min.js', VENDOR).href; s.onload = res; s.onerror = () => rej(new Error('字型處理程式載入失敗')); document.head.appendChild(s); });
    }
    const fr = await fetch(new URL('fonts/NotoSansTC-report.ttf', VENDOR).href);
    if (!fr.ok) throw new Error('中文字型載入失敗 HTTP ' + fr.status);
    return { pdf, fontkit: globalThis.fontkit, fontBytes: new Uint8Array(await fr.arrayBuffer()) };
  })().catch((e) => { libsP = null; throw e; });
  return libsP;
}

const TOKEN_RE = /[A-Za-z0-9.,%/_:+\-()（）\[\]$#&=@~*'"<>｜]+|[\s]|[^\s]/gu;
const A4 = [595.28, 841.89];
const M = { l: 40, r: 40, t: 46, b: 44 };

function parseReport(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const blocks = [];
  const clean = (s) => s.replace(/\s+/g, ' ').trim();
  const walk = (node) => {
    for (const el of node.children) {
      const tag = el.tagName.toLowerCase();
      if (tag === 'style' || tag === 'script' || tag === 'button') continue;
      if (el.classList.contains('toolbar') || el.classList.contains('no-print')) continue;
      if (/^h[1-4]$/.test(tag)) { const t = clean(el.textContent); if (t) blocks.push({ type: 'h', level: +tag[1], text: t }); }
      else if (tag === 'p' || tag === 'li') { const t = clean(el.textContent); if (t) blocks.push({ type: el.classList.contains('stamp') ? 'stamp' : 'p', text: t }); }
      else if (tag === 'table') {
        const rows = [...el.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => ({ text: clean(c.textContent), head: c.tagName.toLowerCase() === 'th', span: +(c.getAttribute('colspan') || 1) })));
        if (rows.length) blocks.push({ type: 'table', rows });
      } else if (tag === 'br') { /* handled by text */ }
      else walk(el);
    }
  };
  walk(doc.body);
  return { title: clean(doc.title || '天衡報告'), blocks };
}

export async function buildPdfFromReportHtml(html, opts = {}) {
  const { pdf, fontkit, fontBytes } = await loadLibs();
  const { PDFDocument, rgb } = pdf;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes, { subset: true });
  const charset = new Set(font.getCharacterSet ? font.getCharacterSet() : []);
  const missing = new Set();
  const safe = (s) => [...s].map((ch) => { if (ch === '\n' || ch === '\t') return ' '; const cp = ch.codePointAt(0); if (charset.size && !charset.has(cp)) { missing.add(ch); return '□'; } return ch; }).join('');
  const { title, blocks } = parseReport(html);
  doc.setTitle(title); doc.setProducer('AIVAULT 天衡（瀏覽器內產生）');
  const W = A4[0] - M.l - M.r;
  let page, y;
  const pages = [];
  const newPage = () => { page = doc.addPage(A4); pages.push(page); y = A4[1] - M.t; };
  const need = (h) => { if (y - h < M.b) newPage(); };
  newPage();
  const width = (t, size) => font.widthOfTextAtSize(t, size);
  // 斷行：英數字、數字、檔名、百分比等連續非中文字元視為一個字詞，不從中間拆開（避免數字被切成兩行）；超過一行寬才逐字硬拆。
  const wrap = (text, size, maxW) => {
    const toks = safe(text).match(TOKEN_RE) || [];
    const out = []; let line = '';
    const push = () => { out.push(line); line = ''; };
    for (const tk of toks) {
      if (tk === ' ' && !line) continue;
      if (width(line + tk, size) <= maxW) { line += tk; continue; }
      if (/^[，。、；：！？）」』】]$/.test(tk)) { line += tk; push(); continue; }
      if (line) push();
      if (tk === ' ') continue;
      if (width(tk, size) <= maxW) { line = tk; continue; }
      for (const ch of tk) { if (width(line + ch, size) > maxW && line) push(); line += ch; }
    }
    if (line) out.push(line);
    return out.length ? out : [''];
  };
  const drawLines = (lines, size, lh, x, color) => { for (const ln of lines) { need(lh); page.drawText(ln, { x, y: y - size, size, font, color: color || rgb(0.1, 0.12, 0.16) }); y -= lh; } };
  const stream = [];
  for (const b of blocks) {
    if (b.type === 'table') b.rows.forEach((r) => r.forEach((c) => stream.push(c.text))); else stream.push(b.text);
    if (b.type === 'h') {
      const size = b.level === 1 ? 19 : b.level === 2 ? 14 : 11.5;
      y -= b.level <= 2 ? 10 : 6;
      const lines = wrap(b.text, size, W);
      need(lines.length * (size + 5) + 20);
      drawLines(lines, size, size + 5, M.l, rgb(0.05, 0.2, 0.36));
      if (b.level === 2) { page.drawLine({ start: { x: M.l, y: y - 1 }, end: { x: M.l + W, y: y - 1 }, thickness: 0.8, color: rgb(0.05, 0.31, 0.42) }); y -= 6; }
      y -= 4;
    } else if (b.type === 'stamp') {
      drawLines(wrap(b.text, 9, W), 9, 12, M.l, rgb(0.55, 0.1, 0.06)); y -= 4;
    } else if (b.type === 'p') {
      drawLines(wrap(b.text, 9.5, W), 9.5, 13.5, M.l); y -= 3;
    } else if (b.type === 'table') {
      const ncol = Math.max(...b.rows.map((r) => r.reduce((t, c) => t + c.span, 0)));
      // 欄寬依內容長度分配
      const lens = new Array(ncol).fill(1);
      for (const r of b.rows) { let i = 0; for (const c of r) { if (c.span === 1) lens[i] = Math.max(lens[i], Math.min(60, [...c.text].length)); i += c.span; } }
      const size = ncol > 7 ? 6.6 : ncol > 5 ? 7.4 : 8.2, lh = size + 3, pad = 3;
      // 每欄最小寬度＝該欄最長的不可拆字詞（數字、檔名）＋內距，數字才不會被切成兩行；剩餘寬度再依內容長度分配
      const minw = new Array(ncol).fill(0);
      for (const r of b.rows) { let i = 0; for (const c of r) { if (c.span === 1) { const toks = safe(c.text).match(TOKEN_RE) || []; for (const tk of toks) if (tk.trim()) minw[i] = Math.max(minw[i], width(tk, size) + pad * 2 + 1); } i += c.span; } }
      const sumMin = minw.reduce((a, c) => a + c, 0), tot = lens.reduce((a, c) => a + c, 0);
      let widths;
      if (sumMin <= W) widths = minw.map((m, i) => m + (W - sumMin) * (lens[i] / tot));
      else { widths = minw.map((m) => (m / sumMin) * W); }
      y -= 4;
      for (const r of b.rows) {
        const cells = []; let i = 0;
        for (const c of r) { let w = 0; for (let k = 0; k < c.span && i + k < ncol; k++) w += widths[i + k]; cells.push({ ...c, x: widths.slice(0, i).reduce((a, v) => a + v, 0), w }); i += c.span; }
        const laid = cells.map((c) => wrap(c.text, size, Math.max(8, c.w - pad * 2)));
        const rh = Math.max(...laid.map((l) => l.length)) * lh + pad * 2;
        if (rh > A4[1] - M.t - M.b) { /* 極長列：逐行處理 */ }
        need(Math.min(rh, 60));
        // 若整列放不下且不是頁首，換頁
        if (y - rh < M.b && rh < A4[1] - M.t - M.b) newPage();
        const top = y;
        cells.forEach((c, ci) => {
          const x0 = M.l + c.x;
          if (c.head) page.drawRectangle({ x: x0, y: top - rh, width: c.w, height: rh, color: rgb(0.9, 0.94, 0.97) });
          page.drawRectangle({ x: x0, y: top - rh, width: c.w, height: rh, borderColor: rgb(0.6, 0.66, 0.72), borderWidth: 0.5 });
          laid[ci].forEach((ln, li) => page.drawText(ln, { x: x0 + pad, y: top - pad - size - li * lh, size, font, color: rgb(0.1, 0.12, 0.16) }));
        });
        y -= rh;
      }
      y -= 6;
    }
  }
  pages.forEach((p, i) => { const t = safe((opts.footer || title) + '　第 ' + (i + 1) + ' / ' + pages.length + ' 頁'); p.drawText(t, { x: M.l, y: 22, size: 7.5, font, color: rgb(0.4, 0.45, 0.5) }); });
  const bytes = await doc.save();
  return { bytes, pages: pages.length, missing: [...missing], blocks: blocks.length, stream };
}

/** 以 iOS 可用的方式交付 PDF：優先系統分享（可存到「檔案」），其次新分頁開啟，最後下載連結。必須在使用者點擊後呼叫。 */
export async function deliverPdf(bytes, filename, preOpened) {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const file = typeof File !== 'undefined' ? new File([blob], filename, { type: 'application/pdf' }) : null;
  const url = URL.createObjectURL(blob);
  if (file && navigator.canShare && navigator.share) {
    try { if (navigator.canShare({ files: [file] })) { if (preOpened && !preOpened.closed) preOpened.close(); await navigator.share({ files: [file], title: filename }); return { how: 'share', url }; } } catch (e) { if (e && e.name === 'AbortError') return { how: 'share-cancelled', url }; }
  }
  if (preOpened && !preOpened.closed) { try { preOpened.location.href = url; return { how: 'newtab', url }; } catch (e) { /* fallthrough */ } }
  const a = document.createElement('a'); a.href = url; a.download = filename; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
  return { how: 'download', url };
}
