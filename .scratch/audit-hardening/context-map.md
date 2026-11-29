# Context Map: audit-hardening

Written for ZejFlow builders (Claude CLI in Orca). Read this plus `AGENTS.md`, `spec.md` and your ticket; don't re-explore. Line numbers are at commit `ef9b293`.

## Run & verify
- Install / dev: `corepack pnpm install`, `corepack pnpm db:start` (Docker), `corepack pnpm dev`
- After adding SQL: `corepack pnpm db:migrate:local`
- Fast checks: `corepack pnpm typecheck`, `corepack pnpm lint`, `corepack pnpm vitest run <file>`
- Unit suite: `corepack pnpm test:unit` (~65 s, no DB). Integration: `corepack pnpm test` (needs local Supabase).
- PowerShell: quote route-group paths, e.g. `"src/app/(app)/catalog/catalog-client.tsx"`.

## Jobs & credits (01–06)
| What | Where |
| --- | --- |
| Credit gate (balance > 0) | `src/services/copywriting-service.ts:140` `ensurePositiveCreditBalance` |
| Enqueue (runs Cloud in-request) | `copywriting-service.ts:147` `enqueueCopywritingJob` |
| List / get / claim | `:219` `listJobs`, `:242` `getJobById`, `:255` `claimNextJob` (optimistic lock on `status='queued'`) |
| Progress / complete / fail / cancel | `:363` `updateJobProgress`, `:388` `completeJob` (validation ~`:465`, version calc ~`:485`, final update ~`:520`), `:546` `failJob`, `:570` `cancelJob` |
| Cloud copy | `:589` `executeDirectApiJob` (settles credits before `completeJob`), `:679` `callGeminiVision` (key in URL) |
| Scene-prompt complete route | `src/app/api/workspaces/[workspaceId]/jobs/[jobId]/complete/route.ts` (reference id resolution lines ~50–110) |
| Cloud scene planning (unmetered) | `src/services/scene-prompt-service.ts:920` `planScenePromptsViaCloudApi` (Gemini URL key ~`:1015`, job insert ~`:1069`) |
| Scene generation + settle | `src/services/scene-generation-service.ts:75` `generateScenesForProduct` (gate ~`:146`, settle ~`:175`, upload loop ~`:193`) |
| Wallet helpers | `src/services/credit-wallet-service.ts:74` `getWallet`, `:130` `settleUsageCredits` |
| Pricing | `src/lib/ai-usage-pricing.ts` (`calculateTokenUsdCost`, `usdToCredits`), `src/services/image-provider-adapter.ts` `PROVIDER_UNIT_COSTS` |
| Typed errors | `src/services/errors.ts` (`NotFoundError`, `InsufficientCreditsError`, `TrialQuotaExceededError`) |
| Auth context | `src/lib/api-auth.ts:19` `getApiAuthContext` (Bearer path uses `shopProfiles[0]`) |
| Credit SQL | `supabase/migrations/20261125000001_usage_based_credits_and_admin_grants.sql` (`settle_usage_credits`, `admin_adjust_credits`) |
| Jobs table | `supabase/migrations/20261110000001_core_schema.sql:135`; drafts `:155` (`unique(product_id, version)`) |
| Worker loop | `src/cli/worker.ts` (claim/progress/complete over HTTP); standalone copy in `src/lib/standalone-worker-script.ts` |
| Job UI | `src/components/studio/copywriter-pane.tsx`, `src/components/studio/batch-queue-modal.tsx` |
| Copied error blocks | every `src/app/api/**/route.ts` catch (`msg.includes("token")`); one local `errorStatus()` in `products/[productId]/scene-prompts/route.ts:10` |

## Uploads & access (07–11)
| What | Where |
| --- | --- |
| Harvest raw upload | `src/app/(app)/harvest/harvest-client.tsx:145` → `api/workspaces/[workspaceId]/products/upload/route.ts` → `ingest-service.ts` (~`:440` manual ingest, key `:503`) |
| Scene drop-back | `src/components/studio/scene-studio-pane.tsx:449` → `products/[productId]/scenes/batch-upload/route.ts` → `scene-prompt-service.ts:356` |
| Cleaner | `src/app/(app)/scrubber/page.tsx:56` → `src/app/api/scrubber/route.ts` → `src/services/image-metadata-scrubber.ts` (`sharp()` at `:36`, `:282`, `:294`, `:353`) |
| Storage route | `src/app/api/storage/[...key]/route.ts`; key builders in `storage-service.ts:129`, `:291`; keys are `workspaces/<ws>/products/<id>/(raw|scenes)/…` |
| Image fetch | `src/lib/image-fetch.ts:14` `fetchImageBuffer` |
| Extension session | `src/app/api/extension/session/route.ts`, `src/middleware.ts` (matcher excludes `/api/`) |
| Extension bridge | `extension/manifest.json`, `extension/studio-bridge.js`, `extension/background.js:426` (`STUDIO_AUTH_SYNC`) |
| Existing tests | `tests/unit/storage-route.test.ts`, `tests/unit/image-fetch.test.ts`, `tests/integration/scrubber-api.test.ts`, `tests/unit/studio-bridge-contract.test.ts` |

## UI (12–14)
| What | Where |
| --- | --- |
| Tailwind preset | `tailwind.preset.cjs` (boxShadow lacks `hard-xs`); tokens `src/app/tokens.css` (= `design-handoff/tokens/tokens.css`) |
| `backdrop-blur-xs` | `src/app/(app)/sheets/sheets-client.tsx:916`, `src/components/studio/scene-studio-pane.tsx:1445` |
| Hard-coded status hex | `copywriter-pane.tsx:686–742`, `sheets-client.tsx` (22), `batch-queue-modal.tsx` (8), `copywriter-flow-modal.tsx` (5) |
| White on accent | `catalog-client.tsx:859`, `batch-queue-modal.tsx:271`, `:352` |
| `outline-none` w/o focus | `admin-dashboard-client.tsx:260`, `scrubber/page.tsx:208`, `sheets-client.tsx:425`, `copywriter-pane.tsx:830, 843, 879, 890, 931, 943, 1006, 1020, 1110`, `scene-studio-pane.tsx:982` |
| Remote images | `<img>` in catalog, `listing-rail.tsx`, `scraped-details-modal.tsx:34`, `scene-studio-pane.tsx:506`, `studio-view.tsx:51` |
| Design refs | `design-handoff/` lives untracked in the main checkout only (`screens/*.png`, `tokens/`) |

## Correctness & platform (15–21)
| What | Where |
| --- | --- |
| Draft PATCH | `products/[productId]/drafts/[draftId]/route.ts` |
| Validation | `validateCopywritingDraft` in `src/lib/domain/contracts.ts` (used by `completeJob`) |
| Scenes route | `products/[productId]/scenes/route.ts` (`count`, `provider`, `creditsDeducted`) |
| Workspace context | `src/services/workspace-service.ts` `getActiveContext` |
| Auto-Build | `src/lib/cloud-auto-build.ts` |
| Analyze theme | `shop-profiles/[shopId]/analyze-theme/route.ts:117` |
| CI | `.github/workflows/ci.yml` |
| Next config | `next.config.mjs` (`experimental.outputFileTracingIncludes`) |

## Local worker (22–23)
| What | Where |
| --- | --- |
| Provider argv (agy skip-permissions) | `src/cli/worker.ts:100` `buildProviderInvocation`; copy in `src/lib/standalone-worker-script.ts:83` |
| One-line instruction + retry text | `worker.ts:512` (scene), `:574` (copy), retry builder `:579` |
| Windows shell + quoting | `worker.ts:328` `shellQuote`, `:332` `defaultExecutor` (`shell: true`, `child.kill()` at `:348`) |
| Prompt builders (supplier text) | `src/lib/copywriting/prompts.ts` `buildCopywritingPrompt`; `scene-prompt-service.ts` `buildScenePromptPackInstruction` |
| Tests | `tests/cli-worker.test.ts`, `tests/unit/cli-jobs.test.ts` |

## Shared rules
- New SQL functions: add to `tests/unit/sql-security-guardrails.test.ts`; `security definer set search_path = public`; revoke from `public, anon`.
- Migrations one ticket at a time (02 → 03 → 05 → 16 → 18).
- Use `GLOSSARY.md` terms (Operator, Workspace, Shop Profile, Credit Wallet, Listing Draft, Source Product).
- Commits: no agent attribution lines (global rule).
