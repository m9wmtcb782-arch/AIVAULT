// 由 /workspace/aivault-company-data（MOPS XBRL 全檔解析結果）產生 repo 快照、異常旗標與附註佐證。可重跑、結果決定性。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { detectCompany, interpret, summarize } from '../../modules/tianheng-blind-sim/src/company-tax-anomaly.mjs';
const D = process.argv[2] || '/workspace/aivault-company-data';
const OUT = 'data/national-audit/company-tax-110-115';
mkdirSync(OUT, { recursive: true });
const rows = JSON.parse(readFileSync(D + '/rows.json', 'utf8'));
const notes = JSON.parse(readFileSync(D + '/notes.json', 'utf8'));
const log = JSON.parse(readFileSync(D + '/build-log.json', 'utf8'));
const COLS = ['code', 'name', 'market', 'industry', 'y', 'q', 'report', 'zip', 'file', 'rev_ytd', 'rev_q', 'pbt_ytd', 'pbt_q', 'tax_ytd', 'tax_q', 'net_ytd', 'net_q', 'taxpaid_ytd'];
const snap = JSON.stringify({ cols: COLS, unit: '千元', rows: rows.map((r) => COLS.map((c) => r[c] ?? null)) });
writeFileSync(OUT + '/company-financials.json', snap);
const sha = createHash('sha256').update(snap).digest('hex');
const full = rows.map((r) => Object.fromEntries(COLS.map((c, i) => [c, r[c] ?? null])));
const flags = detectCompany(full);
const TOP = 100;
import { existsSync } from 'node:fs';
import { judge, decompose, finalize, deriveQuarters, explainFlag } from '../../modules/tianheng-blind-sim/src/company-tax-anomaly.mjs';
const ranked = flags.filter((f) => f.rule !== 'ETR_NEG_BASE');
writeFileSync(OUT + '/top-candidates.json', JSON.stringify(ranked.slice(0, TOP).map((f) => ({ id: f.id, code: f.code, name: f.name, y: f.y, q: f.q, rule: f.rule, amount: f.amount, baseline: f.baseline, difference: f.difference, pct: f.pct })), null, 1));
const EVF = OUT + '/evidence.json'; const EV = existsSync(EVF) ? JSON.parse(readFileSync(EVF, 'utf8')) : {};
const NWF = OUT + '/news-top.json'; const NW = existsSync(NWF) ? JSON.parse(readFileSync(NWF, 'utf8')) : {};
const byCode = deriveQuarters(full);
const top = ranked.slice(0, TOP).map((f) => ({ ...f, interpretation: finalize(f, judge(f, EV[f.id] || null, notes[f.code + '-' + f.y + 'Q' + f.q]), decompose(f, byCode)), mops_announcements: NW[f.id] || null })).map((f) => ({ ...f, ...explainFlag(f, f.interpretation) }));
// 重試佇列：所有路線都試過仍未「已解讀／已由數字解釋」者，記錄已試路線與下一步（後端 dataset MOPS-COMPANY-TAX-RETRY-QUEUE）
const queue = top.filter((f) => !['已解讀', '已由數字解釋'].includes(f.interpretation.verdict)).map((f) => {
  const ev = EV[f.id]; const dc = f.interpretation.decomposition; const nw = NW[f.id];
  return { id: f.id, code: f.code, name: f.name, y: f.y, q: f.q, rule: f.rule, verdict: f.interpretation.verdict, status: 'queued',
    routes_tried: [
      '1. XBRL 財報 iXBRL 所得稅附註（tifrs-notes:IncomeTax）：只有會計政策文字或無金額',
      '2. 財報 PDF 所得稅調節表（doc.twse.com.tw）：' + (ev ? ev.searched : '尚未取得'),
      '3. 由財報數字計算（稅前淨利變動 vs 稅率變動）：' + (dc ? (dc.applicable ? (dc.statement || '') : dc.reason) : '無'),
      '4. MOPS 重大訊息（t05st01，當季 3 個月）：' + (nw ? '共 ' + nw.announcements_total + ' 則，稅務相關 ' + nw.announcements.length + ' 則（僅主旨，不能升級判定）' : '尚未取得')],
    next_routes: ['財報 PDF 全文（含影像頁）OCR 後再找調節表', '年報／法說會簡報的所得稅說明', 'MOPS 重大訊息逐則內文（不只主旨）', '國稅局／公司對該期核定或補稅的公告'],
    created_at: '2026-12-13' };
});
writeFileSync(OUT + '/retry-queue.json', JSON.stringify(queue, null, 1));
writeFileSync(OUT + '/flags-top.json', JSON.stringify({ label: '待查核線索／非違法判定', total: flags.length, by_rule: summarize(flags), top }, null, 1));
writeFileSync(OUT + '/flags-all.json', JSON.stringify(flags.map((f) => [f.code, f.y, f.q, f.rule, Math.round(f.amount), f.baseline === null ? null : Math.round(f.baseline), f.severity])));
const meta = { ...log, snapshot_sha256: sha, snapshot_rows: rows.length, flags_total: flags.length, by_rule: summarize(flags), by_severity: flags.reduce((o, f) => ((o[f.severity] = (o[f.severity] || 0) + 1), o), {}), retry_queue: queue.length, verdicts: top.reduce((o, f) => ((o[f.interpretation.verdict] = (o[f.interpretation.verdict] || 0) + 1), o), {}) };
writeFileSync(OUT + '/import-log.json', JSON.stringify(meta, null, 1));
console.log(JSON.stringify({ rows: rows.length, sha, flags: flags.length, by_rule: meta.by_rule, sev: meta.by_severity, verdicts: meta.verdicts }));
writeFileSync('modules/tianheng-blind-sim/src/company-tax-manifest.mjs', '// 由 scripts/national-audit/build_company_tax.mjs 產生，請勿手改\nexport const MANIFEST = ' + JSON.stringify({ dataset_rows: 'MOPS-COMPANY-TAX-QUARTERLY-110-115', dataset_flags: 'MOPS-COMPANY-TAX-FLAGS-TOP100', snapshot_sha256: sha, snapshot_rows: rows.length, flags_total: flags.length, by_rule: meta.by_rule }, null, 1) + ';\n');
