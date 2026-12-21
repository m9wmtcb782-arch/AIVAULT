import test from "node:test";
import assert from "node:assert/strict";
import { evaluateDh74CorpusReadiness } from "./dh74-corpus-readiness-gate.mjs";

function makeSample(sampleId, speakerId) {
  const encodedId = [...sampleId]
    .map(character => character.codePointAt(0).toString(16).padStart(2, "0"))
    .join("");
  return {
    sampleId, speakerId,
    sourceAudioSha256: encodedId.padEnd(64, "0").slice(0, 64),
    rightsGate: "PASSED_DECLARATIONS_ONLY",
    annotationGate: "APPROVED_HUMAN_ANNOTATION"
  };
}
function setup() {
  const samples = [
    makeSample("tr1", "s1"), makeSample("tr2", "s1"),
    makeSample("tr3", "s2"), makeSample("tr4", "s2"),
    makeSample("va1", "s3"), makeSample("va2", "s3"),
    makeSample("va3", "s4"), makeSample("va4", "s4"),
    makeSample("te1", "s5"), makeSample("te2", "s5"),
    makeSample("te3", "s6"), makeSample("te4", "s6")
  ];
  const groups = {
    train: ["tr1", "tr2", "tr3", "tr4"],
    validation: ["va1", "va2", "va3", "va4"],
    test: ["te1", "te2", "te3", "te4"]
  };
  const speakers = Object.fromEntries(Object.entries(groups).map(([key, ids]) =>
    [key, [...new Set(ids.map(id => samples.find(item => item.sampleId === id).speakerId))]]
  ));
  return { samples, splitManifest: { speakers, sampleIds: groups } };
}

test("allows an explicitly sized speaker-disjoint experimental corpus", () => {
  const result = evaluateDh74CorpusReadiness(setup());
  assert.equal(result.status, "READY_FOR_EXPERIMENTAL_TRAINING_ONLY");
  assert.equal(result.partitions.train.speakerCount, 2);
  assert.equal(result.allSamplesAssignedExactlyOnce, true);
  assert.equal(result.modelTraining, false);
});

test("blocks one-singer train, validation, and test partitions", () => {
  const args = setup();
  for (const key of ["train", "validation", "test"]) {
    const keep = args.splitManifest.sampleIds[key].slice(0, 2);
    args.splitManifest.sampleIds[key] = keep;
    args.splitManifest.speakers[key] = [args.samples.find(s => s.sampleId === keep[0]).speakerId];
  }
  const assigned = new Set([
    ...args.splitManifest.sampleIds.train,
    ...args.splitManifest.sampleIds.validation,
    ...args.splitManifest.sampleIds.test
  ]);
  args.samples = args.samples.filter(sample => assigned.has(sample.sampleId));
  const result = evaluateDh74CorpusReadiness({
    ...args, minSpeakersPerPartition: 2, minSamplesPerSpeaker: 1
  });
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.failures.filter(f => f.code === "INSUFFICIENT_SPEAKERS").length, 3);
});

test("blocks speakers with too few recordings", () => {
  const args = setup();
  const result = evaluateDh74CorpusReadiness({
    ...args, minSpeakersPerPartition: 2, minSamplesPerSpeaker: 3
  });
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.failures.filter(f =>
    f.code === "INSUFFICIENT_RECORDINGS_PER_SPEAKER").length, 3);
});

test("blocks samples missing declaration or human annotation gates", () => {
  const args = setup();
  args.samples[0].rightsGate = "NOT_VERIFIED";
  const result = evaluateDh74CorpusReadiness(args);
  assert.equal(result.status, "BLOCKED");
  assert.ok(result.failures.some(f =>
    f.code === "TRAINING_DECLARATION_OR_ANNOTATION_GATE_FAILED"));
});

test("blocks incomplete and duplicate partition assignments", () => {
  const incomplete = setup();
  incomplete.splitManifest.sampleIds.test.pop();
  assert.throws(() => evaluateDh74CorpusReadiness(incomplete),
    /CORPUS_SAMPLE_ASSIGNMENT_INCOMPLETE/);
  const duplicate = setup();
  duplicate.splitManifest.sampleIds.validation.push("tr1");
  assert.throws(() => evaluateDh74CorpusReadiness(duplicate),
    /SAMPLE_ASSIGNED_TO_MULTIPLE_PARTITIONS/);
});

test("rejects unsafe minimum policies", () => {
  assert.throws(() => evaluateDh74CorpusReadiness({
    ...setup(), minSpeakersPerPartition: 0
  }), /MIN_SPEAKERS_POLICY_INVALID/);
});


test("blocks missing or malformed source audio hashes", () => {
  const missing = setup();
  delete missing.samples[0].sourceAudioSha256;
  const missingResult = evaluateDh74CorpusReadiness(missing);
  assert.equal(missingResult.status, "BLOCKED");
  assert.ok(missingResult.failures.some(f =>
    f.code === "SOURCE_AUDIO_HASH_INVALID" && f.sampleId === "tr1"));
  const malformed = setup();
  malformed.samples[0].sourceAudioSha256 = "not-a-sha256";
  const malformedResult = evaluateDh74CorpusReadiness(malformed);
  assert.equal(malformedResult.status, "BLOCKED");
  assert.ok(malformedResult.failures.some(f =>
    f.code === "SOURCE_AUDIO_HASH_INVALID" && f.sampleId === "tr1"));
});

test("counts byte-identical source audio only once per singer", () => {
  const args = setup();
  args.samples[1].sourceAudioSha256 = args.samples[0].sourceAudioSha256;
  const result = evaluateDh74CorpusReadiness(args);
  assert.equal(result.status, "BLOCKED");
  assert.ok(result.failures.some(f =>
    f.code === "INSUFFICIENT_RECORDINGS_PER_SPEAKER" &&
    f.partition === "train"));
});
