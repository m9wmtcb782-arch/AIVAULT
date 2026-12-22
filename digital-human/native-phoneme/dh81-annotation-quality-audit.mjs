/**
 * DH-81: annotation quality and inter-rater reliability audit.
 * Pure statistics over supplied human annotations; no model training or corpus mutation.
 */
const LABELS = new Set(["SAME_PERFORMANCE","DIFFERENT_PERFORMANCE","UNCERTAIN"]);
const ADJUDICATION = new Set(["NONE","PENDING_ADJUDICATION","ADJUDICATED_BY_HUMAN"]);
const finite = Number.isFinite;
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function nonEmpty(v) { return typeof v === "string" && v.trim().length > 0; }
function sortedUnique(values) { return [...new Set(values)].sort(); }

function validateDataset(pairs) {
  assert(Array.isArray(pairs) && pairs.length > 0, "PAIRS_REQUIRED");
  const ids = new Set();
  const normalized = pairs.map(pair => {
    assert(pair && nonEmpty(pair.pairId), "PAIR_ID_INVALID");
    const pairId=pair.pairId.trim();
    assert(!ids.has(pairId), "PAIR_ID_DUPLICATE");
    ids.add(pairId);
    assert(Array.isArray(pair.annotations) && pair.annotations.length >= 2, "TWO_RATINGS_REQUIRED");
    const reviewers = new Set();
    const annotations = pair.annotations.map(a => {
      assert(a && nonEmpty(a.reviewerId), "REVIEWER_ID_INVALID");
      const reviewerId=a.reviewerId.trim();
      assert(!reviewers.has(reviewerId), "REVIEWER_DUPLICATE_WITHIN_PAIR");
      assert(LABELS.has(a.label), "LABEL_INVALID");
      reviewers.add(reviewerId);
      return { reviewerId, label:a.label };
    });
    assert(Array.isArray(pair.sourceGroupIds) && pair.sourceGroupIds.length > 0, "SOURCE_GROUPS_REQUIRED");
    const groups = sortedUnique(pair.sourceGroupIds.map(g => {
      assert(nonEmpty(g), "SOURCE_GROUP_ID_INVALID"); return g.trim();
    }));
    assert(groups.length === pair.sourceGroupIds.length, "SOURCE_GROUP_DUPLICATE");
    const status = pair.adjudicationStatus ?? "NONE";
    assert(ADJUDICATION.has(status), "ADJUDICATION_STATUS_INVALID");
    const finalAdjudicatedLabel = pair.finalAdjudicatedLabel ?? null;
    assert(finalAdjudicatedLabel === null || finalAdjudicatedLabel === "SAME_PERFORMANCE" || finalAdjudicatedLabel === "DIFFERENT_PERFORMANCE", "FINAL_ADJUDICATED_LABEL_INVALID");
    assert(status === "ADJUDICATED_BY_HUMAN" || finalAdjudicatedLabel === null, "FINAL_LABEL_WITHOUT_ADJUDICATION");
    const pairDistance = pair.pairDistance ?? null;
    assert(pairDistance === null || (finite(pairDistance) && pairDistance >= 0), "PAIR_DISTANCE_INVALID");
    const candidateKind = pair.candidateKind ?? "DTW_FEATURE_DISTANCE";
    assert(candidateKind === "DTW_FEATURE_DISTANCE" || candidateKind === "EXACT_SOURCE_HASH_MATCH", "CANDIDATE_KIND_INVALID");
    assert(candidateKind !== "EXACT_SOURCE_HASH_MATCH" || pairDistance === 0, "EXACT_HASH_DISTANCE_MUST_BE_ZERO");
    const subgroups = pair.subgroups ?? {};
    assert(subgroups && typeof subgroups === "object" && !Array.isArray(subgroups), "SUBGROUPS_INVALID");
    for (const [key,value] of Object.entries(subgroups)) {
      assert(nonEmpty(key) && nonEmpty(value), "SUBGROUP_VALUE_INVALID");
    }
    return { pairId, annotations, sourceGroupIds:groups, pairDistance, candidateKind, adjudicationStatus:status, finalAdjudicatedLabel, subgroups:{...subgroups} };
  });
  return normalized;
}
function distribution(pairs) {
  const counts = Object.fromEntries([...LABELS].map(label=>[label,0]));
  let total=0;
  for (const pair of pairs) for (const a of pair.annotations) { counts[a.label]++; total++; }
  return { counts, total, proportions:Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,total?v/total:0])) };
}
function cohenFor(pairs, reviewerA, reviewerB) {
  const rows=[];
  for(const pair of pairs){
    const a=pair.annotations.find(x=>x.reviewerId===reviewerA);
    const b=pair.annotations.find(x=>x.reviewerId===reviewerB);
    if(a&&b)rows.push([a.label,b.label]);
  }
  if(!rows.length)return {reviewerA,reviewerB,pairCount:0,observedAgreement:null,expectedAgreement:null,kappa:null,status:"NO_OVERLAPPING_PAIRS"};
  const categories=[...LABELS];
  let agree=0;const margA=Object.fromEntries(categories.map(x=>[x,0])),margB={...margA};
  const matrix=Object.fromEntries(categories.map(x=>[x,Object.fromEntries(categories.map(y=>[y,0]))]));
  for(const [a,b] of rows){if(a===b)agree++;margA[a]++;margB[b]++;matrix[a][b]++;}
  const observed=agree/rows.length;
  const expected=categories.reduce((sum,label)=>sum+(margA[label]/rows.length)*(margB[label]/rows.length),0);
  const kappa=1-expected===0?null:(observed-expected)/(1-expected);
  return {reviewerA,reviewerB,pairCount:rows.length,observedAgreement:observed,expectedAgreement:expected,kappa,confusionMatrix:matrix,status:kappa===null?"UNDEFINED_ZERO_EXPECTED_DISAGREEMENT":"CALCULATED"};
}
function fleiss(pairs) {
  const n=pairs[0].annotations.length;
  if(pairs.some(p=>p.annotations.length!==n))return {pairCount:pairs.length,ratingsPerPair:null,kappa:null,status:"UNDEFINED_VARIABLE_RATINGS_PER_PAIR"};
  const categories=[...LABELS],N=pairs.length;
  const totals=Object.fromEntries(categories.map(c=>[c,0]));
  let sumPi=0;
  for(const pair of pairs){
    const counts=Object.fromEntries(categories.map(c=>[c,0]));
    for(const a of pair.annotations)counts[a.label]++;
    for(const c of categories)totals[c]+=counts[c];
    const sumSquares=categories.reduce((s,c)=>s+counts[c]*counts[c],0);
    sumPi+=(sumSquares-n)/(n*(n-1));
  }
  const proportions=Object.fromEntries(categories.map(c=>[c,totals[c]/(N*n)]));
  const observed=sumPi/N;
  const expected=categories.reduce((s,c)=>s+proportions[c]*proportions[c],0);
  const kappa=1-expected===0?null:(observed-expected)/(1-expected);
  return {pairCount:N,ratingsPerPair:n,categoryProportions:proportions,observedAgreement:observed,expectedAgreement:expected,kappa,status:kappa===null?"UNDEFINED_ZERO_EXPECTED_DISAGREEMENT":"CALCULATED"};
}
function subgroupMetrics(pairs,minPairs){
 const keys=sortedUnique(pairs.flatMap(p=>Object.keys(p.subgroups)));
 const report={};
 for(const key of keys){
  const values=sortedUnique(pairs.map(p=>p.subgroups[key]).filter(nonEmpty));
  report[key]={};
  for(const value of values){
   const subset=pairs.filter(p=>p.subgroups[key]===value);
   const allReviewers=sortedUnique(subset.flatMap(p=>p.annotations.map(a=>a.reviewerId)));
   const cohen=allReviewers.length===2?cohenFor(subset,allReviewers[0],allReviewers[1]):null;
   report[key][value]={pairCount:subset.length,uniqueSourceGroupCount:new Set(subset.flatMap(p=>p.sourceGroupIds)).size,cohen,warning:subset.length<minPairs?"BELOW_CONFIGURED_MINIMUM_PAIR_COUNT":"DESCRIPTIVE_ONLY"};
  }
 }
 return report;
}
export function auditDh81AnnotationQuality({pairs,minimumPairCount=30,minimumUniqueSourceGroups=10}={}){
 assert(Number.isInteger(minimumPairCount)&&minimumPairCount>=2,"MINIMUM_PAIR_COUNT_INVALID");
 assert(Number.isInteger(minimumUniqueSourceGroups)&&minimumUniqueSourceGroups>=2,"MINIMUM_SOURCE_GROUP_COUNT_INVALID");
 const data=validateDataset(pairs),reviewers=sortedUnique(data.flatMap(p=>p.annotations.map(a=>a.reviewerId)));
 const reviewerPairs=[];
 for(let i=0;i<reviewers.length;i++)for(let j=i+1;j<reviewers.length;j++)reviewerPairs.push(cohenFor(data,reviewers[i],reviewers[j]));
 const ratingsPerPair=data.map(p=>p.annotations.length);
 const sameCount=data.filter(p=>new Set(p.annotations.map(a=>a.label)).size===1).length;
 const decisiveAgreementPairs=data.filter(p=>{const labels=p.annotations.map(a=>a.label);return labels.every(x=>x===labels[0])&&(labels[0]==="SAME_PERFORMANCE"||labels[0]==="DIFFERENT_PERFORMANCE");}).length;
 const unanimousUncertainPairs=data.filter(p=>p.annotations.every(a=>a.label==="UNCERTAIN")).length;
 const pending=data.filter(p=>p.adjudicationStatus==="PENDING_ADJUDICATION").length;
 const adjudicated=data.filter(p=>p.adjudicationStatus==="ADJUDICATED_BY_HUMAN").length;
 const uniqueGroups=new Set(data.flatMap(p=>p.sourceGroupIds)).size;
 const warnings=[];
 if(data.length<minimumPairCount)warnings.push("PAIR_COUNT_BELOW_CONFIGURED_MINIMUM");
 if(uniqueGroups<minimumUniqueSourceGroups)warnings.push("SOURCE_GROUP_COUNT_BELOW_CONFIGURED_MINIMUM");
 if(reviewers.length<2)warnings.push("FEWER_THAN_TWO_REVIEWERS");
 if(new Set(ratingsPerPair).size!==1)warnings.push("FLEISS_KAPPA_UNAVAILABLE_VARIABLE_RATINGS");
 if(reviewerPairs.some(x=>x.kappa===null))warnings.push("ONE_OR_MORE_COHEN_KAPPAS_UNDEFINED");
 return Object.freeze({
  schema:"DH81_ANNOTATION_QUALITY_AUDIT_V1",
  status:"DESCRIPTIVE_QUALITY_AUDIT_NOT_GROUND_TRUTH",
  pairCount:data.length,reviewerIds:reviewers,reviewerCount:reviewers.length,
  pairEvidence:data.map(p=>({pairId:p.pairId,sourceGroupIds:[...p.sourceGroupIds],pairDistance:p.pairDistance,candidateKind:p.candidateKind,reviewerLabels:p.annotations.map(a=>({reviewerId:a.reviewerId,label:a.label})),adjudicationStatus:p.adjudicationStatus,finalAdjudicatedLabel:p.finalAdjudicatedLabel})),
  uniqueSourceGroupCount:uniqueGroups,
  rawAgreement:{agreeingPairs:sameCount,disagreeingOrUncertainPairs:data.length-sameCount,proportion:sameCount/data.length,decisiveAgreementPairs,decisiveAgreementRate:decisiveAgreementPairs/data.length,unanimousUncertainPairs,disagreementPairs:data.filter(p=>new Set(p.annotations.map(a=>a.label)).size>1).length},
  labelDistribution:distribution(data),
  cohenKappa:reviewerPairs,
  fleissKappa:fleiss(data),
  adjudication:{pendingCount:pending,adjudicatedCount:adjudicated,noneCount:data.length-pending-adjudicated,pendingRate:pending/data.length,adjudicatedRate:adjudicated/data.length},
  subgroupAnalysis:subgroupMetrics(data,minimumPairCount),
  configuredMinimums:{pairCount:minimumPairCount,uniqueSourceGroupCount:minimumUniqueSourceGroups},
  warnings,
  limitations:[
   "Agreement and kappa measure consistency, not whether labels are factually correct.",
   "Kappa is sensitive to category prevalence and marginal label distributions; interpret alongside raw agreement and label counts.",
   "The configured sample minimums are reporting warnings, not proof of statistical power or representativeness.",
   "Repeated source groups can create dependent observations; counts here are descriptive and no confidence intervals are claimed.",
   "Caller-supplied reviewer identities, source groups, adjudication statuses, and subgroup metadata are not authenticated.",
   "Adjudicated final labels are not treated as independent ground truth and are excluded from initial inter-rater calculations."
  ]
 });
}


/**
 * Adapt original DH-78 annotations and an optional DH-80 adjudicator decision
 * into the normalized pair shape consumed by auditDh81AnnotationQuality.
 * Pair distance is taken from the original annotations, never caller-recomputed.
 */
export function createDh81AuditPairFromDh78({
  annotations,
  sourceGroupIds,
  adjudication = null,
  subgroups = {}
} = {}) {
  assert(Array.isArray(annotations) && annotations.length >= 2, "DH78_ANNOTATIONS_REQUIRED");
  const first = annotations[0];
  assert(first?.schema === "DH78_ANNOTATION_V1" && nonEmpty(first.pairId), "DH78_ANNOTATION_SCHEMA_INVALID");
  const pairId = first.pairId.trim();
  const annotationIds = new Set();
  const reviewerIds = new Set();
  const labels = new Set();
  let pairDistance = null;
  let candidateKind = null;
  let featureContractId = null;
  let left = null, right = null;
  for (const item of annotations) {
    assert(item?.schema === "DH78_ANNOTATION_V1" && nonEmpty(item.pairId) && item.pairId.trim() === pairId, "DH78_PAIR_ID_MISMATCH");
    assert(nonEmpty(item.annotationId), "DH78_ANNOTATION_ID_INVALID");
    const annotationId = item.annotationId.trim();
    assert(!annotationIds.has(annotationId), "DH78_ANNOTATION_ID_DUPLICATE");
    annotationIds.add(annotationId);
    assert(nonEmpty(item.reviewerId), "DH78_REVIEWER_ID_INVALID");
    const reviewerId = item.reviewerId.trim();
    assert(!reviewerIds.has(reviewerId), "DH78_REVIEWER_ID_DUPLICATE");
    reviewerIds.add(reviewerId);
    assert(LABELS.has(item.label), "DH78_LABEL_INVALID");
    labels.add(item.label);
    assert(finite(item.pairDistance) && item.pairDistance >= 0, "DH78_PAIR_DISTANCE_INVALID");
    const itemCandidateKind = item.candidateKind ?? "DTW_FEATURE_DISTANCE";
    assert(itemCandidateKind === "DTW_FEATURE_DISTANCE" || itemCandidateKind === "EXACT_SOURCE_HASH_MATCH", "DH78_CANDIDATE_KIND_INVALID");
    assert(itemCandidateKind !== "EXACT_SOURCE_HASH_MATCH" || (item.pairDistance === 0 && item.featureContractId === "SHA256_EXACT_V1" && item.left?.sourceAudioSha256 === item.right?.sourceAudioSha256), "DH78_EXACT_HASH_EVIDENCE_INVALID");
    assert(nonEmpty(item.featureContractId), "DH78_FEATURE_CONTRACT_INVALID");
    assert(item.left && item.right && nonEmpty(item.left.sampleId) && nonEmpty(item.right.sampleId) &&
      nonEmpty(item.left.sourceAudioSha256) && nonEmpty(item.right.sourceAudioSha256) &&
      nonEmpty(item.left.assetRef) && nonEmpty(item.right.assetRef), "DH78_AUDIO_EVIDENCE_INVALID");
    const metadata = {
      pairDistance: item.pairDistance,
      featureContractId: item.featureContractId.trim(),
      left: {
        sampleId: item.left.sampleId.trim(),
        sourceAudioSha256: item.left.sourceAudioSha256.toLowerCase(),
        assetRef: item.left.assetRef.trim()
      },
      right: {
        sampleId: item.right.sampleId.trim(),
        sourceAudioSha256: item.right.sourceAudioSha256.toLowerCase(),
        assetRef: item.right.assetRef.trim()
      }
    };
    if (pairDistance === null) {
      pairDistance = metadata.pairDistance;
      candidateKind = itemCandidateKind;
      featureContractId = metadata.featureContractId;
      left = metadata.left;
      right = metadata.right;
    } else {
      assert(metadata.pairDistance === pairDistance &&
        itemCandidateKind === candidateKind &&
        metadata.featureContractId === featureContractId &&
        metadata.left.sampleId === left.sampleId &&
        metadata.right.sampleId === right.sampleId &&
        metadata.left.sourceAudioSha256 === left.sourceAudioSha256 &&
        metadata.right.sourceAudioSha256 === right.sourceAudioSha256 &&
        metadata.left.assetRef === left.assetRef &&
        metadata.right.assetRef === right.assetRef,
      "DH78_ANNOTATION_METADATA_CONFLICT");
    }
  }
  assert(reviewerIds.size >= 2, "DH78_INDEPENDENT_REVIEWERS_REQUIRED");
  assert(Array.isArray(sourceGroupIds) && sourceGroupIds.length >= 1 && sourceGroupIds.length <= 2, "DH78_SOURCE_GROUPS_INVALID");
  const groups = sourceGroupIds.map(group => {
    assert(nonEmpty(group), "DH78_SOURCE_GROUP_ID_INVALID");
    return group.trim();
  });
  assert(new Set(groups).size === groups.length, "DH78_SOURCE_GROUP_DUPLICATE");

  let adjudicationStatus = "NONE";
  let finalAdjudicatedLabel = null;
  const unanimousDecisive = labels.size === 1 &&
    (labels.has("SAME_PERFORMANCE") || labels.has("DIFFERENT_PERFORMANCE"));
  if (adjudication !== null) {
    assert(adjudication?.schema === "DH80_HUMAN_ADJUDICATOR_DECISION_V1" &&
      adjudication.pairId === pairId &&
      adjudication.status === "ADJUDICATED_BY_HUMAN", "DH80_DECISION_INVALID");
    assert(!unanimousDecisive, "DH80_DECISION_WITHOUT_DISPUTE");
    assert(adjudication.finalLabel === "SAME_PERFORMANCE" ||
      adjudication.finalLabel === "DIFFERENT_PERFORMANCE", "DH80_FINAL_LABEL_INVALID");
    assert(nonEmpty(adjudication.adjudicatorId) &&
      !reviewerIds.has(adjudication.adjudicatorId.trim()), "DH80_ADJUDICATOR_NOT_INDEPENDENT");
    assert(nonEmpty(adjudication.rationale) &&
      typeof adjudication.decidedAt === "string" &&
      !Number.isNaN(Date.parse(adjudication.decidedAt)), "DH80_DECISION_PROVENANCE_INVALID");
    const expectedAnnotationIds = [...annotationIds].sort();
    const expectedReviewerIds = [...reviewerIds].sort();
    assert(Array.isArray(adjudication.sourceAnnotationIds) &&
      JSON.stringify([...adjudication.sourceAnnotationIds].sort()) === JSON.stringify(expectedAnnotationIds),
    "DH80_SOURCE_ANNOTATIONS_MISMATCH");
    assert(Array.isArray(adjudication.sourceReviewerIds) &&
      JSON.stringify([...adjudication.sourceReviewerIds].sort()) === JSON.stringify(expectedReviewerIds),
    "DH80_SOURCE_REVIEWERS_MISMATCH");
    adjudicationStatus = "ADJUDICATED_BY_HUMAN";
    finalAdjudicatedLabel = adjudication.finalLabel;
  } else if (!unanimousDecisive) {
    adjudicationStatus = "PENDING_ADJUDICATION";
  }

  const resolvedLabel = finalAdjudicatedLabel ??
    (unanimousDecisive ? [...labels][0] : null);
  if (candidateKind === "EXACT_SOURCE_HASH_MATCH") {
    assert(resolvedLabel === null || resolvedLabel === "SAME_PERFORMANCE", "DH78_EXACT_HASH_MUST_RESOLVE_SAME_PERFORMANCE");
  }
  if (resolvedLabel === "SAME_PERFORMANCE") {
    assert(groups.length === 1, "DH78_SAME_PERFORMANCE_REQUIRES_ONE_SOURCE_GROUP");
  } else if (resolvedLabel === "DIFFERENT_PERFORMANCE") {
    assert(groups.length === 2, "DH78_DIFFERENT_PERFORMANCE_REQUIRES_TWO_SOURCE_GROUPS");
  }

  assert(subgroups && typeof subgroups === "object" && !Array.isArray(subgroups), "DH78_SUBGROUPS_INVALID");
  return {
    pairId,
    sourceGroupIds: groups,
    pairDistance,
    candidateKind,
    annotations: annotations.map(item => ({
      reviewerId: item.reviewerId.trim(),
      label: item.label
    })),
    adjudicationStatus,
    finalAdjudicatedLabel,
    subgroups: { ...subgroups }
  };
}
