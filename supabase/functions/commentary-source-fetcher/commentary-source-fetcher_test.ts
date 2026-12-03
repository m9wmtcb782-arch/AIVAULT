import {fetchCommentarySource,validateCommentarySourceUrl} from "./commentary-source-fetcher.ts";
function assert(condition:unknown,message:string):asserts condition{if(!condition)throw new Error(message);}
function assertThrows(fn:()=>unknown,expected:string){try{fn();}catch(error){
  assert(error instanceof Error&&error.message.includes(expected),"expected "+expected);return;}
  throw new Error("expected throw: "+expected);}
Deno.test("only HTTPS allowlisted publisher hosts pass",()=>{
  assert(validateCommentarySourceUrl("https://www.chinatimes.com/news/").hostname==="www.chinatimes.com","host");
  assertThrows(()=>validateCommentarySourceUrl("http://www.chinatimes.com/"),"SOURCE_HTTPS_REQUIRED");
  assertThrows(()=>validateCommentarySourceUrl("https://example.com/"),"SOURCE_HOST_NOT_ALLOWLISTED");
  assertThrows(()=>validateCommentarySourceUrl("https://user:pass@chinatimes.com/"),"SOURCE_CREDENTIALS_FORBIDDEN");
  assertThrows(()=>validateCommentarySourceUrl("https://chinatimes.com:8443/"),"SOURCE_PORT_FORBIDDEN");
  assertThrows(()=>validateCommentarySourceUrl("https://chinatimes.com.evil.test/"),"SOURCE_HOST_NOT_ALLOWLISTED");
});
Deno.test("redirect destination is revalidated before following",async()=>{
  let calls=0;const fakeFetch:typeof fetch=async()=>{calls++;return new Response(null,{status:302,headers:{location:"https://attacker.example/steal"}});};
  let rejected=false;try{await fetchCommentarySource("https://chinatimes.com/story",{fetchImpl:fakeFetch});}
  catch(error){rejected=error instanceof Error&&error.message.includes("SOURCE_HOST_NOT_ALLOWLISTED");}
  assert(rejected,"unsafe redirect rejected");assert(calls===1,"redirect target never fetched");
});
Deno.test("HTML retrieval returns source provenance and digest",async()=>{
  const html="<html><head><title>新聞標題</title></head><body><script>bad()</script><p>公共政策內容</p></body></html>";
  const fakeFetch:typeof fetch=async()=>new Response(html,{status:200,headers:{"content-type":"text/html; charset=utf-8"}});
  const result=await fetchCommentarySource("https://www.chinatimes.com/news/123",{fetchImpl:fakeFetch});
  assert(result.title==="新聞標題","title");assert(result.text.includes("公共政策內容"),"body");
  assert(!result.text.includes("bad()"),"script excluded");assert(result.contentSha256.length===64,"sha256");
});
Deno.test("unsupported content types are rejected",async()=>{
  const fakeFetch:typeof fetch=async()=>new Response("{}",{status:200,headers:{"content-type":"application/json"}});
  let rejected=false;try{await fetchCommentarySource("https://chinatimes.com/story",{fetchImpl:fakeFetch});}
  catch(error){rejected=error instanceof Error&&error.message==="SOURCE_CONTENT_TYPE_UNSUPPORTED";}
  assert(rejected,"JSON rejected");
});
