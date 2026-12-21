import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { once } from "node:events";

const root = process.cwd();
let server;
let origin;

test.setTimeout(60_000);

function makeWav(seconds = 20.5, sampleRate = 16_000) {
  const count = Math.floor(seconds * sampleRate);
  const dataBytes = count * 2;
  const out = Buffer.alloc(44 + dataBytes);
  out.write("RIFF", 0); out.writeUInt32LE(36 + dataBytes, 4);
  out.write("WAVE", 8); out.write("fmt ", 12); out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sampleRate, 24); out.writeUInt32LE(sampleRate * 2, 28);
  out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write("data", 36); out.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < count; i++) {
    out.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 220 * i / sampleRate) * 9000), 44 + i * 2);
  }
  return out;
}

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
      if (pathname === "/__dh67_test__") {
        res.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
        res.end("<!doctype html><html><body><input id='audioFile' type='file' accept='audio/*'></body></html>");
        return;
      }
      const relative = normalize(pathname).replace(/^([/\\]|\\.\\.(?:[/\\]|$))+/g, "");
      const path = join(root, relative || "index.html");
      const body = await readFile(path);
      const extension = extname(path);
      const type = extension === ".html" ? "text/html" :
        extension === ".mjs" ? "text/javascript" :
        "application/octet-stream";
      res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
      res.end(body);
    } catch {
      res.writeHead(404); res.end("Not found");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

test("DH-67 decodes a local long WAV in Chromium and runs sequential overlap inference without upload", async ({ page }) => {
  const requests = [];
  page.on("request", request => requests.push(request.url()));
  await page.goto(origin + "/__dh67_test__");
  await page.locator("#audioFile").setInputFiles({
    name: "dh67-synthetic-20s.wav",
    mimeType: "audio/wav",
    buffer: makeWav()
  });

  const result = await page.evaluate(async () => {
    const { inferDH67LongAudioFile } = await import(
      "/digital-human/native-phoneme/dh67-long-audio-inference.mjs"
    );
    const file = document.querySelector("#audioFile").files[0];
    const progress = [];
    const inferChunk = async (_model, wav) => {
      const bytes = await wav.arrayBuffer();
      const view = new DataView(bytes);
      const sampleRate = view.getUint32(24, true);
      const sampleCount = (bytes.byteLength - 44) / 2;
      const durationMs = sampleCount / sampleRate * 1000;
      const frameCount = Math.max(1, Math.floor((durationMs - 5) / 10) + 1);
      return {
        schema: "aivault.dh52.audio-file-inference.v1",
        sourceAudioSha256: "c".repeat(64),
        durationMs,
        frameCount,
        frames: Array.from({ length: frameCount }, (_, index) => ({
          index,
          timestampMs: 5 + index * 10,
          confidence: 0.94,
          status: "predicted",
          phone: "a",
          tone: 1,
          candidate: { phone: "a", tone: 1 }
        })),
        unresolvedFrames: 0
      };
    };
    const output = await inferDH67LongAudioFile(
      { fixtureModel: true },
      file,
      { inferChunk, onProgress: event => progress.push(event) }
    );
    return {
      schema: output.schema,
      durationMs: output.durationMs,
      chunkCount: output.summary.chunkCount,
      totalFrames: output.summary.totalFrameCount,
      mergedCandidateSegments: output.summary.mergedCandidateSegments,
      mergedAcrossChunks: output.summary.mergedAcrossChunks,
      candidatePhone: output.segments[0]?.candidatePhone,
      candidateOnly: output.summary.candidateOnly,
      automaticAlignment: output.automaticAlignment,
      uploaded: output.uploaded,
      persisted: output.persisted,
      sourceHash: output.sourceAudioSha256,
      progressComplete: progress.at(-1)?.phase === "complete"
    };
  });

  expect(result.schema).toBe("aivault.dh67.long-audio-inference.v1");
  expect(result.durationMs).toBeGreaterThan(20_000);
  expect(result.chunkCount).toBe(2);
  expect(result.totalFrames).toBeGreaterThan(1_000);
  expect(result.mergedCandidateSegments).toBe(1);
  expect(result.mergedAcrossChunks).toBe(1);
  expect(result.candidatePhone).toBe("a");
  expect(result.candidateOnly).toBe(true);
  expect(result.automaticAlignment).toBe(false);
  expect(result.uploaded).toBe(false);
  expect(result.persisted).toBe(false);
  expect(result.sourceHash).toMatch(/^[a-f0-9]{64}$/);
  expect(result.progressComplete).toBe(true);
  expect(requests.every(url => url.startsWith(origin))).toBe(true);
});
