/* Dark Star Traditional Chinese Stroke Writer
 * Uses the open hanzi-writer-data 2.0.1 medians dataset (Arphic Public License).
 * Median paths are animated as pen strokes; no browser font/text node is used.
 * This reproduces standardized stroke-order centerlines, not a unique human's handwriting.
 */
(function(w){
 'use strict';
 var VERSION='1.0.0';
 var DATA_BASE='https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1/';
 var cache=Object.create(null);
 var unsupported=/[\\s，。！？、；：,.!?;:「」『』（）()【】《》〈〉「」—…·]/;
 function emit(name,detail){w.dispatchEvent(new CustomEvent(name,{detail:detail||{}}));}
 function loadCharacter(ch){
  if(cache[ch])return cache[ch];
  cache[ch]=fetch(DATA_BASE+encodeURIComponent(ch)+'.json',{mode:'cors',credentials:'omit'})
   .then(function(res){if(!res.ok)throw new Error('字形資料 HTTP '+res.status+'：'+ch);return res.json();})
   .then(function(data){
    if(!data||!Array.isArray(data.medians)||!data.medians.length)throw new Error('沒有可用筆順中線：'+ch);
    return data;
   }).catch(function(err){delete cache[ch];throw err;});
  return cache[ch];
 }
 function smoothMedian(points,scale){
  if(!Array.isArray(points)||!points.length)return '';
  var p=points.map(function(v){return [Number(v[0])*scale,(900-Number(v[1]))*scale];});
  if(p.length===1)return 'M'+p[0][0].toFixed(2)+' '+p[0][1].toFixed(2);
  var d='M'+p[0][0].toFixed(2)+' '+p[0][1].toFixed(2);
  for(var i=1;i<p.length-1;i++){
   var mx=(p[i][0]+p[i+1][0])/2,my=(p[i][1]+p[i+1][1])/2;
   d+=' Q'+p[i][0].toFixed(2)+' '+p[i][1].toFixed(2)+' '+mx.toFixed(2)+' '+my.toFixed(2);
  }
  var last=p[p.length-1];
  d+=' L'+last[0].toFixed(2)+' '+last[1].toFixed(2);
  return d;
 }
 async function createStrokes(text,options){
  options=options||{};
  text=String(text==null?'':text);
  var size=Math.max(18,Math.min(100,Number(options.fontSize)||42));
  var scale=size/900, x=Number(options.x==null?24:options.x), baseline=Number(options.y==null?120:options.y);
  var startX=x, lineHeight=Number(options.lineHeight)||Math.round(size*1.5);
  var advance=Number(options.advance)||Math.round(size*1.18);
  var maxWidth=Number(options.maxWidth)||Math.max(advance,w.innerWidth-startX-24);
  var color=options.color||'#f5f0dc', width=Number(options.strokeWidth)||Math.max(1.5,size*0.055);
  var duration=Math.max(35,Number(options.duration)||72), strokes=[], missing=[], used=0;
  var chars=Array.from(text);
  for(var i=0;i<chars.length;i++){
   var ch=chars[i];
   if(ch==='\n'){x=startX;baseline+=lineHeight;continue;}
   if(/\\s/.test(ch)){x+=advance*0.55;continue;}
   if(unsupported.test(ch)){x+=advance*0.55;continue;}
   if(x+advance>startX+maxWidth){x=startX;baseline+=lineHeight;}
   try{
    var data=await loadCharacter(ch);
    data.medians.forEach(function(median,j){
     var d=smoothMedian(median,scale);
     if(!d)return;
     strokes.push({d:d,x:x,y:baseline-size,strokeWidth:width,color:color,duration:duration,group:'hanzi-'+ch+'-'+j});
    });
    used++;
   }catch(err){missing.push(ch);}
   x+=advance;
  }
  return {strokes:strokes,missing:Array.from(new Set(missing)),usedCharacters:used,totalCharacters:chars.length,
   source:'hanzi-writer-data@2.0.1 / Make Me a Hanzi / Arphic Public License'};
 }
 async function writeText(text,options){
  options=options||{};
  var result=await createStrokes(text,options);
  var svg=options.svg||document.getElementById('thbs-handwriting-board');
  if(!svg||!w.DarkStarHandwriting)throw new Error('暗星手寫 SVG 引擎尚未載入。');
  var pen=w.DarkStarHandwriting.attach(svg,{color:options.color||'#f5f0dc',strokeWidth:options.strokeWidth||2.4,duration:options.duration||72,gap:0});
  if(result.strokes.length)await pen.append({strokes:result.strokes});
  emit('aivault:darkstar-glyphs-written',result);
  if(result.missing.length)emit('aivault:darkstar-glyphs-missing',{characters:result.missing});
  return result;
 }
 w.DarkStarTraditionalHandwriting={
  version:VERSION,source:'hanzi-writer-data@2.0.1',license:'Arphic Public License',
  createStrokes:createStrokes,writeText:writeText,clearCache:function(){cache=Object.create(null);}
 };
})(window);
