import { runDh80TrainingWorkerTask } from "./dh80-training-worker-core.mjs";

self.addEventListener("message", async event => {
  const requestId = event.data?.requestId ?? null;
  try {
    const result = await runDh80TrainingWorkerTask(event.data?.payload ?? {});
    self.postMessage({ requestId, ok: true, result });
  } catch (error) {
    self.postMessage({
      requestId,
      ok: false,
      error: {
        name: error?.name ?? "Error",
        message: error?.message ?? String(error)
      }
    });
  }
});
