/**
 * DH-45 temporal phone sequence decoder.
 * Collapses contiguous frame predictions into timestamped phone segments.
 * This is run-length decoding, not CTC or a learned sequence model.
 */
export function decodeDH45PhoneSequence(predictions, options={}) {
  if(!Array.isArray(predictions)) throw new TypeError("predictions must be an array");
  const frameDurationMs=options.frameDurationMs??10;
  const minPhoneDurationMs=options.minPhoneDurationMs??20;
  if(!Number.isFinite(frameDurationMs)||frameDurationMs<=0) throw new RangeError("frameDurationMs must be positive");
  if(!Number.isFinite(minPhoneDurationMs)||minPhoneDurationMs<0) throw new RangeError("minPhoneDurationMs must be non-negative");
  let previous=-Infinity;
  const runs=[];
  for(const item of predictions) {
    if(!item||!Number.isFinite(item.timeMs)||item.timeMs<0||item.timeMs<previous) throw new TypeError("predictions must have non-decreasing non-negative timestamps");
    previous=item.timeMs;
    const phone=item.status==="resolved"&&typeof item.phone==="string"&&item.phone.length?item.phone:null;
    const score=Number.isFinite(item.score)?item.score:null;
    const last=runs[runs.length-1];
    if(last&&last.phone===phone&&Math.abs(item.timeMs-(last.lastTimeMs+frameDurationMs))<=frameDurationMs*0.51) {
      last.lastTimeMs=item.timeMs;last.frames++;last.scores.push(score);
    } else runs.push({phone,startMs:item.timeMs,lastTimeMs:item.timeMs,frames:1,scores:[score]});
  }
  return runs.map(run=>{
    const endMs=run.lastTimeMs+frameDurationMs;
    const durationMs=endMs-run.startMs;
    const accepted=run.phone!==null&&durationMs>=minPhoneDurationMs;
    const validScores=run.scores.filter(Number.isFinite);
    return {phone:accepted?run.phone:null,status:accepted?"resolved":"unresolved",
      reason:run.phone===null?"low_confidence":durationMs<minPhoneDurationMs?"short_segment":null,
      startMs:run.startMs,endMs,durationMs,frames:run.frames,
      meanScore:validScores.length?validScores.reduce((a,b)=>a+b,0)/validScores.length:null};
  });
}
