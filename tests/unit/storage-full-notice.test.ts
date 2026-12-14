import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Next.js uses automatic JSX runtime while Vitest transforms TSX to React.createElement
(globalThis as { React?: typeof React }).React = React;

import { StorageFullNotice } from "@/components/storage-full-notice";

const MESSAGE = "Storage full: 2.0 of 2 GB used. Empty Trash or delete old products";

describe("StorageFullNotice", () => {
  it("renders an alert with the server message and a Go to Trash link", () => {
    const html = renderToStaticMarkup(
      React.createElement(StorageFullNotice, {
        message: MESSAGE,
        trashUrl: "/catalog?status=trashed",
      })
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain(MESSAGE);
    expect(html).toMatch(/<a[^>]*href="\/catalog\?status=trashed"[^>]*>(?:(?!<\/a>).)*Go to Trash<\/a>/s);
  });

  it("defaults the link to the Trash tab when trashUrl is missing", () => {
    const html = renderToStaticMarkup(
      React.createElement(StorageFullNotice, { message: MESSAGE, trashUrl: null })
    );
    expect(html).toContain('href="/catalog?status=trashed"');
  });

  it("uses status tokens and no hex colours", () => {
    const html = renderToStaticMarkup(
      React.createElement(StorageFullNotice, { message: MESSAGE })
    );
    expect(html).toContain("bg-danger-bg");
    expect(html).toContain("focus-ring");
    expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});
