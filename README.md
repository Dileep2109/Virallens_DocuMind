# ViralLens

ViralLens is a document intelligence application for chatting with your own documents. This repository is the monorepo foundation: a Next.js workspace shell, an Express API, and a shared TypeScript package for API contracts.

The shell is in place so later features can be added without changing the workspace layout. Authentication, document upload, chat, and retrieval are not implemented.

## Technology stack

- TypeScript
- Next.js App Router and React
- Tailwind CSS
- Node.js and Express
- pnpm workspaces
- Zod for runtime validation
- ESLint

## Repository structure

```text
.
├── apps/
│   ├── api/
│   │   └── src/
│   │       ├── config/
│   │       ├── middleware/
│   │       ├── routes/
│   │       ├── utils/
│   │       ├── app.ts
│   │       └── server.ts
│   └── web/
│       ├── app/
│       ├── components/
│       ├── lib/
│       └── services/
├── packages/
│   └── shared/
│       └── src/
│           ├── schemas/
│           ├── types/
│           └── index.ts
├── docs/
├── .editorconfig
├── .env.example
├── .gitignore
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── README.md
```

`apps/api` configures Express in `app.ts` and starts it from `server.ts`. `apps/web` is the Next.js App Router application. `packages/shared` holds types and Zod schemas that both applications import.

React components use PascalCase file names. Other TypeScript modules use kebab-case. `.editorconfig` sets 2-space indentation, UTF-8, and LF line endings.

## Prerequisites

- Node.js 20.12 or newer (the API reads `.env` files with the built-in Node loader)
- pnpm 10 or newer

This repository pins pnpm 12.29.0 in the `packageManager` field. [Corepack](https://nodejs.org/api/corepack.html), which ships with Node.js, can activate that version:

```bash
corepack enable
corepack prepare pnpm@12.29.0 --activate
```

If `corepack enable` cannot write into the Node.js install directory, install pnpm for your user account instead:

```bash
npm install -g pnpm@12.29.0
```

## Installation

From the repository root:

```bash
pnpm install
```

The applications start with built-in defaults when no `.env` file exists. To override those defaults, copy the example file and edit it:

```bash
# macOS / Linux
cp .env.example .env
```

```powershell
# Windows PowerShell
Copy-Item .env.example .env
```

Do not commit `.env`.

## Development commands

```bash
pnpm dev
pnpm dev:web
pnpm dev:api
pnpm lint
pnpm typecheck
```

- `pnpm dev` builds `@virallens/shared`, then starts the web app and the API together.
- `pnpm dev:web` builds the shared package and starts only the Next.js app.
- `pnpm dev:api` builds the shared package and starts only the API.
- `pnpm lint` lints every workspace package.
- `pnpm typecheck` generates Next.js route types, then runs TypeScript in every workspace package.

| App | URL |
| --- | --- |
| Web | http://localhost:3000 |
| API | http://localhost:4000 |

## Build commands

```bash
pnpm build
```

`pnpm build` compiles `@virallens/shared`, produces the Next.js production build, and compiles the API to `apps/api/dist`.

Run the compiled API:

```bash
pnpm --filter @virallens/api start
```

Run the Next.js production server after a build:

```bash
pnpm --filter @virallens/web start
```

## Environment configuration

Copy `.env.example` to `.env` at the repository root. These are the variables the scaffold reads:

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `API_PORT` | `4000` | Port the Express server listens on |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:4000` | Absolute API origin used by the web app, with no path and no trailing slash |

The API checks `apps/api/.env` first, then the repository root `.env`. Variables already set in the process environment are left unchanged. The Next.js app reads a root `.env` from `next.config.ts`, and Next.js still loads env files inside `apps/web` when they exist.

Restart development servers after changing `NEXT_PUBLIC_API_BASE_URL`. Next.js inlines public variables when the dev server or production build starts.

Invalid values fail validation at startup. The API prints the Zod error and exits. The web app refuses to render until `NEXT_PUBLIC_API_BASE_URL` is a valid absolute URL.

## Health-check endpoint

`GET /api/health`

```bash
curl http://localhost:4000/api/health
```

```json
{
  "status": "ok",
  "service": "virallens-api",
  "timestamp": "2026-12-11T00:00:00.000Z"
}
```

`status` is `ok`, `service` is the shared API name, and `timestamp` is an ISO-8601 string. The response is validated with the shared Zod schema before it is sent.

Unknown routes respond with HTTP 404 and a JSON body. Unhandled errors go through one error-handling middleware and also return JSON. In production, HTTP 500 responses use a generic message. The process closes the server on `SIGINT` and `SIGTERM`.
