// Review D26 (21 Dec 2026): the independent reviewer's D26 probes (docs/assessment/2026-12-21/d26-probes.mjs from
// AbhiCore_D26_Retest_Evidence.zip, reviewed at b7e8178), kept as permanent regression tests. On b7e8178: the five
// updated acceptance probes passed and the five D26 probes failed. Changes from the reviewer's file (Ravi Shanker
// Vidapalapati, 21 Dec 2026), each marked "Changed:" below:
//  - import paths; the synthetic settings (AI key, WhatsApp keys) are set here and the app code is loaded after them,
//    because the runner does not pass them on the command line; it runs with the database suites (it needs the "@/"
//    paths), and is skipped under plain `npm test`;
//  - the fake inbox answers the two statements added for D26-03 (hold reason, taking a held message) as MySQL would;
//  - the fake drafts table also answers the D27 look-ups (same request's drafts, list of actions), see "Changed (21 Dec";
//  - D26-05: the fake answers the "already saved" query with the saved draft, and the acceptance is that the retry
//    asks the assistant for the unfinished part (the provider is called; here it fails, so the attempt fails and stays
//    to be tried again) instead of answering "Already received".
// Fake SQL and fake providers only: no live database or provider is called.
import test from "node:test";
import assert from "node:assert/strict";
// Changed: settings before the app code loads; loaded only with the database suites.
process.env.ANTHROPIC_API_KEY ??= "synthetic-probe";
process.env.WHATSAPP_ACCESS_TOKEN ??= "synthetic-token";
process.env.WHATSAPP_PHONE_NUMBER_ID ??= "synthetic-sender";
const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
let dumpSql, runWorkTool, askAssistant, claimMessage, failMessage, traceBills, placeMoves, handleWhatsAppMessage, staffMessageToDraft;
// Changed: the fake database and the app code are set up here, before the first test starts.
// Actual handler with mocked pool and provider. Synthetic env configured in the invocation.
let providerCalls=0,staff=false,draftRows=[],dbCalls=[];
globalThis.accountingDb={execute:async(sql)=>{dbCalls.push(sql);
 if(sql.includes("SELECT legal_name"))return [[{legal_name:"Synthetic company"}],[]];
 if(sql.includes("setting_key IN"))return [[],[]];
 if(sql.includes("SELECT setting_value"))return [[],[]];
 if(sql.includes("SELECT id FROM acct_customers"))return [[{id:1}],[]];
 if(sql.includes("SELECT id FROM acct_ai_drafts"))return [draftRows,[]];
 // Changed: the drafts already saved from this message (D26-05), as MySQL would answer.
 if(sql.includes("SELECT id, kind, summary FROM acct_ai_drafts"))return [draftRows.map(d=>({kind:"PURCHASE",summary:"Received 3 pieces",...d})),[]];
 return [{affectedRows:1},[]];
},query:async(sql)=>sql.includes("acct_employees")?[staff?[{id:1,full_name:"Synthetic employee"}]:[],[]]:[[],[]]};
if (enabled) {
  ({ dumpSql } = await import("../src/lib/backup-dump.ts"));
  ({ runWorkTool } = await import("../src/lib/ai/work-tools.ts"));
  ({ askAssistant } = await import("../src/lib/ai/assistant.ts"));
  ({ claimMessage, failMessage } = await import("../src/lib/whatsapp-inbox.ts"));
  ({ traceBills } = await import("../src/lib/stock-trail.ts"));
  ({ placeMoves } = await import("../src/lib/stock-funding-data.ts"));
  ({ handleWhatsAppMessage } = await import("../src/lib/whatsapp-message.ts"));
  ({ staffMessageToDraft } = await import("../src/lib/ai/staff-whatsapp.ts"));
}

function draftDb() {
 const saved = new Map();let n=0;
 return {saved,execute:async(sql,p)=>{
  if(sql.includes("SELECT id FROM acct_ai_drafts"))return [saved.has(p[1])?[{id:saved.get(p[1]).id}]:[],[]];
  if(sql.includes("INSERT INTO acct_ai_drafts")) {
   const key=p[7]; if(saved.has(key))throw Object.assign(Error("duplicate"),{code:"ER_DUP_ENTRY"});
   const id=++n;saved.set(key,{id,ref:p[8],payload:p[3]});return [{insertId:id},[]];
  }
  // Changed (21 Dec 2026, review D27): the draft tool also looks up the same request's drafts by what they do (answered
  // from the drafts kept here, as MySQL would) and the request's list of actions (answered as before migration 147).
  if(sql.includes("SELECT id, payload_json FROM acct_ai_drafts"))return [[...saved.values()].filter(d=>d.ref===p[1]).map(d=>({id:d.id,payload_json:d.payload})),[]];
  if(sql.includes("acct_ai_request_actions"))throw Object.assign(Error("Table doesn't exist"),{code:"ER_NO_SUCH_TABLE"});
  // Changed 22 Dec 2026 (review D29-02 retest): the drawer is read by its number, as MySQL would answer for drawer 1.
  if(sql.includes("FROM acct_cash_accounts"))return [[{cash_name:"Shop drawer"}],[]];
  throw Error("unexpected SQL");
 }};
}
function inboxDb() {
 const rows=new Map(),history=[];
 return {rows,history,execute:async(sql,p)=>{
  if(sql.includes("INSERT IGNORE INTO acct_whatsapp_inbox")) {
   if(rows.has(p[0]))return [{affectedRows:0},[]];
   rows.set(p[0],{business:p[1],status:p[4],attempt:1,payload:p[6]});return [{affectedRows:1},[]];
  }
  if(sql.includes("INSERT INTO acct_whatsapp_inbox_history")) { history.push(p);return [{affectedRows:1},[]]; }
  // Changed: the hold reason (D26-03) and taking a held message once its company is known, as MySQL would answer.
  if(sql.includes("SET hold_reason = ?")) { const row=rows.get(p[1]); if(row) row.reason=p[0]; return [{affectedRows:row?1:0},[]]; }
  if(sql.includes("legal_business_id IS NULL AND status = 'HELD'")) { const row=rows.get(p[1]); if(row&&row.business===null&&row.status==="HELD"&&row.reason==="LOOKUP_FAILED"){row.business=p[0];row.status="RECEIVED";row.attempt++;return [{affectedRows:1},[]];} return [{affectedRows:0},[]]; }
  if(sql.includes("SET status = 'FAILED'")) {const row=rows.get(p[1]); if(row&&row.attempt===p[2]&&row.status==="RECEIVED"){row.status="FAILED";return [{affectedRows:1},[]];}return [{affectedRows:0},[]];}
  if(sql.includes("SET status = 'RECEIVED'")){const row=rows.get(p[0]);if(row&&row.business===p[1]&&row.attempt<p[2]&&row.status==="FAILED"){row.status="RECEIVED";row.attempt++;return [{affectedRows:1},[]];}return [{affectedRows:0},[]];}
  if(sql.includes("SELECT attempts"))return [[{attempts:rows.get(p[0]).attempt}],[]];
  throw Error("unexpected SQL");
 }};
}
const ctx={businessId:1,userId:2,source:"CHAT",today:"2026-12-21",shop:"Demo",requestId:"request-synthetic-1"};
const spending=note=>({kind:"SHOP_SPENDING",details:{amount:"200",drawerId:1,kind:"TRANSPORT",note}});
test("F05 same request exact payload deduplicates and another request is distinct",{ skip: !enabled },async()=>{
 const fake=draftDb();
 const a=await Promise.all([1,2,3].map(()=>runWorkTool(fake,ctx,"save_draft",spending("Auto fare"))));
 assert.equal(new Set(a.map(x=>x.draftId)).size,1);assert.equal(fake.saved.size,1);
 const b=await runWorkTool(fake,{...ctx,requestId:"request-synthetic-2"},"save_draft",spending("Auto fare"));
 assert.notEqual(b.draftId,a[0].draftId);assert.equal(fake.saved.size,2);
});
test("F02 failed claim is retried, attempt increments",{ skip: !enabled },async()=>{
 const db=inboxDb(),m={businessId:1,providerId:"test-message",phoneNumberId:"pn",from:"0000000000",payload:{text:{body:"Expense"}}};
 assert.deepEqual(await claimMessage(db,m),{claim:"new",attempt:1});
 await failMessage(db,m.providerId,1,Error("synthetic outage"));
 assert.deepEqual(await claimMessage(db,m),{claim:"retry",attempt:2});
 assert.equal(db.history.length,3);
});
test("F03 reports cost policy matches owner's decision; forbidden dues never query",{ skip: !enabled },async()=>{
 const real=globalThis.fetch;let round=0,duesBlocked=false,costIncluded=false;
 globalThis.fetch=async(_u,init)=>{
  const sent=JSON.parse(init.body);round++;
  if(round===2){const tr=sent.messages.at(-1).content;duesBlocked=JSON.parse(tr[0].content).error==="Not allowed.";costIncluded=JSON.parse(tr[1].content)[0].costValue===150;}
  return new Response(JSON.stringify(round===1?{stop_reason:"tool_use",content:[{type:"tool_use",id:"dues",name:"dues",input:{}},{type:"tool_use",id:"stock",name:"stock",input:{search:"X"}}]}:{stop_reason:"end_turn",content:[{type:"text",text:"done"}]}),{status:200});
 };
 try{await askAssistant({query:async sql=>{assert.match(sql,/acct_stock_movements/);return [[{product_name:"X",sku:"X",qty:"1",value:"150",shop_price:"200"}],[]];}},{businessId:1,shop:"Demo",today:"2026-12-21",history:[],question:"Stock and dues",canSee:f=>f==="reports"});}finally{globalThis.fetch=real;}
 assert.equal(round,2);assert.equal(duesBlocked,true);assert.equal(costIncluded,true);
});
test("F04 later receipt remains, unmatched earlier movement is warned",{ skip: !enabled },async()=>{
 const base={movement_type:"PURCHASE_RECEIPT",source_type:"PURCHASE",variant_id:1,purchase_no:"P1",transfer_no:null,to_location_id:null,to_name:null,d:"2026-12-21"};
 const fake={query:async()=>[[{...base,id:10,q:"1",cost:"100"},{...base,id:20,movement_type:"SALE",source_type:"SALE",purchase_no:null,q:"-2",cost:"200"},{...base,id:30,q:"1",cost:"100"}],[]]};
 const m=await placeMoves(fake,1,1,"2026-12-21");const t=traceBills(m.ins,m.outs,new Set(["P1"]));
 assert.equal(t.trails[0].leftQtyMilli,1000n);assert.equal(t.unmatched[0].qtyMilli,1000n);
});
async function collectBackup(){
 const all=["acct_app_users","acct_sessions","acct_user_totp","acct_user_backup_codes","acct_shop_customers","acct_statutory_logins","acct_whatsapp_inbox","acct_whatsapp_inbox_history"];
 const data={acct_app_users:{id:10,password_hash:"SYNTHETIC_HASH"},acct_shop_customers:{id:10,password_hash:"SYNTHETIC_SHOP_HASH"},acct_statutory_logins:{id:10,password_cipher:"SYNTHETIC_PORTAL_PASSWORD"},acct_whatsapp_inbox:{id:1,legal_business_id:1,payload_json:"hello"},acct_whatsapp_inbox_history:{id:1,inbox_id:1,status:"FAILED"}};
 const withCompany=["acct_shop_customers","acct_statutory_logins","acct_whatsapp_inbox"];
 const q=async arg=>{const s=typeof arg==="string"?arg:arg.sql;const t=all.find(x=>s.includes("`"+x+"`"));
  if(s.includes("SHOW CREATE TABLE")&&t)return [[{"Create Table":"CREATE TABLE `"+t+"` (id BIGINT)"}],[]];
  if(s.includes("SELECT * FROM")&&t&&data[t])return [[data[t]],Object.keys(data[t]).map(name=>({name}))];
  return [[],[]];};
 const db={query:async s=>[s.includes("information_schema.tables")?all.map(t=>({t})):withCompany.map(t=>({t})),[]],getConnection:async()=>({query:q,release(){}})};
 let sql="";for await(const chunk of dumpSql(db,async()=>{},1))sql+=chunk;return sql;
}
test("F01 synthetic password hashes and portal password are absent",{ skip: !enabled },async()=>{
 const sql=await collectBackup();assert.doesNotMatch(sql,/SYNTHETIC_(?:HASH|SHOP_HASH|PORTAL_PASSWORD)/);assert.match(sql,/!restored/);
});
test("D26-01 empty database restore needs schema-only login tables and tenant inbox history",{ skip: !enabled },async()=>{
 const sql=await collectBackup();const missing=["acct_sessions","acct_user_totp","acct_user_backup_codes","acct_whatsapp_inbox_history"].filter(t=>!sql.includes("CREATE TABLE `"+t+"`"));
 console.log("D26-01 missing DDL:",missing);assert.deepEqual(missing,[]);
});
test("D26-02 same logical request with equivalent model paraphrases must not duplicate financial draft",{ skip: !enabled },async()=>{
 const fake=draftDb();const a=await Promise.all([runWorkTool(fake,ctx,"save_draft",spending("Auto fare")),runWorkTool(fake,ctx,"save_draft",spending("Auto transport fare"))]);
 console.log("D26-02 same req, differing draft IDs:",a.map(x=>x.draftId));assert.equal(fake.saved.size,1);
});
test("D26-03 company lookup recovery should route earlier HELD message safely after link resolves",{ skip: !enabled },async()=>{
 // Changed: the hold reason is given, as the webhook gives it for a passing lookup failure (D26-03).
 const db=inboxDb(),m={businessId:null,providerId:"test-held",phoneNumberId:"pn",from:"0000000000",payload:{text:{body:"Expense"}},note:"company lookup failed",holdReason:"LOOKUP_FAILED"};
 assert.equal((await claimMessage(db,m)).claim,"held");const again=await claimMessage(db,{...m,businessId:1});
 console.log("D26-03 now mapped:",again);assert.equal(again.claim,"retry");
});
test("D26-04 provider refusal must trigger recoverable failure, not success",{ skip: !enabled },async()=>{
 const old=globalThis.fetch;providerCalls=0;
 globalThis.fetch=async()=>{providerCalls++;return new Response(JSON.stringify({error:{message:"synthetic temporary failure"}}),{status:503});};
 try{
  await assert.rejects(handleWhatsAppMessage(1,{id:"synthetic-stop",from:"910000000000",type:"text",text:{body:"STOP"}},null,1),/WhatsApp|send|refused|failed/i);
 }finally{globalThis.fetch=old;console.log("D26-04 provider calls:",providerCalls);}
});
test("D26-05 partial multi-draft retry must not falsely indicate complete",{ skip: !enabled },async()=>{
 staff=true;draftRows=[{id:1}];providerCalls=0;
 const old=globalThis.fetch;globalThis.fetch=async()=>{providerCalls++;throw Error("synthetic provider should be called only for unfinished work");};
 try {
  // Changed: the retry must ask the assistant for the unfinished part (here the provider fails, so the attempt fails
  // and stays to be tried again), never answer "Already received".
  await assert.rejects(staffMessageToDraft(1,"910000000000","Received 3 pieces and spent 200 on transport","synthetic-multi",2), /synthetic provider/);
  console.log("D26-05 provider calls:",providerCalls);
  assert.ok(providerCalls>=1,"the unfinished part was attempted");
 }finally{globalThis.fetch=old;staff=false;draftRows=[];}
});
