import dotenv from "dotenv";
import { z } from "zod";
dotenv.config({ path: process.env.ENV_FILE || "../.env" });
const schema=z.object({
  PORT:z.coerce.number().int().positive().default(8787),
  CLIENT_ORIGIN:z.string().default("http://localhost:5173"),
  AI_BASE_URL:z.string().url().optional().or(z.literal("")),
  AI_API_KEY:z.string().optional().default(""),
  AI_MODEL:z.string().optional().default(""),
  DATABASE_PATH:z.string().default("./data/predex.sqlite")
});
export const config=schema.parse(process.env);
export const providerReady=Boolean(config.AI_BASE_URL && config.AI_API_KEY && config.AI_MODEL);
