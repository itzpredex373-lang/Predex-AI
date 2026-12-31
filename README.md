# Predex AI

Predex AI is a private, multi-account AI chat workspace with its own Predex Core Brain behavior layer.

## Features

- Username and password account registration with password confirmation.
- Username/password sign-in. No email address, email verification, or password-reset email is required.
- Each account has isolated conversations, saved memories, uploads, and chat history.
- Export all of your conversations and message history as a JSON file from **My account → Export my chats**.
- Responsive chat interface with dark/light appearance, animated interactions, searchable settings, and conversation history.
- Streaming AI responses, message copy, and file/photo attachments (JPEG, PNG, WebP, PDF, DOCX, TXT, Markdown, CSV, JSON, JavaScript/TypeScript, HTML, CSS, Python, XML, and YAML).
- Passwords are stored as salted scrypt hashes. Sessions use signed secure HTTP-only cookies.
- Account-owned data is checked on conversation, memory, upload, and export endpoints.

## Requirements

- Node.js 20+
- npm

## Local development

~~~bash
npm install
cp .env.example .env
npm run dev
~~~

Open the local Vite address shown in the terminal. The Express API runs separately using the server workspace scripts. Configure the server-side AI runtime through environment variables documented in `.env.example`; never place private credentials in frontend variables or commit them.

## Build and verify

~~~bash
npm run build
npm test
npm start
~~~

## Accounts and privacy

Choose a unique username (3–24 letters, numbers, or underscores) and a password of at least 10 characters. Confirm the password during registration. Sign in with the same username and password on later visits.

There is no email collection, email verification, or email-based password recovery. If a password is lost, the current app does not provide an automated recovery flow. Keep it safe.

A signed-in user can export their own conversation history as JSON from **My account → Export my chats**. The export includes conversation titles, timestamps, message text, and attachment metadata. It does not bundle the original uploaded file binaries.

## Attachments

Up to five files can be attached to a message, each up to 15 MB; combined files per message must be 20 MB or less. Scanned PDFs may not contain extractable text because OCR is not included. Image understanding depends on the configured model supporting vision.

Original uploads are stored in the configured uploads folder. The database stores file metadata and extracted text. Back up the database and uploads folder together, and use persistent storage in deployment.

## Deployment notes

Deploy the frontend and Express API separately. Set the frontend API base URL to the backend HTTPS origin, and configure the backend CORS allowlist for the exact frontend origins. Keep database files, uploads, and all private credentials on the backend host. Use persistent storage for SQLite and uploads; ephemeral hosting filesystems can lose data after restarts or redeploys.

This is an evolving project. Run the build and tests before deploying changes.

## Administrator controls

A separately bootstrapped administrator account can open the Admin panel. Configure these values only in the backend host's private environment settings:

- `ADMIN_USERNAME`: administrator username.
- `ADMIN_PASSWORD_HASH`: salted scrypt password hash for the administrator bootstrap credential (never store the plain password here).

The Admin panel can review account metadata, suspend or delete ordinary accounts, and manage account ranks. API key management is intentionally not available in the Admin panel. AI credentials are configured only through the backend host's private environment variables. Administrators cannot read user conversations, messages, memories, uploaded files, or AI credentials. Admin routes require a valid session and the administrator role.

The configured administrator bootstrap hash is applied at server startup. Keep administrator environment values private and back them up securely.

### Account ranks

Every account has one of three ranks: `user`, `vip`, or `admin`. New signups start as `user`. Administrators can change a member's rank from Admin panel → User management. VIP is a recognition/access rank; it does not grant administrative API access. Only `admin` can access administrator routes. The system prevents removing or suspending the last active administrator, and an administrator cannot demote their own account from the panel.

### Browser sessions and provider configuration

Login sessions use an HttpOnly, Secure, SameSite=None, Partitioned cookie signed with `SESSION_SECRET`, with a 30-day expiry. The signing secret must be configured in the backend environment and must remain stable across deploys. Account records must live in durable database storage; a signed cookie cannot restore an account that has been lost from an ephemeral database.

AI providers and API keys are configured only in the backend host's private environment variables (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or the custom `AI_API_KEY`). The browser and Admin panel never receive plaintext credentials. The application tries configured providers in `AI_PROVIDER_ORDER` sequence when a provider fails before response streaming begins. Once output has started, the server does not switch providers mid-response.
