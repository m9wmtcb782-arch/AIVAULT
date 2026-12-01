/* Dark Star Handwriting Engine v1
 * SVG stroke renderer. It never uses text nodes, fonts, canvas text, or HTML text
 * for the written answer. Call window.DarkStarHandwriting.write({strokes:[...]})
 * Stroke: {d,x,y,scale,strokeWidth,color,duration,delay,group}
 */
(function (w) {
  'use strict';
  function makeSvg(root) {
    if (!root) throw new Error('A target SVG element is required.');
    return root;
  }
  function createStroke(svg, item, defaults) {
    var ns='http://www.w3.org/2000/svg';
    var p=document.createElementNS(ns,'path');
    p.setAttribute('d',String(item.d || ''));
    p.setAttribute('fill','none');
    p.setAttribute('stroke',item.color || defaults.color || '#f4f0dc');
    p.setAttribute('stroke-width',Number(item.strokeWidth || defaults.strokeWidth || 4.5));
    p.setAttribute('stroke-linecap','round');
    p.setAttribute('stroke-linejoin','round');
    p.setAttribute('vector-effect','non-scaling-stroke');
    var x=Number(item.x || 0), y=Number(item.y || 0), scale=Number(item.scale || 1);
    p.setAttribute('transform','translate('+x+' '+y+') scale('+scale+')');
    p.setAttribute('opacity',String(item.opacity == null ? 1 : item.opacity));
    if (item.id) p.setAttribute('data-stroke-id',String(item.id));
    if (item.group) p.setAttribute('data-stroke-group',String(item.group));
    svg.appendChild(p);
    var length=0;
    try { length=p.getTotalLength(); } catch (_) {}
    if (!length) { p.style.opacity='0'; return Promise.resolve(p); }
    p.style.strokeDasharray=String(length);
    p.style.strokeDashoffset=String(length);
    var duration=Math.max(30,Number(item.duration || defaults.duration || 260));
    var delay=Math.max(0,Number(item.delay || 0));
    var animation=p.animate([
      {strokeDashoffset:length,opacity:0.65},
      {strokeDashoffset:0,opacity:1}
    ],{duration:duration,delay:delay,easing:'cubic-bezier(.35,.05,.25,1)',fill:'forwards'});
    p.dataset.drawn='true';
    return animation.finished.catch(function(){ }).then(function(){p.style.strokeDashoffset='0';p.style.opacity='1';return p;});
  }
  function Engine(svg, options) {
    this.svg=makeSvg(svg);
    this.options=Object.assign({color:'#f4f0dc',strokeWidth:4.5,duration:260,gap:55},options||{});
    this.pending=[];
    this.paused=false;
    this.generation=0;
  }
  Engine.prototype.write=function(payload) {
    var self=this, strokes=payload && Array.isArray(payload.strokes)?payload.strokes:[];
    var baseDelay=Number(payload && payload.startDelay || 0), generation=this.generation;
    var chain=Promise.resolve();
    strokes.forEach(function(stroke,i){
      var item=Object.assign({},stroke);
      if (item.delay == null) item.delay=baseDelay+i*self.options.gap;
      chain=chain.then(function(){if(generation!==self.generation)return null;return createStroke(self.svg,item,self.options);});
      self.pending.push(chain);
    });
    return chain;
  };
  Engine.prototype.append=function(payload){return this.write(payload);};
  Engine.prototype.clear=function(){this.generation++;this.svg.replaceChildren();this.pending=[];};
  Engine.prototype.cancel=function(){
    this.generation++;
    this.svg.querySelectorAll('path').forEach(function(p){
      p.getAnimations().forEach(function(a){try{a.cancel();}catch(_){}});
      p.style.strokeDashoffset='0';p.style.opacity='1';
    });
    this.pending=[];
  };
  Engine.prototype.erase=function(options) {
    var self=this, opts=Object.assign({duration:900},options||{});
    var paths=Array.from(this.svg.querySelectorAll('path'));
    paths.forEach(function(p,i){
      p.animate([{opacity:getComputedStyle(p).opacity},{opacity:0}],{
        duration:opts.duration,delay:i*12,easing:'ease-out',fill:'forwards'
      });
    });
    return new Promise(function(resolve){setTimeout(function(){self.clear();resolve();},opts.duration+paths.length*12+30);});
  };
  Engine.prototype.setViewBox=function(value){this.svg.setAttribute('viewBox',value);};
  Engine.prototype.exportSVG=function(){
    var clone=this.svg.cloneNode(true);
    clone.querySelectorAll('animate').forEach(function(n){n.remove();});
    return new XMLSerializer().serializeToString(clone);
  };
  Engine.prototype.pause=function(){this.paused=true;this.svg.querySelectorAll('path').forEach(function(p){p.getAnimations().forEach(function(a){a.pause();});});};
  Engine.prototype.resume=function(){this.paused=false;this.svg.querySelectorAll('path').forEach(function(p){p.getAnimations().forEach(function(a){a.play();});});};
  function attach(svg,options){return new Engine(svg,options);}
  w.DarkStarHandwriting={version:'1.0.0',attach:attach,Engine:Engine,
    schema:{strokes:[{d:'SVG path data; one physical pen stroke',x:0,y:0,scale:1,strokeWidth:4.5,color:'#f4f0dc',duration:260,delay:0,group:'answer-line'}]}};
})(window);
