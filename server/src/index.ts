import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import pdfParse from "pdf-parse";
import mammoth from "mammoth";
import db from "./db.js";
import { config,providerReady,getProviderOrder } from "./config.js";
import { buildMessages,validateHistory,type ChatMessage } from "./brain.js";
import { streamCompletion } from "./provider.js";
import { z } from "zod";

const app=express();
app.use(helmet());
app.use(cors({origin:config.CLIENT_ORIGIN}));
app.use(express.json({limit:"256kb"}));
app.use("/api",rateLimit({windowMs:60_000,limit:30,standardHeaders:true,legacyHeaders:false}));
const now=()=>new Date().toISOString();
const uploadRoot=path.resolve(process.cwd(),config.UPLOAD_DIR);
const maxUploadBytes=config.MAX_UPLOAD_MB*1024*1024;
const uploader=multer({storage:multer.memoryStorage(),limits:{fileSize:maxUploadBytes,files:5}});
const allowedExtensions=new Set([".jpg",".jpeg",".png",".webp",".pdf",".docx",".txt",".md",".csv",".json",".js",".ts",".jsx",".tsx",".html",".css",".py",".xml",".yaml",".yml"]);
const imageTypes:Record<string,string>={".jpg":"image/jpeg",".jpeg":"image/jpeg",".png":"image/png",".webp":"image/webp"};
const mimeTypes:Record<string,string>={...imageTypes,".pdf":"application/pdf",".docx":"application/vnd.openxmlformats-officedocument.wordprocessingml.document",".txt":"text/plain",".md":"text/markdown",".csv":"text/csv",".json":"application/json",".js":"text/javascript",".ts":"text/plain",".jsx":"text/plain",".tsx":"text/plain",".html":"text/html",".css":"text/css",".py":"text/x-python",".xml":"application/xml",".yaml":"text/yaml",".yml":"text/yaml"};
function validateFile(buffer:Buffer,ext:string){
  if(ext===".jpg"||ext===".jpeg")return buffer.length>3&&buffer[0]===0xff&&buffer[1]===0xd8&&buffer[2]===0xff;
  if(ext===".png")return buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if(ext===".webp")return buffer.toString("ascii",0,4)==="RIFF"&&buffer.toString("ascii",8,12)==="WEBP";
  if(ext===".pdf")return buffer.subarray(0,5).toString("ascii")==="%PDF-";
  if(ext===".docx")return buffer[0]===0x50&&buffer[1]===0x4b;
  return !buffer.includes(0);
}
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
  if(!exists)return res.status(404).json({error:"Conversation not found."});
  res.json(db.prepare("SELECT id,role,content,created_at AS createdAt,attachments_json AS attachments FROM messages WHERE conversation_id=? ORDER BY created_at").all(req.params.id));
});
app.delete("/api/conversations/:id",(req,res)=>{
  db.prepare("DELETE FROM conversations WHERE id=?").run(req.params.id);res.status(204).end();
});
app.get("/api/memories",(_req,res)=>res.json(db.prepare("SELECT id,content,created_at AS createdAt FROM memories ORDER BY created_at DESC").all()));
app.post("/api/memories",(req,res)=>{
  const parsed=z.object({content:z.string().trim().min(1).max(1000),consent:z.literal(true)}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:"Explicit consent is required to save a memory."});
  const id=randomUUID();db.prepare("INSERT INTO memories(id,content,created_at) VALUES(?,?,?)").run(id,parsed.data.content,now());
  res.status(201).json({id,content:parsed.data.content});
});
app.delete("/api/memories/:id",(req,res)=>{db.prepare("DELETE FROM memories WHERE id=?").run(req.params.id);res.status(204).end();});

app.post("/api/uploads",uploader.array("files",5),async(req,res)=>{
  const files=(req.files||[]) as Express.Multer.File[];
  if(!files.length)return res.status(400).json({error:"Choose at least one file."});
  const saved:string[]=[];
  try{
    const result=[];
    for(const file of files){
      const ext=path.extname(file.originalname).toLowerCase();
      if(!allowedExtensions.has(ext)||!validateFile(file.buffer,ext))throw new Error("Unsupported or invalid file: "+file.originalname);
      const mime=mimeTypes[ext];
      let extracted="";
      if(ext===".pdf"){
        const parsed=await pdfParse(file.buffer);
        extracted=parsed.text.slice(0,80000);
        if(!extracted.trim())extracted="[This PDF has no extractable text. It may be scanned; OCR is not enabled.]";
      }else if(ext===".docx"){
        const parsed=await mammoth.extractRawText({buffer:file.buffer});
        extracted=parsed.value.slice(0,80000);
      }else if(!imageTypes[ext]){
        extracted=file.buffer.toString("utf8").slice(0,80000);
      }
      const id=randomUUID(),storedName=id+ext,createdAt=now();
      await fs.writeFile(path.join(uploadRoot,storedName),file.buffer,{flag:"wx"});
      saved.push(storedName);
      const originalName=path.basename(file.originalname).replace(/[\r\n]/g,"_").slice(0,180);
      db.prepare("INSERT INTO uploads(id,original_name,stored_name,mime_type,size_bytes,extracted_text,created_at) VALUES(?,?,?,?,?,?,?)").run(id,originalName,storedName,mime,file.size,extracted,createdAt);
      result.push({id,name:originalName,mimeType:mime,size:file.size,url:imageTypes[ext]?("/api/uploads/"+id):undefined});
    }
    res.status(201).json(result);
  }catch(error){
    for(const name of saved){await fs.unlink(path.join(uploadRoot,name)).catch(()=>{});db.prepare("DELETE FROM uploads WHERE stored_name=?").run(name);}
    res.status(400).json({error:error instanceof Error?error.message:"Could not process uploaded file."});
  }
});
app.get("/api/uploads/:id",async(req,res)=>{
  const file=db.prepare("SELECT stored_name,mime_type,original_name FROM uploads WHERE id=?").get(req.params.id) as {stored_name:string;mime_type:string;original_name:string}|undefined;
  if(!file)return res.status(404).json({error:"File not found."});
  const inline=file.mime_type.startsWith("image/");
  res.setHeader("Content-Type",file.mime_type);
  res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("Content-Disposition",(inline?"inline":"attachment")+"; filename*=UTF-8''"+encodeURIComponent(file.original_name));
  res.sendFile(path.join(uploadRoot,file.stored_name));
});
app.delete("/api/uploads/:id",async(req,res)=>{
  const file=db.prepare("SELECT stored_name FROM uploads WHERE id=?").get(req.params.id) as {stored_name:string}|undefined;
  if(!file)return res.status(204).end();
  db.prepare("DELETE FROM uploads WHERE id=?").run(req.params.id);
  await fs.unlink(path.join(uploadRoot,file.stored_name)).catch(()=>{});
  res.status(204).end();
});

app.post("/api/chat",async(req,res)=>{
  const parsed=z.object({conversationId:z.string().uuid(),messages:z.array(z.any()).min(1).max(40),attachments:z.array(z.string().uuid()).max(5).optional().default([])}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:"Invalid chat request."});
  const conversation=db.prepare("SELECT id FROM conversations WHERE id=?").get(parsed.data.conversationId);
  if(!conversation)return res.status(404).json({error:"Conversation not found."});
  let history:ChatMessage[];
  try{history=validateHistory(parsed.data.messages);}catch(e){return res.status(400).json({error:(e as Error).message});}
  if(history.at(-1)?.role!=="user")return res.status(400).json({error:"The latest message must be from the user."});
  if(!providerReady)return res.status(503).json({error:"Predex AI is ready, but its AI provider is not configured yet. Add your API settings to .env."});
  const attached=parsed.data.attachments.map(id=>db.prepare("SELECT * FROM uploads WHERE id=?").get(id) as any).filter(Boolean);
  if(attached.length!==parsed.data.attachments.length)return res.status(400).json({error:"One or more attached files are no longer available. Please attach them again."});
  const totalBytes=attached.reduce((sum:number,f:any)=>sum+f.size_bytes,0);
  if(totalBytes>20*1024*1024)return res.status(413).json({error:"Attachments together must be 20 MB or smaller."});
  const controller=new AbortController();
  res.on("close",()=>{if(!res.writableEnded)controller.abort();});
  res.setHeader("Content-Type","text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control","no-cache, no-transform");
  res.setHeader("Connection","keep-alive");
  res.flushHeaders();
  const send=(data:unknown)=>res.write("data: "+JSON.stringify(data)+"\n\n");
  let answer="";
  try{
    const memories=db.prepare("SELECT content FROM memories ORDER BY created_at DESC LIMIT 20").all().map((m:any)=>m.content as string);
    const providerMessages=buildMessages(history,memories);
    if(attached.length){
      const last=providerMessages[providerMessages.length-1];
      const parts:any[]=[{type:"text",text:String(last.content||"Please analyze the attached files.")}];
      for(const file of attached){
        if(file.mime_type.startsWith("image/")){
          const bytes=await fs.readFile(path.join(uploadRoot,file.stored_name));
          parts.push({type:"text",text:"Attached image: "+file.original_name+". Analyze the image and answer the user's request."});
          parts.push({type:"image_url",image_url:{url:"data:"+file.mime_type+";base64,"+bytes.toString("base64")}});
        }else{
          parts.push({type:"text",text:"\n\n--- Attached file: "+file.original_name+" ---\n"+file.extracted_text});
        }
      }
      last.content=parts;
    }
    for await(const event of streamCompletion(providerMessages,controller.signal)){answer+=event.content;send({type:"delta",content:event.content,provider:event.provider});}
    const time=now(),user=history.at(-1)!;
    const attachmentNote=attached.length?"\n\n[Attached: "+attached.map((f:any)=>f.original_name).join(", ")+"]":"";
    const savedUserContent=String(user.content)+attachmentNote;
    const prior=db.prepare("SELECT COUNT(*) AS n FROM messages WHERE conversation_id=?").get(parsed.data.conversationId) as {n:number};
    if(prior.n===0)db.prepare("UPDATE conversations SET title=?,updated_at=? WHERE id=?").run(String(user.content).slice(0,48)||"File analysis",time,parsed.data.conversationId);
    else db.prepare("UPDATE conversations SET updated_at=? WHERE id=?").run(time,parsed.data.conversationId);
    const attachmentMeta=attached.map((f:any)=>({id:f.id,name:f.original_name,mimeType:f.mime_type,size:f.size_bytes,url:f.mime_type.startsWith("image/")?("/api/uploads/"+f.id):undefined}));
    db.prepare("INSERT INTO messages(id,conversation_id,role,content,created_at,attachments_json) VALUES(?,?,?,?,?,?)").run(randomUUID(),parsed.data.conversationId,"user",savedUserContent,time,JSON.stringify(attachmentMeta));
    if(answer)db.prepare("INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES(?,?,?,?,?)").run(randomUUID(),parsed.data.conversationId,"assistant",answer,now());
    send({type:"done"});
  }catch(error){if(!controller.signal.aborted)send({type:"error",message:(error as Error).message||"AI request failed."});}
  finally{res.end();}
});

app.use((error:any,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
  if(error instanceof multer.MulterError)return res.status(413).json({error:error.code==="LIMIT_FILE_SIZE"?"Each file must be "+config.MAX_UPLOAD_MB+" MB or smaller.":"Upload limit exceeded."});
  res.status(500).json({error:"Unexpected server error."});
});
app.listen(config.PORT,()=>console.log("Predex AI server running on http://localhost:"+config.PORT));
