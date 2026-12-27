export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP' | 'AED' | 'SGD' | 'JPY';

export interface CurrencyMeta {
  code: CurrencyCode;
  label: string;
  symbol: string;
  locale: string;
  /** Number of decimal digits (2 for paise/cents, 0 for JPY). */
  decimals: 0 | 2;
  /** Minor units per major unit (100 for INR/USD/EUR/GBP/AED/SGD, 1 for JPY). */
  minorFactor: 1 | 100;
}

export const CURRENCIES: Record<CurrencyCode, CurrencyMeta> = {
  INR: { code: 'INR', label: 'INR (₹)', symbol: '₹', locale: 'en-IN', decimals: 2, minorFactor: 100 },
  USD: { code: 'USD', label: 'USD ($)', symbol: '$', locale: 'en-US', decimals: 2, minorFactor: 100 },
  EUR: { code: 'EUR', label: 'EUR (€)', symbol: '€', locale: 'de-DE', decimals: 2, minorFactor: 100 },
  GBP: { code: 'GBP', label: 'GBP (£)', symbol: '£', locale: 'en-GB', decimals: 2, minorFactor: 100 },
  AED: { code: 'AED', label: 'AED', symbol: 'AED ', locale: 'en-AE', decimals: 2, minorFactor: 100 },
  SGD: { code: 'SGD', label: 'SGD (S$)', symbol: 'S$', locale: 'en-SG', decimals: 2, minorFactor: 100 },
  JPY: { code: 'JPY', label: 'JPY (¥)', symbol: '¥', locale: 'ja-JP', decimals: 0, minorFactor: 1 },
};

export const CURRENCY_LIST: CurrencyMeta[] = Object.values(CURRENCIES);

export function getCurrencyMeta(code?: CurrencyCode | string): CurrencyMeta {
  if (code && code in CURRENCIES) {
    return CURRENCIES[code as CurrencyCode];
  }
  return CURRENCIES.INR;
}

export function isValidCurrencyCode(code: unknown): code is CurrencyCode {
  return typeof code === 'string' && code in CURRENCIES;
}

const formatterCache = new Map<string, Intl.NumberFormat>();

function getNumberFormatter(locale: string, fractionDigits: number): Intl.NumberFormat {
  const key = `${locale}::${fractionDigits}`;
  let fmt = formatterCache.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    });
    formatterCache.set(key, fmt);
  }
  return fmt;
}

export interface FormatMoneyOptions {
  showDecimals?: 'auto' | 'always' | 'never';
  signed?: boolean;
  includeSymbol?: boolean;
}

export function formatMoney(
  minorUnits: number,
  currencyCode: CurrencyCode = 'INR',
  options: FormatMoneyOptions = {},
): string {
  const meta = getCurrencyMeta(currencyCode);
  const { showDecimals = 'auto', signed = false, includeSymbol = true } = options;
  const rounded = Math.round(Number.isFinite(minorUnits) ? minorUnits : 0);
  const abs = Math.abs(rounded);
  const sign = rounded < 0 ? '-' : signed && rounded > 0 ? '+' : '';
  const symbol = includeSymbol ? meta.symbol : '';

  if (meta.decimals === 0) {
    return `${sign}${symbol}${getNumberFormatter(meta.locale, 0).format(abs)}`;
  }

  const useDecimals =
    showDecimals === 'always' || (showDecimals === 'auto' && abs % meta.minorFactor !== 0);
  const value = useDecimals ? abs / meta.minorFactor : Math.round(abs / meta.minorFactor);
  const formatted = getNumberFormatter(meta.locale, useDecimals ? 2 : 0).format(value);
  return `${sign}${symbol}${formatted}`;
}
