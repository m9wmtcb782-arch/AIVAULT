/* Dark Star Traditional Chinese + Numeric + Math Stroke Writer
 * Han characters: hanzi-writer-data 2.0.1 medians (Arphic Public License).
 * Digits/operators: original normalized SVG centreline paths authored for AIVAULT.
 * Every output is a pen path; no font/text rendering is used.
 */
(function(w){
 'use strict';
 var VERSION='1.1.0', DATA_BASE='https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1/';
 var cache=Object.create(null), skip=/[\s，。！？、；：,.!?;:「」『』（）()【】《》〈〉—…·]/;
 var fullwidth={'０':'0','１':'1','２':'2','３':'3','４':'4','５':'5','６':'6','７':'7','８':'8','９':'9',
  '＋':'+','－':'−','＝':'=','＜':'<','＞':'>','％':'%','／':'/','（':'(','）':')','［':'[','］':']'};
 /* Each array item is one physical pen stroke in a 900 x 900 glyph cell.
    Paths are deliberately simple blackboard handwriting, not font outlines. */
 var GLYPHS={
  '0':['M450 105 C270 105 170 245 170 450 C170 655 270 795 450 795 C630 795 730 655 730 450 C730 245 630 105 450 105 Z'],
  '1':['M320 270 L455 115 L455 790'],
  '2':['M185 285 C215 155 335 95 470 110 C625 125 725 245 700 365 C680 465 565 545 455 625 L205 790 L730 790'],
  '3':['M205 185 C330 95 555 85 675 210 C770 310 680 425 485 450 C675 455 765 570 680 690 C570 825 330 825 190 710'],
  '4':['M585 790 L585 115 L165 570 L755 570'],
  '5':['M700 125 L270 125 L235 405 C340 345 510 345 625 435 C790 565 710 765 535 800 C390 830 255 775 180 685'],
  '6':['M660 145 C500 65 300 170 210 380 C115 600 235 795 445 800 C625 805 735 675 690 535 C650 405 490 365 355 430 C255 480 205 565 205 565'],
  '7':['M155 135 L755 135 L355 790'],
  '8':['M450 450 C285 420 235 335 265 235 C295 130 385 95 470 110 C585 130 650 220 620 315 C590 405 515 440 450 450 C300 465 205 555 230 670 C255 790 365 820 470 795 C605 765 680 675 650 570 C625 480 535 455 450 450'],
  '9':['M690 455 C630 555 520 590 390 555 C205 505 165 315 260 190 C365 55 585 100 680 245 C785 405 690 660 485 790'],
  '+':['M450 205 L450 695','M205 450 L695 450'],
  '−':['M205 450 L695 450'],'-':['M205 450 L695 450'],
  '×':['M235 235 L665 665','M665 235 L235 665'],'*':['M235 235 L665 665','M665 235 L235 665'],
  '/':['M680 135 L220 765'],'÷':['M205 450 L695 450','M450 205 C425 205 405 225 405 250 C405 275 425 295 450 295 C475 295 495 275 495 250 C495 225 475 205 450 205 Z','M450 605 C425 605 405 625 405 650 C405 675 425 695 450 695 C475 695 495 675 495 650 C495 625 475 605 450 605 Z'],
  '=':['M205 350 L695 350','M205 550 L695 550'],
  '≠':['M205 350 L695 350','M205 550 L695 550','M650 180 L250 720'],
  '<':['M680 190 L220 450 L680 710'],'>':['M220 190 L680 450 L220 710'],
  '≤':['M680 160 L220 430 L680 700','M205 790 L695 790'],
  '≥':['M220 160 L680 430 L220 700','M205 790 L695 790'],
  '±':['M450 105 L450 505','M250 305 L650 305','M205 700 L695 700'],
  '%':['M230 190 C155 190 125 260 155 320 C190 390 285 390 325 320 C365 250 315 190 230 190 Z','M675 580 C600 580 570 650 600 710 C635 780 730 780 770 710 C810 640 760 580 675 580 Z','M700 145 L200 755'],
  '(':['M610 105 C390 235 340 660 610 795'],')':['M290 105 C510 235 560 660 290 795'],
  '[':['M620 110 L350 110 L350 790 L620 790'],']':['M280 110 L550 110 L550 790 L280 790'],
  '√':['M100 500 L250 650 L390 210 L475 790 L800 790'],
  'π':['M180 250 L720 250','M330 250 L270 700','M600 250 L540 700'],
  '∞':['M450 450 C335 260 175 270 155 430 C130 620 330 670 450 450 C570 230 770 280 745 465 C720 650 545 635 450 450'],
  '≈':['M190 365 C300 245 420 485 540 365 C620 285 690 315 740 355','M190 565 C300 445 420 685 540 565 C620 485 690 515 740 555'],
  '∴':['M450 165 C425 165 405 185 405 210 C405 235 425 255 450 255 C475 255 495 235 495 210 C495 185 475 165 450 165 Z','M230 610 C205 610 185 630 185 655 C185 680 205 700 230 700 C255 700 275 680 275 655 C275 630 255 610 230 610 Z','M670 610 C645 610 625 630 625 655 C625 680 645 700 670 700 C695 700 715 680 715 655 C715 630 695 610 670 610 Z'],
  '∵':['M450 645 C425 645 405 665 405 690 C405 715 425 735 450 735 C475 735 495 715 495 690 C495 665 475 645 450 645 Z','M230 165 C205 165 185 185 185 210 C185 235 205 255 230 255 C255 255 275 235 275 210 C275 185 255 165 230 165 Z','M670 165 C645 165 625 185 625 210 C625 235 645 255 670 255 C695 255 715 235 715 210 C715 185 695 165 670 165 Z'],
  '^':['M180 620 L450 250 L720 620'],
  '_':['M180 700 L720 700'],
  ':':['M450 230 C425 230 405 250 405 275 C405 300 425 320 450 320 C475 320 495 300 495 275 C495 250 475 230 450 230 Z','M450 580 C425 580 405 600 405 625 C405 650 425 670 450 670 C475 670 495 650 495 625 C495 600 475 580 450 580 Z'],
  ';':['M450 230 C425 230 405 250 405 275 C405 300 425 320 450 320 C475 320 495 300 495 275 C495 250 475 230 450 230 Z','M450 580 C425 580 405 600 405 625 C405 650 425 670 450 670 C475 670 495 650 495 625 C495 600 475 580 450 580 Z','M450 680 Q440 745 390 790'],
  '!':['M450 160 L450 560','M450 700 C425 700 405 720 405 745 C405 770 425 790 450 790 C475 790 495 770 495 745 C495 720 475 700 450 700 Z'],
  '?':['M220 280 C235 135 390 85 530 125 C700 175 710 335 580 430 C500 490 450 520 450 610','M450 750 L450 755'],
  '.':['M450 690 C425 690 405 710 405 735 C405 760 425 780 450 780 C475 780 495 760 495 735 C495 710 475 690 450 690 Z']
 };
 function emit(name,detail){w.dispatchEvent(new CustomEvent(name,{detail:detail||{}}));}
 function keyOf(ch){return fullwidth[ch]||ch;}
 function loadCharacter(ch){
  if(cache[ch])return cache[ch];
  cache[ch]=fetch(DATA_BASE+encodeURIComponent(ch)+'.json',{mode:'cors',credentials:'omit'})
   .then(function(res){if(!res.ok)throw new Error('字形資料 HTTP '+res.status+'：'+ch);return res.json();})
   .then(function(data){if(!data||!Array.isArray(data.medians)||!data.medians.length)throw new Error('沒有筆順中線：'+ch);return data;})
   .catch(function(err){delete cache[ch];throw err;});
  return cache[ch];
 }
 function smoothMedian(points,scale){
  if(!Array.isArray(points)||!points.length)return '';
  var p=points.map(function(v){return [Number(v[0])*scale,Number(v[1])*scale];});
  if(p.length===1)return 'M'+p[0][0].toFixed(2)+' '+p[0][1].toFixed(2);
  var d='M'+p[0][0].toFixed(2)+' '+p[0][1].toFixed(2);
  for(var i=1;i<p.length-1;i++){
   var mx=(p[i][0]+p[i+1][0])/2,my=(p[i][1]+p[i+1][1])/2;
   d+=' Q'+p[i][0].toFixed(2)+' '+p[i][1].toFixed(2)+' '+mx.toFixed(2)+' '+my.toFixed(2);
  }
  var last=p[p.length-1];return d+' L'+last[0].toFixed(2)+' '+last[1].toFixed(2);
 }
 async function createStrokes(text,options){
  options=options||{};text=String(text==null?'':text);
  var size=Math.max(18,Math.min(100,Number(options.fontSize)||42)),scale=size/900;
  var startX=Number(options.x==null?24:options.x),x=startX,baseline=Number(options.y==null?120:options.y);
  var lineHeight=Number(options.lineHeight)||Math.round(size*1.5),advance=Number(options.advance)||Math.round(size*1.18);
  var maxWidth=Number(options.maxWidth)||Math.max(advance,w.innerWidth-startX-24);
  var color=options.color||'#f5f0dc',width=Number(options.strokeWidth)||Math.max(1.5,size*0.055);
  var duration=Math.max(35,Number(options.duration)||72),strokes=[],missing=[],used=0,hanziUsed=0,numericUsed=0,chars=Array.from(text);
  var dataByIndex=await Promise.all(chars.map(function(ch){
   var k=keyOf(ch);
   if(ch==='\n'||skip.test(ch)||GLYPHS[k])return Promise.resolve(null);
   return loadCharacter(ch).catch(function(){return null;});
  }));
  for(var i=0;i<chars.length;i++){
   var ch=chars[i],key=keyOf(ch);
   if(ch==='\n'){x=startX;baseline+=lineHeight;continue;}
   if(GLYPHS[key]){
    if(x+advance>startX+maxWidth){x=startX;baseline+=lineHeight;}
    GLYPHS[key].forEach(function(d,j){strokes.push({d:d,x:x,y:baseline-size,scale:scale,strokeWidth:width,color:color,duration:duration,delay:0,group:'math-'+key+'-'+j});});
    used++;numericUsed++;x+=advance;continue;
   }
   if(skip.test(ch)){x+=advance*0.55;continue;}
   if(x+advance>startX+maxWidth){x=startX;baseline+=lineHeight;}
   var data=dataByIndex[i];
   if(!data){missing.push(ch);x+=advance;continue;}
   data.medians.forEach(function(median,j){
    var d=smoothMedian(median,scale);
    if(d)strokes.push({d:d,x:x,y:baseline-size,strokeWidth:width,color:color,duration:duration,delay:0,group:'hanzi-'+ch+'-'+j});
   });
   used++;hanziUsed++;x+=advance;
  }
  return {strokes:strokes,missing:Array.from(new Set(missing)),usedCharacters:used,hanziCharacters:hanziUsed,numericMathCharacters:numericUsed,totalCharacters:chars.length,
   cursor:{x:x,y:baseline},source:'Hanzi Writer Data 2.0.1 + AIVAULT original numeric/math stroke paths'};
 }
 function readGroup(source,index){
  if(source[index]!=='{')return {value:Array.from(source.slice(index))[0]||'',next:index+(index<source.length?1:0)};
  var depth=0,start=index+1;
  for(var i=index;i<source.length;i++){
   if(source[i]==='{')depth++;
   else if(source[i]==='}'){depth--;if(depth===0)return {value:source.slice(start,i),next:i+1};}
  }
  return {value:source.slice(start),next:source.length};
 }
 async function createFormulaStrokes(source,options){
  options=Object.assign({},options||{});var raw=String(source==null?'':source);
  raw=raw.replace(/\\times/g,'×').replace(/\\cdot/g,'·').replace(/\\div/g,'÷')
   .replace(/\\neq/g,'≠').replace(/\\leq/g,'≤').replace(/\\geq/g,'≥')
   .replace(/\\pm/g,'±').replace(/\\pi/g,'π').replace(/\\infty/g,'∞')
   .replace(/\\sqrt/g,'√').replace(/\\%/g,'%');
  var size=Math.max(18,Math.min(100,Number(options.fontSize)||42));
  var x=Number(options.x==null?24:options.x),startX=x,baseline=Number(options.y==null?120:options.y);
  var strokes=[],missing=[],hanzi=0,math=0,plain='',lineHeight=Number(options.lineHeight)||Math.round(size*1.5);
  function merge(r){strokes=strokes.concat(r.strokes);missing=missing.concat(r.missing);hanzi+=r.hanziCharacters||0;math+=r.numericMathCharacters||0;x=r.cursor.x;baseline=r.cursor.y;}
  async function flush(){
   if(!plain)return;
   var r=await createStrokes(plain,Object.assign({},options,{x:x,y:baseline,fontSize:size}));
   merge(r);plain='';
  }
  var i=0;
  while(i<raw.length){
   if(raw.slice(i,i+5)==='\\frac'){
    await flush();i+=5;
    var n=readGroup(raw,i);i=n.next;
    var d=readGroup(raw,i);i=d.next;
    var small=Math.max(18,Math.round(size*.66)),fracX=x;
    var nr=await createStrokes(n.value,Object.assign({},options,{x:fracX,y:baseline-size*.34,fontSize:small,maxWidth:Math.max(Number(options.maxWidth)||w.innerWidth,fracX+size*8)}));
    var dr=await createStrokes(d.value,Object.assign({},options,{x:fracX,y:baseline+size*.62,fontSize:small,maxWidth:Math.max(Number(options.maxWidth)||w.innerWidth,fracX+size*8)}));
    var nw=Math.max(size*.8,nr.cursor.x-fracX),dw=Math.max(size*.8,dr.cursor.x-fracX),fw=Math.max(nw,dw),penWidth=Number(options.strokeWidth)||Math.max(1.5,size*.055);
    nr.strokes.forEach(function(st){st.x+= (fw-nw)/2;});
    dr.strokes.forEach(function(st){st.x+= (fw-dw)/2;});
    strokes=strokes.concat(nr.strokes,dr.strokes);
    missing=missing.concat(nr.missing,dr.missing);hanzi+=(nr.hanziCharacters||0)+(dr.hanziCharacters||0);math+=(nr.numericMathCharacters||0)+(dr.numericMathCharacters||0);
    strokes.push({d:'M0 0 L'+fw.toFixed(2)+' 0',x:fracX,y:baseline-size*.02,strokeWidth:penWidth,color:options.color||'#f5f0dc',duration:Number(options.duration)||72,delay:0,group:'fraction-bar'});
    x=fracX+fw+size*.22;continue;
   }
   if(raw[i]==='^'||raw[i]==='_'){
    await flush();var isSuper=raw[i]==='^';i++;
    var grp=readGroup(raw,i);i=grp.next;
    var smallSize=Math.max(16,Math.round(size*.62));
    var sr=await createStrokes(grp.value,Object.assign({},options,{x:x,y:baseline+(isSuper?-size*.42:size*.28),fontSize:smallSize,maxWidth:Math.max(Number(options.maxWidth)||w.innerWidth,x+size*8)}));
    strokes=strokes.concat(sr.strokes);missing=missing.concat(sr.missing);hanzi+=(sr.hanziCharacters||0);math+=(sr.numericMathCharacters||0);x=sr.cursor.x;continue;
   }
   if(raw[i]==='\n'){await flush();x=startX;baseline+=lineHeight;i++;continue;}
   plain+=raw[i];i++;
  }
  await flush();
  return {strokes:strokes,missing:Array.from(new Set(missing)),usedCharacters:hanzi+math,hanziCharacters:hanzi,numericMathCharacters:math,
   totalCharacters:Array.from(raw).length,cursor:{x:x,y:baseline},source:'Traditional Han data + AIVAULT digit/math pen paths + formula layout'};
 }
 async function writeText(text,options){
  options=options||{};var result=await createStrokes(text,options);
  var svg=options.svg||document.getElementById('thbs-handwriting-board');
  if(!svg||!w.DarkStarHandwriting)throw new Error('暗星手寫 SVG 引擎尚未載入。');
  var pen=w.DarkStarHandwriting.attach(svg,{color:options.color||'#f5f0dc',strokeWidth:options.strokeWidth||2.4,duration:options.duration||72,gap:0});
  if(result.strokes.length)await pen.append({strokes:result.strokes});
  emit('aivault:darkstar-glyphs-written',result);
  if(result.missing.length)emit('aivault:darkstar-glyphs-missing',{characters:result.missing});
  return result;
 }
 w.DarkStarTraditionalHandwriting={version:VERSION,source:'hanzi-writer-data@2.0.1 + original AIVAULT numeric/math paths',license:'Han data: Arphic Public License; numeric/math paths: original AIVAULT work',
  createStrokes:createStrokes,createFormulaStrokes:createFormulaStrokes,writeText:writeText,clearCache:function(){cache=Object.create(null);}};
})(window);
