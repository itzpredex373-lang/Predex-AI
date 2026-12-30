import dotenv from "dotenv";
import path from "node:path";
import { z } from "zod";

// The repository root is the normal working directory for npm workspaces.
dotenv.config({ path: process.env.ENV_FILE || path.resolve(process.cwd(), ".env") });

const schema=z.object({
  PORT:z.coerce.number().int().positive().default(8787),
  CLIENT_ORIGIN:z.string().default("http://localhost:5173"),
  DATABASE_PATH:z.string().default("./data/predex.sqlite"),
  // Legacy single-provider settings remain supported.
  AI_BASE_URL:z.string().url().optional().or(z.literal("")),
  AI_API_KEY:z.string().optional().default(""),
  AI_MODEL:z.string().optional().default(""),
  AI_PROVIDER_ORDER:z.string().default("gemini,groq,openrouter"),
  GEMINI_BASE_URL:z.string().url().default("https://generativelanguage.googleapis.com/v1beta/openai"),
  GEMINI_API_KEY:z.string().optional().default(""),
  GEMINI_MODEL:z.string().default("gemini-2.5-flash"),
  GROQ_BASE_URL:z.string().url().default("https://api.groq.com/openai/v1"),
  GROQ_API_KEY:z.string().optional().default(""),
  GROQ_MODEL:z.string().default("llama-3.3-70b-versatile"),
  OPENROUTER_BASE_URL:z.string().url().default("https://openrouter.ai/api/v1"),
  OPENROUTER_API_KEY:z.string().optional().default(""),
  OPENROUTER_MODEL:z.string().default("openrouter/free"),
  AI_TIMEOUT_MS:z.coerce.number().int().min(1000).max(120000).default(45000)
});
export const config=schema.parse(process.env);

export type ProviderName="gemini"|"groq"|"openrouter"|"custom";
export type ProviderConfig={name:ProviderName;baseUrl:string;apiKey:string;model:string};
const configured:Record<ProviderName,ProviderConfig>={
  gemini:{name:"gemini",baseUrl:config.GEMINI_BASE_URL,apiKey:config.GEMINI_API_KEY,model:config.GEMINI_MODEL},
  groq:{name:"groq",baseUrl:config.GROQ_BASE_URL,apiKey:config.GROQ_API_KEY,model:config.GROQ_MODEL},
  openrouter:{name:"openrouter",baseUrl:config.OPENROUTER_BASE_URL,apiKey:config.OPENROUTER_API_KEY,model:config.OPENROUTER_MODEL},
  custom:{name:"custom",baseUrl:config.AI_BASE_URL||"",apiKey:config.AI_API_KEY,model:config.AI_MODEL}
};
export function getProviderOrder():ProviderConfig[]{
  const order=config.AI_PROVIDER_ORDER.split(",").map(v=>v.trim().toLowerCase()).filter(Boolean) as ProviderName[];
  const names=[...order,"custom"];
  return [...new Set(names)].map(name=>configured[name]).filter(p=>Boolean(p.baseUrl&&p.apiKey&&p.model));
}
export const providerReady=getProviderOrder().length>0;
