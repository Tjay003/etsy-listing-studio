export function formatItemNumber(n: number): string {
  if (!Number.isFinite(n) || n <= 0) {
    return "#001";
  }
  const padded = Math.floor(n).toString().padStart(3, "0");
  return `#${padded}`;
}

export function parseItemNumber(s: string): number | null {
  if (!s || typeof s !== "string") return null;
  const match = s.trim().match(/^#?(\d+)$/);
  if (!match) return null;
  const parsed = parseInt(match[1], 10);
  return Number.isNaN(parsed) ? null : parsed;
}

export function extractAliExpressId(url: string): string | null {
  if (!url || typeof url !== "string") return null;
  const match = url.match(/\/item\/(\d+)\.html/i) || url.match(/\/item\/(\d+)/i);
  return match ? match[1] : null;
}

export function cleanProductSourceUrl(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const id = extractAliExpressId(rawUrl);
  if (id) {
    return `https://www.aliexpress.com/item/${id}.html`;
  }
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.trim();
  }
}
