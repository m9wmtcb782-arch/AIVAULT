/**
 * DH-63 — Rights-cleared singing separation benchmark manifest.
 * Metadata validation only: no audio ingestion, storage, rights adjudication or evaluation.
 */
export const DH63_SCHEMA="aivault.dh63.separation-benchmark-manifest.v1";
const SHA=/^[a-f0-9]{64}$/i;
const ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/;
const SPLITS=new Set(["development","validation","test"]);
const RIGHTS=new Set(["original_recording","explicit_consent","public_domain","licensed"]);
const fail=(path,code)=>({path,code});
const obj=v=>!!v&&typeof v==="object"&&!Array.isArray(v);
const str=v=>typeof v==="string"&&v.trim().length>0;
const hash=v=>typeof v==="string"&&SHA.test(v);
const date=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+"T00:00:00Z"));

export function validateDH63Manifest(manifest){
  const errors=[];
  if(!obj(manifest))return {ok:false,errors:[fail("$","MANIFEST_OBJECT_REQUIRED")]};
  if(manifest.schema!==DH63_SCHEMA)errors.push(fail("$.schema","SCHEMA_INVALID"));
  if(!str(manifest.datasetId)||!ID.test(manifest.datasetId))errors.push(fail("$.datasetId","DATASET_ID_INVALID"));
  if(!date(manifest.createdOn))errors.push(fail("$.createdOn","DATE_INVALID"));
  if(!Array.isArray(manifest.samples))return {ok:false,errors:[...errors,fail("$.samples","SAMPLES_ARRAY_REQUIRED")]};
  if(manifest.samples.length>500)errors.push(fail("$.samples","SAMPLE_LIMIT_500"));
  const ids=new Set(),audioHashes=new Set(),stemHashes=new Set(),speakerSplit=new Map();
  const sampleSplit=new Map();
  manifest.samples.forEach((s,i)=>{
    const p="$.samples["+i+"]";
    if(!obj(s)){errors.push(fail(p,"SAMPLE_OBJECT_REQUIRED"));return;}
    if(!str(s.sampleId)||!ID.test(s.sampleId))errors.push(fail(p+".sampleId","SAMPLE_ID_INVALID"));
    else if(ids.has(s.sampleId))errors.push(fail(p+".sampleId","DUPLICATE_SAMPLE_ID"));
    else ids.add(s.sampleId);
    if(!str(s.corpusSampleId)||!ID.test(s.corpusSampleId))errors.push(fail(p+".corpusSampleId","DH39_SAMPLE_REFERENCE_REQUIRED"));
    if(!hash(s.sourceAudioSha256))errors.push(fail(p+".sourceAudioSha256","SOURCE_AUDIO_SHA256_REQUIRED"));
    else if(audioHashes.has(s.sourceAudioSha256.toLowerCase()))errors.push(fail(p+".sourceAudioSha256","DUPLICATE_SOURCE_AUDIO"));
    else audioHashes.add(s.sourceAudioSha256.toLowerCase());
    if(!obj(s.referenceStems))errors.push(fail(p+".referenceStems","REFERENCE_STEMS_REQUIRED"));
    else {
      for(const key of ["vocalSha256","accompanimentSha256"]){
        const value=s.referenceStems[key];
        if(!hash(value))errors.push(fail(p+".referenceStems."+key,"REFERENCE_STEM_SHA256_REQUIRED"));
        else if(stemHashes.has(value.toLowerCase()))errors.push(fail(p+".referenceStems."+key,"DUPLICATE_REFERENCE_STEM_HASH"));
        else stemHashes.add(value.toLowerCase());
      }
      if(s.referenceStems.vocalSha256&&s.referenceStems.vocalSha256.toLowerCase()===s.referenceStems.accompanimentSha256?.toLowerCase())
        errors.push(fail(p+".referenceStems","REFERENCE_STEM_HASHES_MUST_DIFFER"));
    }
    if(!Number.isInteger(s.sampleRateHz)||s.sampleRateHz<8000||s.sampleRateHz>48000)errors.push(fail(p+".sampleRateHz","SAMPLE_RATE_INVALID"));
    if(!Number.isInteger(s.durationMs)||s.durationMs<1000||s.durationMs>600000)errors.push(fail(p+".durationMs","DURATION_1S_TO_10MIN_REQUIRED"));
    if(!str(s.speakerId)||!ID.test(s.speakerId)||/(^|[._:-])(name|email|phone|address)([._:-]|$)/i.test(s.speakerId))errors.push(fail(p+".speakerId","PSEUDONYMOUS_SPEAKER_ID_REQUIRED"));
    if(!SPLITS.has(s.split))errors.push(fail(p+".split","SPLIT_INVALID"));
    if(str(s.speakerId)&&SPLITS.has(s.split)){
      const previous=speakerSplit.get(s.speakerId);
      if(previous&&previous!==s.split)errors.push(fail(p+".speakerId","SPEAKER_LEAKAGE_ACROSS_SPLITS"));
      else speakerSplit.set(s.speakerId,s.split);
    }
    if(str(s.corpusSampleId)&&SPLITS.has(s.split)){
      const previous=sampleSplit.get(s.corpusSampleId);
      if(previous&&previous!==s.split)errors.push(fail(p+".corpusSampleId","CORPUS_SAMPLE_LEAKAGE_ACROSS_SPLITS"));
      else sampleSplit.set(s.corpusSampleId,s.split);
    }
    if(!obj(s.rights))errors.push(fail(p+".rights","RIGHTS_DECLARATION_REQUIRED"));
    else {
      if(!RIGHTS.has(s.rights.basis))errors.push(fail(p+".rights.basis","RIGHTS_BASIS_INVALID"));
      if(!str(s.rights.evidenceRef))errors.push(fail(p+".rights.evidenceRef","RIGHTS_EVIDENCE_REFERENCE_REQUIRED"));
      if(s.rights.consentConfirmed!==true)errors.push(fail(p+".rights.consentConfirmed","CONSENT_NOT_CONFIRMED"));
      if(s.rights.separationEvaluationApproved!==true)errors.push(fail(p+".rights.separationEvaluationApproved","SEPARATION_EVALUATION_SCOPE_REQUIRED"));
      if(s.rights.modelTrainingApproved!==true&&s.rights.modelTrainingApproved!==false)errors.push(fail(p+".rights.modelTrainingApproved","MODEL_TRAINING_SCOPE_BOOLEAN_REQUIRED"));
    }
    if(!obj(s.review)||s.review.status!=="approved"||!str(s.review.reviewerId)||!date(s.review.reviewedOn))
      errors.push(fail(p+".review","INDEPENDENT_REVIEW_APPROVAL_REQUIRED"));
    if(s.audioAlignmentVerified!==true)errors.push(fail(p+".audioAlignmentVerified","SAMPLE_ALIGNED_REFERENCE_STEMS_REQUIRED"));
    if(s.vocalStemIsolationVerified!==true||s.accompanimentStemIsolationVerified!==true)
      errors.push(fail(p+".stemIsolation","INDEPENDENT_STEM_ISOLATION_REVIEW_REQUIRED"));
  });
  const splitCounts={development:0,validation:0,test:0};
  for(const s of manifest.samples)if(SPLITS.has(s?.split))splitCounts[s.split]++;
  if(splitCounts.test===0)errors.push(fail("$.samples","TEST_SPLIT_REQUIRED"));
  return {ok:errors.length===0,errors,sampleCount:manifest.samples.length,splitCounts};
}

/**
 * Cross-check a DH63 row against its separately supplied DH39 sample.
 * DH39 validator remains the authority for its own schema; this function
 * checks only the fields needed to bind identity, recording and approval.
 */
export function validateDH63CorpusLink(row,corpusSample){
  const errors=[];
  if(!obj(row)||!obj(corpusSample))return {ok:false,errors:[fail("$","ROW_AND_DH39_SAMPLE_REQUIRED")]};
  if(row.corpusSampleId!==corpusSample.sampleId)errors.push(fail("$.corpusSampleId","DH39_SAMPLE_ID_MISMATCH"));
  if(row.sourceAudioSha256?.toLowerCase()!==corpusSample.audio?.sha256?.toLowerCase())errors.push(fail("$.sourceAudioSha256","DH39_AUDIO_HASH_MISMATCH"));
  if(corpusSample.annotation?.status!=="approved"||!str(corpusSample.annotation?.provenance?.reviewerId))
    errors.push(fail("$.corpusSampleId","DH39_ANNOTATION_NOT_APPROVED"));
  if(corpusSample.rights?.consentConfirmed!==true||!str(corpusSample.rights?.evidenceRef))
    errors.push(fail("$.corpusSampleId","DH39_RIGHTS_NOT_CONFIRMED"));
  if(!["singing","mixed"].includes(corpusSample.recording?.mode))
    errors.push(fail("$.corpusSampleId","DH39_RECORDING_NOT_SINGING_OR_MIXED"));
  return {ok:errors.length===0,errors};
}
