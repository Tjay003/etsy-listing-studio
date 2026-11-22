# 06 - Discord Server Invite Banner & Announcement Webhook

Status: resolved

## Goal
Connect the web app to the community Discord server for announcements and support using optional environment variables.

## Tasks
1. Add `src/services/discord-service.ts` reading `DISCORD_INVITE_URL`, `DISCORD_GUILD_ID`, and `DISCORD_ANNOUNCEMENT_WEBHOOK_URL`.
2. Display a subtle "Join Discord for updates & support" link in `src/app/(app)/_components/app-shell.tsx` (or `/settings`) when `DISCORD_INVITE_URL` is configured.
3. Add an internal/admin helper `postDiscordAnnouncement(title, message)` for release/system notifications when `DISCORD_ANNOUNCEMENT_WEBHOOK_URL` is set.

## Acceptance Criteria
- App works cleanly with zero errors when Discord env vars are unset.
- When `DISCORD_INVITE_URL` is set, users see the invite link in the UI.

## Answer
- Added `src/services/discord-service.ts` with `getDiscordConfig()` (reading and trimming `DISCORD_INVITE_URL`, `DISCORD_GUILD_ID`, and `DISCORD_ANNOUNCEMENT_WEBHOOK_URL`) and `postDiscordAnnouncement({ title, message, url })` (returning `{ sent: false, reason: "webhook_not_configured" }` when unset or posting a Discord embed payload when configured).
- Updated `src/app/(app)/layout.tsx` to pass `discordInviteUrl={getDiscordConfig().inviteUrl}` into `AppShell`.
- Updated `src/app/(app)/_components/app-shell.tsx` to render a neobrutalist `"Join Discord"` link pill (`target="_blank" rel="noopener noreferrer"`) next to `ExtensionStatusDot` when `discordInviteUrl` is non-null, and nothing when null.
- Added unit tests in `tests/unit/discord-service.test.ts` covering `getDiscordConfig` and `postDiscordAnnouncement`.
