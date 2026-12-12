# 03: Optional Etsy Listing Form Prefill Content Script

Status: ready
Blocked by: 02

## Summary
Add a safe, user-triggered **Fill on Etsy** helper that populates Title, Description, Price, and 13 Tags into Etsy's listing editor DOM on the active tab, while never clicking Publish.

## Acceptance Criteria
- Triggered only by explicit user button click (**Fill Title**, **Fill Description**, **Fill Tags**, **Fill All Text**).
- Uses React-compatible native `HTMLInputElement` / `HTMLTextAreaElement` value setters and dispatches `input` + `change` (and `Enter`/comma for Etsy's tag input) so Etsy's React state registers edits.
- Never triggers form submission or clicks Publish/Save buttons.
- If the active tab is not on `etsy.com` or a field selector is not found, falls back to copying to clipboard and returns a clear warning status to the Side Panel.

## Verification
- `corepack pnpm extension:check` passes.
- Unit tests for tag-splitting / React-setter payload helpers.

## Comments
