"use client";

import { useActionState, useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { Plus } from "lucide-react";
import { createShopProfileAction, type FormState } from "../actions";
import { submitKeepingEdits } from "@/lib/submit-keeping-edits";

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
  const [state, action] = useActionState(createShopProfileAction, initial);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.saved) {
      formRef.current?.reset();
    }
  }, [state]);

  return (
    <form ref={formRef} action={action} onSubmit={submitKeepingEdits(action)} className="space-y-2">
      <label htmlFor="new_shop_name" className="label">New shop name</label>
      <input id="new_shop_name" name="shop_name" required placeholder="e.g. MugMuse" className="input" />
      {state?.error && <p role="alert" className="text-sm font-semibold text-danger-fg">{state.error}</p>}
      <Add />
    </form>
  );
}
