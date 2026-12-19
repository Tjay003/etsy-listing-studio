import type { ReactNode } from "react";
import { CheckSquare, Square } from "lucide-react";

export type CheckedState = boolean | "mixed";

/** Select-all state for the visible rows. Selected rows hidden by a filter or search don't count. */
export function selectAllState(visibleIds: string[], selectedIds: string[]): CheckedState {
  const selected = new Set(selectedIds);
  const count = visibleIds.filter((id) => selected.has(id)).length;
  if (count === 0) return false;
  return count === visibleIds.length ? true : "mixed";
}

/** Icon checkbox for lists and tables. Pass `label` when there is no visible text in `children`. */
export function SelectCheckbox({
  checked,
  onToggle,
  label,
  title,
  disabled = false,
  className = "",
  children,
}: {
  checked: CheckedState;
  onToggle: () => void;
  label?: string;
  title?: string;
  disabled?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const Icon = checked === true ? CheckSquare : Square;
  const hasTextColor = /\btext-/.test(className);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onToggle}
      className={`${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"} ${hasTextColor ? "" : "text-ink"} ${className}`}
    >
      <Icon size={16} aria-hidden="true" />
      {children}
    </button>
  );
}
