import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { randomUUID } from "node:crypto";
import db from "./db.js";
import { config,providerReady,getProviderOrder } from "./config.js";
import { buildMessages,validateHistory } from "./brain.js";
import { streamCompletion } from "./provider.js";
import { z } from "zod";

const app=express();
app.use(helmet());
app.use(cors({origin:config.CLIENT_ORIGIN}));
app.use(express.json({limit:"64kb"}));
app.use("/api",rateLimit({windowMs:60_000,limit:30,standardHeaders:true,legacyHeaders:false}));
const now=()=>new Date().toISOString();
app.get("/api/health",(_req,res)=>res.json({ok:true,providerReady,providers:getProviderOrder().map(p=>p.name),product:"Predex AI"}));
app.get("/api/conversations",(_req,res)=>{
  const rows=db.prepare("SELECT id,title,created_at AS createdAt,updated_at AS updatedAt FROM conversations ORDER BY updated_at DESC LIMIT 100").all();
  res.json(rows);
});
app.post("/api/conversations",(_req,res)=>{
  const id=randomUUID(),time=now();
  db.prepare("INSERT INTO conversations(id,title,created_at,updated_at) VALUES(?,?,?,?)").run(id,"New chat",time,time);
  res.status(201).json({id,title:"New chat",createdAt:time,updatedAt:time});
});
app.get("/api/conversations/:id/messages",(req,res)=>{
  const exists=db.prepare("SELECT id FROM conversations WHERE id=?").get(req.params.id);
  if(!exists) return res.status(404).json({error:"Conversation not found."});
  res.json(db.prepare("SELECT id,role,content,created_at AS createdAt FROM messages WHERE conversation_id=? ORDER BY created_at").all(req.params.id));
});
app.delete("/api/conversations/:id",(req,res)=>{
  db.prepare("DELETE FROM conversations WHERE id=?").run(req.params.id); res.status(204).end();
});
app.get("/api/memories",(_req,res)=>res.json(db.prepare("SELECT id,content,created_at AS createdAt FROM memories ORDER BY created_at DESC").all()));
app.post("/api/memories",(req,res)=>{
  const parsed=z.object({content:z.string().trim().min(1).max(1000),consent:z.literal(true)}).safeParse(req.body);
  if(!parsed.success) return res.status(400).json({error:"Explicit consent is required to save a memory."});
  const id=randomUUID(); db.prepare("INSERT INTO memories(id,content,created_at) VALUES(?,?,?)").run(id,parsed.data.content,now());
  res.status(201).json({id,content:parsed.data.content});
});
app.delete("/api/memories/:id",(req,res)=>{db.prepare("DELETE FROM memories WHERE id=?").run(req.params.id);res.status(204).end();});

app.post("/api/chat",async(req,res)=>{
  const parsed=z.object({conversationId:z.string().uuid(),messages:z.array(z.any()).min(1).max(40)}).safeParse(req.body);
  if(!parsed.success) return res.status(400).json({error:"Invalid chat request."});
  const conversation=db.prepare("SELECT id FROM conversations WHERE id=?").get(parsed.data.conversationId);
  if(!conversation) return res.status(404).json({error:"Conversation not found."});
  let history;
  try { history=validateHistory(parsed.data.messages); } catch(e) { return res.status(400).json({error:(e as Error).message}); }
  if(history.at(-1)?.role!=="user") return res.status(400).json({error:"The latest message must be from the user."});
  if(!providerReady) return res.status(503).json({error:"Predex AI is ready, but its AI provider is not configured yet. Add your API settings to .env."});
  const controller=new AbortController();
  res.on("close",()=>{if(!res.writableEnded) controller.abort();});
  res.setHeader("Content-Type","text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control","no-cache, no-transform");
  res.setHeader("Connection","keep-alive");
  res.flushHeaders();
  const send=(data:unknown)=>res.write(`data: ${JSON.stringify(data)}\n\n`);
  let answer="";
  try {
    const memories=db.prepare("SELECT content FROM memories ORDER BY created_at DESC LIMIT 20").all().map((m:any)=>m.content as string);
    for await(const event of streamCompletion(buildMessages(history,memories),controller.signal)) { answer+=event.content; send({type:"delta",content:event.content,provider:event.provider}); }
    const time=now(),user=history.at(-1)!;
    const prior=db.prepare("SELECT COUNT(*) AS n FROM messages WHERE conversation_id=?").get(parsed.data.conversationId) as {n:number};
    if(prior.n===0) db.prepare("UPDATE conversations SET title=?,updated_at=? WHERE id=?").run(user.content.slice(0,48),time,parsed.data.conversationId);
    else db.prepare("UPDATE conversations SET updated_at=? WHERE id=?").run(time,parsed.data.conversationId);
    db.prepare("INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES(?,?,?,?,?)").run(randomUUID(),parsed.data.conversationId,"user",user.content,time);
    if(answer) db.prepare("INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES(?,?,?,?,?)").run(randomUUID(),parsed.data.conversationId,"assistant",answer,now());
    send({type:"done"});
  } catch(error) { if(!controller.signal.aborted) send({type:"error",message:(error as Error).message || "AI request failed."}); }
  finally { res.end(); }
});
app.listen(config.PORT,()=>console.log(`Predex AI server running on http://localhost:${config.PORT}`));
