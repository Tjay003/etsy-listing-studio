# Shop profile save

The seller edits the shop's name, voice, rules and other profile text on one form. A good save is stored and shown after a reload. When the server rejects the save, the error appears and everything the seller typed stays in the form.

## Sub-features

- `profile-save` stores the edited fields for the active shop.
- `profile-save-rejected` shows the error and keeps all unsaved edits.
- `profile-create` (not driven) adds a shop from the `New shop profile` box, and keeps the typed name when the save is rejected.

## How to get to it (user POV)

- Sidebar → `/shop-profiles`, heading `Shop Profiles`. The form on the right edits the active shop.

## Driving it with drive.mjs

Preconditions:

- The doctor passes. The journey edits the operator's own shop and leaves a `Verify voice …` text in its voice field.

- **Rejected save.** Fill the name with spaces (passes the browser's `required` check, fails on the server) and type a voice. Submit. The alert appears and the voice is still there.
- **Good save.** Put the name back and submit. The alert goes away.
- **Side effect.** After a reload the voice is the saved one.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs shop-profile-save`.

## Gotchas

- React 19 resets a form after its `action` runs, even on an error. Forms that can show an error pass `onSubmit={submitKeepingEdits(action)}` (`src/lib/submit-keeping-edits.ts`) next to `action`. A new form without it loses the seller's edits on a failed save.
