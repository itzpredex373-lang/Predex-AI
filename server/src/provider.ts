import { config, type ProviderConfig } from "./config.js";
import { getActiveProviders } from "./providerStore.js";
import type { ProviderMessage } from "./brain.js";

export type ProviderStream={provider:string;content:string};
async function* streamFrom(provider:ProviderConfig,messages:ProviderMessage[],signal:AbortSignal):AsyncGenerator<string>{
  const timeout=AbortSignal.timeout(config.AI_TIMEOUT_MS);
  const combined=AbortSignal.any([signal,timeout]);
  const base=provider.baseUrl.replace(/\/$/,"");
  const response=await fetch(base+"/chat/completions",{
    method:"POST",signal:combined,
    headers:{"Content-Type":"application/json","Authorization":"Bearer "+provider.apiKey,"HTTP-Referer":"https://github.com/itzpredex373-lang/Predex-AI","X-Title":"Predex AI"},
    body:JSON.stringify({model:provider.model,messages,stream:true,temperature:0.7})
  });
  if(!response.ok){
    const detail=(await response.text()).slice(0,350);
    throw new Error(provider.name+" returned HTTP "+response.status+": "+detail);
  }
  if(!response.body)throw new Error(provider.name+" returned an empty stream.");
  const reader=response.body.getReader(),decoder=new TextDecoder();let buffer="";
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      buffer+=decoder.decode(value,{stream:true});
      const lines=buffer.split("\n");buffer=lines.pop()??"";
      for(const line of lines){
        const trimmed=line.trim();if(!trimmed.startsWith("data:"))continue;
        const data=trimmed.slice(5).trim();if(data==="[DONE]")return;
        try{const parsed=JSON.parse(data);const text=parsed.choices?.[0]?.delta?.content;if(typeof text==="string"&&text)yield text;}
        catch{/* Ignore malformed SSE events. */}
      }
    }
  }finally{reader.releaseLock();}
}

/** Falls back only before emitting content, avoiding duplicate or mixed answers. */
export async function* streamCompletion(messages:ProviderMessage[],signal:AbortSignal):AsyncGenerator<ProviderStream>{
  const providers=getActiveProviders();
  if(!providers.length)throw new Error("No AI provider configured. Add at least one provider key and model to the root .env file.");
  const failures:string[]=[];
  for(const provider of providers){
    if(signal.aborted)throw new Error("Request cancelled.");
    let emitted=false;
    try{
      for await(const content of streamFrom(provider,messages,signal)){
        emitted=true;
        yield {provider:provider.name,content};
      }
      return;
    }catch(error){
      if(signal.aborted)throw error;
      const message=error instanceof Error?error.message:"Unknown provider error";
      failures.push(message);
      if(emitted)throw new Error(provider.name+" failed after streaming began; retry the request. "+message);
    }
  }
  throw new Error("All configured providers failed: "+failures.join(" | "));
}
