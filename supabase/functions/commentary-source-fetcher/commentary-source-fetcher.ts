/**
 * Allowlisted public-source retrieval boundary for commentary research.
 * Production still needs network egress controls / DNS pinning to mitigate DNS rebinding.
 */
export type SourceFetchEvidence = {
  requestedUrl: string; finalUrl: string; retrievedAt: string; httpStatus: number;
  contentType: string; title: string | null; text: string; contentSha256: string;
};
export type SourceFetchOptions = {
  allowedHosts?: readonly string[]; maxRedirects?: number; maxBytes?: number;
  timeoutMs?: number; fetchImpl?: typeof fetch;
};
const DEFAULT_ALLOWED_HOSTS = [
  "chinatimes.com", "cna.com.tw", "udn.com", "ltn.com.tw", "thenewslens.com",
  "news.pts.org.tw", "judicial.gov.tw", "judgment.judicial.gov.tw", "law.moj.gov.tw",
  "moj.gov.tw", "audit.gov.tw", "ey.gov.tw", "ly.gov.tw", "gov.tw",
] as const;

function hostAllowed(hostname: string, allowedHosts: readonly string[]): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return allowedHosts.some((entry) => {
    const domain = entry.toLowerCase().replace(/^\*\./, "").replace(/\.$/, "");
    return host === domain || host.endsWith("." + domain);
  });
}
export function validateCommentarySourceUrl(rawUrl: string, allowedHosts: readonly string[] = DEFAULT_ALLOWED_HOSTS): URL {
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw new Error("SOURCE_URL_INVALID"); }
  if (url.protocol !== "https:") throw new Error("SOURCE_HTTPS_REQUIRED");
  if (url.username || url.password) throw new Error("SOURCE_CREDENTIALS_FORBIDDEN");
  if (url.port && url.port !== "443") throw new Error("SOURCE_PORT_FORBIDDEN");
  if (!hostAllowed(url.hostname, allowedHosts)) throw new Error("SOURCE_HOST_NOT_ALLOWLISTED");
  if (url.hostname.includes("%") || url.hostname.includes("..")) throw new Error("SOURCE_HOST_INVALID");
  url.hash = "";
  return url;
}
async function readBounded(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new Error("SOURCE_TOO_LARGE");
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const {done,value}=await reader.read(); if(done) break;
      total += value.byteLength;
      if(total > maxBytes) { await reader.cancel(); throw new Error("SOURCE_TOO_LARGE"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const merged=new Uint8Array(total); let offset=0;
  for(const chunk of chunks){ merged.set(chunk,offset); offset+=chunk.byteLength; }
  return merged;
}
function decodeHtmlEntities(value:string):string {
  return value.replace(/&nbsp;/gi," ").replace(/&amp;/gi,"&").replace(/&lt;/gi,"<")
    .replace(/&gt;/gi,">").replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'");
}
function extractHtml(html:string):{title:string|null;text:string} {
  const title=html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
    ?.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim() ?? null;
  const text=decodeHtmlEntities(html.replace(/<!--[\s\S]*?-->/g," ")
    .replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1>/gi," ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi,"\n")
    .replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim());
  return {title,text:text.slice(0,100_000)};
}
async function sha256Hex(bytes:Uint8Array):Promise<string>{
  const digest=await crypto.subtle.digest("SHA-256", bytes.slice().buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
export async function fetchCommentarySource(rawUrl:string,options:SourceFetchOptions={}):Promise<SourceFetchEvidence>{
  const allowed=options.allowedHosts??DEFAULT_ALLOWED_HOSTS, maxRedirects=options.maxRedirects??3;
  const maxBytes=options.maxBytes??2_000_000, timeoutMs=options.timeoutMs??12_000;
  const fetchImpl=options.fetchImpl??fetch;
  let current=validateCommentarySourceUrl(rawUrl,allowed);
  const requestedUrl=current.toString(); let response:Response|undefined;
  for(let hop=0;hop<=maxRedirects;hop++){
    const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),timeoutMs);
    try {
      response=await fetchImpl(current,{method:"GET",redirect:"manual",signal:controller.signal,
        headers:{accept:"text/html,application/xhtml+xml,text/plain;q=0.9",
          "user-agent":"AIVAULT-CommentaryResearch/1.0 (+public-source review)"}});
    } catch(error) {
      if(controller.signal.aborted) throw new Error("SOURCE_FETCH_TIMEOUT");
      throw new Error("SOURCE_FETCH_FAILED: "+(error instanceof Error?error.message:"unknown"));
    } finally { clearTimeout(timeout); }
    if([301,302,303,307,308].includes(response.status)){
      const location=response.headers.get("location");
      if(!location||hop===maxRedirects) throw new Error("SOURCE_REDIRECT_LIMIT");
      current=validateCommentarySourceUrl(new URL(location,current).toString(),allowed);
      continue;
    }
    break;
  }
  if(!response||!response.ok) throw new Error("SOURCE_HTTP_STATUS_"+(response?.status??"UNKNOWN"));
  const contentType=(response.headers.get("content-type")??"").toLowerCase();
  if(!contentType.includes("text/html")&&!contentType.includes("text/plain")) throw new Error("SOURCE_CONTENT_TYPE_UNSUPPORTED");
  const bytes=await readBounded(response,maxBytes), rawText=new TextDecoder("utf-8",{fatal:false}).decode(bytes);
  const extracted=contentType.includes("text/html")?extractHtml(rawText):
    {title:null,text:rawText.replace(/\s+/g," ").trim().slice(0,100_000)};
  if(!extracted.text) throw new Error("SOURCE_TEXT_EMPTY");
  return {requestedUrl,finalUrl:current.toString(),retrievedAt:new Date().toISOString(),
    httpStatus:response.status,contentType,title:extracted.title,text:extracted.text,
    contentSha256:await sha256Hex(bytes)};
}
