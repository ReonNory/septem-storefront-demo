import { MAX_MONEY_CENTS, parseUsdToCents } from "../../lib/money";
import type { PriceInput } from "../../lib/trade";

export interface QuoteDraftItem {
  id: string;
  unit_price: number;
  is_quote: boolean;
  price_confirmed: boolean;
  quantity: number;
}

export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function initialPriceInputs(items: QuoteDraftItem[]): string[] {
  return items.map((item) =>
    item.is_quote && !item.price_confirmed ? "" : String(item.unit_price),
  );
}

export function parseUnitPriceInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const cents = parseUsdToCents(trimmed, { allowZero: true, maxCents: MAX_MONEY_CENTS });
  return cents === null ? Number.NaN : cents;
}

export function hasUnsavedQuoteDraft(
  items: QuoteDraftItem[],
  priceInputs: string[],
  reasons: Record<string, PriceInput["reason"]>,
  notes: Record<string, string>,
  zeroNote: string,
): boolean {
  if (zeroNote !== "") return true;
  if (Object.values(reasons).some(Boolean)) return true;
  if (Object.values(notes).some(Boolean)) return true;

  const defaults = initialPriceInputs(items);
  return items.some((_, index) => priceInputs[index] !== defaults[index]);
}

export function buildQuoteDraft(
  items: QuoteDraftItem[],
  priceInputs: string[],
  reasons: Record<string, PriceInput["reason"]>,
  notes: Record<string, string>,
  currentSubtotalCents: number,
) {
  const rows: PriceInput[] = items.map((item, index) => ({
    id: item.id,
    cents: parseUnitPriceInput(priceInputs[index] ?? ""),
    reason: reasons[item.id],
    note: notes[item.id],
  }));

  const hasInvalidUnitPrice = rows.some(
    (row) => row.cents !== null && !Number.isSafeInteger(row.cents),
  );
  const totalCents = rows.reduce(
    (sum, row, index) => sum + (row.cents ?? 0) * items[index].quantity,
    0,
  );
  const totalWithinLimit =
    !hasInvalidUnitPrice &&
    Number.isSafeInteger(totalCents) &&
    totalCents >= 0 &&
    totalCents <= MAX_MONEY_CENTS;
  const hasPendingTbd = rows.some((row) => row.cents === null);
  const deltaCents = totalCents - currentSubtotalCents;
  const isZeroDraft = !hasPendingTbd && totalWithinLimit && totalCents === 0;

  const summaryText = hasInvalidUnitPrice
    ? "Check unit prices"
    : !totalWithinLimit
      ? "Total out of range"
      : `Draft ${formatCents(totalCents)}${hasPendingTbd ? " + TBD" : ""} · Change ${deltaCents < 0 ? "−" : "+"}${formatCents(Math.abs(deltaCents))}`;

  return {
    rows,
    totalCents,
    hasPendingTbd,
    deltaCents,
    isZeroDraft,
    summaryText,
  };
}
