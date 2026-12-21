import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { extname, join, normalize } from "node:path";
import { once } from "node:events";

const root = process.cwd();
const expectedAssetSha1 = "a73ecfec3d383ec27b9f50642e039bf1427f1c18";
let server;
let origin;

function gitBlobSha1(bytes) {
  const header = Buffer.from(`blob ${bytes.length}\0`);
  return createHash("sha1").update(header).update(bytes).digest("hex");
}

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
      const relative = normalize(pathname).replace(/^([/\\\\]|\\.\\.(?:[/\\\\]|$))+/g, "");
      const path = join(root, relative || "index.html");
      const body = await readFile(path);
      const extension = extname(path);
      const type = extension === ".html" ? "text/html" :
        extension === ".mjs" ? "text/javascript" :
        extension === ".json" ? "application/json" :
        extension === ".glb" ? "model/gltf-binary" :
        extension === ".js" ? "text/javascript" : "application/octet-stream";
      res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

test("DH-74 exports a test-only reviewed timeline into the real Dark Star GLB and plays it through Three.js", async ({ page }) => {
  const glbBytes = await readFile(join(root, "assets/dark-star/technical-dark-star-avatar.glb"));
  const actualAssetSha1 = gitBlobSha1(glbBytes);
  expect(actualAssetSha1).toBe(expectedAssetSha1);

  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**", async route => {
    try {
      const pathname = new URL(route.request().url()).pathname;
      const marker = "/three@0.180.0/";
      const index = pathname.indexOf(marker);
      if (index < 0) return route.fulfill({ status: 404, body: "Unknown Three.js path" });
      const relative = pathname.slice(index + marker.length);
      const path = join(root, "node_modules", "three", relative);
      const body = await readFile(path);
      await route.fulfill({
        status: 200,
        contentType: extname(path) === ".js" ? "text/javascript" : "application/octet-stream",
        body
      });
    } catch {
      await route.fulfill({ status: 404, body: "Three.js asset not found" });
    }
  });

  await page.goto(`${origin}/digital-human/native-phoneme/dh59-dark-star-audio-lipsync-lab.html`);
  const result = await page.evaluate(async ({ assetSha1 }) => {
    const { exportDH73Dh69GlbAnimation, validateDH73Export } =
      await import("/digital-human/native-phoneme/dh73-dh69-glb-animation-export.mjs");
    const manifest = await fetch("/digital-human/native-phoneme/dh57-dark-star-model-manifest.json").then(r => {
      if (!r.ok) throw new Error("model manifest fetch failed");
      return r.json();
    });
    const baseGlb = new Uint8Array(await fetch("/assets/dark-star/technical-dark-star-avatar.glb").then(r => {
      if (!r.ok) throw new Error("Dark Star GLB fetch failed");
      return r.arrayBuffer();
    }));
    const sourceAudioSha256 = "d".repeat(64);
    const face = manifest.nodes.find(node => node.nodeId === "H_DDS_HighRes");
    const teeth = manifest.nodes.find(node => node.nodeId === "h_TeethDown");
    if (!face || !teeth) throw new Error("expected Dark Star face/teeth manifest nodes missing");
    const frameValues = [0, 0.5, 1];
    const frames = frameValues.map((value, frameIndex) => ({
      frameIndex,
      timeMs: frameIndex * 500,
      nodes: [
        { nodeId: face.nodeId, weights: face.morphTargets.map((_, i) => i === 0 ? value : 0) },
        { nodeId: teeth.nodeId, weights: teeth.morphTargets.map((_, i) => i === 0 ? value * 0.5 : 0) }
      ]
    }));
    const dh69Result = {
      schema: "aivault.dh69.reviewed-viseme-morph-timeline.v1",
      status: "READY_FOR_DH59_SCENE_ADAPTER",
      morphTimelineReady: true,
      readyForDH59: true,
      playbackReady: false,
      uploaded: false,
      persisted: false,
      alignmentStatus: "human_reviewed_complete",
      sourceAudioSha256,
      durationMs: 1000,
      rightsEvidence: {
        sourceType: "explicit_consent",
        evidenceRef: "DH74_SYNTHETIC_TEST_FIXTURE_ONLY",
        rightsConfirmed: true,
        consentConfirmed: true
      },
      summary: {
        morphTimelineReady: true,
        allFramesMapped: true,
        partialTimeline: false,
        unmappedPhones: 0,
        unmappedFrames: 0
      },
      blockedReasons: [],
      mapping: {
        mappingSetId: "DH74_SYNTHETIC_TEST_FIXTURE_ONLY",
        mappingStatus: "APPROVED_ENTRIES_ONLY",
        assetGitBlobSha1: assetSha1
      },
      morphTimeline: {
        schemaVersion: "1.0.0",
        method: "DH57_CALLER_VERIFIED_GLTF_MORPH_BINDINGS",
        rendererApplied: false,
        glbParsed: false,
        sourceAudioSha256,
        durationMs: 1000,
        frameRate: 30,
        frameCount: frames.length,
        bindings: [
          { channel: "synthetic_face_test", nodeId: face.nodeId, targetIndex: 0, targetName: face.morphTargets[0].name },
          { channel: "synthetic_teeth_test", nodeId: teeth.nodeId, targetIndex: 0, targetName: teeth.morphTargets[0].name }
        ],
        frames
      }
    };
    const exported = exportDH73Dh69GlbAnimation({
      baseGlb,
      dh69Result,
      glbAssetGitBlobSha1: assetSha1,
      modelManifest: manifest
    });
    const audit = validateDH73Export(exported);
    const THREE = await import("https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js");
    const { GLTFLoader } = await import("https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/loaders/GLTFLoader.js");
    const { MeshoptDecoder } = await import("https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/libs/meshopt_decoder.module.js");
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await new Promise((resolve, reject) => {
      loader.parse(exported.glb.buffer.slice(
        exported.glb.byteOffset, exported.glb.byteOffset + exported.glb.byteLength
      ), "", resolve, reject);
    });
    const faceMesh = gltf.scene.getObjectByName(face.nodeId);
    const teethMesh = gltf.scene.getObjectByName(teeth.nodeId);
    if (!faceMesh?.morphTargetInfluences || !teethMesh?.morphTargetInfluences) {
      throw new Error("Three.js did not load the expected face/teeth morph targets");
    }
    const mixer = new THREE.AnimationMixer(gltf.scene);
    const clip = gltf.animations.find(item => item.name === "AIVAULT_DH69_Reviewed_Facial_Morph_Animation");
    if (!clip) throw new Error("Three.js did not load the exported DH-73 animation clip");
    mixer.clipAction(clip).play();
    mixer.setTime(0.5);
    return {
      valid: audit.valid,
      nodeCount: audit.nodeCount,
      channelCount: audit.channelCount,
      frameCount: audit.frameCount,
      clipCount: gltf.animations.length,
      trackCount: clip.tracks.length,
      faceInfluence: faceMesh.morphTargetInfluences[0],
      teethInfluence: teethMesh.morphTargetInfluences[0],
      faceTargetCount: faceMesh.morphTargetInfluences.length,
      teethTargetCount: teethMesh.morphTargetInfluences.length,
      animationName: clip.name,
      syntheticFixtureOnly: dh69Result.mapping.mappingSetId === "DH74_SYNTHETIC_TEST_FIXTURE_ONLY"
    };
  }, { assetSha1: actualAssetSha1 });

  expect(result.valid).toBe(true);
  expect(result.nodeCount).toBe(2);
  expect(result.channelCount).toBe(2);
  expect(result.frameCount).toBe(3);
  expect(result.clipCount).toBeGreaterThan(0);
  expect(result.trackCount).toBe(2);
  expect(result.faceInfluence).toBeCloseTo(0.5, 4);
  expect(result.teethInfluence).toBeCloseTo(0.25, 4);
  expect(result.faceTargetCount).toBe(65);
  expect(result.teethTargetCount).toBe(31);
  expect(result.syntheticFixtureOnly).toBe(true);
});
