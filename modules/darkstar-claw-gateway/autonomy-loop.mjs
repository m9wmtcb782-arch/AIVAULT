// Goal-driven autonomy loop: Plan -> Execute -> Verify -> Remember.
// Pure Node.js ESM. Never falls back to a paid model.
import { routeModel } from "./model-router.mjs";
import { searchMemory } from "./memory/memory-index.mjs";

function signature(step) {
  return JSON.stringify({ tool: step?.tool ?? null, args: step?.args ?? null });
}


export function parseActionPlan(output) {
  let value = output;
  if (value && typeof value === "object" && !Array.isArray(value) && typeof value.content === "string" && !Array.isArray(value.steps)) value = value.content;
  if (typeof value === "string") {
    let text = value.trim();
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) text = fenced[1].trim();
    try { value = JSON.parse(text); } catch { return { ok: false, code: "PLAN_INVALID", steps: [] }; }
  }
  const steps = Array.isArray(value) ? value : value?.steps;
  if (!Array.isArray(steps)) return { ok: false, code: "PLAN_INVALID", steps: [] };
  const normalized = [];
  for (const step of steps) {
    if (!step || typeof step !== "object" || typeof step.tool !== "string" || !step.tool) return { ok: false, code: "PLAN_INVALID", steps: [] };
    normalized.push({ ...step, tier: step.tier ?? inferTier(step.tool), args: step.args && typeof step.args === "object" ? step.args : {} });
  }
  return { ok: true, steps: normalized, summary: typeof value?.summary === "string" ? value.summary : "" };
}

function inferTier(tool) {
  const name = String(tool ?? "").toLowerCase();
  if (/delete|send|message|db_write|paid/.test(name)) return "high_risk";
  if (/write|append|save/.test(name)) return "local_write";
  return "safe_read";
}

function normalizeSteps(output) {
  if (!output) return [];
  if (Array.isArray(output)) return output;
  if (Array.isArray(output.steps)) return output.steps;
  if (typeof output === "string") {
    try { return normalizeSteps(JSON.parse(output)); } catch { return []; }
  }
  return [];
}

export class AutonomyLoop {
  constructor({ modelRouter = routeModel, providers = {}, telemetry = {}, toolRunner, memory, agentId = "darkstar", maxSteps = 8, repeatThreshold = 2, dataDir = null } = {}) {
    this.modelRouter = modelRouter;
    this.providers = providers;
    this.telemetry = telemetry;
    this.toolRunner = toolRunner;
    this.memory = memory;
    this.agentId = agentId;
    this.maxSteps = maxSteps;
    this.repeatThreshold = repeatThreshold;
    this.dataDir = dataDir;
  }

  #remember(text) {
    if (!this.memory) return;
    const prev = this.memory.readMemory(this.agentId) || "";
    this.memory.writeMemory(this.agentId, prev + (prev && !prev.endsWith("\n") ? "\n" : "") + text + "\n");
  }

  async run(goal, options = {}) {
    const maxSteps = options.maxSteps ?? this.maxSteps;
    const repeatThreshold = options.repeatThreshold ?? this.repeatThreshold;
    const memorySnippets = this.dataDir ? searchMemory(this.dataDir, goal, 3) : [];
    const planResult = await this.modelRouter({ goal, phase: "plan", memorySnippets }, this.providers, this.telemetry);
    if (!planResult?.ok) {
      if (planResult?.code === "QUOTA_EXHAUSTED") {
        const trace = planResult.trace ?? [];
        const unavailable = trace.length > 0 && trace.every((t) => ["DISABLED", "UNAVAILABLE", "OLLAMA_UNAVAILABLE", "OLLAMA_TIMEOUT", "OLLAMA_HTTP_ERROR", "NON_LOOPBACK_OLLAMA_BLOCKED", "LOCAL_RESOURCE_BACKOFF", "NO_VERIFIED_ONLINE_NODE"].includes(t.result));
        this.#remember("## 自主循環暫停\n- 目標：" + goal + "\n- 狀態：PAUSED_QUOTA\n- 付費備援：否");
        return { ok: false, status: "PAUSED_QUOTA", code: "QUOTA_EXHAUSTED", reason: unavailable ? "MODEL_UNAVAILABLE" : "QUOTA_EXHAUSTED", paid_fallback: false, trace, goal };
      }
      return { ok: false, status: "PLAN_FAILED", code: planResult?.code ?? "PLAN_FAILED", paid_fallback: false, trace: planResult?.trace ?? [], goal };
    }

    const parsedPlan = parseActionPlan(planResult.output);
    if (!parsedPlan.ok) {
      this.#remember("## 自主循環停止\n- 目標：" + goal + "\n- 狀態：PLAN_INVALID\n- 原因：模型沒有回傳可解析的 JSON 計畫");
      return { ok: false, status: "PLAN_INVALID", code: "PLAN_INVALID", goal, provider: planResult.provider };
    }
    const steps = parsedPlan.steps;
    const seen = new Map();
    const executed = [];
    let stepsRun = 0;

    for (const step of steps) {
      if (stepsRun >= maxSteps) {
        this.#remember("## 自主循環停止\n- 目標：" + goal + "\n- 狀態：STOPPED_MAX_STEPS\n- 已完成步驟：" + stepsRun);
        return { ok: false, status: "STOPPED_MAX_STEPS", stepsRun, executed, goal };
      }
      const sig = signature(step);
      const count = (seen.get(sig) ?? 0) + 1;
      seen.set(sig, count);
      if (count > repeatThreshold) {
        this.#remember("## 自主循環停止\n- 目標：" + goal + "\n- 狀態：STOPPED_LOOP_DETECTED\n- 重複動作：" + (step.tool ?? ""));
        return { ok: false, status: "STOPPED_LOOP_DETECTED", stepsRun, executed, goal, repeated: step.tool ?? null };
      }

      const result = await this.toolRunner.run({ agent: this.agentId, tool: step.tool, tier: step.tier, args: step.args ?? {}, approvalToken: step.approvalToken, approval: step.approval });
      stepsRun += 1;
      if (result.code === "APPROVAL_REQUIRED" || result.code === "HIGH_RISK_DENIED") {
        const checkpoint = { goal, pending: { tool: step.tool, tier: step.tier, args: step.args ?? {} }, status: "WAITING_APPROVAL" };
        this.#remember("## 自主循環等待核准\n- 目標：" + goal + "\n- 狀態：WAITING_APPROVAL\n- 待核准工具：" + (step.tool ?? "") + "\n- checkpoint: " + JSON.stringify(checkpoint));
        return { ok: false, status: "WAITING_APPROVAL", code: result.code, checkpoint, stepsRun, executed, goal };
      }
      const verified = result.ok === true && (typeof options.verify !== "function" || options.verify(step, result) === true);
      executed.push({ tool: step.tool, tier: step.tier, ok: result.ok, verified, code: result.code ?? null });
      if (!verified) {
        this.#remember("## 自主循環驗證失敗\n- 目標：" + goal + "\n- 工具：" + (step.tool ?? ""));
        return { ok: false, status: "VERIFY_FAILED", stepsRun, executed, goal };
      }
    }

    const summary = "## 自主循環完成\n- 目標：" + goal + "\n- 狀態：COMPLETED\n- 步驟數：" + stepsRun + "\n- 剩餘待辦：無";
    this.#remember(summary);
    return { ok: true, status: "COMPLETED", stepsRun, executed, goal, summary, provider: planResult.provider };
  }
}
