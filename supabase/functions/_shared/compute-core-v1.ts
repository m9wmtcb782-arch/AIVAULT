export const ALLOWED_TASK_CLASSES = new Set([
  "cpu_benchmark",
  "gpu_benchmark",
  "model_inference",
  "audio_inference",
  "video_inference",
]);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateConsent(input: Record<string, unknown>) {
  const version = input.consent_version;
  const taskClasses = input.authorized_task_classes;
  const cpu = input.max_cpu_percent;
  const gpu = input.max_gpu_percent;
  const runtime = input.max_runtime_seconds;
  const storage = input.max_storage_gb;

  if (typeof version !== "string" || version.trim().length < 1 || version.length > 64) {
    throw new Error("INVALID_CONSENT_VERSION");
  }
  if (!Array.isArray(taskClasses) || taskClasses.length < 1 || taskClasses.length > 5 ||
      !taskClasses.every((item) => typeof item === "string" && ALLOWED_TASK_CLASSES.has(item)) ||
      new Set(taskClasses).size !== taskClasses.length) {
    throw new Error("INVALID_TASK_CLASSES");
  }
  if (typeof cpu !== "number" || !Number.isFinite(cpu) || cpu < 0 || cpu > 100) {
    throw new Error("INVALID_CPU_LIMIT");
  }
  if (typeof gpu !== "number" || !Number.isFinite(gpu) || gpu < 0 || gpu > 100) {
    throw new Error("INVALID_GPU_LIMIT");
  }
  if (!Number.isInteger(runtime) || (runtime as number) < 0 || (runtime as number) > 86400) {
    throw new Error("INVALID_RUNTIME_LIMIT");
  }
  if (typeof storage !== "number" || !Number.isFinite(storage) || storage < 0 || storage > 1024) {
    throw new Error("INVALID_STORAGE_LIMIT");
  }

  return {
    consent_version: version.trim(),
    authorized_task_classes: taskClasses as string[],
    max_cpu_percent: cpu,
    max_gpu_percent: gpu,
    max_runtime_seconds: runtime as number,
    max_storage_gb: storage,
    allow_public_network: input.allow_public_network === true,
  };
}

export function generateOpaqueToken(byteLength = 32): string {
  if (!Number.isInteger(byteLength) || byteLength < 32 || byteLength > 64) {
    throw new Error("INVALID_TOKEN_LENGTH");
  }
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function isValidOpaqueToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{40,100}$/.test(value);
}
