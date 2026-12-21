/**
 * Author: Ravi Shanker Vidapalapati
 * Change (21 Dec 2026, review D27-02, D27-03, D27-04): shows whether the WhatsApp number is linked (with the one-time
 * Link button), "reply may already have been sent" (the owner decides), and "part of it not done yet".
 * Created (21 Dec 2026, review D25-F02): "Incoming WhatsApp messages": the messages staff or customers sent that could
 * not be handled (failed, or stuck part way), with the words they sent, so none is lost: Try again runs it once more,
 * Close records that it was dealt with by hand. Only this company's messages; owner only.
 */
import { Suspense } from "react";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { inboxProblems, MAX_ATTEMPTS, numberLink } from "@/lib/whatsapp-inbox";
import { closeMessageAction, linkWhatsAppNumberAction, tryMessageAgainAction } from "@/lib/whatsapp-inbox-actions";
import { companyCount } from "@/lib/backup-dump";
import SubmitButton from "@/components/SubmitButton";
import { EmptyState, Notice, PageHeader, ResultNotice, Section } from "@/components/ui";
import { fieldFull, muted } from "@/lib/ui/styles";

type Props = { searchParams: Promise<{ result?: string; held?: string; why?: string }> };

const MESSAGES = {
  done: { tone: "ok", text: "Done. The message was handled this time (work already saved earlier is not done again)." },
  failed: { tone: "error", text: "It failed again. The reason is shown on the message. You can try again later or close it." },
  "no-copy": { tone: "error", text: "This message arrived before the app kept the words of messages, so it cannot be run again. Ask the sender to send it again, then close it." },
  closed: { tone: "ok", text: "Closed. It stays in the history with your note." },
  note: { tone: "error", text: "Write a short note saying how it was dealt with." },
  gone: { tone: "ok", text: "That message is not waiting any more (it was handled or closed meanwhile)." },
  linked: { tone: "ok", text: "Linked. Messages to this WhatsApp number are now handled for your company." },
  "link-refused": { tone: "error", text: "The number was not linked." },
  "no-number": { tone: "error", text: "This server has no WhatsApp number set up, so there is nothing to link." },
} as const;

async function Content({ searchParams }: Props) {
  const user = await requireGroupOwner();
  const q = await searchParams;
  const rows = await inboxProblems(db, user.legal_business_id);
  // Review D27-03 (21 Dec 2026): messages are handled only for a linked number.
  const link = await numberLink(db, user.legal_business_id, process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || null, await companyCount(db));

  return (
    <main style={{ maxWidth: 1100 }}>
      <PageHeader
        title="Incoming WhatsApp messages"
        intro="Messages to your WhatsApp number that could not be handled: a staff request, an IN or OUT, a customer's question. WhatsApp sends each one again a few times by itself; anything still here needs you. Nothing is made twice when you try again."
      />
      <ResultNotice result={q.result} messages={MESSAGES} />
      {q.result === "linked" && Number(q.held) > 0 ? <Notice tone="ok">{q.held} message{q.held === "1" ? "" : "s"} that arrived before the link now wait below: press Try again on each.</Notice> : null}
      {q.result === "link-refused" && q.why ? <Notice tone="error">{q.why.slice(0, 200)}</Notice> : null}
      {link.linked ? null : link.canLink ? (
        <Notice tone="warn">
          <p style={{ marginTop: 0 }}>Your WhatsApp number is not linked to your company yet, so staff and customer messages to it are kept aside and not handled{link.held > 0 ? ` (${link.held} waiting)` : ""}. Link it once:</p>
          <form action={linkWhatsAppNumberAction}><SubmitButton label="Link this WhatsApp number to my company" /></form>
        </Notice>
      ) : (
        <Notice tone="warn">{!link.serverNumber ? "This server has no WhatsApp number set up." : link.takenByOther ? "This server's WhatsApp number is linked to another company." : "This server holds more than one company: the server operator links each company's WhatsApp number."} Messages to an unlinked number are kept aside and not handled.</Notice>
      )}
      {rows === "needs-144" ? (
        <Notice tone="error">Run database file 144 in phpMyAdmin to keep the words of each message and show this list.</Notice>
      ) : rows.length === 0 ? (
        <EmptyState>Nothing is waiting. Every message was handled.</EmptyState>
      ) : (
        <Section title={`${rows.length} waiting`}>
          {/* One card per message, so it reads and works the same on a phone. */}
          <div style={{ display: "grid", gap: 12 }}>
            {rows.map((r) => (
              <article key={r.providerId} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: "12px 14px", display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
                <div>
                  <p style={{ margin: "0 0 4px" }}><strong>{r.name ?? "Unknown sender"}</strong> <span style={muted}>{r.from ?? ""} · {r.receivedAt}</span></p>
                  <p style={{ margin: "0 0 6px", whiteSpace: "pre-wrap" }}>{r.text ?? <span style={muted}>(no words kept)</span>}</p>
                  <p style={{ ...muted, margin: 0 }}>
                    {r.workDone && r.lastError?.startsWith("The reply may already") ? "Work saved · reply may already have been sent" : r.workDone ? "Work saved · reply not sent" : r.lastError?.startsWith("Not finished") ? "Part of it not done yet" : r.stuck ? "Stopped part way" : "Failed"} · tried {r.attempts} time{r.attempts === 1 ? "" : "s"}
                    {r.attempts >= MAX_ATTEMPTS && !r.stuck ? " · WhatsApp has stopped sending it again" : ""}
                    {r.lastError ? <><br />{r.lastError}</> : null}
                  </p>
                </div>
                <div style={{ display: "grid", gap: 6, alignContent: "start" }}>
                  <form action={tryMessageAgainAction}>
                    <input type="hidden" name="id" value={r.providerId} />
                    {r.workDone ? <input type="hidden" name="force_reply" value="1" /> : null}
                    <SubmitButton label={r.workDone ? "Send the reply again" : "Try again"} />
                  </form>
                  <form action={closeMessageAction} style={{ display: "grid", gap: 4 }}>
                    <input type="hidden" name="id" value={r.providerId} />
                    <input name="note" placeholder="How it was dealt with" maxLength={300} required minLength={3} style={fieldFull} aria-label="How it was dealt with" />
                    <button type="submit" className="btn-link">Close</button>
                  </form>
                </div>
              </article>
            ))}
          </div>
        </Section>
      )}
      <p style={muted}>Messages to a WhatsApp number that is not linked to any company are kept aside and not shown to any company.</p>
    </main>
  );
}

export default function WhatsAppInboxPage(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
