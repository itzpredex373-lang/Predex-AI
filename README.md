# Predex AI

**Predex AI** is a web-first AI assistant by Predex, designed around a hybrid brain: an external AI model API for language generation, directed by a custom Predex Core Brain for product rules, memory, routing, tool permissions, and a consistent assistant identity.

## Key idea

The API is the engine; **Predex Core Brain is the product logic**. This keeps Predex AI's behavior unique and lets us switch model providers without rebuilding the app.

## Planned stack

- React + TypeScript frontend
- Node.js backend
- Provider-neutral, OpenAI-compatible API adapter
- SQLite for the first persistence layer
- Server-side secrets and configurable model provider

## Development status

Project foundation and architecture are being defined. See [Core Brain Specification](docs/CORE_BRAIN_SPEC.md) for principles, architecture, security rules, and milestones.

## Local configuration

The backend will use environment variables (never commit real values):

- `AI_BASE_URL`
- `AI_API_KEY`
- `AI_MODEL`

See the setup guide that will be added with the first runnable application milestone.
