import { config, providerReady } from "./config.js";
import type { ChatMessage } from "./brain.js";
export async function* streamCompletion(messages:ChatMessage[],signal:AbortSignal):AsyncGenerator<string> {
  if(!providerReady) throw new Error("AI provider is not configured. Add AI_BASE_URL, AI_API_KEY, and AI_MODEL to your local .env file.");
  const base=config.AI_BASE_URL!.replace(/\/$/,"");
  const response=await fetch(`${base}/chat/completions`,{
    method:"POST",signal,
    headers:{"Content-Type":"application/json","Authorization":`Bearer ${config.AI_API_KEY}`},
    body:JSON.stringify({model:config.AI_MODEL,messages,stream:true,temperature:0.7})
  });
  if(!response.ok) {
    const detail=(await response.text()).slice(0,500);
    throw new Error(`AI provider error (${response.status}): ${detail}`);
  }
  if(!response.body) throw new Error("AI provider returned an empty stream.");
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let buffer="";
  try {
    while(true) {
      const {done,value}=await reader.read(); if(done) break;
      buffer+=decoder.decode(value,{stream:true});
      const lines=buffer.split("\n"); buffer=lines.pop() ?? "";
      for(const line of lines) {
        const trimmed=line.trim(); if(!trimmed.startsWith("data:")) continue;
        const data=trimmed.slice(5).trim(); if(data==="[DONE]") return;
        try { const parsed=JSON.parse(data); const text=parsed.choices?.[0]?.delta?.content; if(typeof text==="string" && text) yield text; }
        catch { /* Ignore malformed provider event; never expose raw payload. */ }
      }
    }
  } finally { reader.releaseLock(); }
}
