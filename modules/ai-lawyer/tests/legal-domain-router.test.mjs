import test from "node:test";
import assert from "node:assert/strict";
import { classifyLegalQuestion, getLegalDomainLabels } from "../routing/legal-domain-router.mjs";

test("classifies a civil-law question", () => {
  const result = classifyLegalQuestion("民法上租賃契約終止後，房東請求損害賠償的要件是什麼？");
  assert.equal(result.isLegal, true);
  assert.ok(getLegalDomainLabels(result).includes("民法"));
});

test("supports multiple legal domains for a mixed tax administrative dispute", () => {
  const result = classifyLegalQuestion("稅捐機關作成補稅行政處分，我要如何提起訴願及行政訴訟？");
  const labels = getLegalDomainLabels(result);
  assert.ok(labels.includes("稅法／財政法"));
  assert.ok(labels.includes("憲法／行政法"));
});

test("recognizes criminal law and criminal procedure separately", () => {
  const result = classifyLegalQuestion("詐欺罪的構成要件，以及偵查中搜索票與證據能力的問題");
  const labels = getLegalDomainLabels(result);
  assert.ok(labels.includes("刑法"));
  assert.ok(labels.includes("刑事訴訟法"));
});

test("does not force a legal classification for unrelated text", () => {
  const result = classifyLegalQuestion("今天台北天氣如何？");
  assert.equal(result.isLegal, false);
  assert.equal(result.needsClarification, true);
});

test("empty input is handled safely", () => {
  const result = classifyLegalQuestion("   ");
  assert.equal(result.isLegal, false);
  assert.equal(result.reason, "EMPTY_QUESTION");
});

test("jurisdiction can be passed explicitly", () => {
  const result = classifyLegalQuestion("美國法的商標侵權如何判斷？", { jurisdiction: "US" });
  assert.equal(result.jurisdiction, "US");
  assert.ok(result.isLegal);
});
