// sessions_spawn subagent dispatcher.
import { checkSubagentDelegation } from "./config.mjs";

export class SubagentOrchestrator {
  constructor({ config, maxDepth = 2, runner } = {}) {
    this.config = config ?? {};
    this.maxDepth = maxDepth;
    this.runner = runner;
  }

  #primaryId() {
    const list = this.config.agents?.list ?? [];
    const d = list.find((a) => a.default) ?? list.find((a) => a.id === "darkstar");
    return d?.id ?? "darkstar";
  }

  #canOrchestrate(agentId) {
    if (agentId === this.#primaryId() || agentId === "darkstar") return true;
    const agent = (this.config.agents?.list ?? []).find((a) => a.id === agentId);
    return agent?.orchestrator === true;
  }

  async sessionsSpawn({ parentAgentId = "darkstar", targetAgentId, task = "", depth = 0, chain = [] } = {}) {
    if (!this.#canOrchestrate(parentAgentId)) {
      return { ok: false, code: "SPAWN_NOT_PERMITTED", parentAgentId, targetAgentId };
    }
    const nextDepth = depth + 1;
    if (nextDepth > this.maxDepth) {
      return { ok: false, code: "MAX_DEPTH_EXCEEDED", depth: nextDepth, maxDepth: this.maxDepth };
    }
    const callChain = [...chain, parentAgentId];
    if (callChain.includes(targetAgentId)) {
      return { ok: false, code: "SUBAGENT_CYCLE_DETECTED", chain: [...callChain, targetAgentId] };
    }
    const gate = checkSubagentDelegation(this.config, parentAgentId, targetAgentId);
    if (!gate.allowed) {
      const code = gate.code === "SUBAGENT_NOT_ALLOWED" ? "SUBAGENT_NOT_ALLOWLISTED" : gate.code;
      return { ok: false, code, parentAgentId, targetAgentId };
    }
    let output = { accepted: true, task };
    if (typeof this.runner === "function") output = await this.runner({ parentAgentId, targetAgentId, task, depth: nextDepth });
    return {
      ok: true,
      code: "SUBAGENT_COMPLETED",
      parentAgentId,
      targetAgentId,
      depth: nextDepth,
      chain: [...callChain, targetAgentId],
      result: output,
    };
  }
}
