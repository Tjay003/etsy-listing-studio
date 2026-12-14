import { timingSafeEqual } from "node:crypto";

/**
 * True only when `CRON_SECRET` is set and the request carries
 * `Authorization: Bearer <CRON_SECRET>` (what Vercel Cron sends). Compared in
 * constant time on equal-length buffers.
 */
export function isCronRequestAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const actual = Buffer.from(header, "utf8");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

/** Returns a 401 response when the request is not from the cron caller, else null. */
export function assertCronRequest(request: Request): Response | null {
  if (isCronRequestAuthorized(request)) return null;
  return Response.json({ error: "Unauthorized" }, { status: 401 });
}
