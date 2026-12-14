import { startTransition, type FormEvent } from "react";

/**
 * React 19 resets a form after its `action` runs, even when the save failed, which wipes
 * what the seller typed. Use as `onSubmit` next to `action`: it runs the same action
 * without the reset, and `action` still covers a submit before hydration.
 */
export function submitKeepingEdits(action: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => action(formData));
  };
}
