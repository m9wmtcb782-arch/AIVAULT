/**
 * AIVAULT AI LAWYER — Bot 02 Wave 4
 * MOJ ChLaw.json LawHistories 施行日期解析器（嚴格保守）
 *
 * 法規依據（中央法規標準法）：
 * - 第 12 條：法規應規定施行日期，或授權以命令規定施行日期。
 * - 第 13 條：法規明定自公布或發布日施行者，自公布或發布之日起算至第三日起發生效力。
 * - 第 14 條：法規特定有施行日期，或以命令特定施行日期者，自該特定日起發生效力。
 *
 * 保守原則（不猜測、不捏造）：
 * 1. 只有條文文字「明確」給出施行日期時才填 effective_from：
 *    - 「自（中華民國）X 年 Y 月 Z 日（起）施行」→ 該日期（第 14 條特定施行日期）。
 *    - 「自公布日施行」／「自發布日施行」：公布日期雖寫在同一筆沿革中，但依第 13 條是「自公布日起算至第三日」，
 *      且正式生效還取決於總統府公報實際刊載日；本資料集沒有可驗證的公報刊載日，因此一律保持 null，
 *      detail = THIRD_DAY_RULE_GAZETTE_DATE_NOT_VERIFIED，並附 promulgation_date 供人工覆核。
 * 2. 下列情況一律 effective_from = null、reason = EFFECTIVE_DATE_UNKNOWN、verification_status = "NOT VERIFIED"：
 *    - 沿革未寫施行日期（PLAIN_PROMULGATION_NO_EFFECTIVE_CLAUSE）→ 可能適用第 13 條，但公報日未驗證。
 *    - 施行日期由行政院／司法院等以命令定之或另定之（AUTHORITY_TO_DESIGNATE）。
 *    - 部分條文分別施行（SPLIT_ARTICLE_EFFECTIVE_DATES）。
 *    - 「自公布後 N 個月施行」等相對期間（RELATIVE_PERIOD_NOT_COMPUTED）：需確認公布日與期間計算，不自動推算。
 *    - 同一筆沿革含兩個以上修正令且施行規定不同（MULTIPLE_DECREES_IN_ENTRY）。
 *    - 其他無法唯一判定（AMBIGUOUS_EFFECTIVE_CLAUSE）。
 * 3. LawEffectiveDate = 99991231 代表「尚未施行／施行日期未定」，保持 null。
 * 4. LawEffectiveNote 非空時，代表有特定條文的施行例外，整部法規現行版本保持 null（人工覆核）。
 * 5. 解析結果只描述「最後一次修正（現行版本）」的施行日期；verification_status 永遠不會是 CONFIRMED，
 *    因為未經人工對照總統府公報。basis 欄位標示是否由 MOJ 文字明確給出。
 */

const CN_DIGITS = { 零: 0, "〇": 0, "○": 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

export const EFFECTIVE_DATE_UNKNOWN = "EFFECTIVE_DATE_UNKNOWN";

export function normalizeHistoryText(s) {
  return String(s ?? "").replace(/\r\n?/g, "\n").split("\n").map((x) => x.trim()).join("").replace(/[\s　]+/g, " ");
}

/** 中文或阿拉伯數字 → 整數（支援 十、二十、一百十五、一一五 等寫法） */
export function cnOrArabicToInt(raw) {
  const s = String(raw ?? "").replace(/\s+/g, "");
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  if ([...s].every((c) => c in CN_DIGITS)) return Number([...s].map((c) => CN_DIGITS[c]).join(""));
  let total = 0, cur = 0;
  for (const ch of s) {
    if (ch in CN_DIGITS) cur = CN_DIGITS[ch];
    else if (ch === "十") { total += (cur || 1) * 10; cur = 0; }
    else if (ch === "百") { total += (cur || 1) * 100; cur = 0; }
    else return null;
  }
  return total + cur;
}

const NUM = "[0-9一二三四五六七八九十百○〇零\\s]+?";
const ROC_DATE_RE = new RegExp("(?:中華民國|民國)?\\s*(" + NUM + ")\\s*年\\s*(" + NUM + ")\\s*月\\s*(" + NUM + ")\\s*日");

function validYmd(y, m, d) {
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
const pad = (n, w = 2) => String(n).padStart(w, "0");

/** 民國日期 → ISO。rocYear 為 true 時加 1911。 */
export function rocDateToIso(text, { roc = true } = {}) {
  const m = String(text ?? "").match(ROC_DATE_RE);
  if (!m) return null;
  const y0 = cnOrArabicToInt(m[1]), mo = cnOrArabicToInt(m[2]), d = cnOrArabicToInt(m[3]);
  if (y0 === null || mo === null || d === null) return null;
  const y = roc ? y0 + 1911 : y0;
  if (!validYmd(y, mo, d)) return null;
  return pad(y, 4) + "-" + pad(mo) + "-" + pad(d);
}

export function compactDateToIso(v) {
  const s = String(v ?? "");
  if (!/^\d{8}$/.test(s)) return null;
  const y = +s.slice(0, 4), m = +s.slice(4, 6), d = +s.slice(6);
  return validYmd(y, m, d) ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6) : null;
}

/** 將 LawHistories 切成編號沿革；同一編號內若再出現另一個修正令，記為多令。 */
export function splitLawHistories(histories) {
  const h = normalizeHistoryText(histories);
  if (!h) return [];
  const re = /(\d{1,3})\s*\.\s*(?=(?:中華民國|民國)?\s*[一二三四五六七八九十百○〇零\d])/g;
  const marks = [];
  let m;
  while ((m = re.exec(h))) {
    const before = h[m.index - 1];
    if (before !== undefined && /[\d\-、，,.]/.test(before)) continue;
    marks.push({ n: Number(m[1]), start: m.index, body: m.index + m[0].length });
  }
  const keep = [];
  let expect = 1;
  for (const k of marks) if (k.n === expect) { keep.push(k); expect++; }
  if (!keep.length) return [{ n: null, text: h }];
  return keep.map((k, i) => ({ n: k.n, text: h.slice(k.body, i + 1 < keep.length ? keep[i + 1].start : h.length).trim() }));
}

const DECREE_RE = /(?:中華民國|民國)?\s*[一二三四五六七八九十百○〇零\d]+\s*年\s*[一二三四五六七八九十\d]+\s*月\s*[一二三四五六七八九十\d]+\s*日\s*(?:總統|國民政府|行政院|[^；。]{0,12}?)[^；。]{0,40}?(?:公布|發布)/g;

function entryPromulgationDate(text) {
  const head = text.slice(0, 40);
  return rocDateToIso(head);
}

function classifyClause(text) {
  const t = text;
  if (clauseKind(t) === "split") return { kind: "split" };
  if (/(?:施行日期|施行)[^；。]{0,16}(?:由|以)[^；。]{0,12}(?:另)?定之|另定之/.test(t)) return { kind: "unknown", detail: /令[^；。]{0,30}定自|發布自/.test(t) ? "DESIGNATED_BY_LATER_ORDER_NEEDS_REVIEW" : "AUTHORITY_TO_DESIGNATE" };
  const decrees = t.match(DECREE_RE) ?? [];
  const effectiveMentions = (t.match(/施行/g) ?? []).length;
  // 後續以命令指定施行日期（例如「…由行政院以命令定之」之後附「…令發布自 X 年 Y 月 Z 日施行」）：
  // 命令可能只指定部分條文，保守一律保持未知，交人工覆核。
  if (decrees.length > 1 && (/(?:由|以)[^；。]{0,12}(?:命令)?(?:另)?定之/.test(t) || /(?:發布|令)[^；。]{0,40}定自/.test(t))) return { kind: "unknown", detail: "DESIGNATED_BY_LATER_ORDER_NEEDS_REVIEW" };
  if (decrees.length > 1 && effectiveMentions > 0) {
    // 同一編號內多個修正令：若各令施行規定不同，不能合併判定
    const parts = t.split(/(?=中華民國\s*[一二三四五六七八九十百○〇零\d]+\s*年)/).filter((p) => /公布|發布/.test(p));
    const kinds = new Set(parts.map((p) => clauseKind(p)));
    if (kinds.size > 1) return { kind: "unknown", detail: "MULTIPLE_DECREES_IN_ENTRY" };
  }
  return { kind: clauseKind(t) };
}

const EXPLICIT_DATE_G = () => new RegExp("(?:自|並自|定自)\s*((?:中華民國|民國)?\s*" + NUM + "\s*年\s*" + NUM + "\s*月\s*" + NUM + "\s*日|同年\s*" + NUM + "\s*月\s*" + NUM + "\s*日)\s*(?:起)?施行", "g");

function clauseKind(t) {
  const dates = [...t.matchAll(EXPLICIT_DATE_G())].length;
  const promDay = /自\s*(?:公布|發布)\s*日\s*(?:起)?施行/.test(t);
  if (/改由「/.test(t) && /管轄/.test(t)) return "ambiguous";
  // 「第 X 條自…施行」才算特定條文施行；「依第 X 條規定：自…施行」是引用施行條文，不算
  const articleSpecific = /(?<!依)第\s*[\d０-９][\d０-９\s、，,～~\-之及與]*\s*(?:條|項|款)(?:\s*第\s*[\d０-９\s、，,～~\-之及與]+\s*項)?\s*(?:條文)?\s*(?:自|定自)/.test(t);
  if (/除[^；。]{0,160}外/.test(t) && /施行/.test(t)) return "split";
  if (/但[^；。]{0,160}(?:施行|定之)/.test(t)) return "split";
  if (articleSpecific && /施行/.test(t)) return "split";
  if (dates >= 2) return "split";
  if (dates >= 1 && promDay) return "split";
  if (dates === 1) return "explicit";
  if (/施行日期[^；。]{0,20}(?:定之|另定)|(?:由|以)[^；。]{0,12}(?:命令)?(?:另)?定之/.test(t) && /施行/.test(t)) return "authority";
  if (/自\s*(?:公布|發布)\s*(?:日)?\s*(?:後|之次日)?\s*[一二三四五六七八九十\d]+\s*(?:個)?\s*(?:月|日|年)/.test(t) && /施行/.test(t)) return "relative";
  if (promDay) return "promulgation_day";
  if (/施行/.test(t)) return "ambiguous";
  return "none";
}

function explicitDateFrom(text, promulgation) {
  const found = [...text.matchAll(EXPLICIT_DATE_G())].filter((m) => !/^同年/.test(m[1])).map((m) => rocDateToIso(m[1]));
  const same = [...text.matchAll(new RegExp("同年\\s*(" + NUM + ")\\s*月\\s*(" + NUM + ")\\s*日\\s*(?:起)?施行", "g"))];
  if (same.length && promulgation) {
    for (const m of same) {
      const mo = cnOrArabicToInt(m[1]), d = cnOrArabicToInt(m[2]);
      const y = +promulgation.slice(0, 4);
      found.push(validYmd(y, mo, d) ? y + "-" + pad(mo) + "-" + pad(d) : null);
    }
  }
  const uniq = [...new Set(found)];
  if (uniq.length !== 1 || !uniq[0]) return null;
  return uniq[0];
}

const DETAIL = {
  split: "SPLIT_ARTICLE_EFFECTIVE_DATES",
  authority: "AUTHORITY_TO_DESIGNATE",
  relative: "RELATIVE_PERIOD_NOT_COMPUTED",
  promulgation_day: "THIRD_DAY_RULE_GAZETTE_DATE_NOT_VERIFIED",
  none: "PLAIN_PROMULGATION_NO_EFFECTIVE_CLAUSE",
  ambiguous: "AMBIGUOUS_EFFECTIVE_CLAUSE",
};

/** 解析單一沿革 */
export function resolveHistoryEntry(entryText) {
  const text = normalizeHistoryText(entryText);
  const promulgation_date = entryPromulgationDate(text);
  const c = classifyClause(text);
  const base = { promulgation_date, clause_kind: c.kind, source_text: text };
  if (c.kind === "explicit") {
    const d = explicitDateFrom(text, promulgation_date);
    if (d) return { ...base, effective_from: d, reason: null, detail: "EXPLICIT_EFFECTIVE_DATE_IN_MOJ_TEXT", basis: "MOJ_TEXT_EXPLICIT", verification_status: "NOT VERIFIED" };
    return { ...base, effective_from: null, reason: EFFECTIVE_DATE_UNKNOWN, detail: "AMBIGUOUS_EFFECTIVE_CLAUSE", basis: null, verification_status: "NOT VERIFIED" };
  }
  return { ...base, effective_from: null, reason: EFFECTIVE_DATE_UNKNOWN, detail: c.detail ?? DETAIL[c.kind] ?? "AMBIGUOUS_EFFECTIVE_CLAUSE", basis: null, verification_status: "NOT VERIFIED" };
}

/** 解析一部法規的現行版本施行日期 */
export function resolveLawEffectiveDate(law) {
  const entries = splitLawHistories(law?.LawHistories);
  const note = normalizeHistoryText(law?.LawEffectiveNote);
  const lawEff = String(law?.LawEffectiveDate ?? "");
  const modified = compactDateToIso(law?.LawModifiedDate);
  const last = entries[entries.length - 1] ?? null;
  const result = {
    law_name: law?.LawName ?? null,
    law_modified_date: modified,
    law_effective_date_field: lawEff || null,
    history_entries: entries.length,
    last_entry_no: last?.n ?? null,
    effective_from: null,
    reason: EFFECTIVE_DATE_UNKNOWN,
    detail: null,
    basis: null,
    promulgation_date: last ? entryPromulgationDate(last.text) : null,
    verification_status: "NOT VERIFIED",
  };
  if (!last) return { ...result, detail: "NO_LAW_HISTORIES" };
  const r = resolveHistoryEntry(last.text);
  Object.assign(result, { effective_from: r.effective_from, reason: r.reason, detail: r.detail, basis: r.basis, clause_kind: r.clause_kind, last_entry_text: last.text });

  if (lawEff === "99991231") {
    return { ...result, effective_from: null, reason: EFFECTIVE_DATE_UNKNOWN, detail: "LAW_EFFECTIVE_DATE_99991231_NOT_YET_EFFECTIVE", basis: null, clause_detail_before_override: result.detail };
  }
  if (note) {
    return { ...result, effective_from: null, reason: EFFECTIVE_DATE_UNKNOWN, detail: "LAW_EFFECTIVE_NOTE_PRESENT", basis: null, law_effective_note: note, clause_detail_before_override: result.detail };
  }
  if (modified && result.promulgation_date && modified !== result.promulgation_date && result.effective_from) {
    return { ...result, effective_from: null, reason: EFFECTIVE_DATE_UNKNOWN, detail: "LAST_ENTRY_DATE_MISMATCH_LAW_MODIFIED_DATE", basis: null };
  }
  return result;
}

export function summarizeCoverage(results) {
  const summary = { total: results.length, resolved_explicit: 0, unknown: 0, by_detail: {} };
  for (const r of results) {
    if (r.effective_from) summary.resolved_explicit++;
    else summary.unknown++;
    const k = r.effective_from ? "EXPLICIT_EFFECTIVE_DATE_IN_MOJ_TEXT" : r.detail;
    summary.by_detail[k] = (summary.by_detail[k] ?? 0) + 1;
  }
  return summary;
}
