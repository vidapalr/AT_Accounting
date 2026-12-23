import { Suspense } from "react";

import Link from "next/link";
import { requireAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { assistantReady } from "@/lib/ai/assistant";
import { aiProvider } from "@/lib/ai/llm";
import AssistantChat from "@/components/AssistantChat";
import { Notice, PageHeader } from "@/components/ui";

async function Content() {
  const user = await requireAccess("reports");
  // Review D25 (AI-04, 20 Dec 2026): preparing drafts needs EDIT on assistant work; view-only sees the page only.
  const canPrepare = canAccess(user, "ai_work", "EDIT");
  return (
    <main style={{ maxWidth: 900 }}>
      <PageHeader
        title="Ask about your business"
        intro={canPrepare
          ? "Ask about sales, stock, profit and dues, or ask it to prepare work: a bill, a purchase from a photo of the supplier bill, a reorder, an advance, attendance, pay slips, a letter. Everything it prepares waits for your approval; it never changes the books by itself."
          : "Ask in plain words about sales, products, stock, profit, expenses and dues. The assistant only reads your figures; it never changes, posts or sends anything."}
      />
      {canPrepare && (
        <p style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <Link className="btn-link" href="/accounting/ai-drafts">Drafts to approve</Link>
          <Link className="btn-link" href="/accounting/collect-dues">Collect dues</Link>
        </p>
      )}
      {assistantReady() ? (
        <AssistantChat canPrepare={canPrepare} />
      ) : (
        <Notice tone="info">
          {/* Change (23 Dec 2026, tracker 1.84): the setting depends on the AI service chosen for this server. */}
          {aiProvider() === "ollama"
            ? <>The assistant is set to use your own AI server, but its address is missing. Add <code>OLLAMA_URL</code> (and <code>OLLAMA_KEY</code> if it is protected) in the hosting environment settings, then redeploy. See docs/AI_SERVER.md.</>
            : <>The assistant is not switched on yet. Add an Anthropic API key as <code>ANTHROPIC_API_KEY</code> in the hosting environment settings, then redeploy. Each question costs a small amount on that API account.</>}
        </Notice>
      )}
    </main>
  );
}

export default function AssistantPage() {
  return (
    <Suspense fallback={<main>Loading…</main>}>
      <Content />
    </Suspense>
  );
}
