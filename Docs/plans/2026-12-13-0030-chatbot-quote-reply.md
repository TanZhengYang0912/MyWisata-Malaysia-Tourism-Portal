# Customer chatbot: quote a message and reply to it

Status: built 2026-12-13 (user request; not security/money, no sign-off needed).

## What

Every saved message in the customer chat (the assistant's replies and the
customer's own messages) has a Reply button. Replying shows a "Replying to…"
bar above the text box (cancel with ×), and the sent message shows the quote
inside its bubble. The assistant is told which message is quoted and whose it was.

## How

- `lib/validation/chatbot-schemas.ts`: optional `replyToMessageId` (uuid).
- `app/api/chatbot/ask/route.ts`: looks the quoted message up by id **within this
  chat's session only** (the browser never sends quote text the server trusts),
  passes `{ role, text }` to the agent, and returns `userMessageId` so the
  customer's own messages can be quoted too.
- `lib/chatbot/agent.ts`: `withQuote()` puts `[Replying to your earlier reply / my
  earlier message: "…"]` in front of the message (max 1000 characters; a quote that
  fails the privacy check is left out); one system-prompt line explains it.
- `lib/chatbot/answer.ts`: a short quoted reply ("yes", "this one") goes to the
  agent instead of the fixed "unclear" reply.
- `components/shared/chatbot-widget.tsx`: Reply buttons, reply bar, quote in
  the bubble. Translations in `common.json` `chatbot.reply.*` (en, ms, zh-CN).

## Limits

- Only the AI agent uses the quote; the backup modes (AI over quota or down,
  personal details in the message) answer the message alone.
- The link between a message and its quote is not saved in the database, so
  later turns' 6-message memory sees the reply text without the quote. The chat
  window shows quotes only for the current visit (it already starts empty on reload).
- No migration.

## Tests

`app/api/chatbot/ask/__tests__/route-quote.test.ts` (session-scoped lookup,
unknown id ignored, bad id rejected, user message id returned);
`lib/chatbot/__tests__/agent.test.ts` (quote sent to the model, labels, length
cap, privacy drop).
