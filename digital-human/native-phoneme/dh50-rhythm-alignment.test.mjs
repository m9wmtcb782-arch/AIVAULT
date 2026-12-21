import test from "node:test";
import assert from "node:assert/strict";
import { createDH50RhythmAlignment } from "./dh50-rhythm-alignment.mjs";

const hash="a".repeat(64);
function fixture(){
 return {
  timeline:{schema:"aivault.dh49.syllable-pitch-timeline.v1",sourceAudioSha256:hash,
   syllables:[
    {syllableId:"s1",text:"你",lexicalTone:3,startMs:5,endMs:220,status:"ALIGNED",
     phones:[{expected:"n",observed:"n",startMs:5,endMs:70},{expected:"i",observed:"i",startMs:70,endMs:220}]},
    {syllableId:"s2",text:"好",lexicalTone:3,startMs:505,endMs:700,status:"ALIGNED",
     phones:[{expected:"h",observed:"h",startMs:505,endMs:560},{expected:"ao",observed:"ao",startMs:560,endMs:700}]}
   ]},
  grid:{schema:"aivault.dh50.beat-grid.v1",bpm:120,originMs:0,
   beatsPerBar:4,subdivisionsPerBeat:2,durationMs:1000}
 };
}
const visemes={n:"REST",i:"OPEN",h:"OPEN",ao:"ROUND"};

test("builds metrical grid and suggests nearest subdivision without changing acoustic timing",()=>{
 const f=fixture(),r=createDH50RhythmAlignment(f.timeline,f.grid,{phoneToViseme:visemes,toleranceMs:80});
 assert.equal(r.beatGrid.stepMs,250);
 assert.equal(r.syllables[0].suggestedGridStartMs,0);
 assert.equal(r.syllables[0].acousticStartMs,5);
 assert.equal(r.syllables[0].onsetDeviationMs,5);
 assert.equal(r.syllables[0].phoneEvents[1].startMs,70);
});

test("keeps a distant syllable onset for review instead of force-quantizing it",()=>{
 const f=fixture();f.timeline.syllables[1].startMs=390;
 f.timeline.syllables[1].endMs=700;
 f.timeline.syllables[1].phones[0].startMs=390;
 const r=createDH50RhythmAlignment(f.timeline,f.grid,{phoneToViseme:visemes,toleranceMs:30});
 assert.equal(r.syllables[1].beatMatch,"REQUIRES_REVIEW");
 assert.equal(r.syllables[1].acousticStartMs,390);
 assert.equal(r.status,"REQUIRES_REVIEW");
});

test("maps phone labels to caller-supplied visemes and flags missing mappings",()=>{
 const f=fixture(),r=createDH50RhythmAlignment(f.timeline,f.grid,{phoneToViseme:{n:"REST"}});
 assert.equal(r.syllables[0].phoneEvents[0].viseme,"REST");
 assert.equal(r.syllables[0].phoneEvents[1].viseme,"UNMAPPED");
 assert.equal(r.unmappedVisemeCount,3);
 assert.equal(r.status,"REQUIRES_REVIEW");
});

test("preserves reviewed upstream syllable status",()=>{
 const f=fixture();f.timeline.syllables[0].status="REQUIRES_REVIEW";
 const r=createDH50RhythmAlignment(f.timeline,f.grid,{phoneToViseme:visemes});
 assert.equal(r.syllables[0].status,"REQUIRES_REVIEW");
});

test("supports quarter-beat subdivision and stable grid indices",()=>{
 const f=fixture();f.grid.subdivisionsPerBeat=4;
 const r=createDH50RhythmAlignment(f.timeline,f.grid,{phoneToViseme:visemes});
 assert.equal(r.beatGrid.stepMs,125);
 assert.equal(r.gridPointCount,33);
 assert.equal(r.syllables[0].nearestGridPoint.subdivisionIndex,0);
});

test("validates BPM, source hash, syllable ordering and phone boundaries",()=>{
 const f=fixture();
 assert.throws(()=>createDH50RhythmAlignment(f.timeline,{...f.grid,bpm:0}),/BEAT_GRID_INVALID/);
 assert.throws(()=>createDH50RhythmAlignment(f.timeline,f.grid,{sourceAudioSha256:"bad"}),/SOURCE_AUDIO_SHA256_INVALID/);
 const overlap=structuredClone(f.timeline);overlap.syllables[1].startMs=100;
 assert.throws(()=>createDH50RhythmAlignment(overlap,f.grid),/SYLLABLE_TIMELINE_INVALID/);
 const badPhone=structuredClone(f.timeline);badPhone.syllables[0].phones[1].startMs=50;
 assert.throws(()=>createDH50RhythmAlignment(badPhone,f.grid),/PHONE_TIMELINE_INVALID/);
});

test("rejects invalid viseme maps and empty grids",()=>{
 const f=fixture();
 assert.throws(()=>createDH50RhythmAlignment(f.timeline,f.grid,{phoneToViseme:[]}),/VISEME_MAP_INVALID/);
 const late={...f.grid,originMs:2000};
 assert.throws(()=>createDH50RhythmAlignment(f.timeline,late),/EMPTY_BEAT_GRID/);
});
