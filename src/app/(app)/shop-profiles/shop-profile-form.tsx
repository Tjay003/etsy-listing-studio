"use client";

import Link from "next/link";
import { useFormState, useFormStatus } from "react-dom";
import { saveShopProfileAction, type FormState } from "../actions";
import type { ShopProfile } from "@/services/shop-profile-service";

function Save() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="btn-primary">
      {pending ? "Saving…" : "Save profile"}
    </button>
  );
}

const initial: FormState = {};

export default function ShopProfileForm({ shop }: { shop: ShopProfile }) {
  const [state, action] = useFormState(saveShopProfileAction.bind(null, shop.id), initial);

  return (
    <form action={action} key={shop.id} className="card overflow-hidden">
      <div className="flex items-center gap-3 border-b px-6 py-4">
        <h2 className="text-[22px]">{shop.shop_name}</h2>
      </div>

      <div className="grid gap-5 p-6 md:grid-cols-2">
        <div>
          <label htmlFor="shop_name" className="label">Shop name</label>
          <input id="shop_name" name="shop_name" required defaultValue={shop.shop_name} className="input" />
        </div>
        <div>
          <label htmlFor="tagline" className="label">Tagline</label>
          <input id="tagline" name="tagline" defaultValue={shop.tagline} className="input" />
        </div>
        <div className="md:col-span-2">
          <label htmlFor="brand_profile" className="label">Brand profile &amp; target buyer</label>
          <textarea id="brand_profile" name="brand_profile" rows={3} defaultValue={shop.brand_profile} className="input py-2" placeholder="Who this shop serves, positioning, and key buyer priorities (e.g., everyday commuters, thoughtful gift shoppers)." />
        </div>
        <div className="md:col-span-2">
          <label htmlFor="voice" className="label">Brand voice</label>
          <textarea id="voice" name="voice" rows={3} defaultValue={shop.voice} className="input py-2" placeholder="Talk like a friend who checked the product in hand. Short sentences. No hype words." />
        </div>
        <div>
          <label htmlFor="seo_rules" className="label">SEO title, tags &amp; category rules</label>
          <textarea id="seo_rules" name="seo_rules" rows={4} defaultValue={shop.seo_rules} className="input py-2" placeholder={"Front-load buyer search terms in title\nUse 13 multi-word long-tail tags\nPick the most specific Etsy category"} />
        </div>
        <div>
          <label htmlFor="banned_language" className="label">Banned language (one phrase per line)</label>
          <textarea id="banned_language" name="banned_language" rows={4} defaultValue={shop.banned_language} className="input py-2" placeholder={"best quality\n100% brand new"} />
        </div>
        <div className="md:col-span-2">
          <div className="flex items-center justify-between">
            <label htmlFor="policy_footer" className="label">Policy footer</label>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" name="require_policy_footer" defaultChecked={shop.require_policy_footer} className="h-5 w-5 accent-[var(--accent)]" />
              Required on every listing
            </label>
          </div>
          <textarea id="policy_footer" name="policy_footer" rows={3} defaultValue={shop.policy_footer} className="input py-2" />
        </div>
        <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-control border bg-bg-2 px-4 py-3">
          <input type="hidden" name="google_sheets_webhook_url" value={shop.google_sheets_webhook_url} />
          <div className="text-sm">
            <span className="font-semibold text-ink">Google Sheets webhook</span>
            <span className="ml-2 font-mono text-xs text-muted">
              {shop.google_sheets_webhook_url ? "Configured" : "Not configured"}
            </span>
          </div>
          <Link href="/sheets" className="text-sm font-bold text-accent hover:underline">
            Manage webhook on Sheets &amp; Export →
          </Link>
        </div>

        <details className="group md:col-span-2 rounded-control border bg-bg-2 shadow-hard-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-bold select-none [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block font-mono text-xs transition-transform group-open:rotate-90">▸</span>
              Advanced Prompt &amp; Numbering
            </span>
            <span className="font-mono text-xs text-muted">Next #{String(shop.next_item_number).padStart(3, "0")}</span>
          </summary>
          <div className="grid gap-5 border-t p-4 md:grid-cols-2">
            <div>
              <label htmlFor="description_structure" className="label">Description structure</label>
              <textarea id="description_structure" name="description_structure" rows={4} defaultValue={shop.description_structure} className="input py-2" placeholder={"One-line hook from visual facts\nVerified spec bullets\nFit and compatibility\nPolicy footer"} />
            </div>
            <div>
              <label htmlFor="formatting_rules" className="label">Formatting &amp; bullet rules</label>
              <textarea id="formatting_rules" name="formatting_rules" rows={4} defaultValue={shop.formatting_rules} className="input py-2" placeholder={"Short paragraphs (2-3 lines max)\nPlain hyphen (-) spec bullets\nNo ALL-CAPS or excessive emoji"} />
            </div>
            <div>
              <label htmlFor="next_item_number" className="label">Next item number</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-muted">#</span>
                <input id="next_item_number" name="next_item_number" type="number" min={1} defaultValue={shop.next_item_number} className="input pl-7 font-mono" />
              </div>
            </div>
          </div>
        </details>

        <details className="group md:col-span-2 rounded-control border bg-bg-2 shadow-hard-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-bold select-none [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block font-mono text-xs transition-transform group-open:rotate-90">▸</span>
              Enforced Etsy &amp; Evidence Rules
            </span>
            <span className="chip shrink-0 border bg-card text-ink">AUTO-VALIDATED</span>
          </summary>
          <div className="border-t px-4 py-3 text-sm text-muted">
            <p className="mb-2">Enforced automatically on every generated draft before saving:</p>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="font-mono text-xs font-bold text-ink">•</span>
                <span><strong className="text-ink">Title &le; 140 chars</strong> (required Etsy limit)</span>
              </li>
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="font-mono text-xs font-bold text-ink">•</span>
                <span><strong className="text-ink">1–13 unique tags &le; 20 chars</strong> each (case-insensitive)</span>
              </li>
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="font-mono text-xs font-bold text-ink">•</span>
                <span><strong className="text-ink">Evidence-only claims</strong> grounded in photos or confirmed specs</span>
              </li>
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="font-mono text-xs font-bold text-ink">•</span>
                <span><strong className="text-ink">Zero supplier-leakage phrases</strong> or internal metadata</span>
              </li>
            </ul>
          </div>
        </details>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-bg-2 px-6 py-4">
        <p className="text-sm text-muted">
          {state.error ? (
            <span role="alert" className="font-semibold text-danger-fg">{state.error}</span>
          ) : state.saved ? (
            <span role="status" className="font-semibold text-ok-fg">Profile saved.</span>
          ) : (
            "Changes apply to new drafts. Existing versions stay as they are."
          )}
        </p>
        <Save />
      </div>
    </form>
  );
}
