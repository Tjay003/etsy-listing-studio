# Etsy Listing Studio

```powershell
corepack pnpm install
corepack pnpm db:start        # local Supabase (ports 55420-55429)
copy .env.example .env.local   # fill ANON_KEY from: corepack pnpm exec supabase status -o env
corepack pnpm dev
corepack pnpm test            # integration tests need the local DB running
corepack pnpm lint; corepack pnpm typecheck; corepack pnpm build
```

