import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { Friend } from '../domain/types';
import { AvatarBadge, DietDot } from './DietBadge';
import { ModalSheet } from './ModalSheet';

interface CustomAttendeesModalProps {
  open: boolean;
  itemName: string;
  attendeeIds: string[];
  friendsById: Map<string, Friend>;
  initialSelectedIds: string[];
  onClose: () => void;
  onConfirm: (selectedIds: string[]) => void;
}

/**
 * Dedicated popup picker opened whenever the user taps "Custom" on a food item
 * (works identically in manual Add/Edit Item and in Review Scanned Bill).
 */
export function CustomAttendeesModal({
  open,
  itemName,
  attendeeIds,
  friendsById,
  initialSelectedIds,
  onClose,
  onConfirm,
}: CustomAttendeesModalProps) {
  const [selected, setSelected] = useState<string[]>(initialSelectedIds);

  useEffect(() => {
    if (open) {
      const valid = initialSelectedIds.filter((id) => attendeeIds.includes(id));
      setSelected(valid.length > 0 ? valid : [...attendeeIds]);
    }
  }, [open, initialSelectedIds, attendeeIds]);

  const toggle = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title="Who had this item?"
      subtitle={itemName.trim() ? `Split "${itemName.trim()}" among selected people` : 'Choose who shared this item'}
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold uppercase tracking-wider text-stone-500">
            Selected ({selected.length}/{attendeeIds.length})
          </span>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setSelected([...attendeeIds])}
              className="font-bold text-teal-700 hover:underline"
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setSelected([])}
              className="font-semibold text-stone-500 hover:underline"
            >
              Clear
            </button>
          </div>
        </div>

        {attendeeIds.length === 0 ? (
          <p className="rounded-xl border border-dashed border-stone-300 bg-stone-50 px-4 py-6 text-center text-xs text-stone-500">
            No attendees are checked for this outing yet.
          </p>
        ) : (
          <div className="space-y-2">
            {attendeeIds.map((id) => {
              const friend = friendsById.get(id);
              const checked = selected.includes(id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggle(id)}
                  className={`flex min-h-[50px] w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${
                    checked
                      ? 'border-violet-600 bg-violet-50 text-violet-950'
                      : 'border-[#E6DFD5] bg-white text-stone-700 hover:bg-stone-50'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <AvatarBadge name={friend?.name ?? '?'} seed={id} size="sm" />
                    <span className="truncate text-sm font-bold">{friend?.name ?? 'Unknown'}</span>
                    {friend && <DietDot tag={friend.dietaryTag} size="xs" />}
                  </span>
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${
                      checked
                        ? 'border-violet-700 bg-violet-700 text-white'
                        : 'border-stone-300 bg-white'
                    }`}
                  >
                    {checked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] rounded-xl border border-[#DFD7CC] bg-white px-4 text-sm font-semibold text-stone-700 hover:bg-stone-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={() => onConfirm(selected)}
            className="min-h-[46px] flex-1 rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-45"
          >
            Done ({selected.length} selected)
          </button>
        </div>
      </div>
    </ModalSheet>
  );
}
