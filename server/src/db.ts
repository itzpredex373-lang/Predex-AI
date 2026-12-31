import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
const dbPath=path.resolve(process.cwd(),config.DATABASE_PATH);
fs.mkdirSync(path.dirname(dbPath),{recursive:true});
fs.mkdirSync(path.resolve(process.cwd(),config.UPLOAD_DIR),{recursive:true});
export const db=new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(`
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,display_name TEXT NOT NULL,created_at TEXT NOT NULL,username TEXT,role TEXT NOT NULL DEFAULT 'user',is_banned INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY,title TEXT NOT NULL DEFAULT 'New chat',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,role TEXT NOT NULL CHECK(role IN ('user','assistant')),content TEXT NOT NULL,created_at TEXT NOT NULL,attachments_json TEXT NOT NULL DEFAULT '[]');
CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages(conversation_id,created_at);
CREATE TABLE IF NOT EXISTS memories(id TEXT PRIMARY KEY,content TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS uploads(id TEXT PRIMARY KEY,original_name TEXT NOT NULL,stored_name TEXT NOT NULL UNIQUE,mime_type TEXT NOT NULL,size_bytes INTEGER NOT NULL,extracted_text TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS uploads_created_idx ON uploads(created_at);
CREATE TABLE IF NOT EXISTS admin_providers(id TEXT PRIMARY KEY,name TEXT NOT NULL,base_url TEXT NOT NULL,model TEXT NOT NULL,encrypted_key TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,priority INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS admin_providers_order_idx ON admin_providers(enabled,priority);
`);
const userColumns=db.pragma("table_info(users)") as Array<{name:string}>;
if(!userColumns.some(column=>column.name==="role"))db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
if(!userColumns.some(column=>column.name==="is_banned"))db.exec("ALTER TABLE users ADD COLUMN is_banned INTEGER NOT NULL DEFAULT 0");
if(!userColumns.some(column=>column.name==="username"))db.exec("ALTER TABLE users ADD COLUMN username TEXT");
const legacyUsers=db.prepare("SELECT id,email FROM users WHERE username IS NULL OR username=''").all() as Array<{id:string;email:string}>;
const usernameExists=db.prepare("SELECT id FROM users WHERE username=?");
const saveLegacyUsername=db.prepare("UPDATE users SET username=? WHERE id=?");
for(const user of legacyUsers){
 const localPart=(user.email.split("@")[0]||"user").toLowerCase().replace(/[^a-z0-9_]/g,"").slice(0,24)||"user";
 let username=localPart;
 if(usernameExists.get(username))username=(localPart.slice(0,17)+"_"+user.id.replace(/-/g,"").slice(0,6)).slice(0,24);
 saveLegacyUsername.run(username,user.id);
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique ON users(username)");
const adminUsername=(config.ADMIN_USERNAME||"").trim().toLowerCase();
const adminPasswordHash=(config.ADMIN_PASSWORD_HASH||"").trim();
if(adminUsername&&adminPasswordHash){
 const existing=db.prepare("SELECT id FROM users WHERE username=?").get(adminUsername) as {id:string}|undefined;
 if(existing)db.prepare("UPDATE users SET role='admin',display_name=?,password_hash=? WHERE id=?").run(config.ADMIN_USERNAME,adminPasswordHash,existing.id);
 else db.prepare("INSERT INTO users(id,email,password_hash,display_name,created_at,username,role) VALUES(?,?,?,?,?,?, 'admin')").run(randomUUID(),adminUsername+"@accounts.predex.invalid",adminPasswordHash,config.ADMIN_USERNAME,new Date().toISOString(),adminUsername);
}
for(const table of ["conversations","memories","uploads"]){
 const columns=db.pragma("table_info("+table+")") as Array<{name:string}>;
 if(!columns.some(column=>column.name==="owner_id"))db.exec("ALTER TABLE "+table+" ADD COLUMN owner_id TEXT REFERENCES users(id) ON DELETE CASCADE");
}
db.exec("CREATE INDEX IF NOT EXISTS conversations_owner_idx ON conversations(owner_id,updated_at)");
db.exec("CREATE INDEX IF NOT EXISTS memories_owner_idx ON memories(owner_id,created_at)");
db.exec("CREATE INDEX IF NOT EXISTS uploads_owner_idx ON uploads(owner_id,created_at)");
const messageColumns=db.pragma("table_info(messages)") as Array<{name:string}>;
if(!messageColumns.some(column=>column.name==="attachments_json"))db.exec("ALTER TABLE messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'");
export default db;
