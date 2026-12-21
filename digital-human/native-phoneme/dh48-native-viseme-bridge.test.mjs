import test from "node:test";
import assert from "node:assert/strict";
import { buildDH48VisemeTimeline, validateDH48Alignment } from "./dh48-native-viseme-bridge.mjs";

const hash = "a".repeat(64);
function alignment(segments) {
  return {
    schema: "aivault.dh47.forced-alignment.v1",
    method: "MONOTONIC_VITERBI_FRAME_PHONE_ALIGNMENT",
    modelVersion: "fixture-model",
    sourceAudioSha256: hash,
    segments
  };
}

test("maps DH-37 Mandarin initials and finals to supported viseme channels", () => {
  const result = buildDH48VisemeTimeline(alignment([
    { phone: "b", startMs: 0, endMs: 80, char: "爸", pinyin: "ba", tone: 4, meanScore: 0.8, frameCount: 4 },
    { phone: "a", startMs: 80, endMs: 180, char: "爸", pinyin: "ba", tone: 4, meanScore: 0.7, frameCount: 5 }
  ]));
  assert.deepEqual(result.phones.map(x => x.viseme), ["PP", "aa"]);
  assert.ok(result.visemeTracks.some(x => x.channel === "PP"));
  assert.ok(result.visemeTracks.some(x => x.channel === "aa"));
  assert.equal(result.sourceAudioSha256, hash);
  assert.equal(result.phones[0].pinyin, "ba");
});

test("covers all DH-37 final symbols with explicit mappings", () => {
  const finals = ["a","o","e","ê","ai","ei","ao","ou","an","en","ang","eng","er","i","ia","ie","iao","iu","ian","in","iang","ing","iong","u","ua","uo","uai","ui","uei","iou","uan","un","uen","uang","ong","ueng","v","ve","van","vn","ɻ̩","ɿ"];
  const segments = finals.map((phone, index) => ({
    phone, startMs: index * 20, endMs: (index + 1) * 20,
    char: "字", pinyin: null, tone: null, meanScore: 0.5, frameCount: 1
  }));
  const result = buildDH48VisemeTimeline(alignment(segments));
  assert.equal(result.phones.length, finals.length);
  assert.ok(result.phones.every(x => x.viseme));
});

test("maps explicit silence and preserves it without inventing mouth movement", () => {
  const result = buildDH48VisemeTimeline(alignment([
    { phone: "sil", startMs: 0, endMs: 100 },
    { phone: "m", startMs: 100, endMs: 200 }
  ]));
  assert.equal(result.phones[0].viseme, "sil");
  assert.ok(result.visemeTracks.some(x => x.channel === "PP"));
  assert.ok(!result.visemeTracks.some(x => x.channel === "sil"));
});

test("rejects unknown phones instead of guessing a mouth shape", () => {
  assert.throws(
    () => buildDH48VisemeTimeline(alignment([{ phone: "unknown-phone", startMs: 0, endMs: 100 }])),
    error => error.code === "DH48_PHONE_UNMAPPED"
  );
});

test("rejects missing source provenance and wrong alignment schema", () => {
  const value = alignment([{ phone: "a", startMs: 0, endMs: 100 }]);
  assert.throws(() => buildDH48VisemeTimeline({ ...value, sourceAudioSha256: null }),
    error => error.code === "DH48_SOURCE_AUDIO_HASH_REQUIRED");
  assert.throws(() => buildDH48VisemeTimeline({ ...value, schema: "other" }),
    error => error.code === "DH48_ALIGNMENT_SCHEMA_UNSUPPORTED");
});

test("rejects overlapping segments and invalid times", () => {
  assert.throws(() => buildDH48VisemeTimeline(alignment([
    { phone: "a", startMs: 0, endMs: 100 },
    { phone: "i", startMs: 90, endMs: 150 }
  ])), error => error.code === "DH48_SEGMENTS_OVERLAP");
  assert.throws(() => buildDH48VisemeTimeline(alignment([
    { phone: "a", startMs: 10, endMs: 10 }
  ])), error => error.code === "DH48_SEGMENT_TIME_INVALID");
});

test("produces sorted keyframes bounded by the requested clip duration", () => {
  const result = buildDH48VisemeTimeline(alignment([
    { phone: "m", startMs: 100, endMs: 180 },
    { phone: "a", startMs: 180, endMs: 300 }
  ]), { durationSeconds: 0.5 });
  for (const track of result.visemeTracks) {
    const times = track.keyframes.map(frame => frame.time);
    assert.deepEqual(times, [...times].sort((a,b) => a-b));
    assert.equal(times[0], 0);
    assert.equal(times.at(-1), 0.5);
    assert.ok(track.keyframes.every(frame => frame.weight >= 0 && frame.weight <= 1));
  }
});

test("validates and reports metadata without claiming model accuracy", () => {
  const result = validateDH48Alignment(alignment([
    { phone: "zh", startMs: 0, endMs: 80, meanScore: 0.6, frameCount: 4 },
    { phone: "ɻ̩", startMs: 80, endMs: 180, meanScore: 0.7, frameCount: 5 }
  ]));
  assert.equal(result.valid, true);
  assert.equal(result.phoneCount, 2);
  assert.equal(result.mappingStatus, "RULE_BASED_REQUIRES_PHONETIC_REVIEW");
});
