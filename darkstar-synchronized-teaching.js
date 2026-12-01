/* Dark Star Synchronized Teaching Engine v1
 * Event input: aivault:darkstar-lesson
 * Payload: {speak?:boolean, clear?:boolean, blocks:[{type,text,narration,strokes,holdMs}]}
 * All handwriting/formula/diagram marks are SVG paths. No font-rendered handwriting.
 */
(function(w){
 'use strict';
 var runId=0, activePen=null;
 function emit(name,detail){w.dispatchEvent(new CustomEvent(name,{detail:detail||{}}));}
 function wait(ms){return new Promise(function(resolve){w.setTimeout(resolve,ms);});}
 function speak(text,enabled){
  if(!enabled||!text)return Promise.resolve();
  if(!w.speechSynthesis||!w.SpeechSynthesisUtterance){emit('aivault:darkstar-lesson-voice-unavailable',{text:text});return Promise.resolve();}
  return new Promise(function(resolve){
   var u=new w.SpeechSynthesisUtterance(String(text));u.lang='zh-TW';u.rate=0.94;u.onend=resolve;u.onerror=resolve;
   w.speechSynthesis.speak(u);
  });
 }
 function getPen(options){
  var svg=document.getElementById('thbs-handwriting-board');
  if(!svg||!w.DarkStarHandwriting)throw new Error('Dark Star SVG handwriting layer is not ready.');
  activePen=w.DarkStarHandwriting.attach(svg,Object.assign({color:'#f5f0dc',strokeWidth:3.8,duration:180,gap:8},options||{}));
  return activePen;
 }
 async function play(payload){
  var id=++runId,blocks=payload&&Array.isArray(payload.blocks)?payload.blocks:[];
  if(!blocks.length)throw new Error('Teaching payload requires a non-empty blocks array.');
  if(w.speechSynthesis)w.speechSynthesis.cancel();
  if(activePen&&typeof activePen.cancel==='function')activePen.cancel();
  var pen=getPen(payload.penOptions);
  if(payload.clear===true)pen.clear();
  var speakEnabled=payload.speak!==false;
  emit('aivault:darkstar-lesson-start',{total:blocks.length});
  for(var i=0;i<blocks.length;i++){
   if(id!==runId) return {cancelled:true,completed:i};
   var b=blocks[i]||{},type=String(b.type||'text');
   if(['text','formula','diagram','pause'].indexOf(type)<0){emit('aivault:darkstar-lesson-error',{index:i,error:'Unsupported block type: '+type});continue;}
   emit('aivault:darkstar-lesson-block-start',{index:i,total:blocks.length,type:type,text:b.text||''});
   var draw=Array.isArray(b.strokes)&&b.strokes.length?pen.append({strokes:b.strokes}):Promise.resolve();
   var voice=speak(b.narration||b.text||'',speakEnabled&&type!=='pause');
   await Promise.all([draw,voice]);
   if(id!==runId)return {cancelled:true,completed:i+1};
   if(Number(b.holdMs)>0)await wait(Math.min(10000,Number(b.holdMs)));
   emit('aivault:darkstar-lesson-block-end',{index:i,total:blocks.length,type:type});
  }
  emit('aivault:darkstar-lesson-complete',{total:blocks.length});
  return {cancelled:false,completed:blocks.length};
 }
 function stop(){
  runId++;
  if(w.speechSynthesis)w.speechSynthesis.cancel();
  if(activePen&&typeof activePen.cancel==='function')activePen.cancel();
  emit('aivault:darkstar-lesson-stopped',{});
 }
 function resume(){if(activePen)activePen.resume();}
 w.DarkStarLesson={version:'1.0.0',play:play,stop:stop,resume:resume,
  schema:{blocks:[{type:'text|formula|diagram|pause',text:'Traditional Chinese explanation or label',narration:'spoken explanation',strokes:[{d:'SVG path data for each handwritten pen stroke',x:0,y:0,scale:1,color:'#f5f0dc',strokeWidth:3.8,duration:180}],holdMs:0}]}};
 w.addEventListener('aivault:darkstar-lesson',function(e){
  play(e.detail||{}).catch(function(err){emit('aivault:darkstar-lesson-error',{error:String(err&&err.message||err)});});
 });
})(window);
