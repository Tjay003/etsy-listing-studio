import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Next.js uses automatic JSX runtime while Vitest transforms TSX to React.createElement
(globalThis as { React?: typeof React }).React = React;

import { ConfirmDialog } from "@/components/confirm-dialog";

describe("ConfirmDialog", () => {
  it("renders native dialog with aria-labelledby and aria-describedby without redundant role or aria-modal", () => {
    const html = renderToStaticMarkup(
      React.createElement(ConfirmDialog, {
        open: true,
        title: "Move listing to Trash?",
        description: "Move \"Brass Desk Lamp\" to Trash? You can restore it anytime.",
        confirmLabel: "Move to Trash",
        tone: "danger",
        onConfirm: () => {},
        onCancel: () => {},
      })
    );

    expect(html).toContain("<dialog");
    expect(html).toContain("aria-labelledby=");
    expect(html).toContain("aria-describedby=");
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('aria-modal="true"');
    expect(html).toContain("Move listing to Trash?");
    expect(html).toContain("Cancel");
    expect(html).toContain("Move to Trash");
  });
});
