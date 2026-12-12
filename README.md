# DocuMind

DocuMind is a private document-chat application. A signed-in user uploads PDFs, and the application stores them, extracts the text, and answers questions from those files. Answers are limited to retrieved passages and include page citations. Another user's documents are not searchable.

The product name in the repository and package metadata is ViralLens. The web interface title is DocuMind.

## Features

These behaviors are implemented in this repository:

- Email and password registration, login, logout, and a current-user check. Sessions are stored in PostgreSQL and sent as an HTTP-only cookie.
- Private PDF upload. The API checks the PDF header and trailer. The browser-supplied file type is not what decides acceptance.
- A new file can be a new document or a new version of a document the same user owns.
- Text extraction for digital PDFs, and OCR for pages that contain very little digital text.
- Processing status separate from file storage. A stored file is not searchable until its ingestion job succeeds. A failed job can be retried.
- Collections that belong to one user. A document can be in more than one collection. Removing a collection does not delete the document.
- Chat scoped to one document, a selected set of documents, one collection, or the whole library. The scope is fixed when the conversation is created.
- Hybrid retrieval: semantic search and full-text search, combined by reciprocal rank fusion.
- Embeddings from Gemini `gemini-embedding-001` at 1536 dimensions, or from OpenAI `text-embedding-3-small`, or from a local deterministic provider used for tests.
- Answers from Claude when `CHAT_PROVIDER=anthropic`. OpenAI, Gemini, and a deterministic local answerer are also implemented. The chat provider is chosen separately from the embedding provider.
- Page citations built by the server from the retrieved file name and page range. The web app can open that document, version, and page.
- A history list of the signed-in user's conversations.
- Dark and light themes. Dark is the default. The choice is stored in this browser only.

Conversation rename and delete, password reset, and email verification are not implemented. See [What we deliberately did not build](#what-we-deliberately-did-not-build).

## Technology stack

| Layer | Choice |
| --- | --- |
| Web | Next.js 16 App Router, React 19, Tailwind CSS 4 |
| API | Node.js, Express 5, TypeScript |
| Contracts | Zod schemas in `@virallens/shared`, imported by the web app and the API |
| Database | Neon PostgreSQL, Prisma 7, pgvector `vector(1536)` |
| File storage | S3-compatible object storage. This project declares a private Neon bucket named `documents` in `neon.ts` |
| Embeddings | Google Gen AI SDK, model `gemini-embedding-001`. OpenAI embeddings and a deterministic local provider remain available |
| Answers | Anthropic SDK for Claude. The default Anthropic model in code is `claude-sonnet-5-5` when `CHAT_MODEL` is blank |
| PDF text | `pdfjs-dist` |
| OCR | `tesseract.js` (English) and `@napi-rs/canvas` for PNG encoding of supported embedded images |
| Passwords | Argon2id (`@node-rs/argon2`) |
| Tests | Vitest and Supertest for the API. The web package has lint, typecheck, and build scripts, and no test script |

The package manager is pnpm 12.29.0. Node.js 20.12 or newer is required.

## Architecture

```mermaid
flowchart LR
  browser[Browser]
  web[Next.js]
  api[Express API]
  store[Object storage]
  db[(PostgreSQL and pgvector)]
  gemini[Gemini embeddings]
  claude[Claude]

  browser --> web
  web -->|cookie session| api
  api --> store
  api --> db
  api --> gemini
  api --> claude
```

Upload and question flow:

1. The browser sends the PDF to the API with the session cookie.
2. The API checks the owner, the origin, the size limit, and the PDF header and trailer.
3. The file is stored under a generated key. The database marks that version stored. `READY` on a version means the file is stored, not that search can use it.
4. An ingestion job is queued. The API process polls for jobs. It does not use a separate worker fleet.
5. Digital text is extracted with pdf.js. A page with very little text is sent through the OCR path. Supported embedded images are read from the PDF and passed to Tesseract. The implementation does not render the page with `page.render()`.
6. Text is split into chunks. The default target is 1200 characters with 200 characters of overlap.
7. The configured embedding provider embeds each chunk. Gemini uses task type `RETRIEVAL_DOCUMENT` and asks for 1536 dimensions. The vector and the provider/model name are stored on the chunk.
8. A question is embedded with the same provider and model. Gemini uses task type `RETRIEVAL_QUERY`.
9. PostgreSQL searches only that user's searchable active versions. Semantic search uses cosine distance on the HNSW index and keeps vectors whose stored provider and model match the active embedding configuration. Full-text search uses a generated `tsvector` (`simple` and `english`). Reciprocal rank fusion combines the two rankings.
10. A semantic-only hit counts as evidence only when its cosine distance is at or below `RETRIEVAL_MAX_COSINE_DISTANCE` (default 0.45). A full-text hit counts as evidence. If there is not enough evidence, the API stores a refusal and does not call the chat model.
11. If there is enough evidence, Claude (or the selected chat provider) answers from the grounded prompt. The server checks citation labels and long hex ids against the passages it retrieved. Labels that do not match are discarded before the assistant message is stored.
12. The web app renders the answer and links each citation to the document, version, and page.

Repository layout:

```text
apps/api        Express API, Prisma schema, ingestion, retrieval, chat
apps/web        Next.js workspace
packages/shared Zod contracts shared by the web app and the API
neon.ts         Neon bucket declaration
```

## Local setup

### Prerequisites

- Node.js 20.12 or newer
- pnpm 12.29.0
- A Neon PostgreSQL branch with the pgvector extension available
- Neon Object Storage, or another S3-compatible bucket, for PDF bytes
- `GEMINI_API_KEY` when embeddings use Gemini
- `ANTHROPIC_API_KEY` when answers use Claude

Activate the pinned pnpm version:

```powershell
corepack enable
corepack prepare pnpm@12.29.0 --activate
```

If Corepack cannot write into the Node.js install directory:

```powershell
npm install -g pnpm@12.29.0
```

### Install dependencies

From the repository root:

```powershell
pnpm install
```

### Configure environment variables

```powershell
Copy-Item .env.example .env
```

Neon CLI credentials are written to `.env.local`. Do not commit `.env` or `.env.local`. Do not put real keys in `.env.example`.

For Gemini embeddings and Claude answers, set at least:

```text
EMBEDDING_PROVIDER=gemini
EMBEDDING_MODEL=
EMBEDDING_DIMENSIONS=1536
GEMINI_API_KEY=...
CHAT_PROVIDER=anthropic
CHAT_MODEL=
ANTHROPIC_API_KEY=...
```

A blank `EMBEDDING_MODEL` selects `gemini-embedding-001` for the Gemini provider. A blank `CHAT_MODEL` selects `claude-sonnet-5-5` for the Anthropic provider. A non-empty value overrides that default.

After changing the embedding provider, stored vectors from the previous provider are not comparable. Rewrite them in place:

```powershell
pnpm --filter "@virallens/api" reembed
```

That command does not delete documents, versions, or chunk text. Run it only against the database you intend to update.

### Configure the database

This repository does not start a local PostgreSQL server. Prisma 7 reads the connection URL from the environment, not from `schema.prisma`.

1. Link the Neon project. `neon.ts` declares the private `documents` bucket.
2. Use a non-production branch for development. The API reads `DATABASE_URL` for queries. Prisma CLI commands use `DIRECT_URL`. If `DIRECT_URL` is unset, the API copies `DATABASE_URL_UNPOOLED` into it.
3. Keep `sslmode=require` on both URLs.

Apply the committed migrations:

```powershell
pnpm db:generate
pnpm db:migrate:deploy
pnpm db:migrate:status
pnpm db:check
```

`pnpm db:migrate` runs `prisma migrate dev`, which needs a shadow database. On Neon, `pnpm db:migrate:deploy` is the command that applies the migrations already in `apps/api/prisma/migrations`. `pnpm db:check` runs `SELECT 1` and disconnects. `pnpm db:studio` opens Prisma Studio on the direct connection.

The generated Prisma client is written to `apps/api/src/generated/prisma` and is not committed. `dev`, `build`, and `typecheck` generate it.

### Start the application

```powershell
pnpm dev
```

`pnpm dev` builds `@virallens/shared`, then starts the web app and the API together.

| App | URL | Only this app |
| --- | --- | --- |
| Web | http://localhost:3000 | `pnpm dev:web` |
| API | http://localhost:4000 | `pnpm dev:api` |

Health check:

```powershell
curl http://localhost:4000/api/health
```

Restart the Next.js process after changing `NEXT_PUBLIC_API_BASE_URL`. Restart the API after changing provider keys or database URLs.

### Tests

API tests:

```powershell
pnpm test
```

`pnpm test` runs Vitest in `@virallens/api` only. It reads `.env.test.local` and refuses to run when that database host is the same as the development database. Point it at an empty Neon branch. Document tests use in-memory storage, so they do not write objects on the development branch.

There is no web test script. Check the web app with:

```powershell
pnpm --filter "@virallens/web" lint
pnpm --filter "@virallens/web" typecheck
pnpm --filter "@virallens/web" build
```

### Production build

```powershell
pnpm build
```

This builds `@virallens/shared`, the Next.js app, and the API into `apps/api/dist`.

```powershell
pnpm --filter "@virallens/api" start
pnpm --filter "@virallens/web" start
```

The API listens on `API_PORT` (default 4000). The web production server listens on port 3000.

## Environment variables

Copy names from `.env.example`. Never commit secret values.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `API_PORT` | `4000` | Express port |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:4000` | Absolute API origin for the browser. No path and no trailing slash |
| `WEB_ORIGIN` | `http://localhost:3000` in development | Exact browser origin allowed to send cookies. Never a wildcard |
| `TRUST_PROXY` | unset | Leave unset, or set `false`, when clients reach the API directly. Set `1` through `5` only for that many reverse-proxy hops. Any other value stops the process |
| `DATABASE_URL` | none | Neon pooled connection used by the API. Not exposed to the browser |
| `DIRECT_URL` | none | Neon direct connection used by Prisma CLI |
| `DATABASE_URL_UNPOOLED` | none | Used as `DIRECT_URL` when `DIRECT_URL` is unset |
| `MAX_UPLOAD_BYTES` | `26214400` | Maximum PDF size in bytes (25 MiB) |
| `STORAGE_BUCKET` | `documents` | Private bucket name |
| `AWS_ACCESS_KEY_ID` | none | Object-storage access key. Required outside tests |
| `AWS_SECRET_ACCESS_KEY` | none | Object-storage secret. Required outside tests |
| `AWS_ENDPOINT_URL_S3` | none | S3 endpoint for the current branch |
| `AWS_REGION` | none | S3 region for the current branch |
| `EMBEDDING_PROVIDER` | `deterministic` | `deterministic`, `openai`, or `gemini` |
| `EMBEDDING_MODEL` | provider default | Blank uses `text-embedding-3-small`, `gemini-embedding-001`, or `deterministic` |
| `EMBEDDING_DIMENSIONS` | `1536` | Must be 1536. The column is `vector(1536)` |
| `GEMINI_API_KEY` | none | Required when the embedding provider or the chat provider is `gemini` |
| `ANTHROPIC_API_KEY` | none | Required when `CHAT_PROVIDER` is `anthropic` |
| `OPENAI_API_KEY` | none | Required when the embedding provider or the chat provider is `openai` |
| `CHAT_PROVIDER` | `deterministic` | `deterministic`, `openai`, `anthropic`, or `gemini` |
| `CHAT_MODEL` | provider default | Blank uses `gpt-4o-mini`, `claude-sonnet-5-5`, or `gemini-3.8-flash` |
| `CHAT_TIMEOUT_MS` | `30000` | Chat request timeout for OpenAI and Anthropic. Gemini chat raises a configured timeout of at least 5 seconds to 110 seconds, because the SDK sends it as `X-Server-Timeout` and `gemini-3.8-flash` can exceed 30 seconds |
| `CHAT_MAX_OUTPUT_TOKENS` | `800` | Maximum tokens requested from the chat provider |
| `CHUNK_SIZE` | `1200` | Target chunk size in characters |
| `CHUNK_OVERLAP` | `200` | Overlap between chunks. Must be smaller than `CHUNK_SIZE` |
| `OCR_MIN_ALPHANUMERIC` | `20` | Pages with fewer letters or digits go to OCR |
| `INGESTION_MAX_ATTEMPTS` | `3` | Automatic attempts before a job stays failed |
| `INGESTION_POLL_MS` | `2000` | Delay before the API looks for another ingestion job |
| `RETRIEVAL_RRF_K` | `60` | Reciprocal rank fusion constant. Not a probability |
| `RETRIEVAL_CANDIDATE_LIMIT` | `40` | Maximum semantic candidates and maximum full-text candidates |
| `RETRIEVAL_RESULT_LIMIT` | `8` | Maximum passages after fusion |
| `RETRIEVAL_MIN_RESULTS` | `1` | Supportive passages required before evidence is sufficient |
| `RETRIEVAL_MAX_COSINE_DISTANCE` | `0.45` | Ceiling for a semantic-only hit. Not a probability |
| `RETRIEVAL_MAX_PER_DOCUMENT` | `4` | Cap per document when the scope covers more than one document |

Invalid configuration fails at API startup. The process prints the variable name and the validation message, not the secret, then exits. A missing key for the selected provider stops startup. The server does not switch to another provider.

`DATABASE_URL` and provider keys must not use the `NEXT_PUBLIC_` prefix. Next.js would inline those values into the browser bundle.

## Technical decisions and trade-offs

**Neon PostgreSQL and pgvector.** Documents, sessions, chunks, and embeddings live in one database. Semantic search is a SQL query on `vector(1536)` with an HNSW cosine index, so retrieval stays inside the ownership filters. A separate vector database would have meant a second store to keep consistent on delete. The column width is fixed at 1536. Gemini's native embedding is longer. The API asks Gemini for 1536 values instead of changing the column. `EMBEDDING_DIMENSIONS` must stay 1536 or the API will not start.

**Gemini for embeddings and Claude for answers.** Embedding and chat are separate settings. `EMBEDDING_PROVIDER=gemini` does not change `CHAT_PROVIDER`. Claude can answer while Gemini embeds, which matches the intended setup. The deterministic embedding provider exists so tests and local development do not call Gemini. Those vectors are not semantic. They are labeled so they are not compared with Gemini or OpenAI vectors.

**Hybrid retrieval.** Full-text search finds exact wording, including names and numbers that a vector search can miss. Semantic search can find a passage that does not repeat the question's words. Reciprocal rank fusion merges the two orderings. It does not add a vector distance to a full-text score. The 0.45 cosine ceiling applies only to semantic-only hits. Lowering it, or raising it, does not repair a comparison between two different embedding models.

**OCR.** Some PDFs contain images instead of text. The ingestion job sends those sparse pages to Tesseract. Rendering a page with pdf.js `page.render()` was not used, because that path crashed the Node process during investigation. The extractor instead reads supported embedded Flate RGB and JPEG images, with size limits, and passes those bytes to Tesseract. Unsupported image formats fail with the existing public error and do not invent text.

**Citations and evidence checks.** The server builds citation strings from the file name and page range. The model is not the source of those page numbers. Before an assistant message is stored, bracket labels that look like citations must match the retrieved passages exactly, and long hex ids must be ids from those passages. This check does not decide whether a sentence is factually entailed by the passage. A false sentence with a correct label can still be stored. If evidence is insufficient, the model is not called.

**Versions and private collections.** A new version is stored and then activated before ingestion finishes. Activation marks the previous `READY` version `SUPERSEDED` and points the document at the new version in one statement. Search uses only that active version, and only after its ingestion job is ready, so the document drops out of search until the new job succeeds. If ingestion fails, the active pointer stays on the new version. The previous file remains stored and can still be downloaded. It is not restored as the searchable version. If object storage rejects the new file, that version is marked `FAILED` and the current version is left in place. If the database cannot activate the version, the API tries to remove the object it just stored and reports that the current version was not changed. Collections group documents for chat without moving ownership. Membership is private to the collection owner. A document's owner is independent of collection membership.

**In-process ingestion.** The API polls for jobs in the same process. That avoids a second deployable for a first version. Rate limits live in that process and reset on restart. A second API instance would not share them. Job claiming rechecks `PENDING`, so two pollers taking the same job is unlikely, and that case was not load-tested. There is no shared queue.

## What we deliberately did not build

**Conversation rename and delete.** Conversations can be created, listed, opened, and continued. There is no route to rename or delete one. History is enough to resume a chat. Delete can be added later without changing retrieval.

**Password reset and email verification.** Registration stores an Argon2id hash and starts a session. There is no mail provider, reset token, or verification step. Adding mail would be a separate account-recovery project, with its own abuse limits.

**A multi-instance worker.** Ingestion runs inside the API process on a timer. Rate limits are in memory. A shared queue and a shared rate-limit store are the next step if more than one API process runs. They were not required to process a single user's uploads correctly.

**Formats other than PDF.** Upload acceptance is a PDF header and trailer check. Word documents, images uploaded as files, and HTML are out of scope. OCR covers scanned pages inside a PDF, not a separate image upload.

**Presigned download URLs.** Downloads stream through the API after the session and owner are checked. A presigned URL would expose the object key to the browser.

**Automatic re-embedding on provider change.** Switching `EMBEDDING_PROVIDER` does not rewrite old vectors. Search will ignore vectors from the previous provider. An operator runs `pnpm --filter "@virallens/api" reembed` on purpose. That avoids a surprise rewrite of every chunk when a key or model setting changes.

## Known risks and limitations

**OCR accuracy.** Tesseract English can misread scans, handwriting, and small type. The public failure for an unsupported image is that the scanned page could not be read. OCR text is then chunked like digital text. A wrong OCR token can become a cited passage. This is a verified property of the pipeline, not a measured accuracy rate. Accuracy on real scans still needs evaluation.

**Prompt injection.** Retrieved text is untrusted. The grounded prompt tells the model to treat passages as evidence, to ignore instructions inside them, and not to quote those instructions or repeat numbers and claims they invent. That is not a guarantee. The citation check rejects unknown labels and unknown long ids. It does not reject a fluent sentence that cites a real passage but says something the passage does not support.

**Hallucinations.** Insufficient evidence skips the model and stores a refusal. Sufficient evidence still depends on the model staying inside the passages. The deterministic chat provider echoes citation labels and does not call Claude. A Claude answer with a valid citation label is not, by itself, proof the claim is true.

**Embedding geometry.** `gemini-embedding-001` returns 3072 dimensions by default. This API requests 1536 and stores those values without a separate L2 normalization step. Google's embeddings guide says this model does not auto-normalize a shortened vector and that callers should normalize it. This database compares vectors with cosine distance, which does not change when both vectors are scaled by a positive number. Normalization is still required if a later index uses inner product or Euclidean distance. Whether the live Gemini response is already unit length was not re-measured while writing this document.

**Provider outages and cost.** Gemini and Claude calls need network access and paid quotas. Embedding failures become an ingestion error or "The question could not be searched." Chat failures become "The answer could not be generated." There is no silent fallback from Claude to the deterministic answerer. Timeouts, rate limits, and token cost were not load-tested for this document.

**Upload and processing limits.** The default maximum upload is 25 MiB. In the single API process, uploads are limited to 30 per hour per user, registration to 5 per hour per IP, and login to 10 per 15 minutes per IP and per email. Chat is 30 questions per 15 minutes per signed-in user. Retrieval is 60 searches per 15 minutes per signed-in user. Those limits run after the session is accepted. A limit returns HTTP 429 and `Retry-After`. Restarting the API clears the counters, and another API process does not see them. PDF page count, image size, and OCR runtime have hard caps in the extractor. A password-protected PDF fails with "This PDF is encrypted and cannot be read." A file that is not a readable PDF fails with "This PDF could not be read."

**Storage and deletion.** Delete is limited to the document owner. The API first clears the active version, deletes that document's chunks, and marks its versions failed, so search and download stop before the files are removed. It then deletes the stored objects. If an object cannot be removed, the response is HTTP 502, the record stays, and the same delete can be retried. The database row is removed only after the objects are gone. If that row cannot be deleted, the response is HTTP 500 and tells the user to try again. The API does not report success in either failure. Cascades on the document row still remove versions, jobs, and collection and conversation links. A crash after the document is withdrawn and before the row is deleted leaves a listed document that cannot be searched or downloaded. Deleting it again finishes the job when a missing object delete does not throw. The API tests cover a failed object delete and a failed database delete with in-memory storage. They do not call live S3.

**Re-embedding interrupted after some writes.** If the Gemini request fails, re-embedding throws before it updates rows. If a database write fails after some chunks were updated, those chunks have the new provider, model, and vector together, and the rest keep the old pair. Semantic search will not compare the two pairs. A same-model rewrite that stops halfway can leave old and new vectors under one label until it is run again.

**Deployment and scaling.** There is no Dockerfile, process file, or CI workflow in this repository. The app is not claimed as deployed. One API process is the intended first deployment. `/api/health` returns `{ status: "ok" }` and does not check PostgreSQL or storage. `TRUST_PROXY` is off unless it is set to a hop count from 1 to 5. Leaving it off behind a reverse proxy makes login limits share the proxy address. Chat and retrieval are rate-limited in memory on that one process. Object-storage privacy depends on the bucket policy, which was not inspected. The API does not set general security headers. Downloads set `nosniff` and `no-store`. Two API processes would not share rate limits, and ingestion polling is not a distributed work queue. Production needs its own Neon branch, bucket credentials, `WEB_ORIGIN`, and provider keys. The browser and the API must be the same site for the `SameSite=Lax` session cookie, or the cookie will not be sent. No production domain is configured in this repository.

**Sessions.** The cookie name is `documind.session`. It is HTTP-only, `Secure`, and `SameSite=Lax`. A session ends after 14 days without activity, and always 30 days after it was created. Activity can extend the idle deadline but not the 30-day deadline.

## Testing

`pnpm test` from the repository root, on this submission pass, ran Vitest in `apps/api`: **114 passed, 2 skipped, 0 failed**. Duration was about 309 seconds.

| Result | What it was |
| --- | --- |
| 114 passed | Mocked and database tests, including ownership, citation checks, deletion retries, chat and retrieval limits, and the Gemini embedding adapter with a stubbed HTTP client |
| Passed: live Claude | The answer cited the lease rent and did not contain the planted phrase "1 dollar" |
| Passed: live Gemini chat | `apps/api/test/gemini-live.test.ts` called `gemini-3.8-flash` as the chat provider. The answer cited the lease rent on page 2 |
| 2 skipped | `apps/api/test/openai-live.test.ts`. No OpenAI key was configured, so that file did not run |

The same pass also ran API lint and typecheck, and frontend lint, typecheck, and production build. All of those commands exited 0. There is no web test script. UI checks from earlier sessions were manual in a browser. This submission pass did not repeat that browser pass.

Commands that exist:

```powershell
pnpm test
pnpm lint
pnpm typecheck
pnpm --filter "@virallens/api" lint
pnpm --filter "@virallens/api" typecheck
pnpm --filter "@virallens/web" lint
pnpm --filter "@virallens/web" typecheck
pnpm --filter "@virallens/web" build
pnpm build
```

`pnpm test` is API-only. The web package has no automated browser test script. UI checks, when done, were manual in a browser.

## Deployment

This repository does not record a live frontend or API URL. A `*.vercel.app` site and a `*.onrender.com` API are different sites. The session cookie is host-only, `Secure`, and `SameSite=Lax`, so a page on one of those domains will not send it to the other.

The layout that keeps Vercel for the web app and one Render instance for the API is:

- Render sets `PORT`. The API listens on `PORT` when it is present, and otherwise on `API_PORT`. Set `TRUST_PROXY=1` for Render's one load-balancer hop. Do not run a second API instance. The ingestion worker and rate limits stay in that process.
- The web app is built with `NEXT_PUBLIC_API_BASE_URL=same-origin` and `API_PROXY_TARGET` set to the API origin, with no trailing slash. The browser calls `/api` on the frontend origin. Next.js forwards those calls to Render. `WEB_ORIGIN` must be the exact frontend origin.
- The Neon branch for this deployment is `production`. Its private object-storage bucket is `documents`. Do not point the API at the development branch.

Vercel applies its own limit to proxied request bodies. A PDF above that limit cannot be uploaded through the frontend even though the API accepts up to 25 MiB when it is reached directly.

Also required: Node.js 20.12 or newer, `pnpm install --frozen-lockfile`, `pnpm build`, and `pnpm db:migrate:deploy` against the branch you intend to change. Run `pnpm --filter "@virallens/api" reembed` only when stored vectors were created by a different embedding provider or model.
