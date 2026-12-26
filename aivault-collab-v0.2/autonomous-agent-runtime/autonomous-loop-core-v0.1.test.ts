import { AutonomousLoopCore, type LoopAction, type LoopObservation, type LoopTask } from "./autonomous-loop-core-v0.1.ts";
function assert(v: unknown, message: string) { if (!v) throw new Error(message); }
const baseTask = (): LoopTask => ({ taskId: "task-1", agentId: "technical-dark-star", ownerId: "owner-test", goal: "Complete a bounded test task", status: "READY", step: 0, attempts: 0, checkpoint: {} });
async function fixture(options: { allowWrites?: boolean; allowedTools?: string[]; attempts?: number; verify?: boolean; failCount?: number } = {}) {
  const saved: LoopTask[] = [], audit: string[] = [];
  let calls = 0, plans = 0;
  const action: LoopAction = { type: "tool", tool: "memory.read", input: { key: "safe" } };
  const core = new AutonomousLoopCore(baseTask(), {
    plan: async () => (++plans === 1 ? action : { type: "complete", summary: "Verified done" }),
    verify: async (_task, _action, observation) => options.verify !== false && observation.ok
  }, [
    { name: "memory.read", sideEffect: "read", run: async () => {
      calls++;
      if (calls <= (options.failCount ?? 0)) return { ok: false, error: "TEMPORARY" };
      return { ok: true, output: { value: "persisted" } };
    }},
    { name: "memory.write", sideEffect: "write", run: async () => ({ ok: true }) }
  ], {
    save: async task => { saved.push(structuredClone(task)); },
    appendAudit: async event => { audit.push(event.event); }
  }, { maxSteps: 4, maxAttemptsPerStep: options.attempts ?? 2, allowedTools: options.allowedTools ?? ["memory.read"], allowWrites: options.allowWrites });
  return { core, saved, audit, calls: () => calls };
}
Deno.test("runs tool, verifies result, persists checkpoint, then completes", async () => {
  const x = await fixture();
  const first = await x.core.runSlice();
  assert(first.status === "WAITING" && first.checkpoint.verified === true, "checkpoint should be verified");
  assert(x.saved.length > 0 && x.audit.includes("checkpoint_saved"), "durable interfaces should be called");
  const done = await x.core.runSlice();
  assert(done.status === "COMPLETED" && done.result === "Verified done", "task should complete");
});
Deno.test("retries transient tool failure within configured bound", async () => {
  const x = await fixture({ failCount: 1, attempts: 2 });
  const result = await x.core.runSlice();
  assert(result.status === "WAITING" && x.calls() === 2, "one retry should succeed");
});
Deno.test("denies tool outside allowlist", async () => {
  const x = await fixture({ allowedTools: [] });
  const result = await x.core.runSlice();
  assert(result.status === "FAILED" && result.error === "TOOL_NOT_ALLOWED" && x.calls() === 0, "tool must not run");
});
Deno.test("denies write tool unless explicitly enabled", async () => {
  const x = await fixture();
  // Build a second core whose planner requests a write capability.
  const task = baseTask();
  const write = new AutonomousLoopCore(task, { plan: async () => ({ type: "tool", tool: "memory.write", input: {} }), verify: async () => true },
    [{ name: "memory.write", sideEffect: "write", run: async () => ({ ok: true }) }],
    { save: async () => {}, appendAudit: async () => {} }, { maxSteps: 2, maxAttemptsPerStep: 1, allowedTools: ["memory.write"] });
  write.authorize;
  const result = await write.runSlice();
  assert(result.status === "FAILED" && result.error === "TOOL_NOT_ALLOWED", "write must be denied");
  assert(x.calls() === 0, "unrelated read fixture remains unused");
});
Deno.test("does not advance after unverified result", async () => {
  const x = await fixture({ verify: false });
  const result = await x.core.runSlice();
  assert(result.status === "WAITING" && result.checkpoint.verified === false, "unverified output must not be accepted");
});
Deno.test("step limit is enforced", async () => {
  const x = await fixture();
  await x.core.runSlice(); await x.core.runSlice();
  const limited = new AutonomousLoopCore({ ...baseTask(), step: 1 }, { plan: async () => ({ type: "tool", tool: "memory.read", input: {} }), verify: async () => true },
    [{ name: "memory.read", sideEffect: "read", run: async () => ({ ok: true }) }],
    { save: async () => {}, appendAudit: async () => {} }, { maxSteps: 1, maxAttemptsPerStep: 1, allowedTools: ["memory.read"] });
  const result = await limited.runSlice();
  assert(result.status === "FAILED" && result.error === "STEP_LIMIT_REACHED", "limit must fail closed");
});
