/**
 * DH-61 — Three.js renderer bridge for the loaded digital-human mouth controller.
 * Connects DH-59 audio-clock morph updates to renderer.render(scene, camera).
 * Three.js remains an injected runtime dependency; no CDN or package is loaded here.
 */
import {createDH59GltfMouthController} from "./dh59-gltf-mouth-controller.mjs";

function validate({renderer,scene,camera,gltf,scheduler}){
 if(!renderer||typeof renderer.render!=="function")throw new TypeError("DH61_RENDERER_REQUIRED");
 if(!scene||typeof scene!=="object"||!Array.isArray(scene.children))throw new TypeError("DH61_SCENE_REQUIRED");
 if(!camera||typeof camera!=="object")throw new TypeError("DH61_CAMERA_REQUIRED");
 if(!gltf||typeof gltf!=="object"||!gltf.scene)throw new TypeError("DH61_LOADED_GLTF_REQUIRED");
 const contains=(parent,target,seen=new Set())=>{
  if(parent===target)return true;
  if(!parent||typeof parent!=="object"||seen.has(parent))return false;
  seen.add(parent);
  return Array.isArray(parent.children)&&parent.children.some(child=>contains(child,target,seen));
 };
 if(!contains(scene,gltf.scene))throw new TypeError("DH61_GLTF_SCENE_NOT_IN_RENDER_SCENE");
 if(!scheduler||typeof scheduler.request!=="function"||typeof scheduler.cancel!=="function")
  throw new TypeError("DH61_FRAME_SCHEDULER_REQUIRED");
}
export function createDH61ThreeMouthPreview({
 renderer,scene,camera,gltf,audio,timeline,scheduler,meshName,meshIndex,
 visemeToMorphTarget,onFrame=()=>{},onState=()=>{},renderOnState=true
}={}){
 validate({renderer,scene,camera,gltf,scheduler});
 if(typeof onFrame!=="function"||typeof onState!=="function")throw new TypeError("DH61_CALLBACK_REQUIRED");
 if(typeof renderOnState!=="boolean")throw new TypeError("DH61_RENDER_ON_STATE_INVALID");
 let disposed=false,renderCount=0;
 const render=(reason,frame=null)=>{
  if(disposed)return;
  renderer.render(scene,camera);renderCount++;
  onFrame({reason,frame,renderCount});
 };
 const mouth=createDH59GltfMouthController({
  gltf,audio,timeline,scheduler,meshName,meshIndex,visemeToMorphTarget,
  onFrame:frame=>render("audio-clock",frame),
  onState:state=>{if(renderOnState)render("audio-state",state);onState(state);}
 });
 return {
  schema:"aivault.dh61.three-mouth-preview.v1",
  status:"THREE_RENDERER_AUDIO_MORPH_BRIDGE_CONNECTED",
  get renderCount(){return renderCount;},
  get state(){return mouth.controller.state;},
  play(){if(disposed)throw new Error("DH61_PREVIEW_DISPOSED");return mouth.controller.play();},
  pause(){if(disposed)return;mouth.controller.pause();},
  seek(seconds){if(disposed)throw new Error("DH61_PREVIEW_DISPOSED");return mouth.controller.seek(seconds);},
  renderNow(){if(disposed)throw new Error("DH61_PREVIEW_DISPOSED");render("manual");return renderCount;},
  dispose(){
   if(disposed)return;
   mouth.dispose();disposed=true;
  },
  limitations:[
   "Requires caller-provided Three.js renderer, scene, camera and an already loaded GLTF scene.",
   "Does not create missing morph targets or infer viseme-to-morph mappings.",
   "No Three.js dependency is bundled or downloaded by this module.",
   "Unit tests use compatible mock objects; actual browser/WebGL and iPhone Safari rendering remain REQUIRES TEST."
  ]
 };
}
