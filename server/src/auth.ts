import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Request, Response, NextFunction } from "express";
import db from "./db.js";
const scrypt=promisify(scryptCallback);
const SESSION_DAYS=30;
const cookieName="predex_session";
const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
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
 const token=randomBytes(32).toString("base64url");
 const expires=new Date(Date.now()+SESSION_DAYS*24*60*60*1000).toISOString();
 db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)").run(hash(token),userId,expires,new Date().toISOString());
 res.append("Set-Cookie",`${cookieName}=${token}; Path=/; Max-Age=${SESSION_DAYS*24*60*60}; Expires=${new Date(Date.now()+SESSION_DAYS*24*60*60*1000).toUTCString()}; HttpOnly; Secure; SameSite=None; Partitioned`);
}
export function clearSession(req:Request,res:Response){
 const token=readCookie(req.headers.cookie,cookieName);
 if(token)db.prepare("DELETE FROM sessions WHERE token_hash=?").run(hash(token));
 res.append("Set-Cookie",`${cookieName}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=None; Partitioned`);
}
function readCookie(header:string|undefined,name:string){
 const item=header?.split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));
 return item?decodeURIComponent(item.slice(name.length+1)):"";
}
declare global { namespace Express { interface Request { userId:string; userRole:string } } }
export function requireAuth(req:Request,res:Response,next:NextFunction){
 const token=readCookie(req.headers.cookie,cookieName);
 if(!token)return res.status(401).json({error:"Please sign in to continue."});
 const session=db.prepare("SELECT s.user_id AS userId,s.expires_at AS expiresAt,u.role AS role,u.is_banned AS isBanned FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?").get(hash(token)) as {userId:string;expiresAt:string;role:string;isBanned:number}|undefined;
 if(!session||Date.parse(session.expiresAt)<=Date.now()){
  if(session)db.prepare("DELETE FROM sessions WHERE token_hash=?").run(hash(token));
  res.append("Set-Cookie",`${cookieName}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=None; Partitioned`);
  return res.status(401).json({error:"Your session expired. Please sign in again."});
 }
 if(session.isBanned){db.prepare("DELETE FROM sessions WHERE token_hash=?").run(hash(token));res.append("Set-Cookie",`${cookieName}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`);return res.status(403).json({error:"This account has been suspended."});}
 req.userId=session.userId;req.userRole=session.role;next();
}
export function requireAdmin(req:Request,res:Response,next:NextFunction){
 if(req.userRole!=="admin")return res.status(403).json({error:"Administrator access required."});
 next();
}
