import TableSearch from "@/components/TableSearch";
import { Suspense } from "react";
import { divisionSql, scopeSql } from "@/lib/scope";
import CashCounter from "@/components/accounting/CashCounter";
import { changeBanks } from "@/lib/cash-handover-data";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import {
  createSalesReturnAction,
  editSalesReturnAction,
  editRefundAction,
  recordRefundAction,
  recordStockDamageAction,
} from "@/lib/returns-actions";
import { cancelWriteOffAction } from "@/lib/write-off-cancel-actions";
import ConfirmButton from "@/components/ConfirmButton";
import { cell, box } from "@/lib/ui/styles";
import { todayInIndia as today } from "@/lib/format";

type Props = {
  searchParams: Promise<{ sale?: string; saved?: string; error?: string; edit?: string; editRefund?: string }>;
};

type Row = RowDataPacket & Record<string, string | number | null>;

const inr = (value: string | number | null) =>
  `₹${Number(value ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;



async function ReturnsContent({ searchParams }: Props) {
  const user = await requireAccess("returns");
  const businessId = user.legal_business_id;
  const scopeNone = scopeSql(user, "division_id", "branch_id");
  const changeBankList = await changeBanks(db, businessId);
  const scopeR = scopeSql(user, "r.division_id", "s.branch_id");
  const scopeV = divisionSql(user, "v.division_id");
  const scopeD = divisionSql(user, "d.division_id");
  const query = await searchParams;
  const saleId = Number(query.sale);

  const [invoices] = await db.execute<Row[]>(
    `SELECT id, invoice_no, DATE_FORMAT(invoice_date, '%Y-%m-%d') AS d, customer_name, grand_total
     FROM acct_sales_headers
     WHERE legal_business_id = ? AND status = 'POSTED'${scopeNone.sql}
     ORDER BY invoice_date DESC, id DESC LIMIT 60`,
    [businessId, ...scopeNone.params]
  );

  const [cashAccounts] = await db.execute<Row[]>(
    `SELECT id, cash_name FROM acct_cash_accounts WHERE legal_business_id = ? AND status = 'ACTIVE'${scopeNone.sql} ORDER BY cash_name`,
    [businessId, ...scopeNone.params]
  );
  const [bankAccounts] = await db.execute<Row[]>(
    `SELECT id, account_label, ownership_type FROM acct_bank_accounts
     WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY account_label`,
    [businessId]
  );

  let sale: Row | undefined;
  let lines: Row[] = [];
  if (Number.isInteger(saleId) && saleId > 0) {
    const [saleRows] = await db.execute<Row[]>(
      `SELECT id, invoice_no, DATE_FORMAT(invoice_date, '%Y-%m-%d') AS d, customer_name, grand_total, shipping_charge
       FROM acct_sales_headers WHERE id = ? AND legal_business_id = ? AND status = 'POSTED'${scopeNone.sql}`,
      [saleId, businessId, ...scopeNone.params]
    );
    sale = saleRows[0];
    if (sale) {
      const [lineRows] = await db.execute<Row[]>(
        `SELECT l.id, l.quantity, l.unit_price, l.line_total, v.sku, p.product_name,
                COALESCE((SELECT SUM(rl.quantity) FROM acct_sales_return_lines rl
                          JOIN acct_sales_returns r ON r.id = rl.return_id
                          WHERE rl.sale_line_id = l.id AND r.status = 'POSTED'), 0) AS returned
         FROM acct_sales_lines l
         JOIN acct_product_variants v ON v.id = l.variant_id
         JOIN acct_products p ON p.id = v.product_id
         WHERE l.sale_id = ? AND l.legal_business_id = ? ORDER BY l.id`,
        [saleId, businessId]
      );
      lines = lineRows;
    }
  }

  const [returns] = await db.execute<Row[]>(
    `SELECT r.id, r.return_no, DATE_FORMAT(r.return_date, '%Y-%m-%d') AS d, r.reason,
            r.refund_value, s.invoice_no, s.id AS sale_id, s.customer_name, s.customer_phone,
            COALESCE((SELECT SUM(f.amount) FROM acct_sales_refunds f
                      WHERE f.return_id = r.id AND f.status = 'RECORDED'), 0) AS refunded,
            COALESCE((SELECT SUM(px.amount) FROM acct_sales_payments px
                      WHERE px.exchange_return_id = r.id AND px.status = 'RECORDED'), 0) AS exchanged
     FROM acct_sales_returns r
     JOIN acct_sales_headers s ON s.id = r.sale_id
     WHERE r.legal_business_id = ? AND r.status = 'POSTED'${scopeR.sql}
     ORDER BY r.return_date DESC, r.id DESC LIMIT 40`,
    [businessId, ...scopeR.params]
  );

  // Editing a return that is already recorded.
  let editing: Row | undefined;
  let editLines: Row[] = [];
  const editId = Number(query.edit);
  if (Number.isInteger(editId) && editId > 0) {
    const [er] = await db.execute<Row[]>(
      `SELECT r.id, r.return_no, r.sale_id, DATE_FORMAT(r.return_date, '%Y-%m-%d') AS d, r.reason, r.remarks, s.invoice_no, s.shipping_charge, r.delivery_value
         FROM acct_sales_returns r JOIN acct_sales_headers s ON s.id = r.sale_id
        WHERE r.id = ? AND r.legal_business_id = ? AND r.status = 'POSTED'${scopeR.sql}`,
      [editId, businessId, ...scopeR.params]
    );
    editing = er[0];
    if (editing) {
      const [el] = await db.execute<Row[]>(
        `SELECT l.id, l.quantity, l.unit_price, v.sku, p.product_name,
                COALESCE((SELECT SUM(rl.quantity) FROM acct_sales_return_lines rl
                          JOIN acct_sales_returns r2 ON r2.id = rl.return_id
                          WHERE rl.sale_line_id = l.id AND r2.status = 'POSTED' AND r2.id <> ?), 0) AS returned_others,
                (SELECT rl2.quantity FROM acct_sales_return_lines rl2 WHERE rl2.return_id = ? AND rl2.sale_line_id = l.id) AS mine,
                (SELECT rl3.item_condition FROM acct_sales_return_lines rl3 WHERE rl3.return_id = ? AND rl3.sale_line_id = l.id) AS cond
           FROM acct_sales_lines l
           JOIN acct_product_variants v ON v.id = l.variant_id
           JOIN acct_products p ON p.id = v.product_id
          WHERE l.sale_id = ? AND l.legal_business_id = ? ORDER BY l.id`,
        [editId, editId, editId, editing.sale_id, businessId]
      );
      editLines = el;
    }
  }

  // Refunds already paid (for the Edit list).
  const [refundRows] = await db.execute<Row[]>(
    `SELECT f.id, f.return_id, DATE_FORMAT(f.refund_date, '%Y-%m-%d') AS d, f.amount, f.payment_method,
            f.bank_account_id, f.cash_account_id, r.return_no, s.invoice_no, s.customer_name, s.customer_phone
       FROM acct_sales_refunds f JOIN acct_sales_returns r ON r.id = f.return_id
       JOIN acct_sales_headers s ON s.id = r.sale_id
      WHERE f.legal_business_id = ? AND f.status = 'RECORDED' AND r.status = 'POSTED'${scopeR.sql}
      ORDER BY f.refund_date DESC, f.id DESC LIMIT 30`,
    [businessId, ...scopeR.params]
  );
  const editRefundId = Number(query.editRefund);
  const editingRefund = Number.isInteger(editRefundId) && editRefundId > 0 ? refundRows.find((f) => Number(f.id) === editRefundId) : undefined;

  const [locations] = await db.execute<Row[]>(
    `SELECT id, location_name FROM acct_inventory_locations
     WHERE legal_business_id = ? AND status = 'ACTIVE'${scopeNone.sql} ORDER BY location_name`,
    [businessId, ...scopeNone.params]
  );
  const [variants] = await db.execute<Row[]>(
    `SELECT v.id, v.sku, p.product_name FROM acct_product_variants v
     JOIN acct_products p ON p.id = v.product_id
     WHERE v.legal_business_id = ? AND v.status = 'ACTIVE'${scopeV.sql} ORDER BY p.product_name, v.sku LIMIT 500`,
    [businessId, ...scopeV.params]
  );
  const [damages] = await db.execute<Row[]>(
    `SELECT d.id, DATE_FORMAT(d.damage_date, '%Y-%m-%d') AS d, d.quantity, d.total_cost, d.reason,
            v.sku, p.product_name
     FROM acct_stock_damages d
     JOIN acct_product_variants v ON v.id = d.variant_id
     JOIN acct_products p ON p.id = v.product_id
     WHERE d.legal_business_id = ? AND d.status = 'POSTED'${scopeD.sql}
     ORDER BY d.damage_date DESC, d.id DESC LIMIT 20`,
    [businessId, ...scopeD.params]
  );

  const accountOptions = (
    <>
      <option value="">Choose account…</option>
      {cashAccounts.map((c) => <option key={`c${c.id}`} value={`cash:${c.id}`}>Cash: {c.cash_name}</option>)}
      {bankAccounts.map((b) => (
        <option key={`b${b.id}`} value={`bank:${b.id}`}>
          Bank: {b.account_label}{b.ownership_type === "INVESTOR" ? " (investor)" : ""}
        </option>
      ))}
    </>
  );
  const methodOptions = (
    <>
      <option value="CASH">Cash</option>
      <option value="UPI">UPI</option>
      <option value="BANK_TRANSFER">Bank transfer</option>
      <option value="CARD">Card</option>
      <option value="OTHER">Other</option>
    </>
  );

  return (
    <main style={{ padding: 24, maxWidth: 1100 }}>
      <h1>Returns, Refunds and Damaged Stock</h1>
      <TableSearch />
      {query.saved && <p style={{ color: "#166534" }}>{query.saved.slice(0, 300)}</p>}
      {query.error && <p style={{ color: "#b91c1c" }}>{query.error.slice(0, 300)}</p>}

      {editingRefund && (
        <section style={{ ...box, borderColor: "#93c5fd" }}>
          <h2>Edit refund for return {String(editingRefund.return_no)}</h2>
          <p style={{ color: "#64748b" }}>
            The old entry in the books is reversed automatically and the new one is posted. The amount cannot be more than what is still owed to the customer for this return.
          </p>
          <form action={editRefundAction} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
            <input type="hidden" name="refund_id" value={String(editingRefund.id)} />
            <label>Amount<br /><input name="amount" inputMode="decimal" size={10} required defaultValue={Number(editingRefund.amount).toFixed(2)} /></label>
            <label>Date<br /><input type="date" name="refund_date" required defaultValue={String(editingRefund.d)} /></label>
            <label>Paid from<br />
              <select name="account" required defaultValue={editingRefund.bank_account_id ? `bank:${editingRefund.bank_account_id}` : `cash:${editingRefund.cash_account_id}`}>{accountOptions}</select>
            </label>
            <label>Method<br /><select name="method" defaultValue={String(editingRefund.payment_method)}>{methodOptions}</select></label>
            <button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer", fontSize: 16, padding: "10px 18px" }}>Save changes to this refund</button>
            <a className="btn-link" href="/accounting/returns">Cancel</a>
          </form>
        </section>
      )}

      {editing && (
        <section style={{ ...box, borderColor: "#93c5fd" }}>
          <h2>Edit return {String(editing.return_no)} (invoice {String(editing.invoice_no)})</h2>
          <p style={{ color: "#64748b" }}>
            Change the quantities, condition, date or reason. The old entry in the books is reversed automatically and the new one is posted.
            The credit cannot go below what the customer already got back or used on a new bill.
          </p>
          <form action={editSalesReturnAction}>
            <input type="hidden" name="return_id" value={String(editing.id)} />
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>{["Product", "Sold", "Returned in other returns", "Price", "Return qty", "Condition"].map((h) => <th key={h} style={cell}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {editLines.map((l) => (
                  <tr key={l.id}>
                    <td style={cell}>{l.product_name} <small>({l.sku})</small></td>
                    <td style={cell}>{String(l.quantity)}</td>
                    <td style={cell}>{String(l.returned_others)}</td>
                    <td style={cell}>{inr(l.unit_price)}</td>
                    <td style={cell}><input name={`qty_${l.id}`} inputMode="decimal" size={6} placeholder="0" defaultValue={l.mine !== null ? String(Number(l.mine)) : ""} /></td>
                    <td style={cell}>
                      <select name={`condition_${l.id}`} defaultValue={l.cond ? String(l.cond) : "RESELLABLE"}>
                        <option value="RESELLABLE">Resellable</option>
                        <option value="DAMAGED">Damaged</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "end" }}>
              <label>Date<br /><input type="date" name="return_date" defaultValue={String(editing.d)} required /></label>
              <label>Reason<br />
                <select name="reason" required defaultValue={String(editing.reason)}>
                  <option value="DEFECTIVE">Defective</option>
                  <option value="WRONG_SIZE">Wrong size</option>
                  <option value="CUSTOMER_CHANGED_MIND">Customer changed mind</option>
                  <option value="OTHER">Other</option>
                </select>
              </label>
              <label>Notes<br /><input name="remarks" maxLength={500} size={30} defaultValue={editing.remarks ? String(editing.remarks) : ""} /></label>
            </p>
            {Number(editing.shipping_charge) > 0 && (
              <p><label>
                <input type="checkbox" name="refund_delivery" value="1" defaultChecked={Number(editing.delivery_value) > 0} />{" "}
                Also give back the delivery charge (₹{inr(editing.shipping_charge)} on this bill, in proportion to the pieces returned)
              </label></p>
            )}
            <button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer", fontSize: 16, padding: "10px 18px" }}>Save changes to this return</button>{" "}
            <a className="btn-link" href="/accounting/returns">Cancel</a>
          </form>
        </section>
      )}

      <section style={box}>
        <h2>1. Customer return</h2>
        <p style={{ color: "#64748b" }}>
          Pick the invoice. Resellable pieces go back into stock at the cost they were sold at.
          Damaged pieces do not, and their cost is booked as damaged stock.
          The customer is credited only what they actually paid for those pieces (after discounts).
        </p>
        <form method="get">
          <label>Invoice{" "}
            <select name="sale" defaultValue={sale ? String(sale.id) : ""}>
              <option value="">Choose…</option>
              {invoices.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.invoice_no} · {i.d} · {i.customer_name || "Walk-in"} · {inr(i.grand_total)}
                </option>
              ))}
            </select>
          </label>{" "}
          <button type="submit">Load lines</button>
        </form>

        {sale && (
          <form action={createSalesReturnAction} style={{ marginTop: 16 }}>
            <input type="hidden" name="sale_id" value={String(sale.id)} />
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {["Product", "Sold", "Already returned", "Price", "Return qty", "Condition"].map((h) => (
                    <th key={h} style={cell}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td style={cell}>{l.product_name} <small>({l.sku})</small></td>
                    <td style={cell}>{String(l.quantity)}</td>
                    <td style={cell}>{String(l.returned)}</td>
                    <td style={cell}>{inr(l.unit_price)}</td>
                    <td style={cell}><input name={`qty_${l.id}`} inputMode="decimal" size={6} placeholder="0" /></td>
                    <td style={cell}>
                      <select name={`condition_${l.id}`} defaultValue="RESELLABLE">
                        <option value="RESELLABLE">Resellable</option>
                        <option value="DAMAGED">Damaged</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "end" }}>
              <label>Date<br /><input type="date" name="return_date" defaultValue={today()} required /></label>
              <label>Reason<br />
                <select name="reason" required defaultValue="">
                  <option value="" disabled>Choose…</option>
                  <option value="DEFECTIVE">Defective</option>
                  <option value="WRONG_SIZE">Wrong size</option>
                  <option value="CUSTOMER_CHANGED_MIND">Customer changed mind</option>
                  <option value="OTHER">Other</option>
                </select>
              </label>
              <label>Notes<br /><input name="remarks" maxLength={500} size={30} /></label>
            </p>
            {Number(sale.shipping_charge) > 0 && (
              <p><label><input type="checkbox" name="refund_delivery" value="1" /> Also give back the delivery charge (₹{inr(sale.shipping_charge)} on this bill, in proportion to the pieces returned)</label></p>
            )}
            <p style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "end" }}>
              <label>Refund<br />
                <select name="refund_now" defaultValue="NONE">
                  <option value="NONE">Not paid yet (customer credit)</option>
                  <option value="FULL">Pay the full refund now</option>
                </select>
              </label>
              <label>Paid from<br /><select name="refund_account" defaultValue="">{accountOptions}</select></label>
              <label>Method<br /><select name="refund_method" defaultValue="CASH">{methodOptions}</select></label>
            </p>
            <p style={{ color: "#64748b", marginTop: 0 }}>Paying cash and need to count notes or change (for example a ₹100 note and ₹30 back by UPI)? Choose &quot;Not paid yet&quot; here, then use Pay refund in the list below.</p>
            <button type="submit">Save return only</button>{" "}
            <button type="submit" name="exchange" value="1" className="btn-link btn-link-primary" style={{ cursor: "pointer", fontSize: 16, padding: "10px 18px" }}>
              Exchange: save the return, then choose the new items
            </button>
            <p style={{ color: "#64748b", marginBottom: 0 }}>
              For an exchange the refund choices above are ignored. The value of the returned pieces is used as part payment on the new bill.
            </p>
          </form>
        )}
      </section>

      <section style={box}>
        <h2>Returns and refunds owed</h2>
        <table data-filters style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>{["Return", "Date", "Customer", "Invoice", "Reason", "Credit", "Refunded", "Still owed", "Pay refund", ""].map((h) => (
              <th key={h} style={cell}>{h}</th>
            ))}</tr>
          </thead>
          <tbody>
            {returns.map((r) => {
              const owed = Math.round((Number(r.refund_value) - Number(r.refunded) - Number(r.exchanged)) * 100) / 100;
              return (
                <tr key={r.id}>
                  <td style={cell}>{r.return_no}</td>
                  <td style={cell}>{r.d}</td>
                  <td style={cell}>{r.customer_name ? String(r.customer_name) : "Walk-in"}{r.customer_phone ? <div style={{ color: "#64748b", fontSize: 13 }}>{String(r.customer_phone)}</div> : null}</td>
                  <td style={cell}><a href={`/accounting/sales/${r.sale_id}`}>{r.invoice_no}</a></td>
                  <td style={cell}>{String(r.reason).replaceAll("_", " ").toLowerCase()}</td>
                  <td style={cell}>{inr(r.refund_value)}</td>
                  <td style={cell}>{inr(Number(r.refunded) + Number(r.exchanged))}</td>
                  <td style={cell}>{inr(owed)}</td>
                  <td style={cell}>
                    {owed > 0 ? (<>
                      <p style={{ margin: "0 0 8px" }}>
                        <a className="btn-link btn-link-primary" style={{ fontSize: 15, padding: "8px 14px" }} href={`/accounting/sales?from_exchange=${r.id}`}>
                          Use {inr(owed)} credit on a new bill
                        </a>
                      </p>
                      <form action={recordRefundAction} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <input type="hidden" name="return_id" value={String(r.id)} />
                        <input name="amount" defaultValue={owed.toFixed(2)} size={8} inputMode="decimal" />
                        <input type="date" name="refund_date" defaultValue={today()} required />
                        <select name="account" defaultValue="">{accountOptions}</select>
                        <select name="method" defaultValue="CASH">{methodOptions}</select>
                        <button type="submit">Pay</button>
                        <CashCounter direction="OUT" person="customer" banks={changeBankList} amountField="amount" cashWhen={{ field: "account", prefix: "cash:" }} name="cash_notes" />
                      </form>
                    </>) : "Settled"}
                  </td>
                  <td style={cell}><a className="btn-link btn-link-small" href={`/accounting/returns?edit=${r.id}`}>Edit</a></td>
                </tr>
              );
            })}
            {returns.length === 0 && <tr><td style={cell} colSpan={10}>No returns yet.</td></tr>}
          </tbody>
        </table>
      </section>

      <section style={box}>
        <h2>Refunds paid</h2>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr>{["Return", "Date", "Customer", "Invoice", "Amount", "Method", ""].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
          <tbody>
            {refundRows.map((f) => (
              <tr key={f.id}>
                <td style={cell}>{f.return_no}</td>
                <td style={cell}>{f.d}</td>
                <td style={cell}>{f.customer_name ? String(f.customer_name) : "Walk-in"}{f.customer_phone ? <div style={{ color: "#64748b", fontSize: 13 }}>{String(f.customer_phone)}</div> : null}</td>
                <td style={cell}>{f.invoice_no}</td>
                <td style={cell}>{inr(f.amount)}</td>
                <td style={cell}>{String(f.payment_method).replaceAll("_", " ").toLowerCase()}</td>
                <td style={cell}><a className="btn-link btn-link-small" href={`/accounting/returns?editRefund=${f.id}`}>Edit</a></td>
              </tr>
            ))}
            {refundRows.length === 0 && <tr><td style={cell} colSpan={7}>No refunds paid yet.</td></tr>}
          </tbody>
        </table>
      </section>

      <section style={box}>
        <h2>2. Damaged or lost stock</h2>
        <p style={{ color: "#64748b" }}>
          For pieces damaged or lost in the shop or warehouse. They leave stock at their average cost and
          reduce gross profit.
        </p>
        <form action={recordStockDamageAction} style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "end" }}>
          <label>Location<br />
            <select name="location_id" required defaultValue="">
              <option value="" disabled>Choose…</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.location_name}</option>)}
            </select>
          </label>
          <label>Product<br />
            <select name="variant_id" required defaultValue="">
              <option value="" disabled>Choose…</option>
              {variants.map((v) => <option key={v.id} value={v.id}>{v.product_name} ({v.sku})</option>)}
            </select>
          </label>
          <label>Quantity<br /><input name="quantity" inputMode="decimal" size={6} required /></label>
          <label>Date<br /><input type="date" name="damage_date" defaultValue={today()} required /></label>
          <label>Reason<br />
            <select name="reason" defaultValue="DAMAGED">
              <option value="DAMAGED">Damaged</option>
              <option value="LOST">Lost</option>
              <option value="OTHER">Other</option>
            </select>
          </label>
          <label>Notes<br /><input name="remarks" maxLength={500} size={24} /></label>
          <button type="submit">Record</button>
        </form>

        <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 16 }}>
          <thead><tr>{["Date", "Product", "Qty", "Cost", "Reason", ""].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
          <tbody>
            {damages.map((d) => (
              <tr key={d.id}>
                <td style={cell}>{d.d}</td>
                <td style={cell}>{d.product_name} ({d.sku})</td>
                <td style={cell}>{String(d.quantity)}</td>
                <td style={cell}>{inr(d.total_cost)}</td>
                <td style={cell}>{String(d.reason).toLowerCase()}</td>
                <td style={cell}>
                  {user.role === "GROUP_OWNER" && (
                    <form action={cancelWriteOffAction}>
                      <input type="hidden" name="damage_id" value={String(d.id)} />
                      <ConfirmButton
                        label="Cancel this write-off"
                        question="Put these pieces back into stock because the write-off was a mistake?"
                        className="btn-link"
                      />
                    </form>
                  )}
                </td>
              </tr>
            ))}
            {damages.length === 0 && <tr><td style={cell} colSpan={6}>Nothing recorded.</td></tr>}
          </tbody>
        </table>
      </section>

      <p>
        New returns and damages reach the profit figures once posted:{" "}
        <Link href="/accounting/reports">open Reports</Link> and use &ldquo;Post pending entries&rdquo;.
      </p>
    </main>
  );
}

export default function ReturnsPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <ReturnsContent {...props} />
    </Suspense>
  );
}
