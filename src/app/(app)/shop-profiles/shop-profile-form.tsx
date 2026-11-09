"use client";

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
        <span className="chip border bg-accent text-accent-on">ACTIVE</span>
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
          <label htmlFor="voice" className="label">Brand voice</label>
          <textarea id="voice" name="voice" rows={3} defaultValue={shop.voice} className="input py-2" placeholder="Talk like a friend who checked the product in hand. Short sentences. No hype words." />
        </div>
        <div>
          <label htmlFor="description_structure" className="label">Description structure</label>
          <textarea id="description_structure" name="description_structure" rows={4} defaultValue={shop.description_structure} className="input py-2" placeholder={"One-line hook from visual facts\nVerified spec bullets\nFit and compatibility\nPolicy footer"} />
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
        <div>
          <label htmlFor="next_item_number" className="label">Next item number</label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-muted">#</span>
            <input id="next_item_number" name="next_item_number" type="number" min={1} defaultValue={shop.next_item_number} className="input pl-7 font-mono" />
          </div>
        </div>
        <div>
          <label htmlFor="google_sheets_webhook_url" className="label">Google Sheets webhook URL</label>
          <input id="google_sheets_webhook_url" name="google_sheets_webhook_url" type="url" defaultValue={shop.google_sheets_webhook_url} placeholder="https://script.google.com/macros/s/…/exec" className="input" />
        </div>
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
