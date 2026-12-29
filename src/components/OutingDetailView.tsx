import { useState } from 'react';
import { Car, ReceiptText, Trash2, UtensilsCrossed } from 'lucide-react';
import { formatMoney } from '../domain/currency';
import type { DietaryTag, Friend, Outing, OutingCalculation } from '../domain/types';
import { CabsTab } from './outing/CabsTab';
import { FoodTab } from './outing/FoodTab';
import { SplitTab } from './outing/SplitTab';

type DetailSubTab = 'food' | 'cabs' | 'split';

interface OutingDetailViewProps {
  outing: Outing;
  friends: Friend[];
  calc: OutingCalculation;
  activeRoomId?: string | null;
  onUpdateOuting: (updater: (prev: Outing) => Outing) => void;
  onQuickAddGuest?: (name: string, dietaryTag: DietaryTag) => void;
  onDeleteOuting: () => void;
  onTogglePaid: (transferKey: string) => void;
  onCopyText: (text: string, label: string) => void;
  onNotify: (msg: string) => void;
}

export function OutingDetailView({
  outing,
  friends,
  calc,
  activeRoomId = null,
  onUpdateOuting,
  onQuickAddGuest,
  onDeleteOuting,
  onTogglePaid,
  onCopyText,
  onNotify,
}: OutingDetailViewProps) {
  const [subTab, setSubTab] = useState<DetailSubTab>('food');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const unpaidCount = calc.transfers.filter((t) => !t.isPaid).length;
  const currency = outing.currency ?? 'INR';

  return (
    <div className="space-y-3.5">
      {/* Compact outing total banner */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#E6DFD5] bg-white px-4 py-3 shadow-[0_1px_6px_rgba(28,25,23,0.03)]">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold text-stone-500">
            Food {formatMoney(calc.finalFoodPayablePaise, currency)}
            {calc.cabTotalPaise > 0 ? ` + Cabs ${formatMoney(calc.cabTotalPaise, currency)}` : ''}
          </p>
          <p className="text-xl font-extrabold tracking-tight tabular-nums text-stone-900">
            {formatMoney(calc.grandTotalPaise, currency, { showDecimals: 'always' })}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setConfirmDelete((c) => !c)}
          aria-label="Delete outing"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-stone-400 transition hover:bg-red-50 hover:text-red-700"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      {confirmDelete && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5">
          <span className="text-xs font-bold text-red-900">Delete this outing?</span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-stone-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onDeleteOuting}
              className="rounded-lg bg-red-700 px-2.5 py-1 text-xs font-bold text-white"
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {/* Segmented sub-tabs */}
      <div
        role="tablist"
        aria-label="Outing sections"
        className="grid grid-cols-3 gap-1 rounded-2xl border border-[#E6DFD5] bg-stone-100/90 p-1"
      >
        {(
          [
            { id: 'food', label: 'Food', Icon: UtensilsCrossed, badge: outing.foodItems.length },
            { id: 'cabs', label: 'Cabs', Icon: Car, badge: outing.cabExpenses.length },
            { id: 'split', label: 'Split', Icon: ReceiptText, badge: unpaidCount },
          ] as Array<{ id: DetailSubTab; label: string; Icon: typeof Car; badge: number }>
        ).map(({ id, label, Icon, badge }) => {
          const active = subTab === id;
          return (
            <button
              key={id}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => setSubTab(id)}
              className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition ${
                active
                  ? 'bg-white text-teal-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
              {badge > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                    id === 'split'
                      ? 'bg-amber-100 text-amber-900'
                      : active
                        ? 'bg-teal-100 text-teal-800'
                        : 'bg-stone-200 text-stone-600'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {subTab === 'food' && (
        <FoodTab
          outing={outing}
          friends={friends}
          calc={calc}
          activeRoomId={activeRoomId}
          onUpdateOuting={onUpdateOuting}
          onQuickAddGuest={onQuickAddGuest}
          onNotify={onNotify}
        />
      )}

      {subTab === 'cabs' && (
        <CabsTab
          outing={outing}
          friends={friends}
          calc={calc}
          onUpdateOuting={onUpdateOuting}
          onNotify={onNotify}
        />
      )}

      {subTab === 'split' && (
        <SplitTab
          outing={outing}
          friends={friends}
          calc={calc}
          onTogglePaid={onTogglePaid}
          onCopyText={onCopyText}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
