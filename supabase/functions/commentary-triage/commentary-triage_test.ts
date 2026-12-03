import {buildCommentaryWorkPlan,triageCommentaryTopic} from "./commentary-triage/commentary-triage.ts";
function assert(condition:unknown,message:string):asserts condition{if(!condition)throw new Error(message);}
Deno.test("routes a clear legal story",()=>{
 const result=triageCommentaryTopic({caseId:"c1",title:"憲法法庭判決引發司法爭議"});
 assert(result.primaryTopic==="法律與司法","legal topic");
 assert(result.status==="ROUTED","routed");
 assert(result.requiresFactCheck,"fact check always required");
});
Deno.test("routes mixed finance and government topics without hiding secondary signal",()=>{
 const result=triageCommentaryTopic({caseId:"c2",title:"行政院公布年度預算與歲出計畫"});
 assert(result.primaryTopic!==null,"deterministic primary topic");
 assert(result.signals.some(x=>x.topic==="財政與預算"),"finance signal");
 assert(result.signals.some(x=>x.topic==="政府施政"),"government signal");
});
Deno.test("ambiguous tie requires human topic review",()=>{
 const result=triageCommentaryTopic({caseId:"c3",title:"政府政策與教育政策爭議"});
 assert(result.status==="NEEDS_HUMAN_TOPIC_REVIEW","tie review");
 assert(result.primaryTopic===null,"no arbitrary primary");
});
Deno.test("no signal requires human review",()=>{
 const result=triageCommentaryTopic({caseId:"c4",title:"一則沒有明確議題關鍵字的消息"});
 assert(result.reason==="NO_RELIABLE_TOPIC_SIGNAL","no signal");
 assert(result.requiresHumanReview,"human review");
});
Deno.test("work plan defines roles but never claims model execution or publication",()=>{
 const plan=buildCommentaryWorkPlan({caseId:"c5",title:"人工智慧演算法資料治理"});
 assert(plan.tasks.length===6,"six role tasks");
 assert(plan.executionNotice==="TASKS_DEFINED_MODEL_EXECUTION_NOT_CONFIRMED","execution honesty");
 assert(plan.publicationMode==="approval"&&!plan.externalPublicationAllowed,"approval gate");
 assert(plan.tasks.every(task=>task.mustCiteSources),"source traceability");
});
