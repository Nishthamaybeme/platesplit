import type { AllocationMode, DietaryTag, DiscountScope } from '../domain/types';

export function DietDot({ tag, size = 'sm' }: { tag: DietaryTag; size?: 'xs' | 'sm' | 'md' }) {
  const boxClass = size === 'xs' ? 'h-3 w-3 rounded-[2.5px] border' : size === 'md' ? 'h-4.5 w-4.5 rounded-[4px] border-[1.5px]' : 'h-3.5 w-3.5 rounded-[3px] border-[1.5px]';
  const dotClass = size === 'xs' ? 'h-1.5 w-1.5' : size === 'md' ? 'h-2 w-2' : 'h-1.5 w-1.5';

  if (tag === 'veg') {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center border-green-700 bg-green-50 ${boxClass}`}
        title="Vegetarian"
        aria-label="Veg"
      >
        <span className={`rounded-full bg-green-700 ${dotClass}`} />
      </span>
    );
  }

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center border-red-700 bg-red-50 ${boxClass}`}
      title="Non-Vegetarian"
      aria-label="Non-Veg"
    >
      <svg
        viewBox="0 0 10 10"
        className={size === 'xs' ? 'h-1.5 w-1.5' : size === 'md' ? 'h-2.5 w-2.5' : 'h-2 w-2'}
        aria-hidden="true"
      >
        <polygon points="5,1.2 9,8.5 1,8.5" fill="#B91C1C" />
      </svg>
    </span>
  );
}

const ALLOCATION_STYLES: Record<AllocationMode, { label: string; classes: string }> = {
  veg: { label: 'Veg', classes: 'bg-green-50 text-green-800 border-green-200' },
  'non-veg': { label: 'Non-Veg', classes: 'bg-red-50 text-red-800 border-red-200' },
  all: { label: 'Equal', classes: 'bg-sky-50 text-sky-800 border-sky-200' },
  custom: { label: 'Custom', classes: 'bg-violet-50 text-violet-800 border-violet-200' },
};

export function AllocationBadge({ mode, count }: { mode: AllocationMode; count?: number }) {
  const style = ALLOCATION_STYLES[mode];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tracking-tight ${style.classes}`}
    >
      {(mode === 'veg' || mode === 'non-veg') && <DietDot tag={mode} size="xs" />}
      {style.label}
      {typeof count === 'number' ? ` · ${count}` : ''}
    </span>
  );
}

export function DiscountScopeBadge({ scope }: { scope: DiscountScope }) {
  const map: Record<DiscountScope, { label: string; classes: string }> = {
    all: { label: 'Whole bill', classes: 'bg-stone-100 text-stone-700 border-stone-200' },
    veg: { label: 'Veg only', classes: 'bg-green-50 text-green-800 border-green-200' },
    'non-veg': { label: 'Non-Veg only', classes: 'bg-red-50 text-red-800 border-red-200' },
  };
  const info = map[scope];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${info.classes}`}>
      {(scope === 'veg' || scope === 'non-veg') && <DietDot tag={scope} size="xs" />}
      {info.label}
    </span>
  );
}

const AVATAR_PALETTES = [
  'bg-teal-100 text-teal-800 border-teal-200',
  'bg-amber-100 text-amber-800 border-amber-200',
  'bg-rose-100 text-rose-800 border-rose-200',
  'bg-indigo-100 text-indigo-800 border-indigo-200',
  'bg-emerald-100 text-emerald-800 border-emerald-200',
  'bg-orange-100 text-orange-800 border-orange-200',
  'bg-cyan-100 text-cyan-800 border-cyan-200',
  'bg-violet-100 text-violet-800 border-violet-200',
];

export function AvatarBadge({
  name,
  seed,
  size = 'md',
  className = '',
}: {
  name: string;
  seed: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const palette = AVATAR_PALETTES[hash % AVATAR_PALETTES.length];
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || '?';

  const sizes = {
    xs: 'h-6 w-6 text-[10px]',
    sm: 'h-7 w-7 text-[11px]',
    md: 'h-9 w-9 text-xs',
    lg: 'h-11 w-11 text-sm',
  };

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full border font-bold ${palette} ${sizes[size]} ${className}`}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}
