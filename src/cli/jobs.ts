import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import WebSocket from "ws";

// Load hosted credentials only when run as a CLI. Unit tests import this module,
// and they must never see .env.local (it holds production keys).
if (!process.env.VITEST) {
  dotenv.config({ path: ".env.local" });
  dotenv.config();
}

if (typeof globalThis.WebSocket === "undefined") {
  globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket;
}
import {
  claimNextJob,
  getJobContext,
  getJobById,
  updateJobProgress,
  completeJob,
  failJob,
  cancelJob,
  listJobs,
} from "@/services/copywriting-service";
import { prepareEvidenceSheet } from "@/services/evidence-sheet";
import type { CopywritingResultDraftV1 } from "@/lib/domain/contracts";

function output(value: unknown) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function usage() {
  return {
    commands: [
      "list [workspace-id]",
      "claim-next [workspace-id]",
      "context <job-id>",
      "prepare-evidence <job-id>",
      "settings <job-id>",
      "progress <job-id> <stage> <percent> <message>",
      "check-cancel <job-id>",
      "complete <job-id> <result-json>",
      "fail <job-id> <message>",
      "cancelled <job-id>",
    ],
  };
}

export function getCliDb() {
  let url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  let serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    try {
      const raw = execSync("corepack pnpm exec supabase status -o env", {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      for (const line of raw.split(/\r?\n/)) {
        const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
        if (m) {
          if (!url && (m[1] === "API_URL" || m[1] === "NEXT_PUBLIC_SUPABASE_URL")) {
            url = m[2];
          }
          if (
            !serviceKey &&
            (m[1] === "SERVICE_ROLE_KEY" || m[1] === "SECRET_KEY")
          ) {
            serviceKey = m[2];
          }
        }
      }
    } catch {
      // fallback
    }
  }

  if (!url || !serviceKey) {
    throw new Error(
      "Unable to resolve Supabase URL and SERVICE_ROLE_KEY. Ensure local supabase is running or env vars are set."
    );
  }

  return createClient<Database>(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function runCli(argv: string[]) {
  const cliArgs = argv.slice(2);
  if (cliArgs[0] === "--") cliArgs.shift();
  const [command, ...args] = cliArgs;

  if (!command || command === "help" || command === "--help" || command === "-h") {
    output(usage());
    return;
  }

  const db = getCliDb();

  if (command === "list") {
    const workspaceId = args[0];
    if (workspaceId) {
      output({ jobs: await listJobs(db, workspaceId) });
    } else {
      const { data, error } = await db
        .from("jobs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw new Error(error.message);
      output({ jobs: data });
    }
    return;
  }

  if (command === "claim-next") {
    const workspaceId = args[0];
    const job = await claimNextJob(db, workspaceId);
    output({ job });
    return;
  }

  const jobId = args[0];
  if (!jobId) throw new Error("A job ID is required.");

  if (command === "context") {
    const context = await getJobContext(db, jobId);
    output(context);
    return;
  }

  if (command === "prepare-evidence") {
    const job = await getJobById(db, jobId);
    const { data: product } = await db
      .from("source_products")
      .select("id, reference_image_id")
      .eq("id", job.product_id)
      .single();

    const sheetResult = await prepareEvidenceSheet({
      db,
      workspaceId: job.workspace_id,
      productId: job.product_id,
      referenceImageId: product?.reference_image_id,
    });

    const cacheDir = path.resolve(".scratch", "evidence", jobId);
    fs.mkdirSync(cacheDir, { recursive: true });
    const sheetPath = path.join(cacheDir, "contact-sheet.jpg");
    const indexPath = path.join(cacheDir, "contact-sheet.json");

    fs.writeFileSync(sheetPath, sheetResult.contactSheetBuffer);
    fs.writeFileSync(indexPath, JSON.stringify(sheetResult.manifest, null, 2));

    await updateJobProgress(
      db,
      jobId,
      "evidence",
      35,
      "Compositing 48-image Sharp contact sheet."
    );

    output({
      contactSheetPath: sheetPath,
      indexPath,
      imageCount: sheetResult.manifest.total_images,
      manifest: sheetResult.manifest,
    });
    return;
  }

  if (command === "settings") {
    const job = await getJobById(db, jobId);
    const { data: product } = await db
      .from("source_products")
      .select("shop_profile_id")
      .eq("id", job.product_id)
      .maybeSingle();

    if (!product) {
      throw new Error("Product not found for job.");
    }

    const { data: shopProfile } = await db
      .from("shop_profiles")
      .select("*")
      .eq("id", product.shop_profile_id)
      .maybeSingle();

    output({ settings: shopProfile });
    return;
  }

  if (command === "progress") {
    const stage = args[1];
    const percent = Number(args[2]);
    const message = args.slice(3).join(" ");
    if (!stage || !Number.isFinite(percent) || !message) {
      throw new Error("Progress requires a stage, percent, and message.");
    }
    const updated = await updateJobProgress(db, jobId, stage, percent, message);
    output({ job: updated });
    return;
  }

  if (command === "check-cancel") {
    const job = await getJobById(db, jobId);
    output({
      job_id: jobId,
      cancel_requested: job.status === "cancelled",
    });
    return;
  }

  if (command === "complete") {
    const resultPath = args[1];
    if (!resultPath) throw new Error("A result JSON path is required.");
    const rawContent = fs.readFileSync(path.resolve(resultPath), "utf8");
    const draft = JSON.parse(rawContent) as CopywritingResultDraftV1;
    const result = await completeJob(db, jobId, draft);
    output(result);
    return;
  }

  if (command === "fail") {
    const message = args.slice(1).join(" ").trim();
    if (!message) throw new Error("A failure message is required.");
    const failed = await failJob(db, jobId, message);
    output({ job: failed });
    return;
  }

  if (command === "cancelled") {
    const cancelled = await cancelJob(db, jobId);
    output({ job: cancelled });
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

if (process.env.NODE_ENV !== "test" && require.main === module) {
  runCli(process.argv).catch((error) => {
    process.stderr.write(
      `${JSON.stringify({ error: (error as Error).message }, null, 2)}\n`
    );
    process.exitCode = 1;
  });
}
