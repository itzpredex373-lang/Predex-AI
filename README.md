# Predex AI

Predex AI is a web-based conversational assistant powered by external model providers and directed by its own **Predex Core Brain**.

## Included
- Responsive React chat UI, conversation history, streaming, copy, dark/light theme.
- Multi-provider switchboard for Gemini, Groq, OpenRouter, and an optional custom OpenAI-compatible provider.
- Automatic fallback only before a provider emits answer text.
- Server-side API credentials; keys are never sent to the browser.
- Predex Core Brain identity, truthfulness, Bengali/English/Banglish, and explicit-consent memory rules.
- SQLite persistence for chats, messages, memories, and upload metadata.
- Photo and file attachments: JPEG, PNG, WebP, PDF, DOCX, TXT, Markdown, CSV, JSON, JavaScript/TypeScript, HTML, CSS, Python, XML, and YAML.
- Images are passed as image inputs to compatible vision models. PDF and DOCX text is extracted server-side; text/code files are read as UTF-8.
- Uploads are stored outside SQLite in the configured uploads folder. The database stores metadata and extracted text only.
- Upload validation, per-file size limits, five-file limit, 20 MB combined chat limit, rate limiting, Helmet, and CORS.

## Requirements and setup
Node.js 20+.

~~~bash
npm install
cp .env.example .env
npm run dev
~~~

Open http://localhost:5173. Add at least one provider API key to the root `.env` file. The default order is `gemini,groq,openrouter`; providers without keys are skipped. The default Gemini model is `gemini-3.5-flash-lite`. Official key pages: https://aistudio.google.com/apikey , https://console.groq.com/keys , https://openrouter.ai/keys .

## Attachments
Click the paperclip beside the message box. Up to five files can be attached, each up to 15 MB; combined files per chat message must be 20 MB or less. Scanned PDFs may not contain extractable text; OCR is not included. Image understanding depends on the selected model/provider supporting vision. Text extraction is capped per file to protect memory and provider context limits.

The server writes original uploads to `UPLOAD_DIR` (default `./data/uploads`) and records their metadata in SQLite. Back up both the SQLite database and uploads directory together. Do not commit either directory.

## Build and verify
~~~bash
npm run build
npm test
npm start
~~~

Set `CLIENT_ORIGIN` to the deployed frontend origin and use HTTPS. Keep SQLite and uploads on persistent storage.

## Important deployment limitation
This remains a single-workspace MVP, not a production multi-user SaaS. Conversation, memory, and upload endpoints are not user-authenticated and do not isolate data by account. Do not expose it publicly until authentication, per-user authorization, upload ownership, and deployment-specific security review are implemented. Provider vision support and quotas vary by model and provider.

## Netlify frontend deployment

This repository includes a `netlify.toml` for deploying the React frontend from the repository root. Netlify builds the `client` workspace and publishes `client/dist`.

1. Import this GitHub repository into Netlify.
2. Keep the build settings from `netlify.toml` (build command: `npm install && npm run build --workspace client`; publish directory: `client/dist`).
3. In Netlify site environment variables, set `VITE_API_BASE_URL` to the public HTTPS origin of the separately hosted Express backend, without a trailing slash (for example, `https://your-api.example.com`).
4. On the backend host, set `CLIENT_ORIGIN` to the exact Netlify site origin (for example, `https://your-site.netlify.app`). Keep provider API keys, SQLite, and uploads on the backend host; never put secrets in `VITE_*` variables.
5. Use persistent disk storage for the backend's SQLite database and `UPLOAD_DIR`. Netlify hosts only the frontend and does not persist the Express server's local files.

After changing `VITE_API_BASE_URL`, trigger a new Netlify deploy because Vite embeds this public setting at build time.
