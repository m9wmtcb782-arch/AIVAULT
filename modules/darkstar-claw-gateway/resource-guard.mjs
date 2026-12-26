// Host resource guard. Uses node:os only. Never reports hostname, username, or paths.
import os from "node:os";

export const DEFAULT_RESOURCE_POLICY = Object.freeze({
  minFreeMemRatio: 0.25,
  maxSwapMb: 500,
  maxLoadRatio: 0.85,
  pauseLoadRatio: 1.25,
  maxThreads: 2,
});

function finite(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function readHostSnapshot() {
  const cpus = os.cpus();
  return {
    totalMem: os.totalmem(),
    freeMem: os.freemem(),
    load1m: os.loadavg()[0],
    cpuCount: Array.isArray(cpus) && cpus.length ? cpus.length : 1,
    swapUsedMb: null,
  };
}

export function evaluateHostHealth(snapshot = readHostSnapshot(), policy = DEFAULT_RESOURCE_POLICY) {
  const rules = { ...DEFAULT_RESOURCE_POLICY, ...(policy || {}) };
  const totalMem = finite(snapshot?.totalMem, 0);
  const freeMem = finite(snapshot?.freeMem, 0);
  const cpuCount = Math.max(1, Math.floor(finite(snapshot?.cpuCount, 1)));
  const load1m = finite(snapshot?.load1m, 0);
  const freeRatio = totalMem > 0 ? freeMem / totalMem : 0;
  const loadRatio = load1m / cpuCount;
  const swapRaw = snapshot?.swapUsedMb;
  const swapUsedMb = swapRaw == null || swapRaw === "" ? null : finite(swapRaw, null);

  const reasons = [];
  let action = "ALLOW";

  if (freeRatio < rules.minFreeMemRatio) {
    reasons.push("LOW_MEMORY");
    action = "PAUSE";
  }
  if (swapUsedMb != null && swapUsedMb > rules.maxSwapMb) {
    reasons.push("HIGH_SWAP");
    action = "PAUSE";
  }
  if (load1m >= cpuCount * rules.pauseLoadRatio) {
    reasons.push("HIGH_CPU_LOAD");
    action = "PAUSE";
  } else if (load1m >= cpuCount * rules.maxLoadRatio) {
    reasons.push("HIGH_CPU_LOAD");
    if (action !== "PAUSE") action = "THROTTLE";
  }

  const allowThreads = Math.min(rules.maxThreads, Math.max(1, cpuCount));
  const recommended_threads = action === "PAUSE" ? 0 : action === "THROTTLE" ? 1 : allowThreads;

  return {
    safe_to_run: action !== "PAUSE",
    action,
    reasons,
    recommended_threads,
    metrics: {
      free_mem_pct: Math.round(freeRatio * 1000) / 10,
      load_1m: load1m,
      load_ratio: Math.round(loadRatio * 1000) / 1000,
      cpu_count: cpuCount,
      swap_used_mb: swapUsedMb,
    },
  };
}

export function summarizeHostHealth(health) {
  const metrics = health?.metrics || {};
  return {
    action: health?.action ?? "ALLOW",
    safe_to_run: health?.safe_to_run === true,
    recommended_threads: Number(health?.recommended_threads) || 0,
    reasons: Array.isArray(health?.reasons) ? health.reasons.slice() : [],
    metrics: {
      free_mem_pct: metrics.free_mem_pct ?? null,
      load_ratio: metrics.load_ratio ?? null,
      swap_used_mb: metrics.swap_used_mb ?? null,
    },
  };
}

export function createResourceGuard({ getSnapshot, policy } = {}) {
  const read = typeof getSnapshot === "function" ? getSnapshot : readHostSnapshot;
  const rules = { ...DEFAULT_RESOURCE_POLICY, ...(policy || {}) };
  return {
    evaluate() {
      return evaluateHostHealth(read(), rules);
    },
  };
}
