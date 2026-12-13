# Studio copywriter queue

In a product's Studio page the seller asks the vision copywriter for SEO copy. In the default `cli_queue` mode this queues a $0 job for the seller's local CLI worker and shows a queued banner until a worker completes it.

## Sub-features

- `copy-queue` queues a `copywriting.create` job from `Regenerate vision copy`.
- `copy-queued-banner` shows `Queued for local CLI ($0)` and a worker-setup link.
- `copy-complete` (not driven) has a worker finish the job, after which a draft appears in the pane.

## How to get to it (user POV)

- Catalog row `Studio` button, Harvest's `Open in Studio →`, or sidebar `Studio` → `/studio/<productId>`.
- The `Vision copywriter` region (`[aria-label="Vision copywriter"]`) holds a `Regenerate vision copy` button.

## Driving it with drive.mjs

Preconditions:

- The verify operator has a live product with no active copy job (Regenerate is disabled while one is processing). Drive `harvest-photo-drop` first for a fresh product.
- The workspace `copywriting_mode` is `cli_queue` (the default for a new workspace).

- **Open.** `page.goto("/studio/<id>")`. `[aria-label="Vision copywriter"]` is visible and shows `No drafts yet` for a fresh product.
- **Queue.** Click button `Regenerate vision copy`. The text `Queued for local CLI ($0)` appears.
- **Side effect.** A new `jobs` row for the product has `kind` `copywriting.create`, `status` `queued` and `executor` `worker`.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs studio-copywriter-queue`.

## Gotchas

- Completion is not driven. The worker (`pnpm jobs:worker`, which runs `agy -p` with a `claude -p` fallback) reads `.env.local` and so points at remote Supabase, and would never see these local jobs. To prove `copy-complete`, run the worker against this server with a workspace worker token (`--api-url http://127.0.0.1:3099 --token els_wk_...`, token from Settings). It spends the user's agy/claude subscription and takes minutes, so do it only when the change touches the copy pipeline.
- Queued jobs from earlier runs stay `queued` forever in the verify workspace. The journey only counts jobs created after it started, but a fresh product (drive `harvest-photo-drop` first) keeps the screenshots unambiguous.
- `direct_api` (Cloud) mode needs credits (see `admin-credit-grant`) and a `GEMINI_API_KEY`, which the harness blanks on purpose. Do not drive Cloud copy here.
