# Predex AI

Predex AI is a web-based conversational assistant powered by external model providers and directed by its own **Predex Core Brain**.

## Included in this MVP
- Responsive React chat UI, conversation history, streaming, copy, dark/light theme.
- Node.js/Express API with a provider-neutral OpenAI-compatible adapter.
- Multi-provider switchboard for Gemini, Groq, OpenRouter, and an optional custom provider.
- Automatic fallback to the next configured provider when a provider fails before it emits an answer.
- Server-side credentials; API keys are never sent to the browser.
- Predex Core Brain policy for identity, truthfulness, Bengali/English/Banglish, and privacy.
- Explicit-consent memory manager and SQLite persistence.
- Request validation, rate limiting, Helmet security headers, and CORS.

## Requirements
Node.js 20+.

## Run locally
```bash
npm install
cp .env.example .env
npm run dev
```
Open http://localhost:5173. Add at least one API key to the root `.env` file to enable AI responses. The app skips providers whose API key is blank.

## Provider setup
Create keys from the providers' official dashboards:
- Gemini: https://aistudio.google.com/apikey
- Groq: https://console.groq.com/keys
- OpenRouter: https://openrouter.ai/keys

Set keys and model IDs in the root `.env` file. The default order is `gemini,groq,openrouter`. Change `AI_PROVIDER_ORDER` to change priority. The optional legacy `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL` provider is tried after the listed providers.

Fallback happens only before any response text has been sent to the browser. If a provider fails after streaming starts, Predex AI stops that answer rather than mixing two partial answers.

Never put API keys in frontend code, browser storage, or GitHub. Do not send keys in chat.

## Build and run
```bash
npm run build
npm test
npm start
```
Set `CLIENT_ORIGIN` to your deployed frontend origin and use HTTPS. Keep the SQLite data directory on persistent storage.

## Current limitations — not production SaaS yet
This is a single-workspace MVP, not a multi-user hosted product. Conversation and memory endpoints are not user-authenticated, so do not expose the server publicly until authentication and per-user data isolation are implemented. The current release does not include web search, file uploads, voice, or external action tools. Those require additional security, provider credentials, and testing before public deployment.
