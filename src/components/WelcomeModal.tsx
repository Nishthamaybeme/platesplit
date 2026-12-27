import { useState } from 'react';
import { ArrowRight, Loader2, Phone, User } from 'lucide-react';
import type { DietaryTag } from '../domain/types';
import { DietDot } from './DietBadge';
import { ModalSheet } from './ModalSheet';

interface WelcomeModalProps {
  open: boolean;
  initialName?: string;
  initialPhone?: string;
  initialDiet?: DietaryTag;
  busy?: boolean;
  inviteRoomName?: string | null;
  onComplete: (data: { name: string; phone: string; dietaryTag: DietaryTag }) => void;
  onSkip: () => void;
}

/**
 * Splitwise-style first-open onboarding:
 * Just Name + Phone Number + Veg/Non-Veg — no emails, no passwords, no localhost redirects.
 */
export function WelcomeModal({
  open,
  initialName = '',
  initialPhone = '',
  initialDiet = 'veg',
  busy = false,
  inviteRoomName = null,
  onComplete,
  onSkip,
}: WelcomeModalProps) {
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState(initialPhone);
  const [dietaryTag, setDietaryTag] = useState<DietaryTag>(initialDiet);
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Enter your name so friends recognize you on bills.');
      return;
    }
    const digits = phone.replace(/[^\d]/g, '');
    if (digits.length > 0 && digits.length < 7) {
      setError('Enter a valid phone number (or leave blank to skip matching).');
      return;
    }
    onComplete({
      name: trimmedName,
      phone: phone.trim(),
      dietaryTag,
    });
  };

  return (
    <ModalSheet
      open={open}
      onClose={onSkip}
      title={inviteRoomName ? `Join ${inviteRoomName}` : 'Welcome to PlateSplit'}
      subtitle={
        inviteRoomName
          ? 'Enter your name & phone number to connect and sync bills live.'
          : 'Enter your name & phone number so friends who add you connect automatically — no email needed.'
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="welcome-name"
            className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500"
          >
            Your Name
          </label>
          <div className="relative flex items-center">
            <User className="pointer-events-none absolute left-3.5 h-4 w-4 text-stone-400" />
            <input
              id="welcome-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError('');
              }}
              placeholder="e.g. Nishtha"
              className="w-full rounded-xl border border-[#DFD7CC] bg-white py-3 pl-10 pr-3.5 text-sm font-semibold text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="welcome-phone"
            className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500"
          >
            Your Phone Number
          </label>
          <div className="relative flex items-center">
            <Phone className="pointer-events-none absolute left-3.5 h-4 w-4 text-stone-400" />
            <input
              id="welcome-phone"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                if (error) setError('');
              }}
              placeholder="e.g. +91 98765 43210"
              className="w-full rounded-xl border border-[#DFD7CC] bg-white py-3 pl-10 pr-3.5 text-sm font-semibold text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
          </div>
          <p className="mt-1 text-[11px] text-stone-500">
            Used only to match squad invites from friends who saved your number. No SMS charges.
          </p>
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
            Default Diet
          </span>
          <div className="grid grid-cols-2 gap-2">
            {(['veg', 'non-veg'] as DietaryTag[]).map((tag) => {
              const selected = dietaryTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setDietaryTag(tag)}
                  className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border text-sm font-bold transition ${
                    selected
                      ? tag === 'veg'
                        ? 'border-green-600 bg-green-50 text-green-900'
                        : 'border-red-600 bg-red-50 text-red-900'
                      : 'border-[#DFD7CC] bg-white text-stone-600'
                  }`}
                >
                  <DietDot tag={tag} size="sm" />
                  {tag === 'veg' ? 'Veg' : 'Non-Veg'}
                </button>
              );
            })}
          </div>
        </div>

        {error && <p className="text-xs font-semibold text-red-600">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
          {busy ? 'Connecting…' : inviteRoomName ? 'Continue & Join Squad' : 'Start Splitting & Syncing'}
        </button>

        <button
          type="button"
          onClick={onSkip}
          className="w-full py-1.5 text-xs font-semibold text-stone-400 hover:text-stone-700"
        >
          Skip for now (use offline only)
        </button>
      </form>
    </ModalSheet>
  );
}
