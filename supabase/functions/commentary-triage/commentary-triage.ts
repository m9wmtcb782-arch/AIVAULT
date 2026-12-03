/**
 * Deterministic topic triage and role-task planner.
 *
 * This module does NOT call language models or claim independent model review.
 * It creates auditable work packets for downstream, explicitly configured agents.
 */
import { COMMENTARY_TOPICS, type CommentaryTopic } from "../commentary-domain/commentary-domain.ts";

export interface TriageInput {
  caseId: string;
  title: string;
  instruction?: string;
  sourceTitles?: string[];
  sourceText?: string[];
}
export interface TopicSignal {
  topic: CommentaryTopic;
  matchedTerms: string[];
  matchCount: number;
}
export interface TriageResult {
  caseId: string;
  primaryTopic: CommentaryTopic | null;
  secondaryTopics: CommentaryTopic[];
  signals: TopicSignal[];
  status: "ROUTED" | "NEEDS_HUMAN_TOPIC_REVIEW";
  reason: "KEYWORD_SIGNAL_FOUND" | "NO_RELIABLE_TOPIC_SIGNAL" | "TOPIC_SIGNAL_TIE";
  requiresFactCheck: true;
  requiresHumanReview: boolean;
}
export type ReviewRole =
  | "LEGAL_JUDICIAL"
  | "GOVERNMENT_POLICY"
  | "PUBLIC_FINANCE"
  | "FACT_CHECK"
  | "COUNTERARGUMENT"
  | "EDITORIAL_SYNTHESIS";
export interface RoleTask {
  role: ReviewRole;
  objective: string;
  requiredOutputs: string[];
  constraints: string[];
  mustCiteSources: true;
}
export interface CommentaryWorkPlan {
  caseId: string;
  triage: TriageResult;
  tasks: RoleTask[];
  executionNotice: "TASKS_DEFINED_MODEL_EXECUTION_NOT_CONFIRMED";
  publicationMode: "approval";
  externalPublicationAllowed: false;
}

const KEYWORDS: Record<CommentaryTopic, readonly string[]> = {
  "法律與司法": ["法院", "判決", "憲法", "法律", "司法", "檢察", "法官", "違法", "訴訟", "司法院"],
  "政府施政": ["行政院", "部會", "政策", "施政", "政府", "行政命令", "公務", "政務", "地方自治"],
  "財政與預算": ["預算", "歲入", "歲出", "稅收", "財政", "債務", "審計", "採購", "補助", "主計"],
  "教育政策": ["教育", "學校", "大學", "高中", "教師", "學生", "課綱", "學費", "教育部"],
  "國際新聞": ["國際", "外交", "美國", "中國", "日本", "歐盟", "聯合國", "制裁", "關稅", "戰爭"],
  "社會事件": ["社會", "治安", "事故", "災害", "勞工", "住宅", "食安", "公共安全", "民眾"],
  "科技與人工智慧": ["人工智慧", "AI", "演算法", "資安", "科技", "資料治理", "個資", "生成式", "模型", "平台"],
};

const ROLE_TASKS: RoleTask[] = [
  {
    role: "LEGAL_JUDICIAL",
    objective: "辨識法律爭點、法源依據、權限界線、程序正當性及基本權影響。",
    requiredOutputs: ["爭點清單", "適用法規與判決來源", "正反法律論證", "尚待查證事項"],
    constraints: ["不得虛構法條、判決或引述", "區分現行法、草案、政策主張及個人評論"],
    mustCiteSources: true,
  },
  {
    role: "GOVERNMENT_POLICY",
    objective: "檢視政策目標、執行工具、權責分工、受影響群體及政策替代方案。",
    requiredOutputs: ["政策目的與工具", "執行機關及權責", "利害關係人影響", "替代方案"],
    constraints: ["不得將政治立場當成事實", "指出資料不足與政策取捨"],
    mustCiteSources: true,
  },
  {
    role: "PUBLIC_FINANCE",
    objective: "檢查預算、稅收、採購、補助、債務及成本效益主張。",
    requiredOutputs: ["金額與年度核對", "預算科目或財源", "計算假設", "財政風險"],
    constraints: ["不得把預測寫成決算", "數字須標示年度、單位及來源"],
    mustCiteSources: true,
  },
  {
    role: "FACT_CHECK",
    objective: "逐項驗證文章中的可查證事實、數字、時間、引述及來源脈絡。",
    requiredOutputs: ["主張核查表", "支持與反證來源", "可信度狀態", "無法核實清單"],
    constraints: ["狀態只可使用 CONFIRMED、CONTRADICTED、NOT_VERIFIED", "不得用單一來源推導共識"],
    mustCiteSources: true,
  },
  {
    role: "COUNTERARGUMENT",
    objective: "提出最有力的反方理由，找出評論自身可能忽略的證據及推論漏洞。",
    requiredOutputs: ["最強反方論點", "可能反證", "評論方推論漏洞", "回應反方所需資料"],
    constraints: ["公平呈現對立觀點", "不得捏造對方言論或虛構民意"],
    mustCiteSources: true,
  },
  {
    role: "EDITORIAL_SYNTHESIS",
    objective: "整合各角色結果，形成可供使用者審閱的時事評論草稿。",
    requiredOutputs: ["核心問題", "事實與法律分析", "質疑及反方回應", "結論與待查證事項"],
    constraints: ["區分事實、推論及價值判斷", "保留來源連結及引用脈絡", "只產生草稿，不發布"],
    mustCiteSources: true,
  },
];

function normalize(value: string): string {
  return value.toLocaleLowerCase().replace(/\s+/g, " ").trim();
}
export function triageCommentaryTopic(input: TriageInput): TriageResult {
  if (!input.caseId.trim()) throw new Error("CASE_ID_REQUIRED");
  const corpus = normalize([
    input.title,
    input.instruction ?? "",
    ...(input.sourceTitles ?? []),
    ...(input.sourceText ?? []),
  ].join(" "));
  const signals = COMMENTARY_TOPICS.map((topic) => {
    const matchedTerms = KEYWORDS[topic].filter((term) => corpus.includes(normalize(term)));
    return { topic, matchedTerms, matchCount: matchedTerms.length };
  }).filter((signal) => signal.matchCount > 0)
    .sort((a, b) => b.matchCount - a.matchCount || COMMENTARY_TOPICS.indexOf(a.topic) - COMMENTARY_TOPICS.indexOf(b.topic));

  if (!signals.length) {
    return { caseId: input.caseId, primaryTopic: null, secondaryTopics: [], signals: [],
      status: "NEEDS_HUMAN_TOPIC_REVIEW", reason: "NO_RELIABLE_TOPIC_SIGNAL",
      requiresFactCheck: true, requiresHumanReview: true };
  }
  const topCount = signals[0].matchCount;
  const tied = signals.filter((signal) => signal.matchCount === topCount);
  const primaryTopic = tied.length === 1 ? tied[0].topic : null;
  return {
    caseId: input.caseId,
    primaryTopic,
    secondaryTopics: signals.filter((signal) => signal.topic !== primaryTopic).map((signal) => signal.topic),
    signals,
    status: primaryTopic ? "ROUTED" : "NEEDS_HUMAN_TOPIC_REVIEW",
    reason: primaryTopic ? "KEYWORD_SIGNAL_FOUND" : "TOPIC_SIGNAL_TIE",
    requiresFactCheck: true,
    requiresHumanReview: !primaryTopic,
  };
}

export function buildCommentaryWorkPlan(input: TriageInput): CommentaryWorkPlan {
  return {
    caseId: input.caseId,
    triage: triageCommentaryTopic(input),
    tasks: ROLE_TASKS.map((task) => ({ ...task, requiredOutputs: [...task.requiredOutputs], constraints: [...task.constraints] })),
    executionNotice: "TASKS_DEFINED_MODEL_EXECUTION_NOT_CONFIRMED",
    publicationMode: "approval",
    externalPublicationAllowed: false,
  };
}
