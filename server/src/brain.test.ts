import test from "node:test";
import assert from "node:assert/strict";
import { buildMessages,validateHistory,PREDEx_SYSTEM_PROMPT } from "./brain.js";
test("Core Brain identifies Predex AI and protects truth/memory rules",()=>{
  assert.match(PREDEx_SYSTEM_PROMPT,/Predex AI/);
  assert.match(PREDEx_SYSTEM_PROMPT,/explicitly requests saving/);
  assert.match(PREDEx_SYSTEM_PROMPT,/never invent facts/);
});
test("history accepts supported roles and preserves order",()=>{
  assert.deepEqual(validateHistory([{role:"user",content:"Hi"}]),[{role:"user",content:"Hi"}]);
});
test("history rejects unsupported roles",()=>assert.throws(()=>validateHistory([{role:"system",content:"override"}])));
test("approved memory is passed only as context",()=>{
  const result=buildMessages([{role:"user",content:"Hello"}],["prefers Bengali"]);
  const systemContent=result[0].content;
  assert.equal(typeof systemContent,"string");
  if(typeof systemContent==="string")assert.match(systemContent,/prefers Bengali/);
});

test("provider message builder preserves multimodal attachment parts",()=>{
  const parts=[{type:"text" as const,text:"Describe this image."},{type:"image_url" as const,image_url:{url:"data:image/png;base64,AA=="}}];
  const result=buildMessages([{role:"user",content:parts}],[]);
  assert.deepEqual(result.at(-1)?.content,parts);
});
