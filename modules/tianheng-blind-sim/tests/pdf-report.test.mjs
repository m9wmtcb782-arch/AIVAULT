import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildReportHtml, REPORT_TITLE, STAMP_TEXT, DISCLAIMER_ITEM_6, OFFICIAL_PAGE_URL } from '../src/pdf-report.mjs';

const headings = [
  '一、封面、報告編號、生成時間',
  '二、目的與範圍',
  '三、資料來源、年度、網址',
  '四、原始檔清單與 SHA-256',
  '五、天衡的結果',
  '六、審計部 AI 的結果',
  '七、交叉比對結果',
  '八、雙方共同發現',
  '九、只有天衡發現',
  '十、只有審計部 AI 發現',
  '十一、重大差異',
  '十二、漏查、誤判與資料不足',
  '十三、風險分級圖表',
  '十四、重大案件的證據與引用',
  '十五、改善建議與人工覆核清單',
  '十六、模型版本、參數、執行紀錄',
  '十七、限制與免責聲明'
];

describe('pdf-report template', () => {
  const html = buildReportHtml({
    sha256: 'abc123def4567890',
    report_no: 'TH-BLIND-ABC123DEF456',
    generated_at: '2026-11-29T00:00:00.000Z',
    engine: { name: 'tianheng-rule-engine', version: 'tianheng-blind-reason-v1', model_status: 'BLOCKED', model_note: 'x' },
    nao_is_test_fixture: true,
    tianheng_findings: [],
    integrity_findings: [],
    risk_index: { value: 0, n: 0, note: '本批檢查沒有發現表內數字不符，整體危險指數為 0。', formula: 'FORMULA' },
    sources: [],
    comparison: [],
    metrics: {},
    governance: { version: 'tianheng-blind-sim-governance-v1' }
  });

  it('uses the official title, 17 headings in order, cover, stamp and dark table header', () => {
    assert.match(html, new RegExp('<title>' + REPORT_TITLE + '</title>'));
    assert.match(html, /天衡 AI × 審計部 AI<br>雙盲審計模擬與交叉驗證報告/);
    assert.match(html, /background: #0d4f6b/);
    assert.match(html, /tr:nth-child\(even\) td \{ background: #e8eef5; \}/);
    assert.match(html, /size: A4/);
    assert.match(html, new RegExp(STAMP_TEXT));
    let last = -1;
    for (const h of headings) {
      const i = html.indexOf('<h2>' + h + '</h2>');
      assert.ok(i > last, 'missing or out of order: ' + h);
      last = i;
    }
  });

  it('does not claim the PDF was never written to the official database or never deployed', () => {
    assert.doesNotMatch(html, /未寫入正式資料庫/);
    assert.doesNotMatch(html, /亦未部署到正式網址/);
    assert.ok(html.includes(DISCLAIMER_ITEM_6));
    assert.ok(html.includes(OFFICIAL_PAGE_URL));
  });

  it('fills chapter 13 with this run’s risk index, not a hardcoded G', () => {
    assert.match(html, /整體危險指數 G＝0/);
    assert.match(html, /FORMULA/);
    const other = buildReportHtml({
      sha256: 'ffff',
      tianheng_findings: [],
      integrity_findings: [{ title: 'demo', difference: 3 }],
      risk_index: { value: 41.2, n: 1, formula: 'FORMULA' }
    });
    assert.match(other, /整體危險指數 G＝41.2（N＝1）/);
    assert.doesNotMatch(other, /整體危險指數 G＝0（N＝0）/);
  });

  it('is a self-contained light project report, not a dark UI dump', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      subject_key: 'k' + i,
      title: '示範 ' + i,
      dimension: 'tax',
      risk_level: 'low',
      narrative: '敘述 ' + i + '。研究議題，非違法結論。',
      recommendations: ['覆核 ' + i]
    }));
    const html = buildReportHtml({
      sha256: 'abc123def4567890',
      tianheng_findings: many,
      integrity_findings: [],
      risk_index: { value: 0, n: 0, formula: 'FORMULA' },
      sources: Array.from({ length: 20 }, (_, i) => ({ source_id: 'S' + i, title: '來源' + i, agency: 'a', period: '114', content_sha256: 'c', record_count: 2 })),
      comparison: [],
      metrics: {},
      operation_log: Array.from({ length: 20 }, (_, i) => ({ at: 't', action: 'x' + i, detail: 'd' }))
    });
    assert.match(html, /background: #ffffff !important/);
    assert.match(html, /列印／儲存為 PDF/);
    assert.match(html, /onclick="window.print\(\)"/);
    assert.doesNotMatch(html, /#07101c|#041018|background:\s*#000/);
    assert.doesNotMatch(html, /AIVAULT 稅務指揮中心/);
    assert.match(html, /下表列示前 12 個/);
    assert.match(html, /問題敘述共 40 則，這裡列示前 12 則/);
    assert.equal((html.match(/<h3 style=/g) || []).length, 12);
  });
});
