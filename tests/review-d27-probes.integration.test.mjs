// Review D27 (21 Dec 2026): the independent reviewer's D27 probes (d27-probes.mjs from
// AbhiCore_D27_Retest_Evidence.zip, reviewed at 22e4c56, where all four failed), kept as permanent regression tests.
// Changes from the reviewer's file (Ravi Shanker Vidapalapati, 21 Dec 2026), each marked "Changed:" below:
//  - import paths; skipped under plain `npm test` (the app code needs the "@/" paths the database runner sets up);
//  - D27-01: the fake database answers statements it does not know as a table not yet created (as before migration
//    147), instead of failing the test, because the draft tool now also reads the request's list of actions;
//  - D27-04: the acceptance is that the retry is not reported complete: the app now refuses ("cannot be confirmed
//    complete", the attempt fails and waits) instead of returning a reply.
// Fake SQL and fake providers only: no live database or provider is called.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
process.env.WHATSAPP_ACCESS_TOKEN = "synthetic-token";
process.env.WHATSAPP_PHONE_NUMBER_ID = "synthetic-sender";
process.env.ANTHROPIC_API_KEY = "synthetic-probe";
let providerCalls=0;
globalThis.accountingDb = { execute: async (sql) => {
 if(sql.includes("SELECT work_done")) return [[{work_done:1,reply_text:"Synthetic reply",replied_at:"2026-12-21 12:00:00"}],[]];
 return [{affectedRows:1},[]];
},query:async()=>[[],[]]};
let runWorkTool, handleWhatsAppMessage, companyForMessage;
if (enabled) {
  ({runWorkTool}=await import("../src/lib/ai/work-tools.ts"));
  ({handleWhatsAppMessage}=await import("../src/lib/whatsapp-message.ts"));
  ({companyForMessage}=await import("../src/lib/whatsapp-inbox.ts"));
}

test("D27-01 old migration-144 draft survives retry on 145 without duplicate",{ skip: !enabled },async()=>{
 const items=new Map();
 const db={execute:async(sql,p)=>{
   if(sql.includes("SELECT id FROM acct_ai_drafts"))return [items.has(p[1])?[{id:items.get(p[1]).id}]:[],[]];
   if(sql.includes("INSERT INTO acct_ai_drafts")){
     const id=items.size+1;items.set(p[7],{id,payload:p[3]});return [{insertId:id},[]];
   }
   // Changed: the lookup of the same request's drafts by what they do answers as MySQL would (none here); other
   // statements (the request's list of actions) answer as before migration 147.
   if(sql.includes("SELECT id, payload_json FROM acct_ai_drafts"))return [[],[]];
   // Changed 22 Dec 2026 (review D29-02 retest): the drawer is read by its number, as MySQL would answer for drawer 1.
   if(sql.includes("FROM acct_cash_accounts"))return [[{cash_name:"Shop drawer"}],[]];
   throw Object.assign(Error("Table doesn't exist"),{code:"ER_NO_SUCH_TABLE"});
 }};
 const ctx={businessId:1,userId:2,source:"CHAT",today:"2026-12-21",shop:"Demo",requestId:"request-synthetic-1"};
 const input={kind:"SHOP_SPENDING",details:{amount:"200",drawerId:1,kind:"TRANSPORT",note:"Auto fare"}};
 // Obtain the actual validated payload; seed the exact legacy b7e8178 hash from it.
 await runWorkTool(db,ctx,"save_draft",input);
 const [{payload}]=items.values();
 items.clear();
 const oldKey=createHash("sha256").update(JSON.stringify([1,"CHAT","chat:request-synthetic-1","SHOP_SPENDING",payload])).digest("hex");
 items.set(oldKey,{id:1,payload});
 const result=await runWorkTool(db,ctx,"save_draft",input);
 console.log("Legacy seed id=1; retry draft id=",result.draftId,"total drafts=",items.size);
 assert.equal(items.size,1);
});
test("D27-02 recovery after reply recorded but final status not committed does not send again",{ skip: !enabled },async()=>{
 const real=globalThis.fetch;
 globalThis.fetch=async()=>{providerCalls++;return new Response(JSON.stringify({messages:[{id:"synthetic-reply"}]}),{status:200});};
 try{
   await handleWhatsAppMessage(1,{id:"synthetic-retry",from:"910000000000",type:"text",text:{body:"STOP"}},null,2);
   console.log("Provider calls for already-accepted reply:",providerCalls);assert.equal(providerCalls,0);
 }finally{globalThis.fetch=real;}
});
test("D27-03 a genuinely unlinked number is not routed to the only tenant",{ skip: !enabled },()=>{
 const company=companyForMessage(null,false,1,7);
 console.log("Unlinked number on one-company server routed to:",company);
 assert.equal(company,null);
});
test("D27-04 retry cannot report completion if originally requested second action is still missing",{ skip: !enabled },async()=>{
 const {staffMessageToDraft}=await import("../src/lib/ai/staff-whatsapp.ts");
 const oldExecute=globalThis.accountingDb.execute,oldQuery=globalThis.accountingDb.query,real=globalThis.fetch;
 let draftWrites=0;
 globalThis.accountingDb.execute=async sql=>{
   if(sql.includes("SELECT legal_name"))return [[{legal_name:"Synthetic company"}],[]];
   if(sql.includes("setting_key IN")||sql.includes("SELECT setting_value"))return [[],[]];
   if(sql.includes("SELECT id, kind, summary FROM acct_ai_drafts"))return [[{id:1,kind:"NOTE",summary:"Received 3 pieces"}],[]];
   if(sql.includes("INSERT INTO acct_ai_drafts"))draftWrites++;
   return [{affectedRows:1},[]];
 };
 globalThis.accountingDb.query=async sql=>sql.includes("acct_employees")?[[{id:1,full_name:"Synthetic employee"}],[]]:[[],[]];
 globalThis.fetch=async()=>new Response(JSON.stringify({stop_reason:"end_turn",content:[{type:"text",text:"Everything is saved."}]}),{status:200});
 try {
  // Changed: not reported complete: the attempt is refused (it waits to be tried again or for the owner).
  let answer=null, refused=null;
  try { answer=await staffMessageToDraft(1,"910000000000","Received 3 pieces and spent 200 on transport","synthetic-multi",2); }
  catch(e){ refused=e; }
  console.log("Model reply:",answer,"refused:",refused?.message,"new draft writes:",draftWrites);
  assert.ok(refused!==null || draftWrites===1 || answer===null || !/everything is saved/i.test(answer),"missing second action must remain unresolved");
 } finally {globalThis.accountingDb.execute=oldExecute;globalThis.accountingDb.query=oldQuery;globalThis.fetch=real;}
});
