/**
 * Deterministic phone-level error analysis for greedy CTC hypotheses.
 * This is an edit-distance alignment diagnostic, not forced alignment.
 */
function assert(ok, code) { if (!ok) throw new TypeError(code); }

export function alignPhoneSequences(reference, hypothesis) {
  assert(Array.isArray(reference) && reference.every(Number.isInteger), "DH78_REFERENCE_SEQUENCE_INVALID");
  assert(Array.isArray(hypothesis) && hypothesis.every(Number.isInteger), "DH78_HYPOTHESIS_SEQUENCE_INVALID");
  const rows = reference.length + 1, cols = hypothesis.length + 1;
  const dp = Array.from({length: rows}, () => new Array(cols).fill(0));
  for (let i=0;i<rows;i++) dp[i][0]=i;
  for (let j=0;j<cols;j++) dp[0][j]=j;
  for (let i=1;i<rows;i++) for (let j=1;j<cols;j++) {
    dp[i][j] = Math.min(
      dp[i-1][j-1] + (reference[i-1]===hypothesis[j-1]?0:1),
      dp[i-1][j] + 1,
      dp[i][j-1] + 1
    );
  }
  const operations=[];
  let i=reference.length,j=hypothesis.length;
  while(i||j) {
    if(i&&j&&dp[i][j]===dp[i-1][j-1]+(reference[i-1]===hypothesis[j-1]?0:1)) {
      operations.push({type:reference[i-1]===hypothesis[j-1]?"match":"substitution",reference:reference[i-1],hypothesis:hypothesis[j-1]});i--;j--;
    } else if(i&&dp[i][j]===dp[i-1][j]+1) {
      operations.push({type:"deletion",reference:reference[i-1],hypothesis:null});i--;
    } else {
      operations.push({type:"insertion",reference:null,hypothesis:hypothesis[j-1]});j--;
    }
  }
  operations.reverse();
  return {editDistance:dp[reference.length][hypothesis.length],operations};
}

export function analyzePhoneErrors(reference, hypothesis, phoneInventory) {
  assert(Array.isArray(phoneInventory)&&phoneInventory.length>0&&phoneInventory.every(x=>typeof x==="string"),"DH78_PHONE_INVENTORY_INVALID");
  const valid=id=>Number.isInteger(id)&&id>=0&&id<phoneInventory.length;
  assert(reference.every(valid)&&hypothesis.every(valid),"DH78_PHONE_ID_OUT_OF_RANGE");
  const aligned=alignPhoneSequences(reference,hypothesis);
  const confusionMatrix={}, perPhone=Object.fromEntries(phoneInventory.map(phone=>[phone,{referenceCount:0,correct:0,substitutions:0,deletions:0}]));
  let substitutions=0,deletions=0,insertions=0,correct=0;
  for(const id of reference)perPhone[phoneInventory[id]].referenceCount++;
  for(const op of aligned.operations) {
    if(op.type==="match"){correct++;perPhone[phoneInventory[op.reference]].correct++;}
    else if(op.type==="substitution") {
      substitutions++;
      const from=phoneInventory[op.reference],to=phoneInventory[op.hypothesis];
      perPhone[from].substitutions++;
      confusionMatrix[from]??={};confusionMatrix[from][to]=(confusionMatrix[from][to]||0)+1;
    } else if(op.type==="deletion"){deletions++;perPhone[phoneInventory[op.reference]].deletions++;}
    else insertions++;
  }
  return {editDistance:aligned.editDistance,referencePhones:reference.length,correct,substitutions,deletions,insertions,
    phoneErrorRate:aligned.editDistance/Math.max(1,reference.length),perPhone,confusionMatrix,operations:aligned.operations};
}
