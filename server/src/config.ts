import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
dotenv.config({ path: process.env.ENV_FILE || path.join(projectRoot, ".env") });

const schema=z.object({
  PORT:z.coerce.number().int().positive().default(8787),
  CLIENT_ORIGIN:z.string().default("http://localhost:5173"),
  CLIENT_ORIGINS:z.string().default(""),
  DATABASE_PATH:z.string().default("./data/predex.sqlite"),
  UPLOAD_DIR:z.string().default("./data/uploads"),
  MAX_UPLOAD_MB:z.coerce.number().int().min(1).max(25).default(15),
  AI_BASE_URL:z.string().url().optional().or(z.literal("")),
  AI_API_KEY:z.string().optional().default(""),
  AI_MODEL:z.string().optional().default(""),
  AI_PROVIDER_ORDER:z.string().default("gemini,groq,openrouter"),
  GEMINI_BASE_URL:z.string().url().default("https://generativelanguage.googleapis.com/v1beta/openai"),
  GEMINI_API_KEY:z.string().optional().default(""),
  GEMINI_MODEL:z.string().default("gemini-3.5-flash-lite"),
  GROQ_BASE_URL:z.string().url().default("https://api.groq.com/openai/v1"),
  GROQ_API_KEY:z.string().optional().default(""),
  GROQ_MODEL:z.string().default("llama-3.3-70b-versatile"),
  OPENROUTER_BASE_URL:z.string().url().default("https://openrouter.ai/api/v1"),
  OPENROUTER_API_KEY:z.string().optional().default(""),
  OPENROUTER_MODEL:z.string().default("openrouter/free"),
  AI_TIMEOUT_MS:z.coerce.number().int().min(1000).max(120000).default(45000),
  ADMIN_USERNAME:z.string().optional().default(""),
  ADMIN_PASSWORD_HASH:z.string().optional().default(""),
  ADMIN_ENCRYPTION_KEY:z.string().optional().default(""),
  SESSION_SECRET:z.string().optional().default("")
});
export const config=schema.parse(process.env);
export type ProviderName=string;
export type ProviderConfig={name:ProviderName;baseUrl:string;apiKey:string;model:string};
const configured:Record<ProviderName,ProviderConfig>={
  gemini:{name:"gemini",baseUrl:config.GEMINI_BASE_URL,apiKey:config.GEMINI_API_KEY,model:config.GEMINI_MODEL},
  groq:{name:"groq",baseUrl:config.GROQ_BASE_URL,apiKey:config.GROQ_API_KEY,model:config.GROQ_MODEL},
  openrouter:{name:"openrouter",baseUrl:config.OPENROUTER_BASE_URL,apiKey:config.OPENROUTER_API_KEY,model:config.OPENROUTER_MODEL},
  custom:{name:"custom",baseUrl:config.AI_BASE_URL||"",apiKey:config.AI_API_KEY,model:config.AI_MODEL}
};
export function getProviderOrder():ProviderConfig[]{
  const allowed=new Set<ProviderName>(["gemini","groq","openrouter","custom"]);
  const order=config.AI_PROVIDER_ORDER.split(",").map(v=>v.trim().toLowerCase()).filter((v):v is ProviderName=>allowed.has(v as ProviderName));
  const names=[...new Set<ProviderName>([...order,"custom"])];
  return names.map(name=>configured[name]).filter(p=>Boolean(p.baseUrl&&p.apiKey&&p.model));
}
export const providerReady=getProviderOrder().length>0;
