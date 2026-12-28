// Aligns with PostgreSQL numeric(10, 2) ceiling ($99,999,999.99) in supabase/schema.sql.
export const MAX_MONEY_CENTS = 9_999_999_999;

const USD_DECIMAL_PATTERN = /^\d+(?:\.\d{1,2})?$/;

export interface ParseUsdOptions {
  allowZero?: boolean;
  maxCents?: number;
}

/**
 * Strictly parses a non-negative USD decimal string (at most 2 decimal places)
 * into integer cents using pure decimal string digits with zero float multiplication.
 * Returns null for invalid syntax, out-of-range values, or disallowed zero.
 */
export function parseUsdToCents(raw: string, options: ParseUsdOptions = {}): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!USD_DECIMAL_PATTERN.test(trimmed)) return null;

  const { allowZero = true, maxCents = MAX_MONEY_CENTS } = options;
  if (!Number.isSafeInteger(maxCents) || maxCents < 0) return null;

  const [wholeRaw, fracRaw = ""] = trimmed.split(".");
  const wholeStripped = wholeRaw.replace(/^0+(?=\d)/, "");
  const normalizedDigits = `${wholeStripped}${fracRaw.padEnd(2, "0")}`.replace(/^0+(?=\d)/, "");

  const centsBig = BigInt(normalizedDigits);
  const minBig = allowZero ? 0n : 1n;
  const maxBig = BigInt(maxCents);
  if (centsBig < minBig || centsBig > maxBig) return null;

  const cents = Number(centsBig);
  if (!Number.isSafeInteger(cents)) return null;
  return cents;
}
