import { useEffect, useState } from 'react';
import { getCurrencyMeta, type CurrencyCode } from '../domain/currency';
import { paiseToInputValue, rupeesToPaise } from '../domain/money';

interface AmountInputProps {
  valuePaise: number | null;
  onChangePaise: (paise: number) => void;
  onChangeNullablePaise?: (paise: number | null) => void;
  currency?: CurrencyCode;
  placeholder?: string;
  id?: string;
  className?: string;
  ariaLabel?: string;
  allowEmptyNull?: boolean;
}

function formatMinorForInput(minor: number | null, currency: CurrencyCode): string {
  if (minor === null || !Number.isFinite(minor) || minor === 0) return '';
  const meta = getCurrencyMeta(currency);
  if (meta.decimals === 0) return String(Math.round(minor));
  return paiseToInputValue(minor);
}

function parseInputToMinor(raw: string, currency: CurrencyCode): number {
  const meta = getCurrencyMeta(currency);
  if (meta.decimals === 0) {
    const digits = raw.replace(/[^\d]/g, '');
    return digits ? Math.max(0, Number.parseInt(digits, 10)) : 0;
  }
  return Math.max(0, rupeesToPaise(raw));
}

export function AmountInput({
  valuePaise,
  onChangePaise,
  onChangeNullablePaise,
  currency = 'INR',
  placeholder = '0',
  id,
  className = '',
  ariaLabel,
  allowEmptyNull = false,
}: AmountInputProps) {
  const meta = getCurrencyMeta(currency);
  const [text, setText] = useState<string>(() => formatMinorForInput(valuePaise, currency));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(formatMinorForInput(valuePaise, currency));
    }
  }, [valuePaise, focused, currency]);

  const handleChange = (raw: string) => {
    const cleaned = meta.decimals === 0 ? raw.replace(/[^\d]/g, '') : raw.replace(/[^\d.]/g, '');
    const parts = cleaned.split('.');
    const normalized =
      meta.decimals === 0
        ? cleaned
        : parts.length > 2
          ? `${parts[0]}.${parts.slice(1).join('')}`
          : cleaned;
    setText(normalized);

    if (allowEmptyNull && onChangeNullablePaise) {
      if (!normalized.trim()) {
        onChangeNullablePaise(null);
      } else {
        onChangeNullablePaise(parseInputToMinor(normalized, currency));
      }
      return;
    }

    onChangePaise(parseInputToMinor(normalized, currency));
  };

  const padLeft = meta.symbol.length > 2 ? 'pl-11' : meta.symbol.length === 2 ? 'pl-8' : 'pl-7';

  return (
    <div className="relative flex items-center">
      <span className="pointer-events-none absolute left-3 text-sm font-medium text-stone-400">
        {meta.symbol.trim()}
      </span>
      <input
        id={id}
        type="text"
        inputMode={meta.decimals === 0 ? 'numeric' : 'decimal'}
        aria-label={ariaLabel}
        value={text}
        placeholder={placeholder}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setText(formatMinorForInput(valuePaise, currency));
        }}
        onChange={(e) => handleChange(e.target.value)}
        className={`w-full rounded-xl border border-[#DFD7CC] bg-white py-2.5 ${padLeft} pr-3 text-sm font-semibold tabular-nums text-stone-900 placeholder:text-stone-300 transition focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 ${className}`}
      />
    </div>
  );
}
