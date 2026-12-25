// Author: Ravi Shanker Vidapalapati
// Created (25 Dec 2026, review D38): the reviewer's independent D38 harness (28 scenarios), kept as a permanent
// regression test. Changed only where the code now reads one more thing: the loader fixtures answer the new books
// query (supplier bills paid from each branch) with no rows. 8 of these failed on c4e90fa; all pass after the D38 fixes.
// The last scenario reads the page source; it is the reviewer's check, not evidence by itself (the browser check is).

import test from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {fundingByLots,shareOf} from "../src/lib/stock-lots.ts";
import {branchInvestment,NO_STOCK} from "../src/lib/branch-investment.ts";
import {addLine,NO_HELD} from "../src/lib/held-by-place.ts";
import {purchasePaymentEntry} from "../src/lib/ledger/posting-rules.ts";
const root=new URL("../src/",import.meta.url);
const mocks={"server-only":"","@/lib/codes":"export const nextCode=async()=> 'SO-0001';","@/lib/format":"export const todayInIndia=()=> '2026-12-25';"};
registerHooks({resolve(s,c,n){if(Object.hasOwn(mocks,s))return {url:"data:text/javascript,"+encodeURIComponent(mocks[s]),shortCircuit:true};if(s.startsWith("@/"))return n(new URL(s.slice(2)+".ts",root).href,c);return n(s,c);}});
const {autoSettle,recordSetoffInTx,cancelSetoffInTx,setoffLimit,realBalances}=await import("../src/lib/party-setoff.ts");
const {loadStockFunding,loadStockFundingDetail}=await import("../src/lib/stock-funding-data.ts");
const {loadLinkedPeople}=await import("../src/lib/party-link.ts");
const {customerBalance}=await import("../src/lib/customer-balance.ts");
const R=n=>BigInt(n)*100n,day="2026-12-25",input={businessId:1,userId:10,supplierId:7,saleIds:null,purchaseIds:null,amount:null,date:day,note:"synthetic",auto:true};
function fixture({closed=false,noPeriod=false,pending=0,flip=false,returnOwed=0,creditHeld=0,supplierReturn=0,supplierRefund=0,supplierPaid=0,future=false,dbError=false}={}){
 let on=true,writes=[],sqls=[],id=100;
 const sales=[{id:1,invoice_no:"I1",division_id:1,d:day,total_paise:"100000",paid_paise:"0"}];
 if(future)sales.push({id:3,invoice_no:"I3",division_id:1,d:"2026-12-26",total_paise:"50000",paid_paise:"0"});
 const query=async(sql)=>{
  sqls.push(sql);
  if(sql.includes("FROM acct_sales_returns r")){if(dbError)throw Error("read failed");return [[{cid:8,owed:String(returnOwed)}]];}
  if(sql.includes("FROM acct_customer_credits"))return [[{cid:8,entry_type:"RECEIVED",p:String(creditHeld)}]];
  if(sql.includes("GROUP BY COALESCE(h.customer_id"))return [[{cid:8,due:future?"150000":"100000"}]];
  if(sql.includes("FROM acct_suppliers s")&&sql.includes("JOIN acct_customers"))return [[{supplier_id:7,customer_id:8,supplier_name:"S",customer_name:"C"}]];
  if(sql.includes("GROUP BY h.supplier_id")&&sql.includes("acct_purchase_lines"))return [[{supplier_id:7,v:"1000.00"}]];
  if(sql.includes("GROUP BY h.supplier_id")&&sql.includes("acct_purchase_payments"))return [[{supplier_id:7,v:String(supplierPaid/100)}]];
  if(sql.includes("FROM acct_supplier_returns")&&sql.includes("GROUP BY supplier_id"))return [[{supplier_id:7,v:String(supplierReturn/100)}]];
  if(sql.includes("FROM acct_supplier_refunds")&&sql.includes("GROUP BY supplier_id"))return [[{supplier_id:7,v:String(supplierRefund/100)}]];
  if(sql.includes("acct_sales_headers"))return [sales];
  if(sql.includes("acct_purchase_headers"))return [[{id:2,purchase_no:"P1",division_id:1,d:day,total_paise:String(100000-supplierReturn+supplierRefund),paid_paise:String(supplierPaid)}]];
  throw Error(sql);
 };
 const execute=async(sql,params)=>{
  sqls.push(sql);
  if(sql.includes("acct_legal_businesses"))return [[{id:1}]];
  if(sql.includes("acct_suppliers s LEFT JOIN"))return [[{id:7,linked_customer_id:8,linked_supplier_id:7}]];
  if(sql.includes("acct_accounting_periods"))return [noPeriod?[]:[{id:1,status:closed?"CLOSED":"OPEN"}]];
  if(sql.includes("acct_business_settings"))return [[{setting_value:on?"1":"0"}]];
  if(sql.includes("SELECT id FROM acct_customers"))return [[{id:8}]];
  if(sql.includes("status = 'DRAFT'"))return [pending?[{purchase_id:2,p:String(pending)}]:[]];
  if(sql.includes("FROM acct_party_setoffs"))return [[{id:71,setoff_no:"SO-1",status:"RECORDED",amount:"1000",is_auto:1,d:day}]];
  if(sql.includes("FROM acct_journal_entries"))return [[]];
  if(sql.includes("SELECT side, payment_id"))return [[{side:"SALE",payment_id:1},{side:"PURCHASE",payment_id:2}]];
  if(/^(INSERT|UPDATE)/.test(sql)){writes.push({sql,params});return [{insertId:++id,affectedRows:1}];}
  if(sql.includes("information_schema.COLUMNS"))return [[{n:2}]];
  if(sql.includes("acct_app_users"))return [[{id:10}]];
  throw Error(sql);
 };
 const conn={query,execute,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release(){}};
 const pool={query,execute,getConnection:async()=>{if(flip)on=false;return conn;}};
 return {conn,pool,writes,sqls};
}
test("D36-01 closed auto refuses",async()=>{const f=fixture({closed:true});assert.deepEqual(await autoSettle(f.pool,1,7,day),{done:false,why:"closed"});assert.equal(f.writes.length,0);});
test("D36-01 closed manual refuses",async()=>{const f=fixture({closed:true});await assert.rejects(recordSetoffInTx(f.conn,{...input,auto:false,amount:R(100)}),/closed/);assert.equal(f.writes.length,0);});
test("D36-01 closed unposted undo refuses",async()=>{const f=fixture({closed:true});await assert.rejects(cancelSetoffInTx(f.conn,{businessId:1,userId:10,setoffId:71,reason:"x"}),/closed/);assert.equal(f.writes.length,0);});
test("D36-01 missing period refuses",async()=>{const f=fixture({noPeriod:true});assert.equal((await autoSettle(f.pool,1,7,day)).why,"closed");assert.equal(f.writes.length,0);});
test("D36-02 off before lock: no writes",async()=>{const f=fixture({flip:true});assert.equal((await autoSettle(f.pool,1,7,day)).done,false);assert.equal(f.writes.length,0);});
test("D36-03 automatic and manual reserve draft",async()=>{let f=fixture({pending:80000});assert.equal((await autoSettle(f.pool,1,7,day)).amount,R(200));f=fixture({pending:80000});await assert.rejects(recordSetoffInTx(f.conn,{...input,auto:false,amount:R(1000)}),/at most ₹200/);assert.equal(f.writes.length,0);assert.equal((await setoffLimit(f.pool,1,8,7)).most,R(200));});
test("D36-05 return credit caps automatic setoff",async()=>{const f=fixture({returnOwed:40000});assert.equal((await autoSettle(f.pool,1,7,day)).amount,R(600));});
test("D36-05 credit covers whole invoice: no setoff",async()=>{const f=fixture({creditHeld:100000});assert.equal((await autoSettle(f.pool,1,7,day)).done,false);assert.equal(f.writes.length,0);});
test("D36-05 supplier return less refund caps setoff",async()=>{const f=fixture({supplierReturn:40000,supplierRefund:10000});assert.equal((await autoSettle(f.pool,1,7,day)).amount,R(700));});
test("D36-05 ordinary read failure stops setoff",async()=>{const f=fixture({dbError:true});await assert.rejects(autoSettle(f.pool,1,7,day),/read failed/);assert.equal(f.writes.length,0);});
test("D36-02 switch OFF during lock wait should report off, not nothing",async()=>{const f=fixture({flip:true});assert.equal((await autoSettle(f.pool,1,7,day)).why,"off");});
test("D36-05 Both sides real balances: ₹400 return now agrees with canonical net",async()=>{const f=fixture({returnOwed:40000});const people=await loadLinkedPeople(f.pool,1);const p=(await realBalances(f.pool,1,people)).get(7);const expected=(await customerBalance(f.pool,1,8,true)).net;assert.equal(p.theyOwe-p.weOwe,expected);});
const branches=new Map([[1,null],[11,1],[22,2]]);
let seq=0;
const row=(loc,variant,kind,q,c,extra={})=>({date:day,seq:++seq,locationId:loc,variantId:variant,kind,qtyMilli:BigInt(q)*1000n,costPaise:R(c),...extra});
const split=(bill,cost)=>({cost,group:bill==="G"?cost:0n,investor:bill==="I"?cost:0n,owner:0n,owed:0n});
test("D36-04 different SKUs and payer transfer trace",()=>{const {got}=fundingByLots([row(1,1,"PURCHASE",1,100,{billRef:"G"}),row(1,2,"PURCHASE",1,100,{billRef:"I"}),row(1,1,"TRANSFER_OUT",1,100,{toLocationId:11}),row(1,2,"TRANSFER_OUT",1,100,{toLocationId:11}),row(11,2,"TRANSFER_OUT",1,100,{toLocationId:22})],branches,split);assert.equal(got.get(2).investor,R(100));assert.equal(got.get(2).group,0n);});
test("D36-04 pennies cannot create negative remainder",()=>{const x=shareOf({group:1n,investor:0n,owner:1n,owed:0n},2n,1n,2n);assert.equal(x.cost,1n);assert.equal(x.f.owed,0n);});
test("D36-04 returned sold item moves with original payer",()=>{const {got}=fundingByLots([row(11,1,"PURCHASE",1,100,{billRef:"I"}),row(11,1,"OUT",1,100,{saleId:10}),row(11,1,"IN",1,100,{saleId:10}),row(11,1,"TRANSFER_OUT",1,100,{toLocationId:22})],branches,split);assert.equal((got.get(2)??NO_STOCK).investor,R(100));});
test("D37-01 direct branch cash purchase is counted only once",()=>{const cash=purchasePaymentEntry({id:1,paymentNo:"P",date:day,amount:"100.00",dims:{divisionId:1,branchId:null},settlement:{kind:"ACCOUNT",accountCode:"CASH",drawer:{divisionId:1,branchId:1}}});const l=cash.lines.find(l=>l.credit>0n);assert.ok(l);assert.equal(l.branchId,1);const h=addLine(NO_HELD,{divisionId:l.divisionId,branchId:l.branchId,sourceType:"PURCHASE_PAYMENT",debit:l.debit,credit:l.credit});const stock=fundingByLots([row(11,1,"PURCHASE",1,100,{billRef:"G"})],branches,split).got.get(1);const node={totals:{ownerIn:0n,ownerBack:0n,investorsIn:0n,investorsBack:0n,profitPaid:0n}};assert.equal(branchInvestment(node,h,stock).groupPaid,R(100));});
test("D36-04 actual loader: missing trace must not quietly show zero investment",async()=>{const db={query:async(sql)=>{if(sql.includes("SELECT id, branch_id"))return [[{id:1,branch_id:null},{id:22,branch_id:2}]];if(sql.includes("AS by_group"))return [[]];if(sql.includes("FROM acct_stock_movements"))return [[{id:1,location_id:1,variant_id:1,movement_type:"TRANSFER_OUT",source_id:99,to_location_id:22,q:"-1",cost:"100.00",d:day}]];if(sql.includes("FROM acct_journal_lines"))return [[]];throw Error(sql);}};const detail=await loadStockFundingDetail(db,1,day);assert.equal(detail.untraced.get(2)??0n,R(100));});

function loaderFixture(moves){
 const db={query:async(sql)=>{
  if(sql.includes("SELECT id, branch_id"))return [[{id:1,branch_id:null},{id:11,branch_id:1},{id:22,branch_id:2}]];
  if(sql.includes("AS by_group"))return [[{purchase_no:"G",total:"100.00",returned:"0",by_group:"100.00",by_investor:"0",by_owner:"0"},{purchase_no:"I",total:"100.00",returned:"0",by_group:"0",by_investor:"100.00",by_owner:"0"}]];
  if(sql.includes("FROM acct_stock_movements"))return [moves];
  if(sql.includes("FROM acct_journal_lines"))return [[]];
  throw Error(sql);
 }};
 return db;
}
const mr=(id,loc,kind,q,extra={})=>({id,location_id:loc,variant_id:1,movement_type:kind,source_id:id,q:String(q),cost:"100.00",d:day,to_location_id:null,purchase_no:null,...extra});
test("D36-04 actual loader: sale cancelled and moved must preserve payer",async()=>{
 const got=await loadStockFunding(loaderFixture([mr(1,11,"PURCHASE_RECEIPT",1,{purchase_no:"I"}),mr(2,11,"SALE",-1,{source_id:10,source_line_id:100,sale_id:10}),mr(3,11,"SALES_RETURN",1,{source_type:"SALES_INVOICE_EDIT",source_id:10,source_line_id:100,sale_id:10}),mr(4,11,"TRANSFER_OUT",-1,{to_location_id:22})]),1,day);
 assert.equal((got.get(2)??NO_STOCK).investor,R(100));
});
test("D36-04 actual loader: batch-selected stock must keep actual payer, not oldest other batch",async()=>{
 const got=await loadStockFunding(loaderFixture([mr(1,11,"PURCHASE_RECEIPT",1,{purchase_no:"G",batch_id:10}),mr(2,11,"PURCHASE_RECEIPT",1,{purchase_no:"I",batch_id:20}),mr(3,11,"TRANSFER_OUT",-1,{to_location_id:22,batch_id:20})]),1,day);
 assert.equal(got.get(2).investor,R(100));
});

test("D36-03 full reservation: save explains blocked payment, limit is zero",async()=>{
 const f=fixture({pending:100000});await assert.rejects(recordSetoffInTx(f.conn,{...input,auto:false,amount:R(10)}),/waiting for payments to be checked/);const l=await setoffLimit(f.pool,1,8,7);assert.equal(l.most,0n);assert.equal(l.waiting,R(1000));
});
test("D36-04 opening stock untraced and partial transfer conserved",()=>{
 const {got,untraced}=fundingByLots([row(11,1,"IN",4,200),row(11,1,"TRANSFER_OUT",1,50,{toLocationId:22})],branches,split);
 assert.equal(got.size,0);assert.equal(untraced.get(1),R(150));assert.equal(untraced.get(2),R(50));
});
test("D36-04 missing trace even after actual transfer receipt must be visible",async()=>{
 const got=await loadStockFundingDetail(loaderFixture([mr(1,1,"TRANSFER_OUT",-1,{source_id:55,to_location_id:22}),mr(2,22,"TRANSFER_IN",1,{source_id:55})]),1,day);
 assert.equal(got.untraced.get(2)??0n,R(100));
});
test("D36-04 supplier return uses bill-specific lot for subsequent transfer",()=>{
 const {got}=fundingByLots([row(11,1,"PURCHASE",1,100,{billRef:"G"}),row(11,1,"PURCHASE",1,100,{billRef:"I"}),row(11,1,"OUT",1,100,{billRef:"G"}),row(11,1,"TRANSFER_OUT",1,100,{toLocationId:22})],branches,split);
 assert.equal(got.get(2).investor,R(100));assert.equal(got.get(2).group,0n);
});
test("D36-04 fully returned unpaid stock must not show unpaid supplier amount",async()=>{
 const db=loaderFixture([mr(1,11,"PURCHASE_RECEIPT",1,{purchase_no:"G"}),mr(2,11,"PURCHASE_RETURN",-1,{return_bill:"G"})]);
 const query=db.query;db.query=async(sql,...params)=>sql.includes("AS by_group")?[[{purchase_no:"G",total:"100.00",returned:"100.00",by_group:"0",by_investor:"0",by_owner:"0"}]]:query(sql,...params);
 const got=await loadStockFundingDetail(db,1,day);assert.equal((got.got.get(1)??NO_STOCK).owed,0n);
});
test("D36-05 supplier credit: Both sides and Customers show same signed net",async()=>{
 const f=fixture({supplierPaid:100000,supplierReturn:40000});const people=await loadLinkedPeople(f.pool,1);const p=(await realBalances(f.pool,1,people)).get(7);
 assert.equal(p.theyOwe-p.weOwe,R(1400));const expected=(await customerBalance(f.pool,1,8,true)).net;assert.equal(expected,p.theyOwe-p.weOwe);
});
test("D37-01 advance for stock not yet received: available branch cash not overstated",()=>{
 const node={totals:{ownerIn:0n,ownerBack:0n,investorsIn:R(1000),investorsBack:0n}};
 let h=addLine(NO_HELD,{divisionId:1,branchId:1,sourceType:"FUNDING_RECEIPT",debit:R(1000),credit:0n});
 h=addLine(h,{divisionId:1,branchId:1,sourceType:"PURCHASE_PAYMENT",debit:0n,credit:R(500)});
 assert.equal(h.held,R(500));assert.equal(branchInvestment(node,h,NO_STOCK).groupHolds,R(500));
});
test("D36-04 noncash set-off not classed as actual group cash investment",async()=>{
 const db=loaderFixture([mr(1,11,"PURCHASE_RECEIPT",1,{purchase_no:"G"})]);const query=db.query;
 db.query=async(sql,...params)=>{if(sql.includes("AS by_group")){const excludes=/payment_method\s*(?:<>|!=)\s*'SET_OFF'/i.test(sql);return [[{purchase_no:"G",total:"100.00",returned:"0",by_group:excludes?"0":"100.00",by_investor:"0",by_owner:"0"}]];}return query(sql,...params);};
 const d=await loadStockFundingDetail(db,1,day);assert.equal(d.got.get(1).group,0n);
});

test("D36-03 screen: fully reserved amount should be explained before submit",async()=>{
 const {readFileSync}=await import("node:fs");const page=readFileSync(new URL("../src/app/(workspace)/accounting/both-sides/[supplierId]/page.tsx",import.meta.url),"utf8");
 const zero=page.split("{most <= 0n ? (")[1].split(") : (")[0];assert.match(zero,/limit\.waiting/);
});
