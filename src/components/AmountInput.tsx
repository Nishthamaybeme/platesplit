import { useEffect, useState } from 'react';
import { paiseToInputValue, rupeesToPaise } from '../domain/money';

interface AmountInputProps {
  valuePaise: number | null;
  onChangePaise: (paise: number) => void;
  onChangeNullablePaise?: (paise: number | null) => void;
  placeholder?: string;
  id?: string;
  className?: string;
  ariaLabel?: string;
  allowEmptyNull?: boolean;
}

export function AmountInput({
  valuePaise,
  onChangePaise,
  onChangeNullablePaise,
  placeholder = '0',
  id,
  className = '',
  ariaLabel,
  allowEmptyNull = false,
}: AmountInputProps) {
  const [text, setText] = useState<string>(() =>
    valuePaise === null ? '' : paiseToInputValue(valuePaise),
  );
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(valuePaise === null ? '' : paiseToInputValue(valuePaise));
    }
  }, [valuePaise, focused]);

  const handleChange = (raw: string) => {
    const cleaned = raw.replace(/[^\d.]/g, '');
    const parts = cleaned.split('.');
    const normalized =
      parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleaned;
    setText(normalized);

    if (allowEmptyNull && onChangeNullablePaise) {
      if (!normalized.trim()) {
        onChangeNullablePaise(null);
      } else {
        onChangeNullablePaise(Math.max(0, rupeesToPaise(normalized)));
      }
      return;
    }

    onChangePaise(Math.max(0, rupeesToPaise(normalized)));
  };

  return (
    <div className="relative flex items-center">
      <span className="pointer-events-none absolute left-3 text-sm font-medium text-stone-400">
        ₹
      </span>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel}
        value={text}
        placeholder={placeholder}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setText(valuePaise === null ? '' : paiseToInputValue(valuePaise));
        }}
        onChange={(e) => handleChange(e.target.value)}
        className={`w-full rounded-xl border border-[#DFD7CC] bg-white py-2.5 pl-7 pr-3 text-sm font-semibold tabular-nums text-stone-900 placeholder:text-stone-300 transition focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 ${className}`}
      />
    </div>
  );
}
