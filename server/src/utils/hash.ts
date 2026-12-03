import crypto from "node:crypto";

/**
 * Generates a short deterministic URL-safe ID from a normalized relative path.
 * Avoids broken URLs in Roku BrightScript caused by spaces, accents, or brackets.
 */
export function generateMediaId(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, "/");
  return crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 12);
}
