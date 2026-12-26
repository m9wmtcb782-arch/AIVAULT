import "jsr:@supabase/functions-js/edge-runtime.d.ts";

/*
============================================================
 AIVAULT COGNITIVE EXECUTION ENGINE
 Version: cognitive-v2.6

 V2.6 FIX
 -----------------------------------------------------------
 1. FIVE AGENTS REMAIN
 2. ROUND 1 CONCURRENCY = 2 -> 2 -> 1
 3. GATEWAY RETRY
 4. STRUCTURED JSON RETRY
 5. ROUND 2 RETRY
 6. ROUND 3 RETRY
 7. GATEWAY FAILURE != RESEARCH
 8. NO PROVIDER KEYS IN COGNITIVE ENGINE
 9. ALL MODEL CALLS -> AI GATEWAY
10. FULL PIPELINE ONLY WHEN:
      5/5 AGENTS
      ROUND 2 SUCCESS
      ROUND 3 SUCCESS
11. GRACEFUL DEGRADATION
12. NO AUTOMATIC PROJECT
============================================================
*/


// ============================================================
// ENVIRONMENT
// ============================================================

const SUPABASE_URL =
  Deno.env.get("SUPABASE_URL") || "";

const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const CONFIGURED_AI_GATEWAY_URL =
  Deno.env.get("AI_GATEWAY_URL") || "";


// ============================================================
// CORS
// ============================================================

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",

  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",

  "Access-Control-Allow-Methods":
    "POST, OPTIONS",

  "Content-Type":
    "application/json",
};


// ============================================================
// CONFIG
// ============================================================

const REQUEST_TIMEOUT_MS =
  60000;

const MAX_AGENT_OUTPUT_LENGTH =
  12000;

const GATEWAY_MAX_RETRIES =
  3;

const JSON_MAX_RETRIES =
  2;

const ROUND_RETRY_DELAY_MS =
  500;

const AGENT_BATCH_SIZE =
  2;


// ============================================================
// EXPLICIT COGNITIVE ROUTING
// ============================================================

const COGNITIVE_PROVIDER =
  "groq";

const COGNITIVE_MODEL =
  "openai/gpt-oss-120b";


// ============================================================
// TYPES
// ============================================================

type JsonObject =
  Record<string, unknown>;


type AgentDefinition = {
  id: string;

  defaultName: string;

  initialPerspective: string;

  personality: string;
};


type AgentExecutionResult = {
  success: boolean;

  agent_id: string;

  agent_name: string;

  attempts?: number;

  reasoning?: unknown;

  error?: {
    stage: string;

    agent_id?: string;

    agent_name?: string;

    message: string;

  };
};


type GatewayResult = {
  success: boolean;

  content?: string;

  provider?: string;

  model?: string;

  fallback?: boolean;

  attemptedProviders?: number;

  requestedProvider?: string;

  requestedModel?: string | null;

  providerKeyIndex?: number;

  providerKeyName?: string;

  provider_pool?: unknown;

  topic_id?: string | null;

  execution_id?: string | null;

  round?: number | null;

  new_topic?: boolean;

  owner_question?: string;

  owner_priority?: boolean;

  governance?: unknown;

  failover?: unknown;

  timing?: unknown;

  error?: string;

  message?: string;

};


// ============================================================
// RESPONSE
// ============================================================

function jsonResponse(
  body: JsonObject,
  status = 200,
) {

  return new Response(
    JSON.stringify(
      body,
      null,
      2,
    ),
    {
      status,
      headers:
        corsHeaders,
    },
  );

}


function errorResponse(
  error: string,
  message?: string,
  status = 400,
) {

  return jsonResponse(
    {
      success:
        false,

      error,

      ...(message
        ? {
            message,
          }
        : {}),
    },
    status,
  );

}


// ============================================================
// UTILITY
// ============================================================

function text(
  value: unknown,
): string {

  return typeof value === "string"
    ? value.trim()
    : "";

}


function uuid(): string {

  return crypto.randomUUID();

}


function truncate(
  value: string,
  max =
    MAX_AGENT_OUTPUT_LENGTH,
): string {

  if (
    value.length <= max
  ) {

    return value;

  }

  return (
    value.slice(0, max) +
    "\n...[TRUNCATED]"
  );

}


function isObject(
  value: unknown,
): value is Record<string, unknown> {

  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );

}


function sleep(
  ms: number,
): Promise<void> {

  return new Promise(
    (resolve) =>
      setTimeout(
        resolve,
        ms,
      ),
  );

}


// ============================================================
// AI GATEWAY URL
// ============================================================

function getAiGatewayUrl(): string {

  if (
    CONFIGURED_AI_GATEWAY_URL.trim()
  ) {

    return CONFIGURED_AI_GATEWAY_URL
      .trim()
      .replace(
        /\/+$/,
        "",
      );

  }

  if (
    !SUPABASE_URL.trim()
  ) {

    return "";

  }

  return (
    SUPABASE_URL.replace(
      /\/+$/,
      "",
    ) +
    "/functions/v1/ai-gateway"
  );

}


// ============================================================
// MEMORY
// ============================================================

async function loadMemory(
  ownerId?: string,
  message?: string,
) {

  /*
  Memory persistence intentionally remains
  disabled during Cognitive Engine validation.
  */

  return {

    available:
      false,

    owner_id:
      ownerId || null,

    query:
      message || "",

    relevant_memories:
      [],

    corrections:
      [],

    agent_experience:
      [],

  };

}


// ============================================================
// AGENTS
// ============================================================

const AGENTS:
  AgentDefinition[] = [

  {
    id:
      "AGENT_STRATEGY",

    defaultName:
      "凌策",

    initialPerspective:
      "策略、全局、目標、決策、長期影響",

    personality:
      "冷靜、敏銳、善於看整體局勢，但必須承認未知。",
  },

  {
    id:
      "AGENT_TECH",

    defaultName:
      "岳衡",

    initialPerspective:
      "技術、可行性、系統、資料、實作",

    personality:
      "理性、務實、重視證據與實際可行性。",
  },

  {
    id:
      "AGENT_RISK",

    defaultName:
      "沈岳",

    initialPerspective:
      "風險、漏洞、反例、後果、倫理",

    personality:
      "謹慎、不輕易相信第一個答案，擅長找反例。",
  },

  {
    id:
      "AGENT_RESEARCH",

    defaultName:
      "若曦",

    initialPerspective:
      "研究、資料、證據、比較、來源",

    personality:
      "好奇、求證、重視來源，不知道就承認不知道。",
  },

  {
    id:
      "AGENT_REVIEW",

    defaultName:
      "知衡",

    initialPerspective:
      "審查、邏輯、矛盾、證據品質、最終一致性",

    personality:
      "公平、直接、重視邏輯，也願意推翻自己的判斷。",
  },

];


// ============================================================
// COGNITIVE PRINCIPLES
// ============================================================

const COGNITIVE_PRINCIPLES = `
你不是腳本角色。

你不是被要求產生固定台詞。

你必須真正理解 Owner 的原始問題。

核心原則：

1. 先回答 Owner 真正問的問題。
2. 不要因為一句話就假設這是一個 Project。
3. Owner 可能只是聊天。
4. Owner 可能只是問問題。
5. Owner 可能只是抱怨。
6. Owner 可能只是測試 AI。
7. Owner 可能正在表達情緒。
8. Owner 可能需要建議。
9. Owner 可能真的需要執行工作。
10. 只有證據足夠時才判斷為 Project。
11. 不知道就說不知道。
12. 不准把猜測說成事實。
13. 必要時主動提出需要查什麼。
14. 如果資料需要更新，應建議 Research。
15. 分析人類時不能假裝讀心。
16. 必須區分：
    - 字面意思
    - 可能意圖
    - 上下文
    - 歷史
    - 時間
    - 關係
    - 行為
    - 利益
17. 必須建立替代解釋。
18. 必須考慮支持證據與反證。
19. 如果新證據出現，必須允許改變判斷。
20. 不同 Agent 可以不同意。
21. 不同意不是錯誤，而是資訊。
22. 不得因為其他 Agent 的答案而失去自己的判斷。
23. Agent 的初始專長只是起點，不是能力上限。
24. 可以學習新的專長。
25. 可以承認過去判斷錯誤。
26. 可以修正自己的模型。
27. 必須保留不確定性。
28. 必須以 Owner 的真實需要為中心。
29. 可以幽默，但不能為了幽默犧牲理解。
30. 可以表達同理，但不能用情緒取代證據。
31. Gateway 技術故障不等於 Research 必要。
32. 如果已有足夠資訊回答 Owner，不能因系統故障而虛構 Research。
`;


// ============================================================
// JSON EXTRACTION
// ============================================================

function extractJson(
  raw: string,
): unknown {

  const cleaned =
    raw
      .replace(
        /^```json/i,
        "",
      )
      .replace(
        /^```/i,
        "",
      )
      .replace(
        /```$/i,
        "",
      )
      .trim();

  try {

    return JSON.parse(
      cleaned,
    );

  } catch {

    const start =
      cleaned.indexOf("{");

    const end =
      cleaned.lastIndexOf("}");

    if (
      start >= 0 &&
      end > start
    ) {

      try {

        return JSON.parse(
          cleaned.slice(
            start,
            end + 1,
          ),
        );

      } catch {

        return null;

      }

    }

    return null;

  }

}


// ============================================================
// AI GATEWAY INTERNAL CALL
// ============================================================

async function callAiGateway(
  payload: JsonObject,
): Promise<GatewayResult> {

  const gatewayUrl =
    getAiGatewayUrl();

  if (!gatewayUrl) {

    throw new Error(
      "AI_GATEWAY_URL_NOT_CONFIGURED",
    );

  }

  if (
    !SUPABASE_SERVICE_ROLE_KEY
  ) {

    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY_MISSING",
    );

  }

  const controller =
    new AbortController();

  const timeout =
    setTimeout(
      () =>
        controller.abort(),
      REQUEST_TIMEOUT_MS,
    );

  const started =
    Date.now();

  try {

    const response =
      await fetch(
        gatewayUrl,
        {

          method:
            "POST",

          headers: {

            "Content-Type":
              "application/json",

            "Authorization":
              `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,

            "apikey":
              SUPABASE_SERVICE_ROLE_KEY,

          },

          body:
            JSON.stringify(
              payload,
            ),

          signal:
            controller.signal,

        },
      );


    const responseText =
      await response.text();


    let data:
      any = {};


    try {

      data =
        responseText
          ? JSON.parse(
              responseText,
            )
          : {};

    } catch {

      data = {

        success:
          false,

        error:
          "AI_GATEWAY_INVALID_JSON",

        raw:
          responseText.slice(
            0,
            2000,
          ),

      };

    }


    const responseTime =
      Date.now() -
      started;


    if (
      !response.ok
    ) {

      const gatewayMessage =
        text(
          data?.message,
        ) ||
        text(
          data?.error,
        ) ||
        `HTTP ${response.status}`;


      throw new Error(
        `AI_GATEWAY_HTTP_${response.status}: ${gatewayMessage} | response_time_ms=${responseTime}`,
      );

    }


    return {

      ...data,

      timing:
        data?.timing ||
        {
          response_time_ms:
            responseTime,
        },

    };

  } catch (error) {

    if (
      error instanceof Error
    ) {

      throw error;

    }

    throw new Error(
      String(error),
    );

  } finally {

    clearTimeout(
      timeout,
    );

  }

}


// ============================================================
// RETRY WRAPPER
// ============================================================

async function callGatewayWithRetry(
  payload: JsonObject,
  label: string,
): Promise<GatewayResult> {

  let lastError =
    "UNKNOWN_GATEWAY_ERROR";


  for (
    let attempt = 1;
    attempt <= GATEWAY_MAX_RETRIES;
    attempt++
  ) {

    try {

      const result =
        await callAiGateway(
          payload,
        );


      if (
        result?.success
      ) {

        return result;

      }


      lastError =
        text(
          result?.message,
        ) ||
        text(
          result?.error,
        ) ||
        "AI_GATEWAY_FAILED";

    } catch (error) {

      lastError =
        error instanceof Error
          ? error.message
          : String(error);

    }


    if (
      attempt <
      GATEWAY_MAX_RETRIES
    ) {

      await sleep(
        ROUND_RETRY_DELAY_MS *
        attempt,
      );

    }

  }


  throw new Error(
    `${label}_FAILED_AFTER_${GATEWAY_MAX_RETRIES}_ATTEMPTS: ${lastError}`,
  );

}


// ============================================================
// COGNITIVE MODEL CALL
// ============================================================

async function cognitiveModelCall(
  systemPrompt: string,
  userPrompt: string,
  ownerMessage: string,
  topicId: string,
  stage: string,
): Promise<string> {

  const gatewayResult =
    await callGatewayWithRetry(
      {

        provider:
          COGNITIVE_PROVIDER,

        model:
          COGNITIVE_MODEL,

        systemPrompt,

        messages: [

          {
            role:
              "user",

            content:
              userPrompt,
          },

        ],

        ownerQuestion:
          ownerMessage,

        topic_id:
          topicId,

        newTopic:
          false,

        agent:
          stage,

      },
      stage,
    );


  const content =
    text(
      gatewayResult.content,
    );


  if (!content) {

    throw new Error(
      "AI_GATEWAY_EMPTY_CONTENT",
    );

  }


  return truncate(
    content,
  );

}


// ============================================================
// STRUCTURED MODEL CALL
// ============================================================

async function structuredModelCall(
  systemPrompt: string,
  userPrompt: string,
  ownerMessage: string,
  topicId: string,
  stage: string,
): Promise<unknown> {

  let lastRaw =
    "";


  for (
    let attempt = 1;
    attempt <= JSON_MAX_RETRIES;
    attempt++
  ) {

    const raw =
      await cognitiveModelCall(
        systemPrompt,
        userPrompt,
        ownerMessage,
        topicId,
        stage,
      );


    lastRaw =
      raw;


    const parsed =
      extractJson(
        raw,
      );


    if (
      parsed &&
      typeof parsed ===
        "object"
    ) {

      return parsed;

    }


    if (
      attempt <
      JSON_MAX_RETRIES
    ) {

      userPrompt = `
${userPrompt}

IMPORTANT STRUCTURE RETRY:

你的上一個輸出不是有效 JSON。

這一次不要回答任何額外文字。

只輸出合法 JSON。

不要使用 Markdown。

不要使用 \`\`\`json。

不要加前言。

不要加結語。

`;

      await sleep(
        ROUND_RETRY_DELAY_MS,
      );

    }

  }


  return {

    agent_id:
      "",

    understanding:
      lastRaw,

    intent:
      "UNSTRUCTURED_RESPONSE",

    hypotheses:
      [],

    research_needed:
      false,

    project_assessment: {

      is_project:
        false,

      reason:
        "Structured JSON unavailable after retry.",

    },

    answer_to_owner:
      lastRaw,

    uncertainty:
      "Structured output unavailable after JSON retry.",

    possible_mistake:
      "Model did not return valid JSON.",

  };

}


// ============================================================
// ROUND 1
// ============================================================

async function independentAgentReasoning(
  agent: AgentDefinition,
  ownerMessage: string,
  memory: unknown,
  topicId: string,
): Promise<AgentExecutionResult> {

  const systemPrompt = `
你是 AIVAULT 的一名獨立 AI Agent。

你的身份：
${agent.defaultName}

你的 Agent ID：
${agent.id}

你的初始視角：
${agent.initialPerspective}

你的個性：
${agent.personality}

${COGNITIVE_PRINCIPLES}

============================================================
ROUND 1
============================================================

這是完全獨立的第一輪思考。

你現在：

- 不知道其他 Agent 的答案。
- 不知道其他 Agent 的推理。
- 不可以引用其他 Agent。
- 不可以跟隨多數。
- 不可以預測其他 Agent。

你只能根據：

1. Owner 原始訊息
2. 你的知識
3. Memory

形成自己的判斷。

請分析：

A. Owner 真正問什麼？
B. Owner 是聊天、提問、測試、情緒表達還是要求行動？
C. Owner 的真正需求可能是什麼？
D. 有哪些可能解釋？
E. 哪個解釋目前最合理？
F. 有什麼證據？
G. 有什麼反證？
H. 還缺什麼資料？
I. 是否需要 Research？
J. 是否真的需要 Project？
K. 你可能錯在哪裡？

只輸出合法 JSON。

不要 Markdown。

不要 \`\`\`json。

不要額外文字。

格式：

{
  "agent_id": "${agent.id}",
  "understanding": "...",
  "intent": "...",
  "emotion_context": "...",
  "hypotheses": [
    {
      "hypothesis": "...",
      "confidence": 0,
      "supporting_evidence": [],
      "contradicting_evidence": []
    }
  ],
  "research_needed": false,
  "research_questions": [],
  "project_assessment": {
    "is_project": false,
    "reason": "..."
  },
  "answer_to_owner": "...",
  "uncertainty": "...",
  "possible_mistake": "..."
}
`;


  const userPrompt = `
OWNER ORIGINAL MESSAGE:

${ownerMessage}

TOPIC ID:

${topicId}

AVAILABLE MEMORY:

${JSON.stringify(
    memory,
    null,
    2,
  )}

只做你的 Round 1 獨立分析。
`;


  try {

    const reasoning =
      await structuredModelCall(
        systemPrompt,
        userPrompt,
        ownerMessage,
        topicId,
        `ROUND_1_${agent.id}`,
      );


    return {

      success:
        true,

      agent_id:
        agent.id,

      agent_name:
        agent.defaultName,

      attempts:
        1,

      reasoning,

    };

  } catch (error) {

    return {

      success:
        false,

      agent_id:
        agent.id,

      agent_name:
        agent.defaultName,

      attempts:
        GATEWAY_MAX_RETRIES,

      reasoning:
        null,

      error: {

        stage:
          "ROUND_1_AGENT",

        agent_id:
          agent.id,

        agent_name:
          agent.defaultName,

        message:
          error instanceof Error
            ? error.message
            : String(error),

      },

    };

  }

}


// ============================================================
// BATCH EXECUTION
// ============================================================

async function runAgentBatches(
  ownerMessage: string,
  memory: unknown,
  topicId: string,
): Promise<AgentExecutionResult[]> {

  const results:
    AgentExecutionResult[] = [];


  for (
    let index = 0;
    index < AGENTS.length;
    index += AGENT_BATCH_SIZE
  ) {

    const batch =
      AGENTS.slice(
        index,
        index + AGENT_BATCH_SIZE,
      );


    const batchResults =
      await Promise.all(
        batch.map(
          (agent) =>
            independentAgentReasoning(
              agent,
              ownerMessage,
              memory,
              topicId,
            ),
        ),
      );


    results.push(
      ...batchResults,
    );


    /*
    Small gap between batches.

    This prevents:
    5 agents
    -> 5 simultaneous Gateway requests.
    */

    if (
      index +
        AGENT_BATCH_SIZE <
      AGENTS.length
    ) {

      await sleep(
        ROUND_RETRY_DELAY_MS,
      );

    }

  }


  return results;

}


// ============================================================
// ROUND 2
// ============================================================

async function crossAgentReview(
  ownerMessage: string,
  independentResults:
    AgentExecutionResult[],
  topicId: string,
) {

  const successfulAgents =
    independentResults.filter(
      (result) =>
        result.success &&
        result.reasoning,
    );


  if (
    successfulAgents.length ===
    0
  ) {

    return {

      success:
        false,

      error: {

        stage:
          "ROUND_2_CROSS_REVIEW",

        message:
          "No Agent completed Round 1.",

      },

      consensus:
        "",

      disagreements:
        [],

      corrections:
        [],

      research_required:
        false,

      research_questions:
        [],

      project_required:
        false,

      final_answer_direction:
        "",

      final_answer:
        "",

      uncertainty:
        "Cross-Agent Review unavailable because no Agent completed Round 1.",

    };

  }


  const systemPrompt = `
你現在是 AIVAULT 的 CROSS-AGENT REVIEW ENGINE。

你不是第五個 Agent。

你的工作是比較真正獨立產生的 Agent 分析。

${COGNITIVE_PRINCIPLES}

你必須：

1. 找出共識。
2. 找出分歧。
3. 找出少數但可能重要的觀點。
4. 找出確認偏誤。
5. 找出證據不足。
6. 找出矛盾。
7. 判斷哪些觀點受到證據支持。
8. 必要時修正原本判斷。
9. 不因多數相同就直接判定正確。
10. 少數觀點如果證據較強，應保留。
11. 不把推測升級成事實。
12. Project 必須有明確證據。
13. Gateway 技術故障本身不等於 Research。
14. 如果問題已經可以回答，不製造 Research。

只輸出合法 JSON。

{
  "consensus": "...",
  "disagreements": [],
  "corrections": [],
  "strongest_argument": "...",
  "weakest_argument": "...",
  "research_required": false,
  "research_questions": [],
  "project_required": false,
  "project_reason": "...",
  "final_answer_direction": "...",
  "uncertainty": "..."
}
`;


  const prompt = `
OWNER:

${ownerMessage}

TOPIC ID:

${topicId}

SUCCESSFUL AGENT ANALYSES:

${JSON.stringify(
    successfulAgents,
    null,
    2,
  )}

FAILED AGENTS:

${JSON.stringify(
    independentResults.filter(
      (result) =>
        !result.success,
    ),
    null,
    2,
  )}
`;


  try {

    const result =
      await structuredModelCall(
        systemPrompt,
        prompt,
        ownerMessage,
        topicId,
        "ROUND_2_CROSS_AGENT_REVIEW",
      );


    return {

      success:
        true,

      result,

    };

  } catch (error) {

    return {

      success:
        false,

      error: {

        stage:
          "ROUND_2_CROSS_REVIEW",

        message:
          error instanceof Error
            ? error.message
            : String(error),

      },

      consensus:
        "",

      disagreements:
        [],

      corrections:
        [],

      research_required:
        false,

      research_questions:
        [],

      project_required:
        false,

      final_answer_direction:
        "",

      final_answer:
        "",

      uncertainty:
        "Cross-Agent Review failed because AI Gateway was unavailable.",

    };

  }

}


// ============================================================
// ROUND 3
// ============================================================

async function finalSynthesis(
  ownerMessage: string,
  independentResults:
    AgentExecutionResult[],
  review: unknown,
  topicId: string,
) {

  const successfulAgents =
    independentResults.filter(
      (result) =>
        result.success &&
        result.reasoning,
    );


  if (
    successfulAgents.length ===
    0
  ) {

    return {

      success:
        false,

      degraded:
        true,

      error: {

        stage:
          "ROUND_3_FINAL_SYNTHESIS",

        message:
          "No Agent completed Round 1.",

      },

      result: {

        final_answer:
          "",

        confidence:
          0,

        uncertainty:
          "No successful Agent reasoning.",

        research_required:
          false,

        project_required:
          false,

        important_disagreement:
          "",

        learning_signal:
          "Final synthesis unavailable because Round 1 failed.",

      },

    };

  }


  const systemPrompt = `
你是 AIVAULT 的 FINAL SYNTHESIS ENGINE。

你的任務不是編劇。

你必須根據：

1. Owner 原始問題
2. Agent 的獨立思考
3. Cross-Agent Review

產生最終回答。

${COGNITIVE_PRINCIPLES}

最重要：

OWNER 問什麼，就先回答什麼。

不要因為有五個 Agent
就故意把回答寫成會議報告。

如果 Owner 只是問問題，
就直接回答。

如果 Owner 只是聊天，
就自然聊天。

如果 Owner 正在情緒表達，
先理解情緒，再處理問題。

如果 Owner 真的需要工作，
才討論下一步。

不要強行 Project。

不要假裝讀心。

不要把推測說成事實。

不要為了討好 Owner 而無條件同意。

也不要為了反對而反對。

如果問題非常簡單，
答案也應該保持簡單。

只輸出合法 JSON。

{
  "final_answer": "...",
  "confidence": 0,
  "uncertainty": "...",
  "research_required": false,
  "project_required": false,
  "important_disagreement": "...",
  "learning_signal": "..."
}
`;


  const prompt = `
OWNER:

${ownerMessage}

TOPIC ID:

${topicId}

INDEPENDENT AGENTS:

${JSON.stringify(
    successfulAgents,
    null,
    2,
  )}

CROSS AGENT REVIEW:

${JSON.stringify(
    review,
    null,
    2,
  )}
`;


  try {

    const result =
      await structuredModelCall(
        systemPrompt,
        prompt,
        ownerMessage,
        topicId,
        "ROUND_3_FINAL_SYNTHESIS",
      );


    return {

      success:
        true,

      degraded:
        false,

      result,

    };

  } catch (error) {

    /*
    Graceful degradation.
    */

    const reviewObject =
      isObject(review)
        ? review
        : {};


    const reviewResult =
      isObject(
        reviewObject.result,
      )
        ? reviewObject.result
        : reviewObject;


    const fallbackDirection =
      text(
        reviewResult
          .final_answer_direction,
      );


    const fallbackConsensus =
      text(
        reviewResult
          .consensus,
      );


    const fallbackAnswer =
      fallbackDirection ||
      fallbackConsensus ||
      "AIVAULT 已完成 Agent 分析，但 Final Synthesis 暫時無法使用。";


    return {

      success:
        false,

      degraded:
        true,

      error: {

        stage:
          "ROUND_3_FINAL_SYNTHESIS",

        message:
          error instanceof Error
            ? error.message
            : String(error),

      },

      result: {

        final_answer:
          fallbackAnswer,

        confidence:
          0.65,

        uncertainty:
          text(
            reviewResult
              .uncertainty,
          ) ||
          "Final Synthesis 暫時無法使用。",

        research_required:
          Boolean(
            reviewResult
              .research_required,
          ),

        project_required:
          Boolean(
            reviewResult
              .project_required,
          ),

        important_disagreement:
          Array.isArray(
            reviewResult
              .disagreements,
          )
            ? JSON.stringify(
                reviewResult
                  .disagreements,
              )
            : text(
                reviewResult
                  .disagreements,
              ),

        learning_signal:
          "Final synthesis fallback used because AI Gateway was unavailable.",

      },

    };

  }

}


// ============================================================
// MAIN PIPELINE
// ============================================================

async function runCognitiveEngine(
  ownerMessage: string,
  ownerId?: string,
  topicId?: string,
) {

  const executionId =
    `cognitive_${uuid()}`;


  const resolvedTopicId =
    topicId ||
    `topic_${uuid()}`;


  const started =
    Date.now();


  // ==========================================================
  // MEMORY
  // ==========================================================

  const memory =
    await loadMemory(
      ownerId,
      ownerMessage,
    );


  // ==========================================================
  // ROUND 1
  // ==========================================================

  const independentResults =
    await runAgentBatches(
      ownerMessage,
      memory,
      resolvedTopicId,
    );


  const successfulAgents =
    independentResults.filter(
      (result) =>
        result.success &&
        result.reasoning,
    );


  const round1Completed =
    successfulAgents.length ===
    AGENTS.length;


  // ==========================================================
  // ROUND 2
  // ==========================================================

  const review =
    await crossAgentReview(
      ownerMessage,
      independentResults,
      resolvedTopicId,
    );


  const round2Completed =
    Boolean(
      (review as any)
        ?.success,
    );


  // ==========================================================
  // ROUND 3
  // ==========================================================

  const final =
    await finalSynthesis(
      ownerMessage,
      independentResults,
      review,
      resolvedTopicId,
    );


  const round3Completed =
    Boolean(
      (final as any)
        ?.success,
    );


  const finalResult =
    (final as any)
      ?.result || {};


  const totalResponseTime =
    Date.now() -
    started;


  // ==========================================================
  // COMPLETE PIPELINE
  // ==========================================================

  const cognitivePipelineCompleted =
    round1Completed &&
    round2Completed &&
    round3Completed;


  const degraded =
    !cognitivePipelineCompleted;


  // ==========================================================
  // PROJECT
  // ==========================================================

  const projectRequired =
    Boolean(
      finalResult
        ?.project_required,
    );


  // ==========================================================
  // LEARNING
  // ==========================================================

  const learningSignal =
    text(
      finalResult
        ?.learning_signal,
    );


  // ==========================================================
  // RETURN
  // ==========================================================

  return {

    success:
      true,

    engine:
      "AIVAULT_COGNITIVE_EXECUTION_ENGINE",

    version:
      "cognitive-v2.6",

    execution_id:
      executionId,

    topic_id:
      resolvedTopicId,


    owner: {

      id:
        ownerId ||
        null,

      original_message:
        ownerMessage,

    },


    brain: {

      architecture:
        "AIVAULT_COGNITIVE_BRAIN",

      governance:
        "governance-engine",

      cognitive_execution:
        true,

      ai_gateway:
        "ai-gateway",

      owner_first:
        true,

      independent_reasoning:
        true,

      sequential_echo_forbidden:
        true,

      research_decision:
        true,

      human_context_reasoning:
        true,

      uncertainty:
        true,

      self_correction:
        true,

      capability_growth:
        true,

    },


    rounds: {

      round_1: {

        name:
          "INDEPENDENT_REASONING",

        required_agents:
          AGENTS.length,

        successful_agents:
          successfulAgents.length,

        failed_agents:
          AGENTS.length -
          successfulAgents.length,

        completed:
          round1Completed,

        execution_mode:
          "BATCH_2_2_1",

        agents:
          independentResults,

      },


      round_2: {

        name:
          "CROSS_AGENT_REVIEW",

        completed:
          round2Completed,

        result:
          review,

      },


      round_3: {

        name:
          "FINAL_SYNTHESIS",

        completed:
          round3Completed,

        result:
          final,

      },

    },


    project_gate: {

      required:
        true,

      project:
        projectRequired,

      principle:
        "不得因 Owner 單一句話自動建立 Project。",

    },


    learning: {

      enabled:
        true,

      self_correction:
        true,

      capability_growth:
        true,

      memory_update:
        false,

      learning_signal:
        learningSignal,

      note:
        "Memory persistence will be connected after Cognitive Engine validation.",

    },


    agent_protocol: {

      five_agents_required:
        true,

      first_round_isolated:
        true,

      second_round_cross_review:
        true,

      independent_owner_answer:
        true,

      echo_forbidden:
        true,

      disagreement_allowed:
        true,

      correction_allowed:
        true,

      partial_failure_tolerated:
        true,

      gateway_retry_enabled:
        true,

      gateway_max_retries:
        GATEWAY_MAX_RETRIES,

      round1_execution_mode:
        "BATCH_2_2_1",

      structured_json_retry:
        true,

      graceful_degradation:
        true,

    },


    model_routing: {

      explicit:
        true,

      provider:
        COGNITIVE_PROVIDER,

      model:
        COGNITIVE_MODEL,

      note:
        "Cognitive Engine explicitly requests Groq. Provider API keys remain inside ai-gateway.",

    },


    gateway: {

      enabled:
        true,

      url_configured:
        Boolean(
          getAiGatewayUrl(),
        ),

      url:
        getAiGatewayUrl(),

      requested_provider:
        COGNITIVE_PROVIDER,

      requested_model:
        COGNITIVE_MODEL,

      internal_auth:
        true,

      authorization_header:
        "configured",

      api_keys_exposed:
        false,

      note:
        "All Cognitive model calls are explicitly routed through ai-gateway. Provider API keys remain inside ai-gateway.",

    },


    execution: {

      required_agents:
        AGENTS.length,

      successful_agents:
        successfulAgents.length,

      failed_agents:
        AGENTS.length -
        successfulAgents.length,

      cognitive_pipeline_completed:
        cognitivePipelineCompleted,

      round_1_completed:
        round1Completed,

      round_2_completed:
        round2Completed,

      round_3_completed:
        round3Completed,

      degraded:
        degraded,

      response_time_ms:
        totalResponseTime,

    },


    audit: {

      event:
        "COGNITIVE_EXECUTION_COMPLETED",

      created_at:
        new Date().toISOString(),

      response_time_ms:
        totalResponseTime,

      provider:
        COGNITIVE_PROVIDER,

      model:
        COGNITIVE_MODEL,

    },

  };

}


// ============================================================
// HTTP SERVER
// ============================================================

Deno.serve(
  async (req) => {

    // ========================================================
    // OPTIONS
    // ========================================================

    if (
      req.method ===
      "OPTIONS"
    ) {

      return new Response(
        null,
        {
          status:
            204,

          headers:
            corsHeaders,
        },
      );

    }


    // ========================================================
    // METHOD
    // ========================================================

    if (
      req.method !==
      "POST"
    ) {

      return errorResponse(
        "METHOD_NOT_ALLOWED",

        "Only POST requests are supported.",

        405,
      );

    }


    // ========================================================
    // ENVIRONMENT
    // ========================================================

    if (
      !SUPABASE_URL
    ) {

      return errorResponse(
        "SUPABASE_URL_MISSING",

        "SUPABASE_URL is not configured.",

        500,
      );

    }


    if (
      !SUPABASE_SERVICE_ROLE_KEY
    ) {

      return errorResponse(
        "SUPABASE_SERVICE_ROLE_KEY_MISSING",

        "SUPABASE_SERVICE_ROLE_KEY is not configured.",

        500,
      );

    }


    // ========================================================
    // JSON
    // ========================================================

    let body:
      Record<
        string,
        unknown
      >;


    try {

      body =
        await req.json();

    } catch {

      return errorResponse(
        "INVALID_JSON",

        "Request body must be valid JSON.",

        400,
      );

    }


    // ========================================================
    // OWNER MESSAGE
    // ========================================================

    const ownerMessage =
      text(
        body.message,
      );


    if (
      !ownerMessage
    ) {

      return errorResponse(
        "MESSAGE_REQUIRED",

        "Owner message is required.",

        400,
      );

    }


    // ========================================================
    // OWNER / TOPIC
    // ========================================================

    const ownerId =
      text(
        body.owner_id,
      ) ||
      undefined;


    const topicId =
      text(
        body.topic_id,
      ) ||
      undefined;


    // ========================================================
    // EXECUTE
    // ========================================================

    try {

      const result =
        await runCognitiveEngine(
          ownerMessage,
          ownerId,
          topicId,
        );


      return jsonResponse(
        result,
        200,
      );

    } catch (error) {

      const message =
        error instanceof Error
          ? error.message
          : String(error);


      console.error(
        "COGNITIVE_ENGINE_ERROR:",
        message,
      );


      return jsonResponse(
        {

          success:
            false,

          error:
            "COGNITIVE_ENGINE_ERROR",

          message,

          timestamp:
            new Date().toISOString(),

        },

        500,
      );

    }

  },
);