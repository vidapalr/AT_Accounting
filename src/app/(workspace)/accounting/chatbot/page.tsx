import { Suspense } from "react";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { botConfigured } from "@/lib/bot/send";
import { autoSendSettings } from "@/lib/wa-auto";
import { saveBroadcastSettingsAction } from "@/lib/broadcast-actions";
import {
  saveBotSettingsAction, saveAutoSendAction, saveWelcomeAction, saveAiAnswersAction, saveAnswerAction, toggleAnswerAction, deleteAnswerAction, markChatDoneAction,
} from "@/lib/bot-actions";
import { card as box } from "@/lib/ui/styles";
import { aiNotReadyWords, aiProvider, aiReady } from "@/lib/ai/llm";

type Props = { searchParams: Promise<{ result?: string; edit?: string; q?: string }> };

const input: React.CSSProperties = { padding: 12, border: "1px solid #cbd5e1", borderRadius: 8, width: "100%", fontSize: 16, boxSizing: "border-box" };
const btn: React.CSSProperties = { cursor: "pointer", fontSize: 16, padding: "12px 20px" };

async function Chatbot({ searchParams }: Props) {
  const user = await requireAccess("online_orders");
  const { result, edit, q } = await searchParams;
  const isOwner = user.role === "GROUP_OWNER";
  const biz = user.legal_business_id;

  const [settings] = await db.execute<RowDataPacket[]>(
    `SELECT setting_key, setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key IN ('bot_enabled','bot_owner_numbers','bot_welcome_on','bot_shop_details','bot_welcome_photos','bot_ai_answers','wa_broadcast_template','wa_broadcast_cards_template','wa_broadcast_language','wa_broadcast_daily_max','wa_broadcast_rate_paise')`, [biz]);
  const s = new Map(settings.map((r) => [String(r.setting_key), String(r.setting_value)]));
  const enabled = s.get("bot_enabled") === "1";
  const auto = await autoSendSettings(biz);
  const [autoRaw] = await db.execute<RowDataPacket[]>(`SELECT setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key = 'wa_auto_send'`, [biz]);
  const autoChosen = autoRaw[0] ? String(autoRaw[0].setting_value) === "1" : false;

  const [waiting] = await db.execute<RowDataPacket[]>(
    `SELECT id, wa_number, contact_name, last_text, last_inbound_at FROM acct_bot_conversations
      WHERE legal_business_id = ? AND status = 'NEEDS_PERSON' ORDER BY last_inbound_at DESC LIMIT 50`, [biz]);
  const [answers] = await db.execute<RowDataPacket[]>(
    `SELECT id, title, keywords, reply, status FROM acct_bot_answers WHERE legal_business_id = ? ORDER BY title`, [biz]);
  const [unanswered] = await db.execute<RowDataPacket[]>(
    `SELECT body, COUNT(*) AS n FROM acct_bot_messages
      WHERE legal_business_id = ? AND direction = 'IN' AND kind = 'HANDOFF' AND created_at > NOW() - INTERVAL 30 DAY AND CHAR_LENGTH(body) > 3 AND body <> '(not text)'
      GROUP BY body ORDER BY n DESC, MAX(id) DESC LIMIT 10`, [biz]);
  const editing = edit ? answers.find((a) => String(a.id) === edit) : undefined;

  return (
    <div style={{ maxWidth: 760 }}>
      <h1>WhatsApp chatbot</h1>
      {result === "settings" && <p role="status" style={{ color: "#166534" }}>Saved.</p>}
      {result === "auto" && <p role="status" style={{ color: "#166534" }}>Saved.</p>}
      {result === "broadcast" && <p role="status" style={{ color: "#166534" }}>Saved.</p>}
      {result === "welcome" && <p role="status" style={{ color: "#166534" }}>Saved.</p>}
      {result === "ai" && <p role="status" style={{ color: "#166534" }}>Saved.</p>}
      {result === "answer" && <p role="status" style={{ color: "#166534" }}>Answer saved. The bot will use it from now on.</p>}
      {result === "missing" && <p role="alert" style={{ color: "#b91c1c" }}>Fill in the name, the words customers use, and the reply.</p>}

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Status</h2>
        <p style={{ margin: "0 0 8px" }}>
          Connection to WhatsApp: <strong style={{ color: botConfigured() ? "#166534" : "#b91c1c" }}>{botConfigured() ? "keys found" : "keys missing on the server"}</strong>
        </p>
        <p style={{ margin: 0 }}>Bot: <strong>{enabled ? "ON, answering customers" : "OFF, not replying to anyone"}</strong></p>
        {isOwner ? (
          <form action={saveBotSettingsAction} style={{ marginTop: 12 }}>
            <label style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
              <input type="checkbox" name="enabled" value="1" defaultChecked={enabled} style={{ width: 22, height: 22 }} /> Turn the bot on
            </label>
            <label>Your own WhatsApp number(s), to ask the bot about sales, stock and dues (one per line)
              <br /><textarea name="owner_numbers" rows={2} defaultValue={(s.get("bot_owner_numbers") ?? "").split(",").filter(Boolean).join("\n")} style={input} />
            </label>
            <button type="submit" className="btn-link btn-link-primary" style={{ ...btn, marginTop: 12 }}>Save</button>
          </form>
        ) : <p style={{ color: "#475569" }}>Only the owner can switch the bot on or off.</p>}
      </section>

      {isOwner && (
        <section style={box}>
          <h2 style={{ marginTop: 0 }}>New-stock messages to customers (automatic)</h2>
          {/* Changed 22 Dec 2026 (owner: photos as swipeable cards): the two templates explained as a short list. */}
          <p style={{ color: "#475569", marginTop: 0 }}>Used by &ldquo;Send to all customers on WhatsApp&rdquo; on the New stock page. Create the templates in WhatsApp Manager (category Marketing), then type their names here.</p>
          <ul style={{ color: "#475569", lineHeight: 1.7, marginTop: 0 }}>
            <li><strong>Swipeable cards</strong> (recommended, type Carousel): a top line such as &ldquo;Hi {"{{1}}"}, fresh arrivals at our shop. Visit us: {"{{2}}"}&rdquo; ({"{{1}}"} first name, {"{{2}}"} your place and map link from Set-up &gt; Brand), then 2 to 10 cards, each with a photo, the words {"{{1}}"} (product name) and a &ldquo;See in shop&rdquo; button to your shop address followed by /shop/{"{{1}}"}.</li>
            <li><strong>Single photo</strong>: used when there are fewer new products than cards. A photo at the top and up to three fill-ins: {"{{1}}"} first name, {"{{2}}"} products, {"{{3}}"} shop link (or named {"{{customer_name}}"}, {"{{products}}"}, {"{{link}}"}, {"{{location}}"}).</li>
            <li>Put &ldquo;Reply STOP to stop offers&rdquo; in the template. The send page reads your templates from WhatsApp and shows a &ldquo;Template check&rdquo; before anything is sent.</li>
          </ul>
          <form action={saveBroadcastSettingsAction} style={{ display: "grid", gap: 12, maxWidth: 460 }}>
            {/* Added 22 Dec 2026 (owner: photos as swipeable cards). */}
            <label>Swipeable cards template name (product photos customers swipe)<br /><input name="cards_template" defaultValue={s.get("wa_broadcast_cards_template") ?? ""} style={input} placeholder="new_stock_cards" /></label>
            <label>Single-photo template name (used when there are fewer products than cards)<br /><input name="template" defaultValue={s.get("wa_broadcast_template") ?? ""} style={input} placeholder="new_stock" /></label>
            <label>Template language code (for example en or en_US)<br /><input name="language" defaultValue={s.get("wa_broadcast_language") ?? "en"} style={input} /></label>
            <label>Most messages per day<br /><input name="daily_max" type="number" min={0} max={1000} defaultValue={s.get("wa_broadcast_daily_max") ?? "200"} style={input} /></label>
            <label>What Meta charges per message, in rupees (for the cost estimate)<br /><input name="rate" defaultValue={s.get("wa_broadcast_rate_paise") ? (Number(s.get("wa_broadcast_rate_paise")) / 100).toFixed(2) : ""} style={input} placeholder="Look it up in WhatsApp Manager" /></label>
            <div><button type="submit" className="btn-link btn-link-primary" style={btn}>Save</button></div>
          </form>
        </section>
      )}

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Welcome message with shop details and photos</h2>
        <p style={{ color: "#475569", marginTop: 0 }}>
          When someone messages your shop number for the first time in a day, the bot replies with its menu and then sends the details below, followed by the newest
          products (in stock, with a price and a JPEG or PNG photo), each with its price and a link. These are free because the customer just wrote to you.
          It does not run when the chat is handed to a person, and the bot must be ON above.
        </p>
        {isOwner ? (
          <form action={saveWelcomeAction} style={{ display: "grid", gap: 12 }}>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input type="checkbox" name="welcome" value="1" defaultChecked={s.get("bot_welcome_on") === "1"} style={{ width: 22, height: 22 }} /> Send shop details and photos
            </label>
            <label>Shop details (address, timings, map link, phone)
              <br /><textarea name="details" rows={5} maxLength={1000} defaultValue={s.get("bot_shop_details") ?? ""} style={input} placeholder={"Shop name\nAddress: ...\nOpen: 10 am to 9 pm, every day\nMap: https://maps.app.goo.gl/..."} />
            </label>
            <label>How many latest product photos (0 to 8)
              <br /><input name="photos" type="number" min={0} max={8} defaultValue={s.get("bot_welcome_photos") ?? "5"} style={{ ...input, width: 120 }} />
            </label>
            <div><button type="submit" className="btn-link btn-link-primary" style={btn}>Save</button></div>
          </form>
        ) : <p style={{ color: "#475569" }}>Only the owner can change this.</p>}
      </section>

      {/* 4.6 (23 Dec 2026, Ravi Shanker Vidapalapati): AI answers from shop facts only, off by default.
          31 Dec 2026 (review D35-02): the AI chooses facts; the app writes the reply. */}
      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Smarter answers (AI)</h2>
        <p style={{ color: "#475569", marginTop: 0 }}>
          When on, a question the saved answers and the menu cannot answer is answered by the AI, using only: your shop details above, your saved answers,
          and shop items with their selling price and whether they are in stock. It never sees cost, profit, stock counts, other customers or the customer&apos;s number.
          The AI only chooses which of these answers the customer; the app writes the reply itself, with the item&apos;s real price, stock and
          link, or your saved answer word for word (English, Telugu or Hindi). Anything else, such as a discount or a promise, goes to a person, as now.
        </p>
        <p style={{ margin: "0 0 8px" }}>AI service: <strong>{aiProvider() === "ollama" ? "your own AI server (Ollama)" : aiProvider() === "claude" ? "Claude (Anthropic)" : "not set up correctly"}</strong>
          {!aiReady() && <> · <span style={{ color: "#b91c1c" }}>{aiNotReadyWords()}</span></>}</p>
        {isOwner ? (
          <form action={saveAiAnswersAction} style={{ display: "grid", gap: 12 }}>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input type="checkbox" name="ai_answers" value="1" defaultChecked={s.get("bot_ai_answers") === "1"} style={{ width: 22, height: 22 }} /> Let the AI answer customers from shop facts
            </label>
            <div><button type="submit" className="btn-link btn-link-primary" style={btn}>Save</button></div>
          </form>
        ) : <p style={{ color: "#475569" }}>Only the owner can change this.</p>}
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Send bills automatically</h2>
        <p style={{ color: "#475569", marginTop: 0 }}>
          When on, every confirmed bill is sent to the customer on WhatsApp the moment it is saved, if the customer agreed to WhatsApp
          (customers with a mobile number agree by default; untick it on their page if they said no). The <strong>Send bill on WhatsApp</strong> button sends it again the same way.
          If WhatsApp refuses a message, the button falls back to opening WhatsApp so staff send it by hand. Meta charges for messages sent this way.
        </p>
        <p style={{ margin: "0 0 8px" }}>Now: <strong>{auto.on ? "ON" : autoChosen ? "ON but the keys are missing, so it is sending by hand" : "OFF, staff send by hand"}</strong></p>
        {isOwner ? (
          <form action={saveAutoSendAction} style={{ display: "grid", gap: 12 }}>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input type="checkbox" name="auto" value="1" defaultChecked={autoChosen} style={{ width: 22, height: 22 }} /> Send bills automatically
            </label>
            <label>Approved message template name (from WhatsApp Manager)
              <br /><input name="template" defaultValue={auto.template} maxLength={100} placeholder="bill_ready" style={input} />
            </label>
            <label>Template language
              <br /><input name="language" defaultValue={auto.language} maxLength={10} placeholder="en" style={{ ...input, width: 120 }} />
            </label>
            <p style={{ color: "#64748b", margin: 0, fontSize: 14 }}>
              Without a template, WhatsApp only allows the message when the customer wrote to you in the last 24 hours, so most bills will fall back to sending by hand.
              The template needs 4 fill-ins in this order: {"{{1}}"} customer name, {"{{2}}"} bill number, {"{{3}}"} total (with ₹), {"{{4}}"} link to the bill.
            </p>
            <div><button type="submit" className="btn-link btn-link-primary" style={btn}>Save</button></div>
          </form>
        ) : <p style={{ color: "#475569" }}>Only the owner can change this.</p>}
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Needs a person ({waiting.length})</h2>
        {waiting.length === 0 ? <p style={{ margin: 0, color: "#475569" }}>Nobody is waiting.</p> : waiting.map((w) => (
          <div key={String(w.id)} style={{ borderTop: "1px solid #e2e8f0", padding: "12px 0" }}>
            <strong>{String(w.contact_name ?? "") || "+" + String(w.wa_number)}</strong> <span style={{ color: "#64748b" }}>+{String(w.wa_number)}</span>
            <p style={{ margin: "4px 0 8px", color: "#334155" }}>{String(w.last_text ?? "")}</p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <a className="btn-link btn-link-primary" style={btn} href={`https://wa.me/${String(w.wa_number)}`} target="_blank" rel="noreferrer">Open in WhatsApp</a>
              <form action={markChatDoneAction}><input type="hidden" name="id" value={String(w.id)} /><button type="submit" className="btn-link" style={btn}>Mark done</button></form>
            </div>
          </div>
        ))}
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>{editing ? "Change answer" : "Add an answer"}</h2>
        <form action={saveAnswerAction} style={{ display: "grid", gap: 12 }}>
          <input type="hidden" name="id" value={editing ? String(editing.id) : "0"} />
          <label>Name (for you)<br /><input name="title" required maxLength={120} defaultValue={editing ? String(editing.title) : ""} style={input} placeholder="Shop timings" /></label>
          <label>Words customers use (separate with commas)<br /><input name="keywords" required maxLength={500} defaultValue={editing ? String(editing.keywords) : (q ?? "")} style={input} placeholder="timing, open, close, time" /></label>
          <label>Reply<br /><textarea name="reply" required maxLength={1500} rows={4} defaultValue={editing ? String(editing.reply) : ""} style={input} /></label>
          <div><button type="submit" className="btn-link btn-link-primary" style={btn}>Save answer</button></div>
        </form>
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Quick answers ({answers.length})</h2>
        {answers.length === 0 ? <p style={{ margin: 0, color: "#475569" }}>None yet. Prices, stock and order status work without any setup. Add answers for shop timings, address, delivery, returns and so on.</p> : answers.map((a) => (
          <div key={String(a.id)} style={{ borderTop: "1px solid #e2e8f0", padding: "12px 0", opacity: a.status === "PAUSED" ? 0.6 : 1 }}>
            <strong>{String(a.title)}</strong> {a.status === "PAUSED" && <em style={{ color: "#64748b" }}>(paused)</em>}
            <p style={{ margin: "4px 0", color: "#64748b" }}>Words: {String(a.keywords)}</p>
            <p style={{ margin: "4px 0 8px", whiteSpace: "pre-wrap" }}>{String(a.reply)}</p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <a className="btn-link" style={btn} href={`/accounting/chatbot?edit=${String(a.id)}`}>Change</a>
              <form action={toggleAnswerAction}><input type="hidden" name="id" value={String(a.id)} /><button type="submit" className="btn-link" style={btn}>{a.status === "ACTIVE" ? "Pause" : "Turn on"}</button></form>
              <form action={deleteAnswerAction}><input type="hidden" name="id" value={String(a.id)} /><button type="submit" className="btn-link" style={btn}>Delete</button></form>
            </div>
          </div>
        ))}
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Questions the bot could not answer</h2>
        {unanswered.length === 0 ? <p style={{ margin: 0, color: "#475569" }}>None in the last 30 days.</p> : unanswered.map((u, i) => (
          <div key={i} style={{ borderTop: "1px solid #e2e8f0", padding: "10px 0", display: "flex", gap: 12, justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
            <span>{String(u.body)} {Number(u.n) > 1 && <span style={{ color: "#64748b" }}>(asked {Number(u.n)} times)</span>}</span>
            <a className="btn-link" style={btn} href={`/accounting/chatbot?q=${encodeURIComponent(String(u.body).slice(0, 80))}`}>Add an answer</a>
          </div>
        ))}
      </section>
    </div>
  );
}

export default function ChatbotPage(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Chatbot {...props} /></Suspense>;
}
