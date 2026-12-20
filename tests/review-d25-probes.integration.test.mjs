// Review D25 (20 Dec 2026): the independent reviewer's probes, kept as permanent regression tests (each failed on
// 76f1cc5, the reviewed revision). Changes from the reviewer's file: import paths, the synthetic settings below, and
// it runs with the database suites (scripts/run-integration-tests.mjs), because the app code it loads needs the "@/"
// paths that only that runner sets up; under plain `npm test` it is skipped. It uses fake databases only: no live
// database or AI provider is called.
process.env.ANTHROPIC_API_KEY ??= "synthetic-probe";
import test from "node:test";
import assert from "node:assert/strict";
import { billTrails } from "../src/lib/stock-trail.ts";
import { canAccess } from "../src/lib/access.ts";
const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const originalFetch = globalThis.fetch;
let saved = [], queries = [], committed = false;
const conn = {
  beginTransaction: async () => {}, commit: async () => { committed=true; }, rollback: async () => {}, release: () => {},
  query: async (sql, params) => { queries.push([sql,params]); return [[{top:0}],[]]; },
  execute: async (sql, params) => {
    queries.push([sql,params]);
    if (sql.includes("SELECT id FROM acct_legal_businesses")) return [[{id:1}],[]];
    if (sql.includes("INSERT INTO acct_gst_payments")) { saved.push(params); return [{insertId:1},[]]; }
    return [[],[]];
  },
};
globalThis.accountingDb = {
  getConnection: async () => conn,
  query: async (sql, params) => {
    queries.push([sql,params]);
    if (sql.includes("setting_key LIKE")) return [[{setting_key:"gst_status",setting_value:"REGULAR"},{setting_key:"gst_state_code",setting_value:"36"},{setting_key:"gst_effective_date",setting_value:"2024-01-01"}],[]];
    return [[],[]];
  },
  execute: async (sql,params) => { queries.push([sql,params]); return [[],[]]; },
};
let recordGstPaymentCore, askAssistant, runWorkTool, runTool;
if (enabled) {
  ({ recordGstPaymentCore } = await import("../src/lib/gst/payment-save.ts"));
  ({ askAssistant } = await import("../src/lib/ai/assistant.ts"));
  ({ runWorkTool } = await import("../src/lib/ai/work-tools.ts"));
  ({ runTool } = await import("../src/lib/ai/tools.ts"));
}

test("GST-01 rejects a foreign/nonexistent bank before recording a payment", { skip: !enabled }, async () => {
  const form = new FormData();
  form.set("ym","2026-11"); form.set("paid_on","2026-12-10"); form.set("interest_fee","100"); form.set("account","BANK:99999");
  const r = await recordGstPaymentCore({id:1, legal_business_id:1},form);
  console.log(JSON.stringify({case:"GST-01",result:r,committed,bankRecorded:saved[0]?.[17],bankValidation:queries.some(([s])=>s.includes("acct_bank_accounts"))}));
  assert.equal(r.ok,false,"invalid account must be refused");
  assert.equal(saved.length,0);
});

test("STOCK-01 a same-day earlier outflow must not consume a later receipt", () => {
  const result=billTrails([{billRef:"NEW",date:"2026-12-15",seq:20,variantId:1,qtyMilli:1000n,costPaise:10000n}],
    [{date:"2026-12-15",seq:10,variantId:1,qtyMilli:1000n,kind:"SENT",to:"Branch A",ref:"T1"}],new Set(["NEW"]))[0];
  console.log(JSON.stringify({case:"STOCK-01",left:String(result.leftQtyMilli),steps:result.steps.length}));
  assert.equal(result.leftQtyMilli,1000n);
});

test("AI-01 staff lookup must not provide buying cost to the model", { skip: !enabled }, async () => {
  const fake={query:async()=>[[{id:1,product_name:"Synthetic saree",sku:"TEST",shop_price:"200",suggested_price:"210",last_cost:"150",qty:"1"}],[]]};
  const data=await runWorkTool(fake,{businessId:1,userId:null,source:"WHATSAPP",fromPhone:"0000000000",today:"2026-12-20",shop:"Demo"},"find_items",{search:"TEST"});
  console.log(JSON.stringify({case:"AI-01",containsBuyingCost:"lastCost" in data[0],value:data[0].lastCost}));
  assert.equal("lastCost" in data[0],false);
});

test("AI-02 duplicate staff request should create at most one draft", { skip: !enabled }, async () => {
  let drafts=0, round=0;
  // Changed from the reviewer's file (20 Dec 2026): the fake database now keeps the drafts it is given and answers a
  // look-up for the same waiting draft the way MySQL would; before, it counted every statement, look-ups too, as a draft.
  const kept=[];
  const fake={execute:async(sql,params)=>{
    if(/^\s*SELECT id FROM acct_ai_drafts/.test(sql)){const hit=kept.find((d)=>d.kind===params[1]&&d.payload===params[2]);return [hit?[{id:hit.id}]:[],[]];}
    if(/INSERT INTO acct_ai_drafts/.test(sql)){drafts++;kept.push({id:drafts,kind:params[1],payload:params[3]});return [{insertId:drafts},[]];}
    return [[],[]];
  }};
  globalThis.fetch=async()=>{
    round++;
    return new Response(JSON.stringify(round%2?{stop_reason:"tool_use",content:[{type:"tool_use",id:"same",name:"save_draft",input:{kind:"NOTE",details:{text:"Synthetic note"}}}]}:{stop_reason:"end_turn",content:[{type:"text",text:"Draft saved"}]}),{status:200});
  };
  const input={businessId:1,shop:"Demo",today:"2026-12-20",history:[],question:"Synthetic note",staffName:"Staff",work:{userId:null,source:"WHATSAPP",fromPhone:"0000000000"}};
  try { await askAssistant(fake,input); await askAssistant(fake,input); }
  finally { globalThis.fetch=originalFetch; }
  console.log(JSON.stringify({case:"AI-02",drafts,providerCalls:round}));
  assert.equal(drafts,1);
});

test("AI-03 staff tool allow-list blocks a direct dues call", { skip: !enabled }, async () => {
  let call=0, sawBlocked=false, queryCount=0;
  const fake={query:async()=>{queryCount++;throw Error("must not query");}};
  globalThis.fetch=async(_url,init)=>{
    call++;
    if(call===2){sawBlocked=JSON.stringify(JSON.parse(init.body).messages).includes("Not allowed.");}
    return new Response(JSON.stringify(call===1?{stop_reason:"tool_use",content:[{type:"tool_use",id:"restricted",name:"dues",input:{}}]}:{stop_reason:"end_turn",content:[{type:"text",text:"Not allowed"}]}),{status:200});
  };
  try { await askAssistant(fake,{businessId:1,shop:"Demo",today:"2026-12-20",history:[],question:"Synthetic request",staffName:"Staff",work:{userId:null,source:"WHATSAPP",fromPhone:"0000000000"}}); }
  finally { globalThis.fetch=originalFetch; }
  assert.equal(sawBlocked,true); assert.equal(queryCount,0);
});

test("AI-04 a view-only ai_work permission must not authorize preparing drafts", ()=>{
  const user={role:"ACCOUNTANT",scope:{all:true},access:{reports:"EDIT",ai_work:"VIEW",expenses:"VIEW"}};
  const current=canAccess(user,"ai_work");
  console.log(JSON.stringify({case:"AI-04",currentDefaultAccess:current,editAccess:canAccess(user,"ai_work","EDIT")}));
  assert.equal(current,false,"askAssistantAction uses the VIEW default to permit drafting");
});

// A synthetic database returns two companies to the real export generator; the generator has no tenant filter.
test("SAAS-01 a tenant-facing backup must not export other tenant data", { skip: !enabled }, async () => {
  const { dumpSql } = await import("../src/lib/backup-dump.ts");
  const q = async (arg) => {
    const s = typeof arg === "string" ? arg : arg.sql;
    if (s.includes("SHOW CREATE TABLE")) return [[{"Create Table":"CREATE TABLE acct_example (legal_business_id BIGINT, note VARCHAR(40))"}],[]];
    // Changed from the reviewer's file (20 Dec 2026): the fake database now answers a company filter the way MySQL would
    // (only company 1's row); without a filter it still returns both companies, as before.
    if (s.includes("SELECT * FROM")) {
      const rows=[{legal_business_id:"1",note:"Tenant A synthetic"},{legal_business_id:"2",note:"Tenant B synthetic"}];
      const filtered=/WHERE legal_business_id = \?/.test(s) && Array.isArray(arg.values) ? rows.filter((r)=>r.legal_business_id===String(arg.values[0])) : rows;
      return [filtered,[{name:"legal_business_id"},{name:"note"}]];
    }
    return [[],[]];
  };
  const fake={query:async()=>[[{t:"acct_example"}],[]],getConnection:async()=>({query:q,release:()=>{}})};
  let sql=""; for await (const chunk of dumpSql(fake,async()=>{},1)) sql+=chunk;
  console.log(JSON.stringify({case:"SAAS-01",containsTenantB:sql.includes("Tenant B synthetic")}));
  assert.equal(sql.includes("Tenant B synthetic"),false);
});

test("AI-05 dues should reconcile outstanding return credits with the shared customer balance", { skip: !enabled }, async () => {
  const { customerBalances }=await import("../src/lib/customer-balance.ts");
  const fake={query:async(sql)=>{
    if(sql.includes("COALESCE(c.full_name, MAX(h.customer_name))")) return [[{name:"Synthetic customer",due:"1000"}],[]];
    if(sql.includes("AS billsDue")) throw Error("unexpected SQL");
    if(sql.includes("AS cid")&&sql.includes("AS due")) return [[{cid:1,due:"100000"}],[]];
    if(sql.includes("AS cid")&&sql.includes("AS owed")) return [[{cid:1,owed:"40000"}],[]];
    return [[],[]];
  }};
  const ai=await runTool(fake,1,"dues",{});
  const balances=await customerBalances(fake,1,{includeSupplier:true});
  console.log(JSON.stringify({case:"AI-05",aiDue:ai.customersOwe[0].due,sharedDue:Number(balances.get(1).net)/100}));
  assert.equal(ai.customersOwe[0].due,Number(balances.get(1).net)/100);
});
