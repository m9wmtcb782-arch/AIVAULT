// Wave 2 跨領域離線端到端測試。
// 4 個 MOCK_CASE 全部是合成公開模擬資料（虛構姓名、example.invalid 網址、虛構法源），
// 不是真實機密案件，也不代表任何真實法條或判決。
import test from "node:test";
import assert from "node:assert/strict";
import {
  runMasterBrain,
  createKnowledgeDispatcher,
  ENGINES,
  TW_DOCUMENT_TEMPLATE_IDS,
  ATTORNEY_DEMAND_LETTER_NOTICE,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { NOW } from "./helpers.mjs";

// ---- 網路封鎖：任何 fetch / http(s) 呼叫都會被記錄並拋錯 ----
const networkCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  networkCalls.push(String(args[0]));
  throw new Error("E2E_NETWORK_FORBIDDEN");
};

const TAG = "【MOCK_CASE 合成模擬資料，非真實案件】";

function mockRecord(caseKey, i, overrides = {}) {
  return {
    record_id: "mock-" + caseKey + "-rec-" + i,
    source_id: "MOCK-" + caseKey.toUpperCase() + "-SRC-" + i,
    jurisdiction: "TW",
    document_type: "statute",
    title: "MOCK 合成法規紀錄（非真實法規）" + i,
    citation: null,
    source_url: "https://example.invalid/mock/" + caseKey + "/" + i,
    published_at: null,
    retrieved_at: "2026-12-01T00:00:00+08:00",
    effective_from: "2020-01-01",
    effective_to: null,
    version_label: "mock-v" + i,
    license_status: "UNKNOWN",
    verification_status: "NOT_VERIFIED",
    content_sha256: String(i).repeat(64),
    ingestion_status: "NOT_INGESTED",
    verified_at: null,
    verified_by: null,
    created_at: null,
    updated_at: null,
    layer: "FIXED_LEGAL_KNOWLEDGE",
    source_type: "statute",
    ...overrides,
  };
}

const MOCK_CASES = [
  {
    key: "civil-breach",
    domain: "民事違約",
    party: "模擬甲方林○○",
    adverse: "模擬甲方曾逾期交付裝修尾款（合成）",
    templates: ["civil_complaint", "answer_brief"],
    live_query: "裝修契約 違約 損害賠償 要件",
    summary: "裝修承攬契約中，承攬人延遲完工且施工瑕疵，定作人請求損害賠償。",
    facts: [
      { id: "f1", statement: "雙方簽有裝修承攬契約（合成）", favors: "client", date: "2025-02-01" },
      { id: "f2", statement: "模擬甲方曾逾期交付裝修尾款（合成）", favors: "opponent", disputed: true },
    ],
  },
  {
    key: "criminal-defamation",
    domain: "刑事妨害名譽／詐欺",
    party: "模擬乙方程式○○",
    adverse: "模擬乙方向對方匯款前未查證對方身分（合成）",
    templates: ["legal_attest_letter", "attorney_demand_letter"],
    live_query: "網路言論 妨害名譽 構成要件",
    summary: "網路貼文指控對方詐騙，對方提告妨害名譽；雙方另就網路交易款項是否涉詐欺有爭議。",
    facts: [
      { id: "f1", statement: "對方在公開社群發文指稱模擬乙方詐騙（合成）", favors: "client", date: "2025-05-10" },
      { id: "f2", statement: "模擬乙方向對方匯款前未查證對方身分（合成）", favors: "opponent", disputed: true },
    ],
  },
  {
    key: "labor-severance",
    domain: "勞動資遣費",
    party: "模擬丙方吳○○",
    adverse: "模擬丙方離職前曾有遲到紀錄（合成）",
    templates: ["civil_complaint", "settlement_agreement"],
    live_query: "資遣費 預告工資 計算方式",
    summary: "勞工遭雇主以業務緊縮為由解僱，主張解僱違法並請求資遣費與預告工資。",
    facts: [
      { id: "f1", statement: "雇主通知終止勞動契約（合成）", favors: "client", date: "2025-08-01" },
      { id: "f2", statement: "模擬丙方離職前曾有遲到紀錄（合成）", favors: "opponent", disputed: true },
    ],
  },
  {
    key: "family-custody",
    domain: "家事監護扶養",
    party: "模擬丁方張○○",
    adverse: "模擬丁方曾有一段期間未探視子女（合成）",
    templates: ["answer_brief", "settlement_agreement", "attorney_demand_letter"],
    live_query: "未成年子女 親權 酌定 子女最佳利益",
    summary: "父母離婚，就未成年子女親權酌定與扶養費分擔有爭議。",
    facts: [
      { id: "f1", statement: "子女長期由模擬丁方照顧（合成）", favors: "client", date: "2024-01-01" },
      { id: "f2", statement: "模擬丁方曾有一段期間未探視子女（合成）", favors: "opponent", disputed: true },
    ],
  },
];

function buildCase(mc) {
  return {
    case_id: "mock-" + mc.key,
    case_type: "MOCK_CASE",
    is_mock_case: true,
    jurisdiction: "TW",
    client_role: "plaintiff",
    case_summary: TAG + "【" + mc.domain + "】" + mc.summary,
    facts: mc.facts,
    claims: [{ id: "c1", statement: mc.domain + "相關請求（合成）" }],
    evidence: [{ id: "e1", description: "合成書證", supports: "client" }, { id: "e2", description: "對方提出之合成書證", supports: "opponent" }],
    opponent_arguments: ["對方否認責任（合成）"],
    goals: ["釐清" + mc.domain + "爭點（合成）"],
    key_dates: { event_date: "2025-06-01" },
    privacy_context: { party_names: [mc.party] },
    legal_sources: [
      {
        source_id: "mock-" + mc.key + "-judgment",
        source_type: "judgment",
        title: "MOCK 合成判決引用（非真實判決，缺案號與網址）",
        verification_status: "NOT VERIFIED",
      },
    ],
  };
}

function makeProviders(mc) {
  const calls = { fixed: 0, live: [], memory: 0 };
  const providers = {
    fixedKnowledgeProvider: {
      queryFixed: async () => {
        calls.fixed += 1;
        return { records: [
          mockRecord(mc.key, 1, { effective_from: "2018-01-01", effective_to: "2020-01-01" }), // 已失效
          mockRecord(mc.key, 2, { effective_from: "2020-01-01", effective_to: null }),
        ] };
      },
    },
    liveResearchProvider: {
      search: async (req) => { calls.live.push(req.query); return { results: [{ title: "MOCK 公開檢索結果（合成）" }] }; },
    },
    caseMemoryProvider: {
      loadCaseMemory: async ({ case_id }) => { calls.memory += 1; return { records: [{ layer: "CASE_MEMORY", case_id, note: "本案件記憶（合成）" }] }; },
    },
  };
  return { providers, calls };
}

const coveredTemplates = new Set();

for (const mc of MOCK_CASES) {
  test("[contract] MOCK_CASE " + mc.domain + "：Master Brain → 三層調度 → 12 引擎 → 六輪辯論 → 引擎 11 文件（離線）", async () => {
    const c = buildCase(mc);
    assert.equal(c.case_type, "MOCK_CASE");
    assert.equal(c.is_mock_case, true);
    const { providers, calls } = makeProviders(mc);
    const dispatcher = createKnowledgeDispatcher(providers, { allowExternalCall: true });

    for (const template of mc.templates) {
      const m = await runMasterBrain({ case: { ...c, requested_document_type: template }, options: { live_query: mc.live_query } }, { now: NOW, knowledgeDispatcher: dispatcher });
      assert.equal(m.ok, true, "ERR " + JSON.stringify([m.error, m.status, m.engine_results.filter(x=>x.error).map(x=>[x.engine_id,x.error]), m.debate && m.debate.error]));

      // 三層調度
      const k = m.knowledge_dispatch_result;
      assert.deepEqual(k.fixed_knowledge_base.records.map((r) => r.record_id), ["mock-" + mc.key + "-rec-2"], "半開區間排除已失效版本");
      assert.equal(k.fixed_knowledge_base.field_conformance.every((f) => f.conformant), true);
      assert.equal(k.live_web_search.provider_called, true);
      assert.equal(k.case_memory.scope_check, "CONFIRMED");
      assert.equal(k.case_memory.case_id, c.case_id);

      // 12 引擎
      assert.equal(m.engines_orchestrated.length, 12);
      for (const r of m.engine_results) assert.equal(r.error, undefined, r.engine_id);

      // 六輪辯論
      assert.equal(m.debate.rounds.length, 6);

      // 引擎 11 文件
      const doc = m.document.document;
      assert.equal(doc.template_id, template);
      coveredTemplates.add(template);
      assert.equal(doc.requires_human_review, true);
      assert.match(doc.not_licensed_attorney_disclaimer, /不得冒充持牌律師/);
      if (template === "attorney_demand_letter") {
        assert.equal(doc.attorney_letter_notice, ATTORNEY_DEMAND_LETTER_NOTICE);
        assert.ok(JSON.stringify(doc.sections).includes(ATTORNEY_DEMAND_LETTER_NOTICE));
      }

      // 未驗證引用降級
      const cc = m.document.citation_consistency_check;
      assert.notEqual(cc.overall_status, "CONFIRMED");
      const jd = doc.source_citations.find((s) => s.source_id === "mock-" + mc.key + "-judgment");
      assert.equal(jd.verification_status, "REQUIRES_VERIFIED_CITATION");
      assert.ok(cc.checks.some((x) => x.source_id === jd.source_id && x.dimension === "case_number" && x.status === "NOT VERIFIED"));
      for (const s of doc.source_citations) assert.notEqual(s.item_verification_status, "CONFIRMED");

      // 離線、不利事實、人工覆核、聲明
      assert.equal(m.execution_status, "STRUCTURAL_OFFLINE");
      assert.equal(m.ai_reasoning_performed, false);
      assert.ok(m.adverse_facts.some((f) => (f.statement || f.fact || JSON.stringify(f)).includes(mc.adverse)), "不利事實須保留");
      assert.ok(doc.sections.some((s) => s.heading === "對當事人不利事項" && s.content.includes(mc.adverse)));
      assert.equal(m.requires_human_review, true);
      assert.match(m.not_licensed_attorney_disclaimer, /不得冒充持牌律師/);
    }
  });

  test("[contract] MOCK_CASE " + mc.domain + "：含個資／案號／當事人姓名的即時查詢在呼叫 provider 前被阻擋；跨案件記憶被拒絕", async () => {
    const { providers, calls } = makeProviders(mc);
    const d = createKnowledgeDispatcher(providers, { allowExternalCall: true });
    const ctxCase = { party_names: [mc.party] };
    const leaky = [
      mc.party + " " + mc.domain,
      "113年度訴字第1234號 判決",
      "112年偵字第567號",
      "A123456789 查詢",
      "聯絡 0912-345-678",
      "mail mock@example.com",
      "台北市大安區和平東路二段100號",
      "匯款帳號 012-345-678901",
    ];
    for (const q of leaky) {
      const r = await d.dispatchLiveResearch(q, ctxCase);
      assert.equal(r.status, "REJECTED", q);
      assert.equal(r.provider_called, false, q);
    }
    assert.equal(calls.live.length, 0);

    const cross = createKnowledgeDispatcher({
      caseMemoryProvider: { loadCaseMemory: async () => ({ records: [{ layer: "CASE_MEMORY", case_id: "mock-other-case" }] }) },
    }, { allowExternalCall: true });
    const mem = await cross.dispatchCaseMemory("mock-" + mc.key);
    assert.equal(mem.status, "REJECTED");
    assert.equal(mem.records.length, 0);
  });
}

test("[contract] MOCK_CASE 套件涵蓋全部 5 種引擎 11 模板，且全程 0 次網路呼叫", () => {
  assert.deepEqual([...coveredTemplates].sort(), [...TW_DOCUMENT_TEMPLATE_IDS].sort());
  assert.equal(typeof ENGINES["11-legal-documents"].run, "function");
  assert.deepEqual(networkCalls, []);
  globalThis.fetch = realFetch;
});
