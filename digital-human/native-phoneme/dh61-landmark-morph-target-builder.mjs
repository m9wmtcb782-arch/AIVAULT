/**
 * DH-61 — Landmark-driven facial morph-target authoring.
 *
 * Generates glTF-compatible POSITION delta arrays from explicitly reviewed
 * vertex landmarks and control radii. It never guesses facial topology,
 * landmark locations, deformation directions or semantic channel mappings.
 */
export const DH61_SCHEMA = "aivault.dh61.landmark-morph-targets.v1";
const fail = code => { const e = new TypeError(code); e.code = code; throw e; };
const finite3 = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
const smooth = t => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x); };
const distance3 = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);

/**
 * mesh: { positions: number[] | Float32Array, vertexCount?: number }
 * landmarks: { landmarkName: vertexIndex }
 * definitions: [{ name, controls: [{ landmark, radius, delta:[x,y,z] }] }]
 *
 * A control has full influence at its landmark and smoothly falls to zero
 * at its explicit radius. Multiple controls add; maxDisplacement caps the
 * final displacement magnitude per vertex.
 */
export function buildDH61MorphTargets(mesh, landmarks, definitions, options = {}) {
  const positions = mesh?.positions;
  if (!positions || !Number.isInteger(positions.length) || positions.length < 9 ||
      positions.length % 3 !== 0) fail("DH61_MESH_POSITIONS_INVALID");
  const vertexCount = positions.length / 3;
  if (mesh.vertexCount !== undefined && mesh.vertexCount !== vertexCount) fail("DH61_VERTEX_COUNT_MISMATCH");
  if (!landmarks || typeof landmarks !== "object" || Array.isArray(landmarks)) fail("DH61_LANDMARKS_REQUIRED");
  if (!Array.isArray(definitions) || !definitions.length) fail("DH61_TARGET_DEFINITIONS_REQUIRED");
  const maxDisplacement = options.maxDisplacement ?? 0.25;
  if (!Number.isFinite(maxDisplacement) || maxDisplacement <= 0) fail("DH61_MAX_DISPLACEMENT_INVALID");

  const landmarkPositions = new Map();
  for (const [name, index] of Object.entries(landmarks)) {
    if (!name.trim() || !Number.isInteger(index) || index < 0 || index >= vertexCount) {
      fail("DH61_LANDMARK_INDEX_INVALID");
    }
    const p = [positions[index*3], positions[index*3+1], positions[index*3+2]];
    if (!finite3(p)) fail("DH61_LANDMARK_POSITION_INVALID");
    landmarkPositions.set(name, p);
  }

  const names = new Set();
  const targets = definitions.map(definition => {
    if (!definition || typeof definition.name !== "string" || !definition.name.trim() ||
        names.has(definition.name) || !Array.isArray(definition.controls) || !definition.controls.length) {
      fail("DH61_TARGET_DEFINITION_INVALID");
    }
    names.add(definition.name);
    const controls = definition.controls.map(control => {
      const anchor = landmarkPositions.get(control.landmark);
      if (!anchor) fail("DH61_CONTROL_LANDMARK_UNKNOWN");
      if (!Number.isFinite(control.radius) || control.radius <= 0 ||
          !finite3(control.delta) || Math.hypot(...control.delta) > maxDisplacement) {
        fail("DH61_CONTROL_PARAMETERS_INVALID");
      }
      return { landmark: control.landmark, anchor, radius: control.radius, delta: control.delta };
    });
    const deltas = new Float32Array(positions.length);
    for (let i=0;i<vertexCount;i++) {
      const p = [positions[i*3],positions[i*3+1],positions[i*3+2]];
      let dx=0,dy=0,dz=0;
      for (const control of controls) {
        const d = distance3(p,control.anchor);
        if (d >= control.radius) continue;
        const weight = 1 - smooth(d / control.radius);
        dx += control.delta[0] * weight;
        dy += control.delta[1] * weight;
        dz += control.delta[2] * weight;
      }
      const magnitude = Math.hypot(dx,dy,dz);
      if (magnitude > maxDisplacement) {
        const scale = maxDisplacement / magnitude;
        dx*=scale;dy*=scale;dz*=scale;
      }
      deltas[i*3]=dx;deltas[i*3+1]=dy;deltas[i*3+2]=dz;
    }
    return Object.freeze({
      name: definition.name,
      attribute: "POSITION",
      vertexCount,
      positionDeltas: deltas,
      controls: Object.freeze(controls.map(c=>Object.freeze({
        landmark:c.landmark,radius:c.radius,delta:Object.freeze([...c.delta])
      }))),
      normalDeltas: "NOT_GENERATED_REQUIRES_RENDERER_RECOMPUTE"
    });
  });

  return Object.freeze({
    schema: DH61_SCHEMA,
    vertexCount,
    targetCount: targets.length,
    coordinateSpace: mesh.coordinateSpace ?? "UNSPECIFIED",
    targets: Object.freeze(targets),
    provenance: Object.freeze({
      landmarkIndices: Object.freeze({...landmarks}),
      deformationMethod: "EXPLICIT_LANDMARK_SMOOTH_RADIAL_FALLOFF",
      semanticMapping: "NOT_ASSIGNED",
      facialTopology: "CALLER_SUPPLIED_MESH",
      maxDisplacement
    })
  });
}

export function validateDH61MorphTargets(result, expectedVertexCount) {
  if (result?.schema !== DH61_SCHEMA || !Number.isInteger(expectedVertexCount) ||
      result.vertexCount !== expectedVertexCount || !Array.isArray(result.targets) ||
      result.targets.length !== result.targetCount) fail("DH61_RESULT_INVALID");
  const names = new Set();
  for (const target of result.targets) {
    if (!target.name || names.has(target.name) || target.attribute !== "POSITION" ||
        target.vertexCount !== expectedVertexCount ||
        !(target.positionDeltas instanceof Float32Array) ||
        target.positionDeltas.length !== expectedVertexCount*3 ||
        [...target.positionDeltas].some(x=>!Number.isFinite(x))) fail("DH61_TARGET_INVALID");
    names.add(target.name);
  }
  return Object.freeze({
    valid:true,
    vertexCount:result.vertexCount,
    targetCount:result.targetCount,
    targetNames:Object.freeze([...names]),
    normalDeltasGenerated:false,
    semanticMappingAssigned:false
  });
}
