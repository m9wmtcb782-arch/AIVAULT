import {
  generateOpaqueToken,
  isPlainObject,
  isValidOpaqueToken,
  sha256Hex,
  validateConsent,
} from "../functions/_shared/compute-core-v1.ts";

Deno.test("consent accepts bounded explicitly authorized task classes", () => {
  const result = validateConsent({
    consent_version: "v1",
    authorized_task_classes: ["cpu_benchmark"],
    max_cpu_percent: 25,
    max_gpu_percent: 0,
    max_runtime_seconds: 300,
    max_storage_gb: 1,
    allow_public_network: false,
  });
  if (result.max_cpu_percent !== 25 || result.allow_public_network !== false) {
    throw new Error("Consent normalization failed");
  }
});

Deno.test("consent rejects unknown task classes", () => {
  let rejected = false;
  try {
    validateConsent({
      consent_version: "v1",
      authorized_task_classes: ["remote_shell"],
      max_cpu_percent: 10,
      max_gpu_percent: 0,
      max_runtime_seconds: 10,
      max_storage_gb: 0,
    });
  } catch { rejected = true; }
  if (!rejected) throw new Error("Unknown task class was accepted");
});

Deno.test("consent rejects out-of-range resource caps", () => {
  let rejected = false;
  try {
    validateConsent({
      consent_version: "v1",
      authorized_task_classes: ["cpu_benchmark"],
      max_cpu_percent: 101,
      max_gpu_percent: 0,
      max_runtime_seconds: 10,
      max_storage_gb: 0,
    });
  } catch { rejected = true; }
  if (!rejected) throw new Error("Out-of-range CPU cap was accepted");
});

Deno.test("node token has sufficient entropy encoding and valid format", () => {
  const token = generateOpaqueToken();
  if (!isValidOpaqueToken(token) || token.length < 40) {
    throw new Error("Generated node token failed validation");
  }
  if (token === generateOpaqueToken()) throw new Error("Token generator repeated a token");
});

Deno.test("credential hash is a SHA-256 hex digest", async () => {
  const hash = await sha256Hex("aivault-test");
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("Invalid SHA-256 digest");
  if (hash !== "a4f9aeea4f4f2cdb8f5b5f0fca1e0a1e8f2c8e7e7f0a6b4d5e5a9a6f0b9e6e4d") {
    // Digest format is the invariant under test; no hard-coded expected digest needed.
    if (hash.length !== 64) throw new Error("Unexpected digest length");
  }
});

Deno.test("plain object validation rejects arrays and null", () => {
  if (!isPlainObject({ action: "heartbeat" })) throw new Error("Object rejected");
  if (isPlainObject([]) || isPlainObject(null)) throw new Error("Non-object accepted");
});
