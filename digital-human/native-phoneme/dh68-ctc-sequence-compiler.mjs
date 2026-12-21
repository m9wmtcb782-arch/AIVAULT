/**
 * DH-68: compile DH-40 reviewed annotation exports + full DH-42/DH-44
 * Mel frames into DH-66 sequence-level CTC samples. Local-only.
 */
const finite=Number.isFinite, SHA256=/^[a-f0-9]{64}$/i;
const RIGHTS=new Set(["original_recording","explicit_consent","public_domain","licensed"]);
const NON_PHONE_KINDS=new Set(["breath","sustain","vibrato","melisma","other"]);
function assert(ok,code,Type=TypeError){if(!ok)throw new Type(code)}
function requiredText(v,code){assert(typeof v==="string"&&v.trim(),code);return v.trim()}
function buildContext(frames,bins,radius,edgeMode){return frames.map((frame,index)=>{const features=[];for(let offset=-radius;offset<=radius;offset++){let source=index+offset;if(source<0||source>=frames.length){if(edgeMode==="replicate")source=Math.max(0,Math.min(frames.length-1,source));else{features.push(...new Array(bins).fill(0));continue}}features.push(...frames[source].mel)}return{features}})}
export function compileDh68CtcSequenceSample({annotationDocument,spectrum,sourceAudioSha256,phoneInventory,contextRadius=3,edgeMode="replicate",minAnnotationConfidence=.8}={}){
 const doc=annotationDocument;assert(doc&&doc.schemaVersion==="1.0.0","DH68_ANNOTATION_DOCUMENT_REQUIRED");
 const audio=doc.audio,rights=doc.rights,recording=doc.recording,annotation=doc.annotation;
 assert(SHA256.test(sourceAudioSha256??""),"DH68_SOURCE_AUDIO_HASH_REQUIRED");
 assert(audio?.sha256===sourceAudioSha256,"DH68_SOURCE_AUDIO_HASH_MISMATCH");
 assert(SHA256.test(audio.sha256??""),"DH68_ANNOTATION_AUDIO_HASH_INVALID");
 assert(Number.isInteger(audio.durationMs)&&audio.durationMs>0,"DH68_AUDIO_DURATION_INVALID");
 assert(spectrum&&["CPU_STFT_MEL_AUTOCORRELATION","CPU_STFT_MEL_AUTOCORRELATION_CHUNKED"].includes(spectrum.method),"DH68_SPECTRUM_METHOD_UNSUPPORTED");
 assert(Number.isInteger(spectrum.sampleRate)&&spectrum.sampleRate===audio.sampleRateHz,"DH68_SAMPLE_RATE_MISMATCH");
 assert(Math.abs(spectrum.durationMs-audio.durationMs)<=2,"DH68_SPECTRUM_DURATION_MISMATCH");
 assert(Number.isInteger(spectrum.melBins)&&spectrum.melBins>=8&&spectrum.melBins<=128,"DH68_MEL_BINS_INVALID");
 assert(finite(spectrum.frameMs)&&finite(spectrum.hopMs)&&spectrum.frameMs>0&&spectrum.hopMs>0,"DH68_FRAME_TIMING_INVALID");
 assert(Array.isArray(spectrum.frames)&&spectrum.frames.length>=1&&spectrum.frames.length<=6000,"DH68_SPECTRUM_FRAMES_INVALID");
 assert(Number.isInteger(contextRadius)&&contextRadius>=1&&contextRadius<=10,"DH68_CONTEXT_RADIUS_INVALID",RangeError);
 assert(["replicate","zero"].includes(edgeMode),"DH68_EDGE_MODE_INVALID");
 assert(finite(minAnnotationConfidence)&&minAnnotationConfidence>=0&&minAnnotationConfidence<=1,"DH68_MIN_CONFIDENCE_INVALID",RangeError);
 const bins=spectrum.melBins;let previous=-Infinity;
 for(const frame of spectrum.frames){assert(finite(frame.centerMs)&&frame.centerMs>previous,"DH68_FRAME_TIMESTAMPS_INVALID");assert(Array.isArray(frame.mel)&&frame.mel.length===bins&&frame.mel.every(finite),"DH68_MEL_FRAME_INVALID");previous=frame.centerMs}
 assert(rights&&RIGHTS.has(rights.basis),"DH68_RIGHTS_BASIS_REQUIRED");
 requiredText(rights.evidenceRef,"DH68_RIGHTS_EVIDENCE_REFERENCE_REQUIRED");
 assert(/\btrain(?:ing)?\b/i.test(requiredText(rights.usageScope,"DH68_TRAINING_USAGE_SCOPE_REQUIRED")),"DH68_TRAINING_USAGE_SCOPE_REQUIRED");
 assert(rights.consentConfirmed===true,"DH68_CONSENT_DECLARATION_REQUIRED");
 const speakerId=requiredText(recording?.speakerId,"DH68_SPEAKER_ID_REQUIRED");
 assert(!/(^|[._:-])(name|email|phone|address)([._:-]|$)/i.test(speakerId),"DH68_POTENTIAL_DIRECT_IDENTIFIER");
 assert(["speech","singing","mixed"].includes(recording?.mode),"DH68_RECORDING_MODE_INVALID");
 assert(annotation?.status==="approved","DH68_ANNOTATION_NOT_APPROVED");
 requiredText(annotation?.provenance?.annotatorId,"DH68_ANNOTATOR_ID_REQUIRED");requiredText(annotation?.provenance?.reviewerId,"DH68_REVIEWER_ID_REQUIRED");
 assert(Array.isArray(annotation.units)&&annotation.units.length>0,"DH68_ANNOTATION_UNITS_REQUIRED");
 assert(Array.isArray(phoneInventory)&&phoneInventory.length>=2&&phoneInventory.length<=256&&phoneInventory.every(p=>typeof p==="string"&&p.trim())&&new Set(phoneInventory).size===phoneInventory.length,"DH68_PHONE_INVENTORY_INVALID");
 const phoneIds=new Map(phoneInventory.map((p,i)=>[p,i])),sequence=[];let lastEnd=-1;
 for(let i=0;i<annotation.units.length;i++){const unit=annotation.units[i];assert(unit&&finite(unit.startMs)&&finite(unit.endMs)&&unit.startMs>=0&&unit.endMs>unit.startMs&&unit.endMs<=audio.durationMs,"DH68_ANNOTATION_TIME_INVALID:"+i,RangeError);assert(unit.startMs>=lastEnd,"DH68_ANNOTATIONS_OVERLAP_OR_UNSORTED:"+i,RangeError);lastEnd=unit.endMs;if(NON_PHONE_KINDS.has(unit.kind))continue;assert(unit.kind==="phoneme","DH68_ONLY_PHONE_SEQUENCE_UNITS_SUPPORTED");const phone=requiredText(unit.phone,"DH68_PHONE_LABEL_REQUIRED:"+i);assert(phoneIds.has(phone),"DH68_PHONE_NOT_IN_INVENTORY:"+phone);assert(finite(unit.confidence)&&unit.confidence>=minAnnotationConfidence&&unit.confidence<=1,"DH68_PHONE_CONFIDENCE_BELOW_THRESHOLD:"+i);sequence.push(phoneIds.get(phone))}
 assert(sequence.length>0&&sequence.length<=240,"DH68_PHONE_SEQUENCE_INVALID");
 const repeated=sequence.reduce((n,id,i)=>n+(i>0&&id===sequence[i-1]?1:0),0);assert(spectrum.frames.length>=sequence.length+repeated,"DH68_CTC_SEQUENCE_EXCEEDS_FRAME_CAPACITY");
 const frames=buildContext(spectrum.frames,bins,contextRadius,edgeMode),dimension=bins*(contextRadius*2+1);
 return {schemaVersion:"1.0.0",method:"DH66_REVIEWED_SEQUENCE_SAMPLE",sampleId:requiredText(doc.sampleId,"DH68_SAMPLE_ID_REQUIRED"),speakerId,sourceAudioSha256:sourceAudioSha256.toLowerCase(),rightsGate:"PASSED_DECLARATIONS_ONLY",annotationGate:"APPROVED_HUMAN_SEQUENCE",featureSpec:{type:"DH49_CONTEXT_LOG_MEL",dimension,baseMelBins:bins,contextRadius,edgeMode,melBins:bins,frameMs:spectrum.frameMs,hopMs:spectrum.hopMs,sampleRate:spectrum.sampleRate},phoneInventory:phoneInventory.slice(),frames,phoneIds:sequence,source:{compiler:"DH68",spectrumMethod:spectrum.method,sourceFrameCount:spectrum.frames.length,annotationUnitCount:annotation.units.length,sequencePhoneCount:sequence.length,excludedNonPhoneUnits:annotation.units.filter(u=>NON_PHONE_KINDS.has(u.kind)).length},modelTraining:false,modelInference:false,audioUploaded:false,limitations:["This compiler converts reviewed labels; it does not recognize speech or singing.","All Mel frames are retained for CTC; DH-47 filtered frame targets are intentionally not reused.","Rights and consent fields are declarations, not independent legal verification.","Phone boundaries are used only to order the reviewed sequence; DH-66 receives no frame-level labels.","Real-corpus quality and singing accuracy remain unverified."]};
}
