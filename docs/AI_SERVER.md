# Your own AI server (free models) — set-up guide

Author: Ravi Shanker Vidapalapati. Written 23 Dec 2026 (tracker 1.84). For the owner.

AbhiCore can use either **Claude** (paid per use, the default) or **your own AI server** running free models with
Ollama. One setting on the hosting decides which. Nothing else in the app changes.

| Job | Free model used | Why |
|---|---|---|
| Ask about your business (questions with look-ups) | Granite 4 Micro (IBM) | good at using the app's look-up tools |
| Staff WhatsApp messages → drafts | Gemma 4 E2B (Google) | understands Indian languages |
| Form 16 and photos of bills | Gemma 4 E2B (Google) | can read pictures; for Form 16 the app sends the PDF's text |

## 1. Buy the server (Hostinger)

Your app hosting cannot run AI models. Buy a **Hostinger VPS** and choose the **"Ubuntu 24.04 with Ollama"** template
(it installs Ollama for you). Hostinger's own guide suggests 16 GB memory and 4 CPU cores; the two small models above
may run on less, but slower. The server has no graphics card, so expect a few seconds per answer and longer for a
Form 16.

## 2. Load the two models

In the VPS browser terminal (hPanel → VPS → Browser terminal):

```
ollama pull granite4:micro
ollama pull gemma4:e2b
ollama list
```

If `gemma4:e2b` is not found, check its exact name on ollama.com/library/gemma4 and use that name in step 4.

## 3. Lock the server (important)

Ollama has no password. Anyone who can reach it can use it. Let only your app in:

1. Make a long secret (in the terminal: `openssl rand -hex 32`) and keep it for step 4.
2. Install Caddy and give it a web address you own (for example `ai.yourdomain.com`, pointed at the VPS IP in your
   DNS). Put this in `/etc/caddy/Caddyfile` (replace the address and the secret):

```
ai.yourdomain.com {
  @ok header Authorization "Bearer PASTE-THE-SECRET-HERE"
  handle @ok {
    reverse_proxy 127.0.0.1:11434
  }
  respond 401
}
```

3. Close everything else to the internet: `ufw allow 22 && ufw allow 80 && ufw allow 443 && ufw deny 11434 && ufw deny 8080 && ufw enable`
   (8080 is the template's Open WebUI chat page; keep it closed, or protect it with its own password).
4. Restart Caddy: `systemctl restart caddy`.

## 4. Switch the app to your server

In Hostinger → your Node.js app → Environment variables, add:

| Name | Value |
|---|---|
| `AI_PROVIDER` | `ollama` |
| `OLLAMA_URL` | `https://ai.yourdomain.com` |
| `OLLAMA_KEY` | the secret from step 3 |
| `OLLAMA_MODEL_ASK` | `granite4:micro` (only if different) |
| `OLLAMA_MODEL_STAFF` | `gemma4:e2b` (only if different) |
| `OLLAMA_MODEL_PAPER` | `gemma4:e2b` (only if different) |

Redeploy. Open **Accounting → Ask about your business** and ask "What were sales today?".

The app checks these settings before sending anything (review D34): `AI_PROVIDER` must be exactly `ollama` or `claude`
(a misspelling turns the assistant off and says why; it never falls back to Claude); `OLLAMA_URL` must start with
`https://` and `OLLAMA_KEY` must be set, unless the AI server is on the same machine as the app (`http://127.0.0.1`).
If the assistant page says it is off, it names the setting to fix.

## 5. Back to Claude (for example when selling to other companies)

Remove `AI_PROVIDER` (or set it to `claude`) and keep `ANTHROPIC_API_KEY`. Redeploy. Each company's server can choose
its own.

## Limits to know

- An answer on your server must finish within 100 seconds (the hosting stops any request at 120). Ask narrow
  questions; a long one may say "took too long".
- A scanned Form 16 (a picture, no text) cannot be read on your server: type the figures.
- Before staff use it, run the acceptance check (tracker 1.85): the same set of real messages through your server and
  through Claude, compared side by side.
- An answer that is cut off, empty or garbled counts as a failure: the staff message stays open to be tried again.
- Free small models make more mistakes than Claude. The app's checks stay the same: every draft waits for your
  approval, and Form 16 figures must add up before they are saved.

## Chatbot AI answers (tracker 4.6, 23 Dec 2026)

Chatbot page > "Smarter answers (AI)" is off by default. When on, a customer question that the saved answers and the
menu cannot answer goes to the AI service above (the "ask" model on your own server), with only the shop details,
saved answers, and shop items with selling price and in stock / out of stock. Never cost, profit, stock counts, other
customers or the customer's number. Since 31 Dec 2026 (review D35-02) the AI only chooses which of those facts answer
the customer (and the language: English, Telugu or Hindi); the app writes the reply from the chosen item's real price,
stock and link, or the saved answer word for word. The AI's own words are never sent; a choice that is not one of the
facts, or no choice, sends the chat to a person as before. The AI has 15 seconds to answer; after that a person replies.
