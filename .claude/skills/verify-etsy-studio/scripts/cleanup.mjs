#!/usr/bin/env node
// Stops the verify server this harness started. Never touches .verify-evidence/ or the shared Supabase stack.
//   --purge  also deletes the .verify/ build cache and the verify-* auth users (their workspace rows stay).
import fs from "node:fs";
import {
  ADMIN_EMAIL, EVIDENCE_ROOT, OPERATOR_EMAIL, STATE_FILE, VERIFY_DIR,
  adminClient, findUser, killTree, localSupabase, pidAlive, readInstance,
} from "./lib.mjs";

const purge = process.argv.includes("--purge");
const inst = readInstance();
if (inst) {
  killTree(inst.pid);
  for (let i = 0; i < 20 && pidAlive(inst.pid); i++) await new Promise((r) => setTimeout(r, 250));
  console.log(pidAlive(inst.pid) ? `WARNING: pid ${inst.pid} still alive` : `Stopped verify server (pid ${inst.pid}).`);
  fs.rmSync(STATE_FILE, { force: true });
} else {
  console.log("No recorded verify instance.");
}

if (purge) {
  fs.rmSync(VERIFY_DIR, { recursive: true, force: true });
  try {
    const admin = adminClient(localSupabase());
    for (const email of [OPERATOR_EMAIL, ADMIN_EMAIL]) {
      const user = await findUser(admin, email);
      if (!user) continue;
      await admin.auth.admin.deleteUser(user.id);
      console.log(`Deleted auth user ${email}`);
    }
  } catch (e) {
    console.log(`Skipped user purge: ${e.message}`);
  }
  console.log("Purged .verify/ build cache.");
}

if (fs.existsSync(EVIDENCE_ROOT)) {
  console.log(`Evidence kept at ${EVIDENCE_ROOT}:`);
  for (const d of fs.readdirSync(EVIDENCE_ROOT)) console.log(`  ${d}`);
}
