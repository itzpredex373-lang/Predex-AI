# Predex AI

Predex AI is a web-based conversational assistant powered by an external OpenAI-compatible API and directed by its own **Predex Core Brain**.

## Included
- Responsive React chat UI, conversation history, streaming, copy, dark/light theme.
- Node.js/Express API with provider-neutral chat-completions adapter.
- Server-side configuration; API credentials are never sent to the browser.
- Predex Core Brain policy for identity, truthfulness, Bengali/English/Banglish, and privacy.
- Explicit-consent memory manager and SQLite persistence.
- Request validation, rate limiting, Helmet security headers, and CORS.
- API key fields intentionally blank in `.env.example`.

## Requirements
Node.js 20+.

## Run locally
```bash
npm install
cp .env.example .env
npm run dev
```
Open http://localhost:5173. The app UI and settings work without an API key. Chat requests remain disabled until provider settings are configured.

## Configure API later
Set these in the root `.env` file:
```env
AI_BASE_URL=
AI_API_KEY=
AI_MODEL=
```
Use the provider API root as `AI_BASE_URL`; the server appends `/chat/completions`. Never place keys in frontend code, browser storage, or Git.

## Build and run
```bash
npm run build
npm start
```
Set `CLIENT_ORIGIN` to your deployed frontend origin and use HTTPS. Keep the SQLite data directory on persistent storage.

## Current scope
This is a runnable single-workspace MVP, not yet a multi-user SaaS. Memory is workspace-wide and only saved through the explicit consent action. Authentication, web search, file uploads, voice, and external tools are not included yet. Add authentication before exposing it to multiple users.
