import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Next.js uses automatic JSX runtime while Vitest transforms TSX to React.createElement
(globalThis as { React?: typeof React }).React = React;

import { SelectCheckbox, selectAllState } from "@/components/select-checkbox";

describe("SelectCheckbox", () => {
  it.each([true, false, "mixed"] as const)("exposes its name and checked state (%s)", (checked) => {
    const html = renderToStaticMarkup(
      React.createElement(SelectCheckbox, { checked, label: "Select #001", onToggle: () => {} })
    );
    expect(html).toContain('type="button"');
    expect(html).toContain('role="checkbox"');
    expect(html).toContain(`aria-checked="${checked}"`);
    expect(html).toContain('aria-label="Select #001"');
    expect(html).toContain('aria-hidden="true"');
  });
});

describe("selectAllState", () => {
  it("is checked, mixed or unchecked for the visible products", () => {
    expect(selectAllState(["a", "b"], [])).toBe(false);
    expect(selectAllState(["a", "b"], ["a"])).toBe("mixed");
    expect(selectAllState(["a", "b"], ["b", "a"])).toBe(true);
    expect(selectAllState([], [])).toBe(false);
  });

  it("ignores selected products that a search has hidden", () => {
    expect(selectAllState(["a", "b"], ["c", "d"])).toBe(false);
    expect(selectAllState(["a"], ["a", "c"])).toBe(true);
  });
});
