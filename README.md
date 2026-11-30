# Etsy Listing Studio

## Run it locally

Requires Node 22+, Docker (for local Supabase) and `corepack` (ships with Node).

### Database
```powershell
corepack pnpm install
corepack pnpm db:start           # local Supabase (ports 55420-55429)
corepack pnpm exec supabase status -o env   # API_URL, ANON_KEY, SERVICE_ROLE_KEY
copy .env.example .env.local      # fill the Supabase values from the line above
corepack pnpm db:migrate:local   # apply new migrations to a running stack
corepack pnpm db:reset           # wipe and re-seed the local database
```

### Web app
```powershell
corepack pnpm dev                # http://localhost:3000
```

### Local worker (`cli_queue` copy and scene prompts)
```powershell
corepack pnpm jobs:worker        # claims jobs and runs them with agy (claude fallback)
```

### Chrome extension
Load `extension/` unpacked in `chrome://extensions`, then sign in at `http://localhost:3000` so the session syncs.

### Checks (same as CI)
```powershell
corepack pnpm lint; corepack pnpm typecheck; corepack pnpm extension:check
corepack pnpm test:unit          # no DB needed
corepack pnpm test               # unit + integration; needs the local DB running
corepack pnpm build
```
