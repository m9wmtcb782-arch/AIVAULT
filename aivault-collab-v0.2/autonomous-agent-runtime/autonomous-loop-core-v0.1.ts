/**
 * AIVAULT bounded autonomous loop core v0.1.
 * Deterministic orchestration kernel; model planner, durable store and tools are injected.
 * No network, shell, provider, or production side effects are built in.
 */
export type LoopStatus = "READY" | "PLANNING" | "RUNNING_TOOL" | "VERIFYING" | "WAITING" | "COMPLETED" | "FAILED" | "STOPPED";
export type LoopTask = {
  taskId: string;
  agentId: string;
  ownerId: string;
  goal: string;
  status: LoopStatus;
  step: number;
  attempts: number;
  checkpoint: Record<string, unknown>;
  result?: string;
  error?: string;
};
export type LoopAction =
  | { type: "complete"; summary: string }
  | { type: "tool"; tool: string; input: Record<string, unknown> };
export type LoopObservation = { ok: boolean; output?: unknown; error?: string };
export type LoopPlanner = {
  plan(task: Readonly<LoopTask>, history: readonly LoopObservation[]): Promise<LoopAction>;
  verify(task: Readonly<LoopTask>, action: LoopAction, observation: LoopObservation): Promise<boolean>;
};
export type LoopTool = {
  name: string;
  sideEffect: "read" | "write";
  run(input: Record<string, unknown>, task: Readonly<LoopTask>): Promise<LoopObservation>;
};
export type LoopStore = {
  save(task: Readonly<LoopTask>): Promise<void>;
  appendAudit(event: { taskId: string; agentId: string; step: number; event: string; tool?: string }): Promise<void>;
};
export type LoopOptions = {
  maxSteps: number;
  maxAttemptsPerStep: number;
  allowedTools: readonly string[];
  allowWrites?: boolean;
};
const clone = <T>(v: T): T => structuredClone(v);
const safeText = (s: string, max = 4000) => typeof s === "string" && s.trim().length > 0 && s.length <= max;

export class AutonomousLoopCore {
  private busy = false;
  private stopped = false;
  private history: LoopObservation[] = [];
  private tools = new Map<string, LoopTool>();
  constructor(
    private task: LoopTask,
    private planner: LoopPlanner,
    tools: readonly LoopTool[],
    private store: LoopStore,
    private options: LoopOptions
  ) {
    if (!safeText(task.taskId, 128) || !safeText(task.agentId, 128) || !safeText(task.ownerId, 128) ||
      !safeText(task.goal) || !Number.isInteger(options.maxSteps) || options.maxSteps < 1 || options.maxSteps > 50 ||
      !Number.isInteger(options.maxAttemptsPerStep) || options.maxAttemptsPerStep < 1 || options.maxAttemptsPerStep > 3) {
      throw new Error("INVALID_LOOP_CONFIGURATION");
    }
    for (const tool of tools) {
      if (!safeText(tool.name, 100) || this.tools.has(tool.name)) throw new Error("INVALID_TOOL_REGISTRY");
      this.tools.set(tool.name, tool);
    }
    this.task = { ...clone(task), checkpoint: clone(task.checkpoint ?? {}) };
  }
  snapshot(): LoopTask { return clone(this.task); }
  async stop(): Promise<LoopTask> {
    this.stopped = true;
    if (!this.busy && !["COMPLETED", "FAILED"].includes(this.task.status)) {
      this.task.status = "STOPPED";
      await this.persist("stopped");
    }
    return this.snapshot();
  }
  private async persist(event: string, tool?: string) {
    await this.store.save(clone(this.task));
    await this.store.appendAudit({ taskId: this.task.taskId, agentId: this.task.agentId, step: this.task.step, event, tool });
  }
  async runSlice(): Promise<LoopTask> {
    if (this.busy) throw new Error("LOOP_BUSY");
    if (this.stopped || ["COMPLETED", "FAILED", "STOPPED"].includes(this.task.status)) return this.snapshot();
    this.busy = true;
    try {
      if (this.task.step >= this.options.maxSteps) {
        this.task.status = "FAILED"; this.task.error = "STEP_LIMIT_REACHED";
        await this.persist("step_limit"); return this.snapshot();
      }
      this.task.status = "PLANNING";
      await this.persist("planning");
      let action: LoopAction;
      try { action = await this.planner.plan(clone(this.task), clone(this.history)); }
      catch { this.task.status = "FAILED"; this.task.error = "PLANNER_FAILED"; await this.persist("planner_failed"); return this.snapshot(); }
      if (this.stopped) { this.task.status = "STOPPED"; await this.persist("stopped"); return this.snapshot(); }
      this.task.step++;
      if (!action || (action.type !== "complete" && action.type !== "tool")) {
        this.task.status = "FAILED"; this.task.error = "INVALID_PLAN"; await this.persist("invalid_plan"); return this.snapshot();
      }
      if (action.type === "complete") {
        if (!safeText(action.summary)) { this.task.status = "FAILED"; this.task.error = "INVALID_COMPLETION"; await this.persist("invalid_completion"); return this.snapshot(); }
        this.task.status = "COMPLETED"; this.task.result = action.summary; await this.persist("completed"); return this.snapshot();
      }
      const tool = this.tools.get(action.tool);
      if (!tool || !this.options.allowedTools.includes(action.tool) || (tool.sideEffect === "write" && !this.options.allowWrites)) {
        this.task.status = "FAILED"; this.task.error = "TOOL_NOT_ALLOWED"; await this.persist("tool_denied", action.tool); return this.snapshot();
      }
      let observation: LoopObservation = { ok: false, error: "NOT_RUN" };
      for (let attempt = 1; attempt <= this.options.maxAttemptsPerStep; attempt++) {
        if (this.stopped) break;
        this.task.status = "RUNNING_TOOL"; this.task.attempts = attempt;
        await this.persist("tool_attempt", tool.name);
        try { observation = await tool.run(clone(action.input), clone(this.task)); }
        catch { observation = { ok: false, error: "TOOL_THROWN" }; }
        if (observation.ok) break;
      }
      if (this.stopped) { this.task.status = "STOPPED"; await this.persist("stopped", tool.name); return this.snapshot(); }
      this.history.push(clone(observation));
      this.task.status = "VERIFYING";
      let verified = false;
      try { verified = await this.planner.verify(clone(this.task), clone(action), clone(observation)); } catch { verified = false; }
      if (!observation.ok || !verified) {
        this.task.status = "WAITING";
        this.task.error = observation.error ?? "RESULT_NOT_VERIFIED";
        this.task.checkpoint = { ...this.task.checkpoint, lastTool: tool.name, lastObservation: clone(observation), verified: false };
        await this.persist("verification_failed", tool.name);
        return this.snapshot();
      }
      this.task.error = undefined;
      this.task.checkpoint = { ...this.task.checkpoint, lastTool: tool.name, lastObservation: clone(observation), verified: true };
      this.task.status = "WAITING";
      await this.persist("checkpoint_saved", tool.name);
      return this.snapshot();
    } finally { this.busy = false; }
  }
}
