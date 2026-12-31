import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Request, Response, NextFunction } from "express";
import db from "./db.js";
import { config } from "./config.js";
const scrypt=promisify(scryptCallback);
const SESSION_DAYS=30;
const SESSION_MS=SESSION_DAYS*24*60*60*1000;
const cookieName="predex_session";
const sessionSecret=()=>{if(!config.SESSION_SECRET||config.SESSION_SECRET.length<32)throw new Error("Session signing is not configured.");return config.SESSION_SECRET;};
function sign(value:string){return createHmac("sha256",sessionSecret()).update(value).digest("base64url");}
export async function hashPassword(password:string){
 const salt=randomBytes(16);
 const derived=await scrypt(password,salt,64) as Buffer;
 return salt.toString("hex")+":"+derived.toString("hex");
}
export async function verifyPassword(password:string,stored:string){
 const [saltHex,keyHex]=stored.split(":");
 if(!saltHex||!keyHex)return false;
 const expected=Buffer.from(keyHex,"hex");
 const actual=await scrypt(password,Buffer.from(saltHex,"hex"),expected.length) as Buffer;
 return expected.length===actual.length&&timingSafeEqual(expected,actual);
}
export function setSession(res:Response,userId:string){
 const payload=Buffer.from(JSON.stringify({sub:userId,exp:Date.now()+SESSION_MS,jti:randomBytes(16).toString("hex")})).toString("base64url");
 const token=payload+"."+sign(payload);
 res.append("Set-Cookie",`${cookieName}=${token}; Path=/; Max-Age=${SESSION_DAYS*24*60*60}; Expires=${new Date(Date.now()+SESSION_MS).toUTCString()}; HttpOnly; Secure; SameSite=None; Partitioned`);
 return token;
}
export function clearSession(_req:Request,res:Response){
 res.append("Set-Cookie",`${cookieName}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=None; Partitioned`);
}
function readCookie(header:string|undefined,name:string){
 const item=header?.split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));
 return item?decodeURIComponent(item.slice(name.length+1)):"";
}
function readSession(token:string){
 try{
  const [payload,signature,...rest]=token.split(".");
  if(!payload||!signature||rest.length)return null;
  const expected=Buffer.from(sign(payload));
  const actual=Buffer.from(signature);
  if(expected.length!==actual.length||!timingSafeEqual(expected,actual))return null;
  const data=JSON.parse(Buffer.from(payload,"base64url").toString("utf8")) as {sub?:string;exp?:number};
  if(typeof data.sub!=="string"||typeof data.exp!=="number"||data.exp<=Date.now())return null;
  return data.sub;
 }catch{return null;}
}
declare global { namespace Express { interface Request { userId:string; userRole:string } } }
export function requireAuth(req:Request,res:Response,next:NextFunction){
 let userId:string|null=null;
 try{\n  const authorization=req.headers.authorization||"";\n  const bearer=authorization.startsWith("Bearer ")?authorization.slice(7).trim():"";\n  userId=readSession(bearer)||readSession(readCookie(req.headers.cookie,cookieName));\n }catch{/* Session secret is unavailable. */}
 if(!userId){
  res.append("Set-Cookie",`${cookieName}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=None; Partitioned`);
  return res.status(401).json({error:"Your session expired. Please sign in again."});
 }
 const user=db.prepare("SELECT id,role,is_banned AS isBanned FROM users WHERE id=?").get(userId) as {id:string;role:string;isBanned:number}|undefined;
 if(!user)return res.status(401).json({error:"Account not found. Please sign in again."});
 if(user.isBanned)return res.status(403).json({error:"This account has been suspended."});
 req.userId=user.id;req.userRole=user.role;next();
}
export function requireAdmin(req:Request,res:Response,next:NextFunction){
 if(req.userRole!=="admin")return res.status(403).json({error:"Administrator access required."});
 next();
}
