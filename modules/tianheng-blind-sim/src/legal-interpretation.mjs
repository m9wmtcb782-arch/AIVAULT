/**
 * 天衡第二階段｜法律解釋引擎（文義、體系、歷史、目的）。
 * 確定性規則引擎：不呼叫任何模型 API。條文原文只從資料集逐字引用（article_text），
 * 引擎產生的推理一律放在 reasoning 欄並標示 generated_by，不與原文混合。
 */
import { findArticle, sourceRef, articleHistory, NOT_VERIFIED } from './legal-source.mjs';
import { ELEMENT_MAPS, RULE_SOURCE } from './legal-elements.mjs';

export const GENERATED_BY = '天衡法律解釋規則引擎 v1（確定性規則；非法條原文、非學說、非正式審計決定）';

const CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
/** 1..999 → 中文數字（法規引用格式，如 十、四十一、一百零二）。 */
export function toCnNum(n) {
  n = Number(n);
  if (!(n > 0 && n < 1000)) return String(n);
  const h = Math.floor(n / 100), t = Math.floor((n % 100) / 10), u = n % 10;
  let s = '';
  if (h) s += CN[h] + '百';
  if (t) s += (t === 1 && !h ? '' : CN[t]) + '十';
  else if (h && u) s += '零';
  if (u) s += CN[u];
  return s;
}

/** 文義特徵：規範語詞、列舉、條件、主體。回傳值含原文片段（quote）以供追溯。 */
export function textualFeatures(text) {
  const f = [];
  const t = String(text || '');
  const scan = (re, kind, note) => { for (const m of t.matchAll(re)) f.push({ kind, quote: m[0], index: m.index, note }); };
  scan(/不得[^，；。\n]*/g, 'prohibition', '「不得」表示禁止規範');
  scan(/不受[^，；。\n]*/g, 'protection', '「不受」表示排除外部作用之保障');
  scan(/(?<!不)得(?!以外)[^，；。\n]{0,24}/g, 'permission', '「得」通常表示授權或裁量（一般法律用語慣例，非學說引用）');
  scan(/(?<![不])應[^，；。\n]{0,24}/g, 'duty', '「應」表示義務');
  scan(/(如|遇有|必要時|經[^，；。]{0,12}時)[^，；。\n]{0,20}/g, 'condition', '條件或要件語句');
  scan(/^[一二三四五六七八九十]+、[^\n]*/gm, 'enumeration', '列舉款項');
  scan(/如左/g, 'archaic', '「如左」為直書時代用語，指下列各款');
  const subjects = ['審計機關', '審計人員', '各機關', '主管人員', '負責人', '監察院', '機關長官', '受詢人'].filter((s) => t.includes(s));
  return { features: f.sort((a, b) => a.index - b.index), subjects };
}

/** 解析條文中的明文參照（前條、前二條、前項、第X條）。 */
export function explicitReferences(no, text) {
  const n = Number(String(no).split('-')[0]);
  const refs = [];
  if (/前二條/.test(text)) refs.push({ quote: '前二條', targets: [String(n - 2), String(n - 1)] });
  else if (/前條/.test(text)) refs.push({ quote: '前條', targets: [String(n - 1)] });
  for (const m of String(text).matchAll(/第([一二三四五六七八九十百零]+)條/g)) {
    const val = cnToNum(m[1]);
    if (val) refs.push({ quote: m[0], targets: [String(val)] });
  }
  if (/前項/.test(text)) refs.push({ quote: '前項', targets: [String(no) + '（同條前項）'] });
  return refs;
}
function cnToNum(s) {
  const d = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  let total = 0, cur = 0;
  for (const ch of s) {
    if (ch in d) cur = d[ch];
    else if (ch === '十') { total += (cur || 1) * 10; cur = 0; } else if (ch === '百') { total += (cur || 1) * 100; cur = 0; } else return null;
  }
  return total + cur;
}

function baseBlock(law, a, method) {
  return {
    object: law.name + a.label,
    article_text: a.text,
    article_text_source: { ref: sourceRef(law, a.no).ref, url: a.source_url, fetched_at: a.fetched_at, sha256: a.sha256, note: '本欄為官方原文逐字引用，引擎不得改寫' },
    method,
    generated_by: GENERATED_BY
  };
}

export function literalInterpretation(lawSet, no) {
  const law = lawSet.primary; const a = findArticle(law, no);
  const { features, subjects } = textualFeatures(a.text);
  const els = ELEMENT_MAPS[String(no)] || [];
  const steps = [];
  steps.push('步驟1：逐字讀取' + a.label + '官方原文（SHA-256 ' + a.sha256.slice(0, 12) + '…），不增刪文字。');
  if (subjects.length) steps.push('步驟2：辨識條文出現之主體／相對人：' + subjects.join('、') + '。');
  features.forEach((x, i) => steps.push('步驟' + (i + 3) + '：「' + x.quote + '」→ ' + x.note + '。'));
  if (els.length) steps.push('依' + RULE_SOURCE + '，本條可拆為 ' + els.length + ' 個要件／效果：' + els.map((e) => e.label).join('；') + '。');
  const alternatives = [];
  if (features.some((x) => x.kind === 'permission')) alternatives.push('「得」字可能被解為純授權（機關有裁量），亦可能在特定情境被主張為「應」（裁量收縮）；本引擎不判斷何者正確，需人工依個案判斷。');
  if (features.some((x) => x.kind === 'protection')) alternatives.push('「不受干涉」之「干涉」範圍：可能限於外部機關或個人之指示，亦可能擴及使審計判斷事實上被他人掌控之安排；條文未定義，需人工判斷。');
  if (features.some((x) => x.kind === 'enumeration')) alternatives.push('列舉款項是否為例示或列舉，文義本身未明示；若有概括款（如「其他依法律…」），可能解為例示。');
  if (!alternatives.length) alternatives.push('條文用語未見明顯多義處；仍可能因個案事實而有不同理解，需人工判斷。');
  return {
    ...baseBlock(law, a, '文義解釋'),
    reasoning: steps,
    legal_basis: [sourceRef(law, no).ref],
    alternatives,
    limits: ['文義解釋只依條文字面，不涵蓋立法理由與實務見解。', '語詞慣例說明為一般法律用語慣例，非引用學說。'],
    to_confirm: ['條文用語之實務解釋（審計部函釋、司法實務）：' + NOT_VERIFIED + '，尚未自官方來源取得。']
  };
}

export function systematicInterpretation(lawSet, no) {
  const law = lawSet.primary; const a = findArticle(law, no);
  const sameChapter = law.articles.filter((x) => x.chapter === a.chapter && x.no !== a.no && !x.deleted).map((x) => x.label);
  const refs = explicitReferences(no, a.text).map((r) => ({ ...r, resolved: r.targets.map((t) => { const x = findArticle(law, t); return x ? { article: x.label, text: x.text, ref: sourceRef(law, x.no).ref } : { article: t, status: NOT_VERIFIED }; }) }));
  // 施行細則中明文援引本條者
  const rules = lawSet.lawsById['audit-act-enforcement-rules'];
  const cite = '本法第' + toCnNum(no) + '條';
  const ruleRefs = rules ? rules.articles.filter((x) => x.text.includes(cite)).map((x) => ({ article: rules.name + x.label, quote: cite, text: x.text, ref: sourceRef(rules, x.no).ref })) : [];
  // 關鍵詞共現（同法其他條文）
  const keyTerms = (ELEMENT_MAPS[String(no)] || []).filter((e) => e.type === 'subject').map((e) => e.span).concat(['審計人員', '審計機關']).filter((t, i, arr) => a.text.includes(t) && arr.indexOf(t) === i);
  const related = [];
  for (const term of keyTerms) for (const x of law.articles) if (x.no !== a.no && !x.deleted && x.text.includes(term) && related.length < 12 && !related.some((r) => r.article === x.label)) related.push({ article: x.label, term, ref: sourceRef(law, x.no).ref });
  const steps = [
    '步驟1：定位' + a.label + '位於「' + a.chapter + '」，同章其他現行條文 ' + sameChapter.length + ' 條。',
    '步驟2：解析條文內明文參照：' + (refs.length ? refs.map((r) => '「' + r.quote + '」→' + r.resolved.map((x) => x.article).join('、')).join('；') : '無') + '。',
    '步驟3：檢索施行細則中明文援引「' + cite + '」之條文：' + (ruleRefs.length ? ruleRefs.map((r) => r.article).join('、') : '無') + '。',
    '步驟4：以主體用語在同法中檢索相關條文：' + (related.length ? related.map((r) => r.article + '（' + r.term + '）').join('、') : '無') + '。',
    '步驟5：體系上應與上列條文一致解釋，避免同一用語在同法中有互相矛盾之意義（引擎僅列出關聯，不自行作成結論）。'
  ];
  return {
    ...baseBlock(law, a, '體系解釋'),
    reasoning: steps,
    chapter: a.chapter,
    explicit_references: refs,
    enforcement_rule_references: ruleRefs,
    related_articles: related,
    legal_basis: [sourceRef(law, no).ref, ...refs.flatMap((r) => r.resolved.map((x) => x.ref).filter(Boolean)), ...ruleRefs.map((r) => r.ref)],
    alternatives: ['相關條文之間如何協調（特別規定優先或併用），可能有不同見解；本引擎只提供條文關聯，需人工判斷。'],
    limits: ['體系解釋範圍限於已抓取之審計法、審計法施行細則及中央法規標準法部分條文；其他法律（如憲法、會計法、決算法）未納入，' + NOT_VERIFIED + '。'],
    to_confirm: ['其他相關法律（憲法、監察法、會計法、決算法等）之條文尚未抓取。']
  };
}

export function historicalInterpretation(lawSet, no) {
  const law = lawSet.primary; const a = findArticle(law, no);
  const h = articleHistory(law, no);
  const steps = ['步驟1：讀取官方沿革頁共 ' + (law.history || []).length + ' 筆沿革紀錄。'];
  steps.push('步驟2：明文提及本條之沿革：' + (h.history_entries_mentioning.length ? h.history_entries_mentioning.map((x) => x.date + '「' + x.raw + '」').join('；') : '無（僅可能隨全文修正變動）') + '。');
  steps.push('步驟3：全文修正紀錄：' + h.whole_text_revisions.map((x) => x.date).join('、') + '（各該次之條文內容除已抓取版本外均 ' + NOT_VERIFIED + '）。');
  for (const c of h.comparisons) {
    const changes = c.diff.filter((d) => d.type !== 'same').map((d) => (d.type === 'added' ? '新增「' : '刪除「') + d.text + '」');
    steps.push('步驟：比較 ' + c.from + ' 版 → ' + c.to + ' 版：' + (c.changed ? '文字有變動：' + changes.join('；') : '文字相同') + '。');
  }
  const changed = h.comparisons.filter((c) => c.changed);
  if (changed.length) steps.push('觀察（引擎推論，非立法理由）：文字變動顯示立法者調整了本條之用語或要求；其修法目的須以立法理由確認。');
  return {
    ...baseBlock(law, a, '歷史解釋'),
    reasoning: steps,
    history: h,
    legal_basis: [sourceRef(law, no).ref, law.source.history_url, ...h.fetched_versions.map((v) => v.url)],
    alternatives: ['修法前後文字差異可能代表規範強度改變，也可能只是用語調整；未取得立法理由前不作結論。'],
    limits: [h.older_text_status, h.legislative_reasons_status],
    to_confirm: ['立法院公報／立法理由（' + NOT_VERIFIED + '）', '更早版本條文內容（' + NOT_VERIFIED + '）']
  };
}

export function teleologicalInterpretation(lawSet, no) {
  const law = lawSet.primary; const a = findArticle(law, no);
  const a1 = findArticle(law, '1'), a2 = findArticle(law, '2');
  const hasPurposeClause = /為[^，。]{0,30}(目的|特制定本法)/.test(a1.text);
  const steps = [
    '步驟1：檢查第1條是否有明文立法目的：第1條原文「' + a1.text + '」' + (hasPurposeClause ? '含目的條款。' : '未明示立法目的，僅規定適用範圍（政府及其所屬機關財務之審計依本法）。'),
    '步驟2：以第2條列舉之審計職權（' + a2.text.split('\n').slice(1).map((l) => l.replace(/^[一二三四五六七八九十]+、/, '').replace(/。$/, '')).join('、') + '）作為本法功能之明文依據。',
    '步驟3：檢查' + a.label + '與上列職權之對應：' + ((ELEMENT_MAPS[String(no)] || []).map((e) => e.label).join('；') || '無既定要件拆解') + '。',
    '步驟4（引擎推論，非立法理由）：在不違反文義的前提下，解釋本條應有助於上列職權之有效行使；此為目的推論，不是官方立法目的。'
  ];
  return {
    ...baseBlock(law, a, '目的解釋'),
    reasoning: steps,
    purpose_clause_found: hasPurposeClause,
    legal_basis: [sourceRef(law, '1').ref, sourceRef(law, '2').ref, sourceRef(law, no).ref],
    alternatives: ['不同之目的設定（例如重視財政紀律或重視受查機關權益）可能導出不同解釋範圍；需人工判斷。'],
    limits: ['審計法未設明文立法目的條款；目的推論只依第1、2條之文字，立法理由 ' + NOT_VERIFIED + '。'],
    to_confirm: ['立法理由、審計部官方說明（' + NOT_VERIFIED + '）']
  };
}

/** 對單一條文輸出四種解釋。 */
export function interpretArticle(lawSet, no) {
  const a = findArticle(lawSet.primary, no);
  if (!a) return { article: '第 ' + no + ' 條', status: NOT_VERIFIED, methods: [] };
  if (a.deleted) return { article: a.label, status: '已刪除', methods: [], note: '條文已刪除，不作解釋。' };
  return {
    article: lawSet.primary.name + a.label,
    status: 'COMPUTED',
    methods: [literalInterpretation(lawSet, no), systematicInterpretation(lawSet, no), historicalInterpretation(lawSet, no), teleologicalInterpretation(lawSet, no)]
  };
}
