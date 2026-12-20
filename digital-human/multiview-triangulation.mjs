import { MOVENET_KEYPOINT_NAMES, HUMAN_SKELETON_EDGES } from './pose-contract.mjs';

const EPSILON = 1e-10;
function fail(message) { throw new TypeError(message); }
function finiteArray(values, length, label) {
  if (!Array.isArray(values) || values.length !== length ||
      values.some(value => !Number.isFinite(value))) fail(`${label} 格式錯誤`);
}
function validateProjection(matrix) {
  if (!Array.isArray(matrix) || matrix.length !== 3) fail('相機投影矩陣必須是 3×4');
  matrix.forEach((row, index) => finiteArray(row, 4, `投影矩陣第 ${index + 1} 列`));
}
function solve3x3(matrix, vector) {
  const a = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < EPSILON) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const divisor = a[col][col];
    for (let j = col; j < 4; j++) a[col][j] /= divisor;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let j = col; j < 4; j++) a[row][j] -= factor * a[col][j];
    }
  }
  return [a[0][3], a[1][3], a[2][3]];
}
function project(matrix, point) {
  const h = [point.x, point.y, point.z, 1];
  const q = matrix.map(row => row.reduce((sum, value, i) => sum + value * h[i], 0));
  if (q[2] <= EPSILON) return null;
  return { x: q[0] / q[2], y: q[1] / q[2] };
}

/**
 * Triangulate calibrated multi-view MoveNet observations into world coordinates.
 * Each camera matrix must map homogeneous world coordinates to pixel coordinates.
 * World units are exactly the units used by the supplied camera calibration.
 */
export function triangulateHumanPoseViews(views, {
  minimumConfidence = 0.3,
  maximumRmsReprojectionErrorPx = 8,
} = {}) {
  if (!Array.isArray(views) || views.length < 2) fail('至少需要兩個不同視角才能進行三角測量');
  if (!Number.isFinite(minimumConfidence) || minimumConfidence < 0 || minimumConfidence > 1) {
    fail('minimumConfidence 必須介於 0 至 1');
  }
  if (!Number.isFinite(maximumRmsReprojectionErrorPx) || maximumRmsReprojectionErrorPx <= 0) {
    fail('重投影誤差門檻必須大於 0');
  }
  const cameraIds = new Set();
  const normalizedViews = views.map((view, index) => {
    if (!view || typeof view.cameraId !== 'string' || !view.cameraId.trim() ||
        cameraIds.has(view.cameraId)) fail('每個視角必須有唯一 cameraId');
    cameraIds.add(view.cameraId);
    validateProjection(view.projectionMatrix);
    const pose = view.pose;
    if (pose?.contractVersion !== 'aivault-human-pose-v1' ||
        pose?.coordinateSpace !== 'normalized-image-xy' ||
        !Array.isArray(pose.keypoints) || pose.keypoints.length !== 17 ||
        !Number.isSafeInteger(pose.sourceWidth) || !Number.isSafeInteger(pose.sourceHeight) ||
        pose.sourceWidth < 1 || pose.sourceHeight < 1) {
      fail(`視角 ${index + 1} 的姿態契約無效`);
    }
    const byName = new Map(pose.keypoints.map(point => [point.name, point]));
    for (const name of MOVENET_KEYPOINT_NAMES) {
      const p = byName.get(name);
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
          !Number.isFinite(p.confidence) || p.x < 0 || p.x > 1 ||
          p.y < 0 || p.y > 1 || p.confidence < 0 || p.confidence > 1) {
        fail(`視角 ${index + 1} 的關節資料無效：${name}`);
      }
    }
    return { cameraId: view.cameraId, projectionMatrix: view.projectionMatrix, pose, byName };
  });

  const joints = MOVENET_KEYPOINT_NAMES.map(name => {
    const observations = normalizedViews.flatMap(view => {
      const p = view.byName.get(name);
      if (p.confidence < minimumConfidence) return [];
      return [{
        cameraId: view.cameraId,
        matrix: view.projectionMatrix,
        x: p.x * view.pose.sourceWidth,
        y: p.y * view.pose.sourceHeight,
        confidence: p.confidence,
      }];
    });
    if (observations.length < 2) {
      return Object.freeze({
        name, position: null, observationCount: observations.length,
        status: 'INSUFFICIENT_VIEWS', rmsReprojectionErrorPx: null,
      });
    }

    const normal = Array.from({ length: 3 }, () => [0, 0, 0]);
    const rhs = [0, 0, 0];
    for (const obs of observations) {
      const p = obs.matrix;
      const equations = [
        { a: [p[0][0] - obs.x * p[2][0], p[0][1] - obs.x * p[2][1], p[0][2] - obs.x * p[2][2]], b: obs.x * p[2][3] - p[0][3] },
        { a: [p[1][0] - obs.y * p[2][0], p[1][1] - obs.y * p[2][1], p[1][2] - obs.y * p[2][2]], b: obs.y * p[2][3] - p[1][3] },
      ];
      for (const equation of equations) {
        const weight = obs.confidence;
        for (let i = 0; i < 3; i++) {
          rhs[i] += weight * equation.a[i] * equation.b;
          for (let j = 0; j < 3; j++) normal[i][j] += weight * equation.a[i] * equation.a[j];
        }
      }
    }
    const xyz = solve3x3(normal, rhs);
    if (!xyz || xyz.some(value => !Number.isFinite(value))) {
      return Object.freeze({
        name, position: null, observationCount: observations.length,
        status: 'DEGENERATE_CAMERA_GEOMETRY', rmsReprojectionErrorPx: null,
      });
    }
    const point = { x: xyz[0], y: xyz[1], z: xyz[2] };
    const errors = observations.map(obs => {
      const pixel = project(obs.matrix, point);
      return pixel ? (pixel.x - obs.x) ** 2 + (pixel.y - obs.y) ** 2 : Infinity;
    });
    const rms = Math.sqrt(errors.reduce((sum, value) => sum + value, 0) / errors.length);
    const inFrontOfAllCameras = observations.every(obs => {
      const p = obs.matrix;
      return p[2][0] * point.x + p[2][1] * point.y + p[2][2] * point.z + p[2][3] > EPSILON;
    });
    const accepted = Number.isFinite(rms) && rms <= maximumRmsReprojectionErrorPx && inFrontOfAllCameras;
    return Object.freeze({
      name,
      position: accepted ? Object.freeze(point) : null,
      observationCount: observations.length,
      status: accepted ? 'TRIANGULATED' : 'REPROJECTION_REJECTED',
      rmsReprojectionErrorPx: Number.isFinite(rms) ? rms : null,
    });
  });

  const validCount = joints.filter(joint => joint.status === 'TRIANGULATED').length;
  return Object.freeze({
    reconstructionVersion: 'aivault-multiview-3d-v1',
    method: 'CONFIDENCE_WEIGHTED_LINEAR_TRIANGULATION',
    coordinateSpace: 'CALIBRATED_CAMERA_WORLD_UNITS',
    calibration: 'CALLER_SUPPLIED_3X4_PROJECTION_MATRICES',
    views: Object.freeze(normalizedViews.map(view => Object.freeze({
      cameraId: view.cameraId,
      sourceImageSha256: view.pose.sourceImageSha256 ?? null,
    }))),
    joints: Object.freeze(joints),
    bones: Object.freeze(HUMAN_SKELETON_EDGES.map(([a, b]) => Object.freeze({
      from: MOVENET_KEYPOINT_NAMES[a],
      to: MOVENET_KEYPOINT_NAMES[b],
      length: joints[a].position && joints[b].position
        ? Math.hypot(
            joints[a].position.x - joints[b].position.x,
            joints[a].position.y - joints[b].position.y,
            joints[a].position.z - joints[b].position.z,
          ) : null,
      status: joints[a].position && joints[b].position ? '3D_LENGTH_AVAILABLE' : 'MISSING_ENDPOINT',
    }))),
    triangulatedJointCount: validCount,
    depthStatus: validCount ? 'CALIBRATED_MULTI_VIEW_DEPTH' : 'NO_VALID_3D_JOINTS',
    validation: 'TRIANGULATION_AND_REPROJECTION_CHECKED',
  });
}
