"use client";

import { useFormState, useFormStatus } from "react-dom";
import { Plus } from "lucide-react";
import { createShopProfileAction, type FormState } from "../actions";

function Add() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="btn-secondary border-dashed shadow-none">
      <Plus size={16} /> {pending ? "Creating…" : "New shop profile"}
    </button>
  );
}

const initial: FormState = {};

export default function NewShopForm() {
  const [state, action] = useFormState(createShopProfileAction, initial);
  return (
    <form action={action} className="space-y-2">
      <label htmlFor="new_shop_name" className="label">New shop name</label>
      <input id="new_shop_name" name="shop_name" required placeholder="e.g. MugMuse" className="input" />
      {state.error && <p role="alert" className="text-sm font-semibold text-danger-fg">{state.error}</p>}
      <Add />
    </form>
  );
}
