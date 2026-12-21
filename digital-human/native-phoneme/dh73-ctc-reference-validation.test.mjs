import test from "node:test";
import assert from "node:assert/strict";
import {
  auditDh73SpeakerPartitions,
  validateDh73CtcSequence
} from "./dh73-ctc-reference-validation.mjs";

const inventory = ["a", "m"];
function collapse(path) {
  const out = [];
  let previous = -1;
  for (const value of path) {
    if (value !== previous && value !== 0) out.push(value);
    previous = value;
  }
  return out;
}
function enumerate(probabilities, target) {
  const T = probabilities.length, C = probabilities[0].length;
  const paths = [];
  function visit(path) {
    if (path.length === T) {
      if (JSON.stringify(collapse(path)) === JSON.stringify(target)) {
        let p = 1;
        for (let t = 0; t < T; t++) p *= probabilities[t][path[t]];
        paths.push({ path: path.slice(), p });
      }
      return;
    }
    for (let c = 0; c < C; c++) visit([...path, c]);
  }
  visit([]);
  const total = paths.reduce((sum, item) => sum + item.p, 0);
  const posterior = probabilities.map((_, t) =>
    Array(C).fill(0).map((__, c) =>
      paths.reduce((sum, item) => sum + (item.path[t] === c ? item.p : 0), 0) / total
    )
  );
  return { loss: -Math.log(total), posterior };
}
function softmax(logits) {
  const max = Math.max(...logits);
  const exps = logits.map(value => Math.exp(value - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map(value => value / sum);
}
function sample(id, speakerId) {
  return { sampleId: id, speakerId };
}
function manifest(samples, groups) {
  return {
    speakers: Object.fromEntries(Object.entries(groups).map(([key, ids]) =>
      [key, [...new Set(ids.map(id => samples.find(s => s.sampleId === id).speakerId))]])),
    sampleIds: groups
  };
}

test("matches exhaustive CTC path enumeration for one target phone", () => {
  const probabilities = [
    [0.5, 0.4, 0.1],
    [0.2, 0.7, 0.1],
    [0.6, 0.3, 0.1]
  ];
  const expected = enumerate(probabilities, [1]);
  const actual = validateDh73CtcSequence({
    frameProbabilities: probabilities,
    targetPhones: ["a"],
    phoneInventory: inventory
  });
  assert.ok(Math.abs(actual.loss - expected.loss) < 1e-10);
  for (let t = 0; t < probabilities.length; t++) {
    for (let k = 0; k < 3; k++) {
      assert.ok(Math.abs(actual.posterior[t][k] - expected.posterior[t][k]) < 1e-10);
    }
  }
  assert.equal(actual.posteriorRowsNormalized, true);
});

test("matches exhaustive CTC paths for repeated target phones requiring blank", () => {
  const probabilities = [
    [0.2, 0.7, 0.1],
    [0.8, 0.1, 0.1],
    [0.1, 0.8, 0.1],
    [0.2, 0.1, 0.7]
  ];
  const expected = enumerate(probabilities, [1, 1]);
  const actual = validateDh73CtcSequence({
    frameProbabilities: probabilities,
    targetPhones: ["a", "a"],
    phoneInventory: inventory
  });
  assert.ok(Math.abs(actual.loss - expected.loss) < 1e-10);
  for (let t = 0; t < probabilities.length; t++) {
    for (let c = 0; c < 3; c++) {
      assert.ok(Math.abs(actual.posterior[t][c] - expected.posterior[t][c]) < 1e-10);
    }
  }
});

test("CTC logit gradient agrees with finite differences", () => {
  const logits = [
    [0.2, 0.7, -0.1],
    [0.5, -0.2, 0.1],
    [-0.1, 0.4, 0.3]
  ];
  const probabilities = logits.map(softmax);
  const result = validateDh73CtcSequence({
    frameProbabilities: probabilities,
    targetPhones: ["a"],
    phoneInventory: inventory
  });
  const epsilon = 1e-5;
  for (let t = 0; t < logits.length; t++) {
    for (let c = 0; c < 3; c++) {
      const plus = logits.map(row => row.slice());
      const minus = logits.map(row => row.slice());
      plus[t][c] += epsilon;
      minus[t][c] -= epsilon;
      const lossPlus = validateDh73CtcSequence({
        frameProbabilities: plus.map(softmax),
        targetPhones: ["a"], phoneInventory: inventory
      }).loss;
      const lossMinus = validateDh73CtcSequence({
        frameProbabilities: minus.map(softmax),
        targetPhones: ["a"], phoneInventory: inventory
      }).loss;
      const numerical = (lossPlus - lossMinus) / (2 * epsilon);
      assert.ok(Math.abs(numerical - result.gradientLogits[t][c]) < 1e-5,
        `gradient mismatch at frame ${t}, class ${c}: ${numerical} vs ${result.gradientLogits[t][c]}`);
    }
  }
});

test("reports one-singer partitions as weak generalization evidence", () => {
  const samples = [sample("a", "s1"), sample("b", "s2"), sample("c", "s3")];
  const report = auditDh73SpeakerPartitions({
    samples,
    splitManifest: manifest(samples, {
      train: ["a"], validation: ["b"], test: ["c"]
    })
  });
  assert.equal(report.speakerDisjoint, true);
  assert.deepEqual(report.singleSpeakerPartitions, ["train", "validation", "test"]);
  assert.equal(report.generalizationStatus,
    "INSUFFICIENT_SPEAKER_DIVERSITY_FOR_STRONG_GENERALIZATION_CLAIM");
});

test("accepts multi-singer disjoint partitions but makes no accuracy claim", () => {
  const samples = [
    sample("a", "s1"), sample("b", "s2"),
    sample("c", "s3"), sample("d", "s4"),
    sample("e", "s5"), sample("f", "s6")
  ];
  const report = auditDh73SpeakerPartitions({
    samples,
    splitManifest: manifest(samples, {
      train: ["a", "b"], validation: ["c", "d"], test: ["e", "f"]
    })
  });
  assert.equal(report.speakerDisjoint, true);
  assert.equal(report.generalizationStatus, "SPEAKER_COUNTS_REPORTED_NO_ACCURACY_CLAIM");
});

test("rejects speaker leakage and manifest mismatch", () => {
  const samples = [sample("a", "s1"), sample("b", "s1"), sample("c", "s3")];
  assert.throws(() => auditDh73SpeakerPartitions({
    samples,
    splitManifest: manifest(samples, {
      train: ["a"], validation: ["b"], test: ["c"]
    })
  }), /SPEAKER_LEAKAGE:s1/);
  assert.throws(() => auditDh73SpeakerPartitions({
    samples,
    splitManifest: {
      speakers: { train: ["s1"], validation: ["s2"], test: ["s3"] },
      sampleIds: { train: ["missing"], validation: ["b"], test: ["c"] }
    }
  }), /SPLIT_SAMPLE_NOT_FOUND:missing/);
});

test("rejects malformed CTC target and posterior matrices", () => {
  assert.throws(() => validateDh73CtcSequence({
    frameProbabilities: [[0.5, 0.5]],
    targetPhones: ["missing"],
    phoneInventory: inventory
  }), /TARGET_PHONE_SEQUENCE_INVALID/);
  assert.throws(() => validateDh73CtcSequence({
    frameProbabilities: [[0.5, 0.3, 0.2]],
    targetPhones: ["a", "a"],
    phoneInventory: inventory
  }), /CTC_SEQUENCE_TOO_SHORT_FOR_TARGET/);
});
