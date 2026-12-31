import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import db from "./db.js";
import { config, getProviderOrder as getEnvironmentProviders, type ProviderConfig } from "./config.js";

function encryptionKey(){
 const raw=config.ADMIN_ENCRYPTION_KEY;
 if(!raw||!/^[a-f0-9]{64}$/i.test(raw))throw new Error("Admin provider encryption is not configured.");
 return Buffer.from(raw,"hex");
}
export function encryptProviderKey(value:string){
 const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",encryptionKey(),iv);
 const encrypted=Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);
 return [iv.toString("hex"),cipher.getAuthTag().toString("hex"),encrypted.toString("hex")].join(":");
}
export function decryptProviderKey(value:string){
 const [ivHex,tagHex,dataHex]=value.split(":");
 const decipher=createDecipheriv("aes-256-gcm",encryptionKey(),Buffer.from(ivHex,"hex"));
 decipher.setAuthTag(Buffer.from(tagHex,"hex"));
 return Buffer.concat([decipher.update(Buffer.from(dataHex,"hex")),decipher.final()]).toString("utf8");
}
export function getActiveProviders():ProviderConfig[]{
 const rows=db.prepare("SELECT name,base_url AS baseUrl,model,encrypted_key AS encryptedKey FROM admin_providers WHERE enabled=1 ORDER BY priority ASC,created_at ASC").all() as Array<{name:string;baseUrl:string;model:string;encryptedKey:string}>;
 const mode=db.prepare("SELECT value FROM admin_settings WHERE key='provider_management_enabled'").get() as {value:string}|undefined;
 if(!mode?.value||mode.value!=="1")return getEnvironmentProviders();
 return rows.map(row=>({name:row.name,baseUrl:row.baseUrl,model:row.model,apiKey:decryptProviderKey(row.encryptedKey)}));
}
export function listAdminProviders(){
 return (db.prepare("SELECT id,name,base_url AS baseUrl,model,enabled,priority,encrypted_key AS encryptedKey FROM admin_providers ORDER BY priority ASC,created_at ASC").all() as Array<{id:string;name:string;baseUrl:string;model:string;enabled:number;priority:number;encryptedKey:string}>).map(({encryptedKey,...p})=>({...p,hasKey:true,keyHint:"••••••••"}));
}
