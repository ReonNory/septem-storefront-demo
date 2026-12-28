import type { PriceInput } from "../../lib/trade";

export interface QuoteDraftItem {
  id: string;
  unit_price: number;
  is_quote: boolean;
  price_confirmed: boolean;
  quantity: number;
}

const VALID_USD_PATTERN = /^\d+(\.\d{1,2})?$/;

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
  if (!VALID_USD_PATTERN.test(trimmed)) return Number.NaN;
  return Math.round(Number(trimmed) * 100);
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

  const totalCents = rows.reduce(
    (sum, row, index) => sum + (row.cents ?? 0) * items[index].quantity,
    0,
  );
  const hasPendingTbd = rows.some((row) => row.cents === null);
  const deltaCents = totalCents - currentSubtotalCents;
  const isZeroDraft = !hasPendingTbd && totalCents === 0;

  const summaryText = Number.isSafeInteger(totalCents)
    ? `Draft ${formatCents(totalCents)}${hasPendingTbd ? " + TBD" : ""} · Change ${deltaCents < 0 ? "−" : "+"}${formatCents(Math.abs(deltaCents))}`
    : "Check unit prices";

  return {
    rows,
    totalCents,
    hasPendingTbd,
    deltaCents,
    isZeroDraft,
    summaryText,
  };
}
