"use client";

import { useActionState, useEffect, useRef, useState } from "react";

import { askAssistantAction, type ChatState } from "@/lib/ai-actions";
import { bigButton, fieldFull, muted } from "@/lib/ui/styles";

const EXAMPLES = [
  "How much did we sell this month, and what were the top 5 products?",
  "Which products are not selling?",
  "What was our net profit last month?",
  "Who owes us money?",
  "How much stock of kurtis do we have?",
];
const WORK_EXAMPLES = [
  "Make a bill for Lakshmi: 2 Kanchi pattu sarees",
  "Reorder the items that are running out",
  "Prepare reminders for customers who owe us",
  "Mark Rajeswari present yesterday from 10:00 to 19:00",
  "Give a ₹2,000 advance to Ravi from the shop cash",
  "Work out the pay slips for this month",
];

/** Shrinks a phone photo to at most 1600 px (JPEG) so it travels fast and fits the assistant's limit. */
async function shrinkPhoto(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    return blob ? new File([blob], "photo.jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

/** Chat box for the assistant. People allowed to prepare work can ask for drafts and send a photo of a bill. */
export default function AssistantChat({ canPrepare = false }: { canPrepare?: boolean }) {
  const [state, action, pending] = useActionState<ChatState, FormData>(askAssistantAction, { turns: [] });
  const [photo, setPhoto] = useState<File | null>(null);
  // Review D27 (21 Dec 2026): the photo is cleared once an answer comes back (not on a failure), adjusted while
  // rendering when the result changes, as React recommends instead of an effect.
  const [seenState, setSeenState] = useState(state);
  if (seenState !== state) {
    setSeenState(state);
    if (!state.error) setPhoto(null);
  }
  const formRef = useRef<HTMLFormElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  // Review D25-F05 (21 Dec 2026): one reference per request; a new one only after an answer came back, so sending the
  // same request again (a double press, a slow screen) can never make a second draft.
  const requestRef = useRef<string>("");
  const requestWords = useRef<string>("");
  useEffect(() => {
    if (!state.error) requestRef.current = "";
    if (!state.error) formRef.current?.reset();
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [state]);

  const ask = (q: string) => {
    const f = formRef.current;
    if (!f) return;
    (f.elements.namedItem("question") as HTMLTextAreaElement).value = q;
    f.requestSubmit();
  };

  return (
    <div>
      <div style={{ display: "grid", gap: 12, margin: "16px 0" }}>
        {state.turns.length === 0 ? (
          <div>
            <p style={muted}>Try one of these, or type your own question:</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {(canPrepare ? [...WORK_EXAMPLES, ...EXAMPLES.slice(0, 3)] : EXAMPLES).map((q) => (
                <button key={q} type="button" className="btn-secondary" disabled={pending} onClick={() => ask(q)} style={{ textAlign: "left" }}>{q}</button>
              ))}
            </div>
          </div>
        ) : null}
        {state.turns.map((t, i) => (
          <div
            key={i}
            style={{
              justifySelf: t.role === "user" ? "end" : "start",
              maxWidth: "min(720px, 92%)",
              background: t.role === "user" ? "#eef4fc" : "#fff",
              border: "1px solid #e2e8f0",
              borderRadius: 12,
              padding: "10px 14px",
              whiteSpace: "pre-wrap",
              lineHeight: 1.5,
            }}
          >
            {t.text}
          </div>
        ))}
        {pending ? <p style={muted}>Looking at your figures…</p> : null}
        <div ref={endRef} />
      </div>
      <form
        ref={formRef}
        action={(fd: FormData) => {
          // Review D26-02 (21 Dec 2026): the same words after a failure continue the same request; changed words are a new one.
          const words = `${String(fd.get("question") ?? "").trim()}|${photo ? `${photo.name}:${photo.size}` : ""}`;
          if (!requestRef.current || requestWords.current !== words) { requestRef.current = crypto.randomUUID(); requestWords.current = words; }
          fd.set("requestId", requestRef.current);
          if (photo) fd.set("photo", photo); else fd.delete("photo");
          // Review D27 (21 Dec 2026): the photo stays until an answer comes back, so "Ask" again after a failure sends
          // the same photo with the same reference (before: it was cleared at once, and the retry became a new request).
          action(fd);
        }}
        style={{ display: "grid", gap: 8 }}
      >
        <label htmlFor="question" style={{ fontWeight: 600 }}>Your question</label>
        <textarea id="question" name="question" rows={2} maxLength={1000} required={!photo} style={fieldFull}
          placeholder={canPrepare ? "e.g. Make a bill for Lakshmi, 2 sarees · or add a photo of a supplier bill" : "e.g. Which size sells most?"} />
        {canPrepare && (
          <label style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <span className="btn-link" style={{ cursor: "pointer" }}>{photo ? "Change photo" : "Add a photo of a bill or receipt"}</span>
            <input type="file" accept="image/*" capture="environment" style={{ display: "none" }}
              onChange={async (e) => { const f = e.target.files?.[0]; setPhoto(f ? await shrinkPhoto(f) : null); }} />
            {photo && <span style={muted}>Photo ready ({Math.round(photo.size / 1024)} KB). <button type="button" className="btn-link btn-link-small" onClick={() => setPhoto(null)}>Remove</button></span>}
          </label>
        )}
        {state.error ? <span role="alert" style={{ color: "#b91c1c" }}>{state.error}</span> : null}
        <div><button type="submit" disabled={pending} style={bigButton}>{pending ? "Working…" : photo ? "Read the photo" : "Ask"}</button></div>
      </form>
    </div>
  );
}
