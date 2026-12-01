/* Dark Star Synchronized Teaching Engine v1.3
 * Browser event contract: aivault:darkstar-lesson
 * blocks: text | formula | diagram | pause | erase | clear
 * Text/formula blocks generate Han character paths plus native AIVAULT digit/math-symbol paths.
 * Arbitrary diagrams still require supplied stroke paths.
 */
(function(w){
 'use strict';
 var runId=0, activePen=null, activeUtterance=null, cancelCurrent=null;
 var liveQueue=Promise.resolve(), liveCursor=null, liveGeneration=0;
 var TYPES=['text','formula','diagram','pause','erase','clear'];
 function emit(name,detail){w.dispatchEvent(new CustomEvent(name,{detail:detail||{}}));}
 function wait(ms,id){
  return new Promise(function(resolve){w.setTimeout(function(){resolve(id===runId);},Math.max(0,ms));});
 }
 function getPen(options){
  var svg=document.getElementById('thbs-handwriting-board');
  if(!svg||!w.DarkStarHandwriting)throw new Error('SVG handwriting layer is not ready.');
  activePen=w.DarkStarHandwriting.attach(svg,Object.assign({color:'#f5f0dc',strokeWidth:3.8,duration:220,gap:18},options||{}));
  return activePen;
 }
 function speak(text,enabled,id){
  if(!enabled||!text)return Promise.resolve();
  if(!w.speechSynthesis||!w.SpeechSynthesisUtterance){
   emit('aivault:darkstar-lesson-voice-unavailable',{text:text});return Promise.resolve();
  }
  return new Promise(function(resolve){
   var u=new w.SpeechSynthesisUtterance(String(text));activeUtterance=u;
   u.lang='zh-TW';u.rate=0.94;u.pitch=1;
   u.onstart=function(){emit('aivault:darkstar-lesson-voice-start',{text:String(text)});};
   u.onboundary=function(e){emit('aivault:darkstar-lesson-voice-boundary',{charIndex:e.charIndex,charLength:e.charLength||0,name:e.name||''});};
   u.onend=function(){if(activeUtterance===u)activeUtterance=null;resolve(id===runId);};
   u.onerror=function(){if(activeUtterance===u)activeUtterance=null;resolve(id===runId);};
   w.speechSynthesis.speak(u);
  });
 }
 async function play(payload){
  if(cancelCurrent)cancelCurrent();
  if(activePen&&typeof activePen.cancel==='function')activePen.cancel();
  var id=++runId,blocks=payload&&Array.isArray(payload.blocks)?payload.blocks:[];
  liveGeneration++;liveQueue=Promise.resolve();liveCursor={x:Number(payload.x)||24,y:Number(payload.y)||120};
  var layoutCursor={x:Number(payload.x)||24,y:Number(payload.y)||120};
  var layoutOptions=payload.layout||{};
  var cancelResolve;
  var cancelled=new Promise(function(resolve){cancelResolve=resolve;});
  var cancel=function(){cancelResolve({cancelled:true});};
  cancelCurrent=cancel;
  if(!blocks.length)throw new Error('Teaching payload requires a non-empty blocks array.');
  if(w.speechSynthesis)w.speechSynthesis.cancel();
  var pen=getPen(payload.penOptions);
  if(payload.clear===true){pen.clear();liveCursor={x:Number(payload.x)||24,y:Number(payload.y)||120};}
  var voiceEnabled=payload.speak!==false;
  emit('aivault:darkstar-lesson-start',{total:blocks.length,source:payload.source||'unspecified'});
  for(var i=0;i<blocks.length;i++){
   if(id!==runId)return {cancelled:true,completed:i};
   var b=blocks[i]||{},type=String(b.type||'text');
   if(TYPES.indexOf(type)<0){emit('aivault:darkstar-lesson-error',{index:i,error:'Unsupported block type: '+type});continue;}
   emit('aivault:darkstar-lesson-block-start',{index:i,total:blocks.length,type:type,text:b.text||'',narration:b.narration||''});
   if(type==='erase'){
    var erased=await Promise.race([pen.erase({duration:Math.max(100,Number(b.duration)||850)}).then(function(){return {done:true};}),cancelled]);
    if(erased.cancelled)return {cancelled:true,completed:i};
   }else if(type==='clear'){
    pen.clear();
   }else if(type==='pause'){
    var pauseResult=await Promise.race([wait(Math.min(30000,Math.max(0,Number(b.holdMs)||500)),id).then(function(){return {done:true};}),cancelled]);
    if(pauseResult.cancelled||id!==runId)return {cancelled:true,completed:i};
   }else{
    var strokes=Array.isArray(b.strokes)?b.strokes:[];
    var glyphOptions=null;
    if(!strokes.length&&(type==='text'||type==='formula')&&w.DarkStarTraditionalHandwriting){
     glyphOptions=Object.assign({x:layoutCursor.x,y:layoutCursor.y,fontSize:42,color:'#f5f0dc',duration:72},layoutOptions,b.layout||{});
     var glyphGenerator=(type==='formula'&&typeof w.DarkStarTraditionalHandwriting.createFormulaStrokes==='function')?w.DarkStarTraditionalHandwriting.createFormulaStrokes:w.DarkStarTraditionalHandwriting.createStrokes;
     var glyphResult=await glyphGenerator(b.text||b.narration||'',glyphOptions);
     strokes=glyphResult.strokes;
     layoutCursor={x:Number(payload.x)||24,y:(glyphResult.cursor&&glyphResult.cursor.y||layoutCursor.y)+Number(glyphOptions.lineHeight||63)};
     if(glyphResult.missing.length)emit('aivault:darkstar-lesson-warning',{index:i,type:type,message:'以下字元沒有筆順資料，未冒充手寫：'+glyphResult.missing.join('')});
    }
    var voice=speak(b.narration||b.text||'',voiceEnabled,id);
    if((type==='text'||type==='formula'||type==='diagram')&&!strokes.length){
     emit('aivault:darkstar-lesson-warning',{index:i,type:type,message:'沒有可用筆畫路徑；未將一般字體冒充手寫。'});
    }
    var draw=strokes.length?pen.append({strokes:strokes}):Promise.resolve();
    var results=await Promise.race([Promise.all([draw,voice]).then(function(){return {done:true};}),cancelled]);
    if(results.cancelled||id!==runId)return {cancelled:true,completed:i+1};
   }
   if(id!==runId)return {cancelled:true,completed:i+1};
   if(Number(b.holdMs)>0){var hold=await Promise.race([wait(Math.min(30000,Number(b.holdMs)),id).then(function(){return {done:true};}),cancelled]);if(hold.cancelled||id!==runId)return {cancelled:true,completed:i+1};}
   emit('aivault:darkstar-lesson-block-end',{index:i,total:blocks.length,type:type});
  }
  emit('aivault:darkstar-lesson-complete',{total:blocks.length});
  if(cancelCurrent===cancel)cancelCurrent=null;
  return {cancelled:false,completed:blocks.length};
 }
 function stop(){
  runId++;liveGeneration++;liveQueue=Promise.resolve();
  if(cancelCurrent){var cancel=cancelCurrent;cancelCurrent=null;cancel();}
  if(w.speechSynthesis)w.speechSynthesis.cancel();
  activeUtterance=null;
  if(activePen&&typeof activePen.cancel==='function')activePen.cancel();
  emit('aivault:darkstar-lesson-stopped',{});
 }
 function appendLiveText(text,options){
  options=options||{};var chunk=String(text==null?'':text);if(!chunk)return liveQueue;
  var generation=liveGeneration;
  liveQueue=liveQueue.then(async function(){
   if(generation!==liveGeneration)return;
   if(!liveCursor)liveCursor={x:Number(options.x)||24,y:Number(options.y)||150};
   var glyph=w.DarkStarTraditionalHandwriting;
   if(!glyph)throw new Error('Traditional handwriting engine is not loaded.');
   var glyphOptions=Object.assign({x:liveCursor.x,y:liveCursor.y,fontSize:42,lineHeight:63,color:'#f5f0dc',duration:72},options);
   var make=typeof glyph.createFormulaStrokes==='function'?glyph.createFormulaStrokes:glyph.createStrokes;
   var result=await make(chunk,glyphOptions);
   if(generation!==liveGeneration)return;
   var audioWindow=options.audioWindow&&Number(options.audioWindow.startEpochMs)>0&&Number(options.audioWindow.endEpochMs)>Number(options.audioWindow.startEpochMs)?options.audioWindow:null;
   var syncMode=audioWindow?'approximate-audio-window':'transcript-arrival-fallback';
   if(audioWindow&&Date.now()>Number(audioWindow.endEpochMs)+100)syncMode='audio-window-expired-fallback';
   if(audioWindow){
    var waitMs=Number(audioWindow.startEpochMs)-Date.now();
    if(waitMs>0)await new Promise(function(resolve){w.setTimeout(resolve,Math.min(waitMs,3000));});
    if(generation!==liveGeneration)return;
    var windowMs=Math.max(0,Number(audioWindow.endEpochMs)-Math.max(Date.now(),Number(audioWindow.startEpochMs)));
    if(result.strokes.length&&windowMs>=120){
     var perStroke=Math.max(24,Math.min(110,windowMs/result.strokes.length));
     result.strokes.forEach(function(stroke){stroke.duration=perStroke;});
    }
   }
   var pen=activePen||getPen(options.penOptions);
   if(result.strokes.length)await pen.append({strokes:result.strokes});
   if(generation!==liveGeneration)return;
   liveCursor=result.cursor;
   emit('aivault:darkstar-live-ink-chunk',{characters:Array.from(chunk).length,strokes:result.strokes.length,missing:result.missing||[],syncMode:syncMode,audioWindow:audioWindow||null});
  }).catch(function(err){emit('aivault:darkstar-live-ink-error',{error:String(err&&err.message||err)});});
  return liveQueue;
 }
 function finishLiveTurn(){
  var generation=liveGeneration;
  liveQueue=liveQueue.then(function(){
   if(generation!==liveGeneration)return;
   var size=42,lineHeight=63;
   liveCursor={x:24,y:(liveCursor?liveCursor.y:150)+lineHeight};
   emit('aivault:darkstar-live-ink-turn-complete',{cursor:liveCursor});
  });
  return liveQueue;
 }
 function resetLiveInk(options){
  options=options||{};liveGeneration++;liveQueue=Promise.resolve();
  liveCursor={x:Number(options.x)||24,y:Number(options.y)||150};
 }
 function resume(){if(activePen)activePen.resume();}
 function registerStrokeProvider(provider){
  if(typeof provider!=='function')throw new TypeError('Stroke provider must be a function.');
  w.DarkStarLessonStrokeProvider=provider;
 }
 async function playAnswer(answer,options){
  if(typeof answer==='string')throw new Error('Answer must be structured blocks; plain text is not automatically converted into handwritten glyphs.');
  var p=Object.assign({},options||{},{blocks:answer&&answer.blocks});
  return play(p);
 }
 w.DarkStarLesson={version:'1.4.0',play:play,playAnswer:playAnswer,stop:stop,resume:resume,appendLiveText:appendLiveText,finishLiveTurn:finishLiveTurn,resetLiveInk:resetLiveInk,registerStrokeProvider:registerStrokeProvider,
  schema:{blocks:[{type:'text|formula|diagram|pause|erase|clear',text:'Traditional Chinese explanation',narration:'spoken explanation',strokes:[{d:'SVG path data for one pen stroke',x:0,y:0,scale:1,color:'#f5f0dc',strokeWidth:3.8,duration:220,delay:0,group:'explanation'}],holdMs:0,duration:850}]}};
 w.addEventListener('aivault:darkstar-lesson',function(e){
  play(e.detail||{}).catch(function(err){emit('aivault:darkstar-lesson-error',{error:String(err&&err.message||err)});});
 });
})(window);
