import test from "node:test";
import assert from "node:assert/strict";
import { trainDh66CtcModel } from "./dh66-ctc-cpu-trainer.mjs";
function samples(){
  const out=[],inventory=["a","m"];
  for(let speaker=0;speaker<6;speaker++)for(let take=0;take<2;take++){
    const frames=Array.from({length:8},(_,t)=>({features:Array.from({length:24},(_,j)=>Math.sin((speaker+1)*(t+1)*(j+1)*.03)+((t<4)?0.5:-0.5))}));
    out.push({schemaVersion:"1.0.0",method:"DH66_REVIEWED_SEQUENCE_SAMPLE",sampleId:"sample-"+speaker+"-"+take,
      speakerId:"speaker-"+speaker,sourceAudioSha256:(speaker*2+take+1).toString(16).padStart(64,"0"),
      rightsGate:"PASSED_DECLARATIONS_ONLY",annotationGate:"APPROVED_HUMAN_SEQUENCE",
      featureSpec:{type:"DH49_CONTEXT_LOG_MEL",dimension:24,baseMelBins:8,contextRadius:1,edgeMode:"replicate",frameMs:25,hopMs:10,sampleRate:16000},
      phoneInventory:inventory,frames,phoneIds:take?[1,0]:[0,1]});
  }
  return out;
}
test("trains an AIVAULT-owned CTC frame MLP without frame-level phone boundaries",()=>{
  const result=trainDh66CtcModel(samples(),{epochs:2,hiddenSize:8,seed:7});
  assert.equal(result.model.architecture,"AIVAULT_DH66_CTC_FRAME_MLP_V1");
  assert.equal(result.model.blankId,2);
  assert.equal(result.modelTraining,true);
  assert.ok(result.model.trainedEpochs===2);
  assert.ok(Number.isFinite(result.metrics.validation.meanCtcLoss));
  assert.equal(result.splitManifest.leakageChecked,true);
});
test("speaker-disjoint splits keep each speaker in one partition",()=>{
  const result=trainDh66CtcModel(samples(),{epochs:1,hiddenSize:8,seed:7});
  const groups=Object.values(result.splitManifest.speakers);
  for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++)
    assert.ok(groups[i].every(id=>!groups[j].includes(id)));
});
test("rejects mismatched feature contracts and invalid phone sequences",()=>{
  const bad=samples();bad[1].featureSpec={...bad[1].featureSpec,hopMs:20};
  assert.throws(()=>trainDh66CtcModel(bad),/DH66_FEATURE_CONTRACT_MISMATCH/);
  const invalid=samples();invalid[0].phoneIds=[2];
  assert.throws(()=>trainDh66CtcModel(invalid),/DH66_PHONE_SEQUENCE_ID_INVALID/);
});
