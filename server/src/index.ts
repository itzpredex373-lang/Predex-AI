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
import { config } from "./config.js";
import { buildMessages,validateHistory,type ChatMessage } from "./brain.js";
import { streamCompletion } from "./provider.js";
import { z } from "zod";
import { hashPassword,verifyPassword,setSession,clearSession,requireAuth,requireAdmin } from "./auth.js";
import { encryptProviderKey,decryptProviderKey,listAdminProviders,getActiveProviders } from "./providerStore.js";

const allowedOrigins=[config.CLIENT_ORIGIN,...config.CLIENT_ORIGINS.split(",")].map(value=>value.trim()).filter(Boolean);
const app=express();
app.use(helmet());
app.use(cors({origin:allowedOrigins,credentials:true}));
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
app.get("/api/health",(_req,res)=>{const providers=getActiveProviders();res.json({ok:true,providerReady:providers.length>0,providers:providers.map(p=>p.name),product:"Predex AI"});});
app.use("/api",(req,res,next)=>{if(["POST","PUT","PATCH","DELETE"].includes(req.method)&&(!req.headers.origin||!allowedOrigins.includes(req.headers.origin)))return res.status(403).json({error:"Request origin not allowed."});next();});
app.post("/api/auth/signup",async(req,res)=>{
 const parsed=z.object({username:z.string().trim().min(3).max(24).regex(/^[a-zA-Z0-9_]+$/),password:z.string().min(10).max(128),confirmPassword:z.string().min(10).max(128)}).refine(v=>v.password===v.confirmPassword,{path:["confirmPassword"],message:"Passwords do not match."}).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:parsed.error.issues[0]?.message||"Enter a valid username and matching passwords."});
 const username=parsed.data.username.toLowerCase();
 if(db.prepare("SELECT id FROM users WHERE username=?").get(username))return res.status(409).json({error:"That username is already taken. Choose another one."});
 const id=randomUUID(),createdAt=now(),passwordHash=await hashPassword(parsed.data.password),internalEmail=username+"@accounts.predex.invalid";
 const displayName=username;
 db.prepare("INSERT INTO users(id,email,password_hash,display_name,created_at,username) VALUES(?,?,?,?,?,?)").run(id,internalEmail,passwordHash,displayName,createdAt,username);
 setSession(res,id);res.status(201).json({user:{id,username,displayName}});
});
app.post("/api/auth/login",async(req,res)=>{
 const parsed=z.object({username:z.string().trim().min(3).max(24),password:z.string().min(1).max(128)}).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:"Enter your username and password."});
 const user=db.prepare("SELECT id,username,password_hash AS passwordHash,display_name AS displayName,role,is_banned AS isBanned FROM users WHERE username=?").get(parsed.data.username.toLowerCase()) as {id:string;username:string;passwordHash:string;displayName:string;role:string;isBanned:number}|undefined;
 if(!user||user.isBanned||!(await verifyPassword(parsed.data.password,user.passwordHash)))return res.status(401).json({error:"Username or password is incorrect."});
 setSession(res,user.id);res.json({user:{id:user.id,username:user.username,displayName:user.displayName,role:user.role}});
});
app.post("/api/auth/logout",(req,res)=>{clearSession(req,res);res.status(204).end();});
app.use("/api",requireAuth);
app.get("/api/auth/me",(req,res)=>{
 const user=db.prepare("SELECT id,username,display_name AS displayName,role FROM users WHERE id=?").get(req.userId);
 if(!user)return res.status(401).json({error:"Account not found. Please sign in again."});
 res.json({user:{...user,role:req.userRole}});
});
app.use("/api/admin",requireAdmin);
app.get("/api/admin/overview",(_req,res)=>{
 const users=db.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN is_banned=1 THEN 1 ELSE 0 END) AS banned FROM users").get();
 const chats=db.prepare("SELECT COUNT(*) AS total FROM conversations").get();
 res.json({users,chats,providers:listAdminProviders().length});
});
app.get("/api/admin/users",(_req,res)=>{
 const rows=db.prepare("SELECT u.id,u.username,u.display_name AS displayName,u.created_at AS createdAt,u.role,u.is_banned AS isBanned,(SELECT COUNT(*) FROM conversations c WHERE c.owner_id=u.id) AS chatCount FROM users u ORDER BY u.created_at DESC LIMIT 300").all();
 res.json(rows);
});
app.patch("/api/admin/users/:id",(req,res)=>{
 const parsed=z.object({banned:z.boolean().optional(),role:z.enum(["user","vip","admin"]).optional()}).refine(value=>value.banned!==undefined||value.role!==undefined).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:"Choose a valid rank or account status."});
 const target=db.prepare("SELECT id,role FROM users WHERE id=?").get(req.params.id) as {id:string;role:string}|undefined;
 if(!target)return res.status(404).json({error:"User not found."});
 if(parsed.data.role&&target.id===req.userId&&parsed.data.role!=="admin")return res.status(403).json({error:"You cannot remove your own administrator rank."});
 if(parsed.data.role&&target.role==="admin"&&parsed.data.role!=="admin"){
  const admins=db.prepare("SELECT COUNT(*) AS total FROM users WHERE role='admin' AND is_banned=0").get() as {total:number};
  if(admins.total<=1)return res.status(403).json({error:"At least one active administrator must remain."});
 }
 if(parsed.data.banned!==undefined){
  if(target.role==="admin"&&parsed.data.banned){
   const admins=db.prepare("SELECT COUNT(*) AS total FROM users WHERE role='admin' AND is_banned=0").get() as {total:number};
   if(admins.total<=1)return res.status(403).json({error:"The last active administrator cannot be suspended."});
  }
  db.prepare("UPDATE users SET is_banned=? WHERE id=?").run(parsed.data.banned?1:0,target.id);
  if(parsed.data.banned)db.prepare("DELETE FROM sessions WHERE user_id=?").run(target.id);
 }
 if(parsed.data.role)db.prepare("UPDATE users SET role=? WHERE id=?").run(parsed.data.role,target.id);
 const updated=db.prepare("SELECT role,is_banned AS isBanned FROM users WHERE id=?").get(target.id) as {role:string;isBanned:number}|undefined;
 res.json({ok:true,role:updated?.role,isBanned:updated?.isBanned});
});
app.delete("/api/admin/users/:id",(req,res)=>{
 const target=db.prepare("SELECT id,role FROM users WHERE id=?").get(req.params.id) as {id:string;role:string}|undefined;
 if(!target)return res.status(404).json({error:"User not found."});
 if(target.role==="admin")return res.status(403).json({error:"Administrator accounts cannot be deleted here."});
 db.prepare("DELETE FROM users WHERE id=?").run(target.id);
 res.status(204).end();
});
app.get("/api/admin/providers/:id/reveal",(req,res)=>{
 const row=db.prepare("SELECT encrypted_key AS encryptedKey FROM admin_providers WHERE id=?").get(req.params.id) as {encryptedKey:string}|undefined;
 if(!row)return res.status(404).json({error:"Provider key not found."});
 try{res.setHeader("Cache-Control","no-store, no-cache, must-revalidate, private");res.setHeader("Pragma","no-cache");res.json({apiKey:decryptProviderKey(row.encryptedKey)});}
 catch{return res.status(503).json({error:"Could not decrypt this provider key. Check the server encryption configuration."});}
});
app.get("/api/admin/providers",(_req,res)=>res.json(listAdminProviders()));
app.post("/api/admin/providers",(req,res)=>{
 const parsed=z.object({id:z.string().uuid().optional(),name:z.string().trim().min(2).max(40).regex(/^[a-zA-Z0-9_-]+$/),baseUrl:z.string().url(),model:z.string().trim().min(1).max(160),apiKey:z.string().max(500).optional().default(""),enabled:z.boolean().default(true),priority:z.number().int().min(0).max(1000).default(100)}).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:parsed.error.issues[0]?.message||"Invalid provider settings."});
 const p=parsed.data,existing=p.id?db.prepare("SELECT encrypted_key FROM admin_providers WHERE id=?").get(p.id) as {encrypted_key:string}|undefined:undefined;
 if(!p.apiKey.trim()&&!existing)return res.status(400).json({error:"Enter an API key for this provider."});
 let encryptedKey:string;
 try{encryptedKey=p.apiKey.trim()?encryptProviderKey(p.apiKey.trim()):existing!.encrypted_key;}catch{return res.status(503).json({error:"Provider key encryption is not configured on the server."});}
 const id=p.id||randomUUID(),time=now();
 db.prepare("INSERT INTO admin_settings(key,value) VALUES('provider_management_enabled','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
 if(existing)db.prepare("UPDATE admin_providers SET name=?,base_url=?,model=?,encrypted_key=?,enabled=?,priority=?,updated_at=? WHERE id=?").run(p.name,p.baseUrl.replace(/\/$/,""),p.model,encryptedKey,p.enabled?1:0,p.priority,time,id);
 else db.prepare("INSERT INTO admin_providers(id,name,base_url,model,encrypted_key,enabled,priority,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run(id,p.name,p.baseUrl.replace(/\/$/,""),p.model,encryptedKey,p.enabled?1:0,p.priority,time,time);
 res.status(existing?200:201).json({id,name:p.name,baseUrl:p.baseUrl,model:p.model,enabled:p.enabled,priority:p.priority,hasKey:true,keyHint:"••••••••"});
});
app.delete("/api/admin/providers/:id",(req,res)=>{db.prepare("DELETE FROM admin_providers WHERE id=?").run(req.params.id);res.status(204).end();});
app.get("/api/export", (req,res)=>{
 const user=db.prepare("SELECT username FROM users WHERE id=?").get(req.userId) as {username:string}|undefined;
 if(!user)return res.status(401).json({error:"Account not found."});
 const conversations=db.prepare("SELECT id,title,created_at AS createdAt,updated_at AS updatedAt FROM conversations WHERE owner_id=? ORDER BY created_at").all(req.userId) as Array<{id:string;title:string;createdAt:string;updatedAt:string}>;
 const exported=conversations.map(chat=>({...chat,messages:db.prepare("SELECT role,content,created_at AS createdAt,attachments_json AS attachments FROM messages WHERE conversation_id=? ORDER BY created_at").all(chat.id)}));
 const date=now().slice(0,10);
 res.setHeader("Content-Type","application/json; charset=utf-8");
 res.setHeader("Content-Disposition",`attachment; filename="predex-ai-chats-${date}.json"`);
 res.json({app:"Predex AI",formatVersion:1,exportedAt:now(),username:user.username,conversations:exported});
});
app.get("/api/conversations",(_req,res)=>{
  const rows=db.prepare("SELECT id,title,created_at AS createdAt,updated_at AS updatedAt FROM conversations WHERE owner_id=? ORDER BY updated_at DESC LIMIT 100").all(_req.userId);
  res.json(rows);
});
app.post("/api/conversations",(_req,res)=>{
  const id=randomUUID(),time=now();
  db.prepare("INSERT INTO conversations(id,title,created_at,updated_at,owner_id) VALUES(?,?,?,?,?)").run(id,"New chat",time,time,_req.userId);
  res.status(201).json({id,title:"New chat",createdAt:time,updatedAt:time});
});
app.get("/api/conversations/:id/messages",(req,res)=>{
  const exists=db.prepare("SELECT id FROM conversations WHERE id=? AND owner_id=?").get(req.params.id,req.userId);
  if(!exists)return res.status(404).json({error:"Conversation not found."});
  res.json(db.prepare("SELECT id,role,content,created_at AS createdAt,attachments_json AS attachments FROM messages WHERE conversation_id=? ORDER BY created_at").all(req.params.id));
});
app.delete("/api/conversations/:id",(req,res)=>{
  db.prepare("DELETE FROM conversations WHERE id=? AND owner_id=?").run(req.params.id,req.userId);res.status(204).end();
});
app.get("/api/memories",(req,res)=>res.json(db.prepare("SELECT id,content,created_at AS createdAt FROM memories WHERE owner_id=? ORDER BY created_at DESC").all(req.userId)));
app.post("/api/memories",(req,res)=>{
  const parsed=z.object({content:z.string().trim().min(1).max(1000),consent:z.literal(true)}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:"Explicit consent is required to save a memory."});
  const id=randomUUID();db.prepare("INSERT INTO memories(id,content,created_at,owner_id) VALUES(?,?,?,?)").run(id,parsed.data.content,now(),req.userId);
  res.status(201).json({id,content:parsed.data.content});
});
app.delete("/api/memories/:id",(req,res)=>{db.prepare("DELETE FROM memories WHERE id=? AND owner_id=?").run(req.params.id,req.userId);res.status(204).end();});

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
      db.prepare("INSERT INTO uploads(id,original_name,stored_name,mime_type,size_bytes,extracted_text,created_at,owner_id) VALUES(?,?,?,?,?,?,?,?)").run(id,originalName,storedName,mime,file.size,extracted,createdAt,req.userId);
      result.push({id,name:originalName,mimeType:mime,size:file.size,url:imageTypes[ext]?("/api/uploads/"+id):undefined});
    }
    res.status(201).json(result);
  }catch(error){
    for(const name of saved){await fs.unlink(path.join(uploadRoot,name)).catch(()=>{});db.prepare("DELETE FROM uploads WHERE stored_name=?").run(name);}
    res.status(400).json({error:error instanceof Error?error.message:"Could not process uploaded file."});
  }
});
app.get("/api/uploads/:id",async(req,res)=>{
  const file=db.prepare("SELECT stored_name,mime_type,original_name FROM uploads WHERE id=? AND owner_id=?").get(req.params.id,req.userId) as {stored_name:string;mime_type:string;original_name:string}|undefined;
  if(!file)return res.status(404).json({error:"File not found."});
  const inline=file.mime_type.startsWith("image/");
  res.setHeader("Content-Type",file.mime_type);
  res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("Content-Disposition",(inline?"inline":"attachment")+"; filename*=UTF-8''"+encodeURIComponent(file.original_name));
  res.sendFile(path.join(uploadRoot,file.stored_name));
});
app.delete("/api/uploads/:id",async(req,res)=>{
  const file=db.prepare("SELECT stored_name FROM uploads WHERE id=? AND owner_id=?").get(req.params.id,req.userId) as {stored_name:string}|undefined;
  if(!file)return res.status(204).end();
  db.prepare("DELETE FROM uploads WHERE id=? AND owner_id=?").run(req.params.id,req.userId);
  await fs.unlink(path.join(uploadRoot,file.stored_name)).catch(()=>{});
  res.status(204).end();
});

app.post("/api/chat",async(req,res)=>{
  const parsed=z.object({conversationId:z.string().uuid(),messages:z.array(z.any()).min(1).max(40),attachments:z.array(z.string().uuid()).max(5).optional().default([])}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:"Invalid chat request."});
  const conversation=db.prepare("SELECT id FROM conversations WHERE id=? AND owner_id=?").get(parsed.data.conversationId,req.userId);
  if(!conversation)return res.status(404).json({error:"Conversation not found."});
  let history:ChatMessage[];
  try{history=validateHistory(parsed.data.messages);}catch(e){return res.status(400).json({error:(e as Error).message});}
  if(history.at(-1)?.role!=="user")return res.status(400).json({error:"The latest message must be from the user."});
  if(!getActiveProviders().length)return res.status(503).json({error:"Predex AI is ready, but its AI provider is not configured yet. Add your API settings to .env."});
  const attached=parsed.data.attachments.map(id=>db.prepare("SELECT * FROM uploads WHERE id=? AND owner_id=?").get(id,req.userId) as any).filter(Boolean);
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
    const memories=db.prepare("SELECT content FROM memories WHERE owner_id=? ORDER BY created_at DESC LIMIT 20").all(req.userId).map((m:any)=>m.content as string);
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
