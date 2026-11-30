import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { DRAFT_WORDS, type DraftKind, type Line } from "@/lib/ai/draft-kinds";
import { approveAiDraftAction, rejectAiDraftAction, retryStuckAiDraftAction } from "@/lib/ai/draft-actions";
import { cellTopCompact as cell, muted } from "@/lib/ui/styles";
import { Badge, EmptyState, Notice, PageHeader, Section, Tabs } from "@/components/ui";
import ConfirmButton from "@/components/ConfirmButton";

type Props = { searchParams: Promise<{ tab?: string; saved?: string; error?: string }> };
const PAGE = "/accounting/ai-drafts";
const SOURCE: Record<string, string> = { CHAT: "Asked in the assistant", PHOTO: "Read from a photo", WHATSAPP: "WhatsApp message" };
const AFTER: Partial<Record<DraftKind, string>> = {
  SALE: "Approve opens it as a draft bill; confirm it there.",
  PURCHASE: "Approve saves it as a purchase waiting for goods; receive it there.",
  PURCHASE_ORDER: "Approve saves the purchase order; send it to the supplier there.",
  SHOP_SPENDING: "Approve saves the spending from the drawer.",
  STAFF_ADVANCE: "Approve gives the advance (money goes out of that account).",
  ATTENDANCE: "Approve marks the day in the attendance register.",
  PAYROLL: "Approve works out the pay slips; nothing is paid until you press Pay.",
  LETTER: "Approve opens the letter for that person, ready to save and send.",
};

function Details({ kind, p }: { kind: DraftKind; p: Record<string, unknown> }) {
  const lines = (p.lines as Line[] | undefined) ?? [];
  const facts: Array<[string, unknown]> = Object.entries(p).filter(([k, v]) => k !== "lines" && v !== "" && v != null && !/Id$/.test(k));
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "4px 14px", margin: 0 }}>
        {facts.map(([k, v]) => (
          <div key={k} style={{ display: "contents" }}>
            <dt style={muted}>{k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase())}</dt>
            <dd style={{ margin: 0 }}>{String(v)}</dd>
          </div>
        ))}
      </dl>
      {lines.length > 0 && (
        <table style={{ borderCollapse: "collapse", width: "100%", maxWidth: 640 }}>
          <thead><tr><th style={cell}>Item</th><th style={{ ...cell, textAlign: "right" }}>Qty</th><th style={{ ...cell, textAlign: "right" }}>{kind === "SALE" ? "Price" : "Cost"}</th><th style={{ ...cell, textAlign: "right" }}>Amount</th></tr></thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.variantId}>
                <td style={cell}>{l.name || `Item ${l.variantId}`}</td>
                <td style={{ ...cell, textAlign: "right" }}>{l.quantity}</td>
                <td style={{ ...cell, textAlign: "right" }}>₹{l.price.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
                <td style={{ ...cell, textAlign: "right" }}>₹{(l.price * l.quantity).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

async function Content({ searchParams }: Props) {
  const user = await requireAccess("ai_work");
  const q = await searchParams;
  const tab = q.tab === "done" ? "done" : "waiting";
  let rows: RowDataPacket[] = [];
  let ready = true;
  try {
    [rows] = await db.execute<RowDataPacket[]>(
      `SELECT d.id, d.kind, d.summary, d.payload_json, d.source, d.status, d.from_phone, d.result_note, d.result_link,
              d.decided_at < UTC_TIMESTAMP() - INTERVAL 5 MINUTE AS stuck,
              DATE_FORMAT(DATE_ADD(d.created_at, INTERVAL 330 MINUTE), '%d %b %H:%i') AS made, u.full_name AS who
         FROM acct_ai_drafts d LEFT JOIN acct_app_users u ON u.id = d.created_by
        WHERE d.legal_business_id = ? AND ${tab === "waiting" ? "d.status IN ('WAITING', 'FAILED', 'PROCESSING')" : "d.status IN ('DONE', 'REJECTED')"}
        ORDER BY d.id DESC LIMIT 100`,
      [user.legal_business_id]
    );
  } catch {
    ready = false;
  }

  return (
    <main style={{ maxWidth: 1000 }}>
      <PageHeader title="Assistant drafts to approve" intro="Work the assistant prepared from a chat, a photo or a staff WhatsApp message. Nothing has changed yet: approve to save it through the normal screen, or throw it away." />
      {q.saved && <Notice tone="ok">{q.saved}</Notice>}
      {q.error && <Notice tone="error">{q.error}</Notice>}
      {!ready && <Notice tone="warn">This page needs the database steps <strong>101_ai_drafts</strong> and <strong>103_ai_draft_outcome</strong>. Paste them in the phpMyAdmin SQL tab, then reload.</Notice>}
      <p style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <Link className="btn-link btn-link-primary" href="/accounting/assistant">Ask the assistant</Link>
        <Link className="btn-link" href="/accounting/collect-dues">Collect dues</Link>
      </p>
      <Tabs base={PAGE} current={tab} tabs={[{ key: "waiting", label: "Waiting" }, { key: "done", label: "Handled" }]} />
      {ready && rows.length === 0 && (
        <EmptyState>{tab === "waiting" ? "Nothing waiting. Ask the assistant to prepare a bill, a purchase from a photo, a reorder, an advance or pay slips." : "Nothing handled yet."}</EmptyState>
      )}
      {rows.map((r) => {
        const kind = String(r.kind) as DraftKind;
        const payload = JSON.parse(String(r.payload_json)) as Record<string, unknown>;
        return (
          <Section key={String(r.id)} title={String(r.summary)}
            aside={
              r.status === "WAITING" ? <Badge tone="wait">{DRAFT_WORDS[kind] ?? kind}</Badge>
              : r.status === "FAILED" ? <Badge tone="bad">Not saved</Badge>
              : r.status === "PROCESSING" ? <Badge tone="info">Being saved</Badge>
              : <Badge tone={r.status === "DONE" ? "ok" : undefined}>{r.status === "DONE" ? "Approved" : "Thrown away"}</Badge>
            }>
            <p style={{ ...muted, marginTop: 0 }}>
              {SOURCE[String(r.source)] ?? String(r.source)}{r.from_phone ? ` (${String(r.from_phone)})` : r.who ? ` by ${String(r.who)}` : ""} · {String(r.made)}
              {r.result_note ? ` · ${String(r.result_note)}` : ""}
              {r.result_link ? <> · <Link href={String(r.result_link)}>Open what was made</Link></> : null}
            </p>
            <Details kind={kind} p={payload} />
            {r.status === "PROCESSING" && Number(r.stuck) === 1 && (
              <form action={retryStuckAiDraftAction} style={{ marginTop: 12 }}>
                <input type="hidden" name="id" value={String(r.id)} />
                <ConfirmButton label="Stuck? Put it back" question="Put this draft back so it can be approved again? First check the screen it was going to, so it is not saved twice." />
              </form>
            )}
            {(r.status === "WAITING" || r.status === "FAILED") && (
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 12 }}>
                <form action={approveAiDraftAction}>
                  <input type="hidden" name="id" value={String(r.id)} />
                  <ConfirmButton label={kind === "NOTE" ? "Mark as read" : r.status === "FAILED" ? "Approve again" : "Approve"} className="btn-link btn-link-primary" question={`${String(r.summary)}\n\n${AFTER[kind] ?? "Approve?"}`} />
                </form>
                <form action={rejectAiDraftAction}>
                  <input type="hidden" name="id" value={String(r.id)} />
                  <ConfirmButton label="Throw away" question="Throw this draft away? Nothing was changed by it." />
                </form>
                {AFTER[kind] && <span style={muted}>{AFTER[kind]}</span>}
              </div>
            )}
          </Section>
        );
      })}
    </main>
  );
}

export default function Page(props: Props) {
  return <Suspense fallback={<main>Loading…</main>}><Content {...props} /></Suspense>;
}
