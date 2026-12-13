/**
 * Browser helper: re-sends one product's row to its Google Sheet after the
 * server reported `sheetResync: true` (re-approve or price change). The server
 * already marked the row pending, so a failure here leaves it pending on the
 * Sheets page.
 */
export async function resyncSheetRow(
  workspaceId: string,
  productId: string
): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(`/api/workspaces/${workspaceId}/export/sheets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId }),
    });
    if (res.ok) return { ok: true, message: "Sheet row updated" };

    const text = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      const data = JSON.parse(text) as { error?: unknown; message?: unknown };
      const reason = data.error ?? data.message;
      if (typeof reason === "string" && reason.trim()) message = reason;
    } catch {
      // Not JSON (for example a gateway error page): keep the status code.
    }
    return { ok: false, message };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

/** Toast copy for a finished re-sync. */
export function sheetResyncToast(result: { ok: boolean; message: string }): {
  tone: "ok" | "error";
  title: string;
} {
  return result.ok
    ? { tone: "ok", title: "Sheet row updated" }
    : {
        tone: "error",
        title: `Sheet row not updated: ${result.message.trim().replace(/[.!?]+$/, "")}. It is pending on the Sheets page.`,
      };
}
