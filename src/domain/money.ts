/**
 * Integer-paise monetary helpers and Largest Remainder (Hamilton) apportionment.
 * Storing money as integer paise (₹1 = 100 paise) prevents IEEE-754 rounding drift.
 */

export function sanitizeNonNegativeInt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

/**
 * Parses a human rupee string or number (e.g. "1,234.5", "45.99", 100) into integer paise.
 * Avoids floating-point multiplication errors by parsing integer and fractional digits directly.
 */
export function rupeesToPaise(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return 0;
    return Math.round((input + Math.sign(input) * Number.EPSILON) * 100);
  }
  const cleaned = input.replace(/[,₹\s]/g, '').trim();
  if (!cleaned) return 0;

  const isNegative = cleaned.startsWith('-');
  const unsigned = cleaned.replace(/^[+-]/, '');
  if (!/^\d*(\.\d*)?$/.test(unsigned) || unsigned === '' || unsigned === '.') {
    return 0;
  }

  const [wholePart = '0', fracPart = ''] = unsigned.split('.');
  const whole = wholePart ? Number.parseInt(wholePart, 10) : 0;
  const paddedFrac = (fracPart + '000').slice(0, 3);
  const twoDigits = Number.parseInt(paddedFrac.slice(0, 2), 10);
  const thirdDigit = Number.parseInt(paddedFrac[2] ?? '0', 10);
  const paise = whole * 100 + twoDigits + (thirdDigit >= 5 ? 1 : 0);

  return isNegative ? -paise : paise;
}

export function paiseToRupees(paise: number): number {
  return paise / 100;
}

export function paiseToInputValue(paise: number): string {
  if (!Number.isFinite(paise) || paise === 0) return '';
  if (paise % 100 === 0) return String(paise / 100);
  return (paise / 100).toFixed(2).replace(/0$/, '');
}

export interface FormatINROptions {
  showPaise?: 'auto' | 'always' | 'never';
  signed?: boolean;
  includeSymbol?: boolean;
}

const inrWholeFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const inrExactFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatINR(paise: number, options: FormatINROptions = {}): string {
  const { showPaise = 'auto', signed = false, includeSymbol = true } = options;
  const rounded = Math.round(Number.isFinite(paise) ? paise : 0);
  const abs = Math.abs(rounded);
  const sign = rounded < 0 ? '-' : signed && rounded > 0 ? '+' : '';
  const symbol = includeSymbol ? '₹' : '';

  let formatted: string;
  if (showPaise === 'always' || (showPaise === 'auto' && abs % 100 !== 0)) {
    formatted = inrExactFormatter.format(abs / 100);
  } else {
    formatted = inrWholeFormatter.format(Math.round(abs / 100));
  }

  return `${sign}${symbol}${formatted}`;
}

export function computeItemSubtotalPaise(qty: number, unitPricePaise: number): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  if (!Number.isFinite(unitPricePaise) || unitPricePaise <= 0) return 0;
  return Math.round(qty * unitPricePaise);
}

export interface WeightEntry {
  id: string;
  weight: number;
}

/**
 * Distributes `totalPaise` proportionally across `entries` using the Largest Remainder
 * (Hamilton) method. The sum of returned integer values always equals `totalPaise`
 * whenever total positive weight > 0.
 *
 * Tie-breaker (for remainders within 1e-9): larger weight first, then input order.
 */
export function apportionByWeights(
  totalPaise: number,
  entries: WeightEntry[],
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const entry of entries) {
    result[entry.id] = 0;
  }

  const roundedTotal = Math.round(Number.isFinite(totalPaise) ? totalPaise : 0);
  if (roundedTotal === 0 || entries.length === 0) {
    return result;
  }

  const sign = roundedTotal < 0 ? -1 : 1;
  const targetAbs = Math.abs(roundedTotal);

  const positiveEntries = entries
    .map((entry, index) => ({
      id: entry.id,
      weight: Number.isFinite(entry.weight) && entry.weight > 0 ? entry.weight : 0,
      index,
    }))
    .filter((entry) => entry.weight > 0);

  const totalWeight = positiveEntries.reduce((sum, entry) => sum + entry.weight, 0);
  if (totalWeight <= 0) {
    return result;
  }

  const drafts = positiveEntries.map((entry) => {
    const exact = (targetAbs * entry.weight) / totalWeight;
    const floored = Math.floor(exact + 1e-12);
    const remainder = Math.max(0, exact - floored);
    return {
      id: entry.id,
      weight: entry.weight,
      index: entry.index,
      floored,
      remainder,
    };
  });

  const flooredSum = drafts.reduce((sum, item) => sum + item.floored, 0);
  let remaining = targetAbs - flooredSum;

  const sortedByRemainder = [...drafts].sort((a, b) => {
    const remDiff = b.remainder - a.remainder;
    if (Math.abs(remDiff) > 1e-9) return remDiff;
    const weightDiff = b.weight - a.weight;
    if (Math.abs(weightDiff) > 1e-9) return weightDiff;
    return a.index - b.index;
  });

  let cursor = 0;
  while (remaining > 0 && sortedByRemainder.length > 0) {
    sortedByRemainder[cursor % sortedByRemainder.length].floored += 1;
    remaining -= 1;
    cursor += 1;
  }

  for (const draft of drafts) {
    result[draft.id] = (result[draft.id] ?? 0) + sign * draft.floored;
  }

  return result;
}

/**
 * Splits `totalPaise` equally among unique `ids`, reconciling remainder paise deterministically
 * in input order so the sum matches `totalPaise` exactly.
 */
export function splitEqually(totalPaise: number, ids: string[]): Record<string, number> {
  const uniqueIds = Array.from(new Set(ids));
  return apportionByWeights(
    totalPaise,
    uniqueIds.map((id) => ({ id, weight: 1 })),
  );
}
