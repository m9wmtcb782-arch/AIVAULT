import test from "node:test";
import assert from "node:assert/strict";
import { collapseDH48CTCGreedy, computeDH48CTCLoss } from "./dh48-native-ctc-core.mjs";

const close = (a, b, tolerance = 1e-5) => assert.ok(Math.abs(a - b) <= tolerance, `expected ${a} ≈ ${b}`);

test("greedy collapse merges adjacent repeats before removing blanks", () => {
  const logits = [[0, 4, 0], [0, 3, 0], [4, 0, 0], [0, 0, 4], [0, 4, 0]];
  assert.deepEqual(collapseDH48CTCGreedy(logits, 0), [1, 2, 1]);
});

test("CTC forward-backward returns finite loss and normalized frame posteriors", () => {
  const logits = [[2, 3, 0], [2, 3, 0], [3, 0, 2], [2, 0, 3]];
  const result = computeDH48CTCLoss(logits, [1, 2], { blankIndex: 0 });
  assert.ok(Number.isFinite(result.loss) && result.loss >= 0);
  assert.equal(result.posterior.length, logits.length);
  for (const row of result.posterior) close(row.reduce((a, b) => a + b, 0), 1, 1e-4);
  for (const row of result.gradients) close(row.reduce((a, b) => a + b, 0), 0, 1e-4);
});

test("repeated target labels require an intervening blank-capable frame", () => {
  const logits = [[0, 4], [0, 4]];
  assert.throws(() => computeDH48CTCLoss(logits, [1, 1], { blankIndex: 0 }), /INSUFFICIENT_FRAMES/);
  const valid = computeDH48CTCLoss([[0, 4], [4, 0], [0, 4]], [1, 1], { blankIndex: 0 });
  assert.ok(Number.isFinite(valid.loss));
});

test("logit gradient agrees with finite-difference loss derivative", () => {
  const logits = [[1.2, 0.4, -0.3], [0.2, 1.1, -0.1], [0.7, -0.2, 1.3]];
  const target = [1, 2];
  const result = computeDH48CTCLoss(logits, target, { blankIndex: 0 });
  const epsilon = 1e-3;
  const plus = logits.map(row => row.slice());
  const minus = logits.map(row => row.slice());
  plus[1][1] += epsilon;
  minus[1][1] -= epsilon;
  const numerical = (computeDH48CTCLoss(plus, target).loss - computeDH48CTCLoss(minus, target).loss) / (2 * epsilon);
  close(result.gradients[1][1], numerical, 2e-3);
});

test("rejects non-finite logits and blank labels inside target", () => {
  assert.throws(() => computeDH48CTCLoss([[0, Infinity], [0, 1]], [1]), /FINITE/);
  assert.throws(() => computeDH48CTCLoss([[0, 1], [1, 0]], [0]), /BLANK/);
});
