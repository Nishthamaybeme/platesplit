import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  Pencil,
  Plus,
  ScanLine,
  Trash2,
  Users,
} from 'lucide-react';
import {
  getAvailableAllocationModes,
  getEffectiveDietaryTag,
  hasMixedDiet as checkHasMixedDiet,
} from '../../domain/calculator';
import { CURRENCY_LIST, formatMoney, type CurrencyCode } from '../../domain/currency';
import { createId } from '../../domain/id';
import { computeItemSubtotalPaise } from '../../domain/money';
import type {
  AllocationMode,
  CustomSplitStrategy,
  DietaryTag,
  Discount,
  DiscountScope,
  FoodItem,
  Friend,
  Outing,
  OutingCalculation,
} from '../../domain/types';
import {
  compressReceiptForStorage,
  deleteLocalReceiptPhoto,
  loadLocalReceiptPhoto,
  saveLocalReceiptPhoto,
} from '../../services/receiptStorage';
import { getCloudReceiptSignedUrl, uploadCloudReceiptPhoto } from '../../services/supabaseSync';
import { AmountInput } from '../AmountInput';
import { CustomAttendeesModal } from '../CustomAttendeesModal';
import { AllocationBadge, DietDot, DiscountScopeBadge } from '../DietBadge';
import { ModalSheet } from '../ModalSheet';
import { BillImportSheet, type BillImportPayload } from './BillImportSheet';

interface FoodTabProps {
  outing: Outing;
  friends: Friend[];
  calc: OutingCalculation;
  activeRoomId?: string | null;
  onUpdateOuting: (updater: (prev: Outing) => Outing) => void;
  onQuickAddGuest?: (name: string, dietaryTag: DietaryTag) => void;
  onNotify: (msg: string) => void;
}

const ALLOCATION_MODES: Array<{ id: AllocationMode; label: string; hint: string }> = [
  { id: 'veg', label: 'Veg', hint: 'Only veg attendees' },
  { id: 'non-veg', label: 'Non-Veg', hint: 'Only non-veg' },
  { id: 'all', label: 'Split Equally', hint: 'Everyone attending' },
  { id: 'custom', label: 'Custom', hint: 'Pick specific people' },
];

const DISCOUNT_SCOPES: Array<{ id: DiscountScope; label: string }> = [
  { id: 'all', label: 'Whole bill' },
  { id: 'veg', label: 'Veg only' },
  { id: 'non-veg', label: 'Non-Veg only' },
];

export function FoodTab({
  outing,
  friends,
  calc,
  activeRoomId = null,
  onUpdateOuting,
  onQuickAddGuest,
  onNotify,
}: FoodTabProps) {
  const friendsById = useMemo(() => new Map(friends.map((f) => [f.id, f])), [friends]);
  const currency: CurrencyCode = outing.currency ?? 'INR';

  const [detailsOpen, setDetailsOpen] = useState(outing.attendeeIds.length === 0);
  const [overrideOpen, setOverrideOpen] = useState(calc.hasFinalPaidOverride);
  const [guestNameDraft, setGuestNameDraft] = useState('');
  const [guestDietDraft, setGuestDietDraft] = useState<DietaryTag>('veg');

  // Saved receipt photo preview state
  const [savedPhotoOpen, setSavedPhotoOpen] = useState(false);
  const [savedPhotoUrl, setSavedPhotoUrl] = useState<string | null>(null);
  const [savedPhotoLoading, setSavedPhotoLoading] = useState(false);

  // Item modal state
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<FoodItem | null>(null);
  const [itemName, setItemName] = useState('');
  const [itemQtyText, setItemQtyText] = useState('1');
  const [itemPricePaise, setItemPricePaise] = useState(0);
  const [itemAllocation, setItemAllocation] = useState<AllocationMode>('all');
  const [itemCustomIds, setItemCustomIds] = useState<string[]>([]);
  const [itemCustomStrategy, setItemCustomStrategy] = useState<CustomSplitStrategy>('equal');
  const [itemCustomValues, setItemCustomValues] = useState<Record<string, number>>({});
  const [itemPayerId, setItemPayerId] = useState('');
  const [itemGstPercent, setItemGstPercent] = useState<number | null>(5);
  const [itemError, setItemError] = useState('');

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    if (!savedPhotoOpen) return undefined;
    if (!outing.hasLocalReceiptPhoto && !outing.receiptPhotoPath) {
      setSavedPhotoUrl(null);
      return undefined;
    }
    setSavedPhotoLoading(true);
    void (async () => {
      try {
        if (outing.hasLocalReceiptPhoto) {
          const blob = await loadLocalReceiptPhoto(outing.id);
          if (blob && active) {
            objectUrl = URL.createObjectURL(blob);
            setSavedPhotoUrl(objectUrl);
            setSavedPhotoLoading(false);
            return;
          }
        }
        if (outing.receiptPhotoPath) {
          const signed = await getCloudReceiptSignedUrl(outing.receiptPhotoPath);
          if (signed && active) {
            setSavedPhotoUrl(signed);
            setSavedPhotoLoading(false);
            return;
          }
        }
        if (active) setSavedPhotoUrl(null);
      } finally {
        if (active) setSavedPhotoLoading(false);
      }
    })();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [savedPhotoOpen, outing.id, outing.hasLocalReceiptPhoto, outing.receiptPhotoPath]);

  // Discount modal state
  const [discModalOpen, setDiscModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [customPickerOpen, setCustomPickerOpen] = useState(false);
  const [discLabel, setDiscLabel] = useState('');
  const [discAmountPaise, setDiscAmountPaise] = useState(0);
  const [discScope, setDiscScope] = useState<DiscountScope>('all');

  const sortedFriends = useMemo(
    () => [...friends].sort((a, b) => Number(b.isPayer) - Number(a.isPayer) || a.name.localeCompare(b.name)),
    [friends],
  );

  const openAddItem = () => {
    setEditingItem(null);
    setItemName('');
    setItemQtyText('1');
    setItemPricePaise(0);
    setItemAllocation('all');
    setItemCustomIds([...outing.attendeeIds]);
    setItemCustomStrategy('equal');
    setItemCustomValues({});
    setItemPayerId('');
    setItemGstPercent(
      outing.charges.autoTaxPercent !== null && outing.charges.autoTaxPercent !== undefined
        ? outing.charges.autoTaxPercent
        : outing.charges.taxPaise > 0
          ? null
          : 5,
    );
    setItemError('');
    setItemModalOpen(true);
  };

  const openEditItem = (item: FoodItem) => {
    setEditingItem(item);
    setItemName(item.name);
    setItemQtyText(String(item.qty));
    setItemPricePaise(item.unitPricePaise);
    setItemAllocation(item.allocation);
    setItemCustomIds(
      item.customAttendeeIds.length > 0 ? [...item.customAttendeeIds] : [...outing.attendeeIds],
    );
    setItemCustomStrategy(item.customSplitStrategy ?? 'equal');
    setItemCustomValues(item.customSplitValues ? { ...item.customSplitValues } : {});
    setItemPayerId(item.payerId && item.payerId !== outing.payerId ? item.payerId : '');
    setItemGstPercent(
      typeof item.gstPercent === 'number' && Number.isFinite(item.gstPercent)
        ? item.gstPercent
        : outing.charges.autoTaxPercent !== null && outing.charges.autoTaxPercent !== undefined
          ? outing.charges.autoTaxPercent
          : null,
    );
    setItemError('');
    setItemModalOpen(true);
  };

  const parsedQty = Math.max(0, Number.parseFloat(itemQtyText) || 0);
  const previewLineTotal = computeItemSubtotalPaise(parsedQty, itemPricePaise);
  const previewGstPaise =
    itemGstPercent !== null ? Math.round((previewLineTotal * itemGstPercent) / 100) : 0;

  const handleSaveItem = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = itemName.trim();
    if (!trimmed) {
      setItemError('Enter an item name.');
      return;
    }
    if (parsedQty <= 0) {
      setItemError('Quantity must be greater than 0.');
      return;
    }
    if (itemAllocation === 'custom' && itemCustomIds.length === 0) {
      setItemError('Select at least one attendee for a Custom item.');
      return;
    }

    const nextItem: FoodItem = {
      id: editingItem?.id ?? createId('i'),
      name: trimmed,
      qty: parsedQty,
      unitPricePaise: itemPricePaise,
      allocation: itemAllocation,
      customAttendeeIds: itemAllocation === 'custom' ? itemCustomIds : [],
      ...(itemAllocation === 'custom' && itemCustomStrategy !== 'equal'
        ? { customSplitStrategy: itemCustomStrategy, customSplitValues: itemCustomValues }
        : {}),
      ...(itemPayerId && itemPayerId !== outing.payerId ? { payerId: itemPayerId } : {}),
      ...(itemGstPercent !== null ? { gstPercent: itemGstPercent } : {}),
    };

    onUpdateOuting((prev) => ({
      ...prev,
      foodItems: editingItem
        ? prev.foodItems.map((it) => (it.id === editingItem.id ? nextItem : it))
        : [...prev.foodItems, nextItem],
    }));

    setItemModalOpen(false);
    onNotify(editingItem ? `Updated ${trimmed}` : `Added ${trimmed}`);
  };

  const handleDeleteItem = (itemId: string) => {
    onUpdateOuting((prev) => ({
      ...prev,
      foodItems: prev.foodItems.filter((it) => it.id !== itemId),
    }));
  };

  const handleAddDiscount = (e: React.FormEvent) => {
    e.preventDefault();
    if (discAmountPaise <= 0) return;
    const discount: Discount = {
      id: createId('d'),
      label: discLabel.trim() || (discScope === 'all' ? 'Whole-bill discount' : `${discScope === 'veg' ? 'Veg' : 'Non-Veg'} offer`),
      amountPaise: discAmountPaise,
      scope: discScope,
    };
    onUpdateOuting((prev) => ({
      ...prev,
      charges: {
        ...prev.charges,
        discounts: [...prev.charges.discounts, discount],
      },
    }));
    setDiscModalOpen(false);
    setDiscLabel('');
    setDiscAmountPaise(0);
    setDiscScope('all');
    onNotify('Discount added');
  };

  const toggleAttendee = (friendId: string) => {
    onUpdateOuting((prev) => {
      const exists = prev.attendeeIds.includes(friendId);
      const nextAttendeeIds = exists
        ? prev.attendeeIds.filter((id) => id !== friendId)
        : [...prev.attendeeIds, friendId];
      return { ...prev, attendeeIds: nextAttendeeIds };
    });
  };

  const toggleDietaryOverride = (friendId: string) => {
    const baseTag = friendsById.get(friendId)?.dietaryTag ?? 'veg';
    const current = getEffectiveDietaryTag(outing, friendId, friendsById);
    const next: DietaryTag = current === 'veg' ? 'non-veg' : 'veg';

    onUpdateOuting((prev) => {
      const overrides = { ...(prev.dietaryOverrides ?? {}) };
      if (next === baseTag) {
        delete overrides[friendId];
      } else {
        overrides[friendId] = next;
      }
      return {
        ...prev,
        dietaryOverrides: Object.keys(overrides).length > 0 ? overrides : undefined,
      };
    });
  };

  const applyGstPercent = (pct: number) => {
    const base = calc.eligibleFoodSubtotalPaise;
    const taxPaise = Math.round((base * pct) / 100);
    onUpdateOuting((prev) => ({
      ...prev,
      foodItems: prev.foodItems.map((it) =>
        it.gstPercent !== undefined ? { ...it, gstPercent: undefined } : it,
      ),
      charges: { ...prev.charges, autoTaxPercent: pct, taxPaise },
    }));
  };

  const handleBillImport = (payload: BillImportPayload) => {
    onUpdateOuting((prev) => {
      const nextItems = payload.replaceExisting
        ? payload.items
        : [...prev.foodItems, ...payload.items];
      const c = payload.charges;
      const nextCharges = c
        ? {
            ...prev.charges,
            ...(c.autoTaxPercent !== undefined
              ? { autoTaxPercent: c.autoTaxPercent, taxPaise: c.taxPaise ?? 0 }
              : c.taxPaise !== undefined
                ? { taxPaise: c.taxPaise, autoTaxPercent: null }
                : {}),
            ...(c.deliveryFeePaise !== undefined ? { deliveryFeePaise: c.deliveryFeePaise } : {}),
            ...(c.serviceFeePaise !== undefined ? { serviceFeePaise: c.serviceFeePaise } : {}),
            ...(c.packagingFeePaise !== undefined ? { packagingFeePaise: c.packagingFeePaise } : {}),
            ...(c.discounts !== undefined
              ? {
                  discounts: payload.replaceExisting
                    ? c.discounts
                    : [...prev.charges.discounts, ...c.discounts],
                }
              : {}),
            ...(c.finalPaidOverridePaise !== undefined
              ? { finalPaidOverridePaise: c.finalPaidOverridePaise }
              : {}),
          }
        : prev.charges;

      return {
        ...prev,
        foodItems: nextItems,
        charges: nextCharges,
      };
    });

    if (payload.sourceFile) {
      const file = payload.sourceFile;
      void (async () => {
        const compressed = await compressReceiptForStorage(file);
        const savedLocal = await saveLocalReceiptPhoto(outing.id, compressed);
        const cloudPath = activeRoomId
          ? await uploadCloudReceiptPhoto(activeRoomId, outing.id, compressed)
          : null;
        if (savedLocal || cloudPath) {
          onUpdateOuting((prev) => ({
            ...prev,
            ...(savedLocal ? { hasLocalReceiptPhoto: true } : {}),
            ...(cloudPath ? { receiptPhotoPath: cloudPath } : {}),
          }));
        }
      })();
    }

    onNotify(`Imported ${payload.items.length} ${payload.items.length === 1 ? 'item' : 'items'} from bill`);
  };

  const itemBreakdownMap = useMemo(
    () => new Map(calc.itemBreakdowns.map((b) => [b.itemId, b])),
    [calc.itemBreakdowns],
  );

  const foodPayerLabel = useMemo(() => {
    const ids = new Set<string>();
    for (const item of outing.foodItems) {
      const pid = item.payerId || outing.payerId;
      if (pid) ids.add(pid);
    }
    if (ids.size === 0 && outing.payerId) ids.add(outing.payerId);
    const names = Array.from(ids).map((id) => friendsById.get(id)?.name ?? 'Unknown');
    if (names.length === 0) return 'None';
    if (names.length === 1) return names[0];
    if (names.length === 2) return `${names[0]} & ${names[1]}`;
    return `${names[0]} + ${names.length - 1} others`;
  }, [outing.foodItems, outing.payerId, friendsById]);

  const hasMixedDiet = checkHasMixedDiet(
    calc.vegAttendeeIds.length,
    calc.nonVegAttendeeIds.length,
  );
  const availableAllocationModes = useMemo(() => {
    const allowed = new Set(
      getAvailableAllocationModes(
        calc.vegAttendeeIds.length,
        calc.nonVegAttendeeIds.length,
        editingItem ? itemAllocation : undefined,
      ),
    );
    return ALLOCATION_MODES.filter((m) => allowed.has(m.id));
  }, [calc.vegAttendeeIds.length, calc.nonVegAttendeeIds.length, editingItem, itemAllocation]);

  const dietSummaryText = hasMixedDiet
    ? `${calc.vegAttendeeIds.length} Veg · ${calc.nonVegAttendeeIds.length} Non-Veg`
    : calc.vegAttendeeIds.length > 0
      ? 'All Veg · Equal or Custom split'
      : calc.nonVegAttendeeIds.length > 0
        ? 'All Non-Veg · Equal or Custom split'
        : 'Add attendees';

  return (
    <div className="space-y-4 pb-6">
      {/* Collapsible outing details & attendees */}
      <section className="overflow-hidden rounded-2xl border border-[#E6DFD5] bg-white shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <button
          type="button"
          onClick={() => setDetailsOpen((o) => !o)}
          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <Users className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-bold text-stone-900">
                {outing.attendeeIds.length} Attending · Paid by {foodPayerLabel}
              </p>
              <p className="text-[11px] text-stone-500">
                {dietSummaryText} · Tap to edit
              </p>
            </div>
          </div>
          {detailsOpen ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-stone-400" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-stone-400" />
          )}
        </button>

        {detailsOpen && (
          <div className="space-y-3 border-t border-stone-100 bg-stone-50/50 px-4 py-3.5">
            <div className="grid grid-cols-1 gap-2.5">
              <div>
                <label htmlFor="detail-title" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-stone-500">
                  Title
                </label>
                <input
                  id="detail-title"
                  type="text"
                  value={outing.title}
                  onChange={(e) => onUpdateOuting((prev) => ({ ...prev, title: e.target.value }))}
                  className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3 py-2 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="detail-date" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-stone-500">
                    Date
                  </label>
                  <input
                    id="detail-date"
                    type="date"
                    value={outing.date}
                    onChange={(e) => onUpdateOuting((prev) => ({ ...prev, date: e.target.value }))}
                    className="w-full rounded-xl border border-[#DFD7CC] bg-white px-2.5 py-2 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="detail-payer" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-stone-500">
                    Bill Payer
                  </label>
                  <select
                    id="detail-payer"
                    value={outing.payerId}
                    onChange={(e) => onUpdateOuting((prev) => ({ ...prev, payerId: e.target.value }))}
                    className="w-full rounded-xl border border-[#DFD7CC] bg-white px-2.5 py-2 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                  >
                    {sortedFriends.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}{f.isPayer ? ' (Payer)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="detail-currency" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-stone-500">
                  Currency
                </label>
                <select
                  id="detail-currency"
                  value={currency}
                  onChange={(e) =>
                    onUpdateOuting((prev) => ({ ...prev, currency: e.target.value as CurrencyCode }))
                  }
                  className="w-full rounded-xl border border-[#DFD7CC] bg-white px-2.5 py-2 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                >
                  {CURRENCY_LIST.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                  Attendees (tap diet icon to override today)
                </span>
              </div>
              <div className="space-y-1.5">
                {friends.map((friend) => {
                  const checked = outing.attendeeIds.includes(friend.id);
                  const effTag = getEffectiveDietaryTag(outing, friend.id, friendsById);
                  const isOverridden = effTag !== friend.dietaryTag;

                  return (
                    <div
                      key={friend.id}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 transition ${
                        checked ? 'border-teal-300 bg-white' : 'border-[#E6DFD5] bg-stone-50/80 opacity-75'
                      }`}
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAttendee(friend.id)}
                          className="h-4 w-4 rounded accent-teal-700"
                        />
                        <span className="truncate text-sm font-semibold text-stone-900">
                          {friend.name}
                        </span>
                        {friend.isGuest && !friend.userId && (
                          <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-900">
                            Guest
                          </span>
                        )}
                      </label>
                      {checked && (
                        <button
                          type="button"
                          onClick={() => toggleDietaryOverride(friend.id)}
                          title="Toggle Veg / Non-Veg for this outing only"
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold transition ${
                            effTag === 'veg'
                              ? 'border-green-200 bg-green-50 text-green-800'
                              : 'border-red-200 bg-red-50 text-red-800'
                          }`}
                        >
                          <DietDot tag={effTag} size="xs" />
                          {effTag === 'veg' ? 'Veg' : 'NV'}
                          {isOverridden ? '*' : ''}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {onQuickAddGuest && (
                <div className="mt-2.5 flex items-center gap-1.5 rounded-xl border border-dashed border-amber-300 bg-amber-50/50 p-2">
                  <input
                    type="text"
                    value={guestNameDraft}
                    onChange={(e) => setGuestNameDraft(e.target.value)}
                    placeholder="Quick add guest / +1 name"
                    className="min-w-0 flex-1 rounded-lg border border-[#DFD7CC] bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setGuestDietDraft((d) => (d === 'veg' ? 'non-veg' : 'veg'))
                    }
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[#DFD7CC] bg-white px-2 text-[10px] font-bold text-stone-700"
                    title="Toggle guest diet"
                  >
                    <DietDot tag={guestDietDraft} size="xs" />
                    {guestDietDraft === 'veg' ? 'Veg' : 'NV'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = guestNameDraft.trim();
                      if (!trimmed) return;
                      onQuickAddGuest(trimmed, guestDietDraft);
                      setGuestNameDraft('');
                    }}
                    className="h-8 shrink-0 rounded-lg bg-amber-700 px-2.5 text-[11px] font-bold text-white hover:bg-amber-800"
                  >
                    + Guest
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Food warnings */}
      {calc.warnings
        .filter((w) => w.code !== 'unallocated_cab')
        .map((warning, idx) => (
          <div
            key={`${warning.code}-${idx}`}
            className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>{warning.message}</span>
          </div>
        ))}

      {/* Saved receipt photo viewer (IndexedDB local or Supabase Storage cloud) */}
      {(outing.hasLocalReceiptPhoto || outing.receiptPhotoPath) && (
        <section className="overflow-hidden rounded-2xl border border-[#E6DFD5] bg-white shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
          <button
            type="button"
            onClick={() => setSavedPhotoOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-bold text-stone-800"
          >
            <span className="flex items-center gap-2">
              <ImageIcon className="h-4 w-4 text-teal-700" />
              Saved Bill Photo {outing.receiptPhotoPath ? '(Cloud Synced)' : '(On Device)'}
            </span>
            {savedPhotoOpen ? <ChevronUp className="h-4 w-4 text-stone-400" /> : <ChevronDown className="h-4 w-4 text-stone-400" />}
          </button>
          {savedPhotoOpen && (
            <div className="space-y-2 border-t border-stone-100 bg-stone-50 p-3">
              {savedPhotoLoading ? (
                <p className="py-4 text-center text-xs text-stone-500">Loading saved photo…</p>
              ) : savedPhotoUrl ? (
                <img
                  src={savedPhotoUrl}
                  alt="Saved receipt"
                  className="max-h-72 w-full rounded-xl object-contain"
                />
              ) : (
                <p className="py-4 text-center text-xs text-stone-500">
                  Photo is not available on this device.
                </p>
              )}
              <button
                type="button"
                onClick={() => {
                  void deleteLocalReceiptPhoto(outing.id);
                  setSavedPhotoUrl(null);
                  setSavedPhotoOpen(false);
                  onUpdateOuting((prev) => ({ ...prev, hasLocalReceiptPhoto: false }));
                  onNotify('Removed local bill photo');
                }}
                className="w-full rounded-lg border border-red-200 bg-white py-1.5 text-[11px] font-bold text-red-700 hover:bg-red-50"
              >
                Remove local copy
              </button>
            </div>
          )}
        </section>
      )}

      {/* Food items section */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-stone-500">
              Food Bill Items ({outing.foodItems.length})
            </h3>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-teal-300 bg-teal-50 px-2.5 text-xs font-bold text-teal-900 shadow-xs transition hover:bg-teal-100 active:scale-[0.98]"
            >
              <ScanLine className="h-3.5 w-3.5" />
              Scan Bill
            </button>
            <button
              type="button"
              onClick={openAddItem}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-teal-700 px-3 text-xs font-bold text-white shadow-xs transition hover:bg-teal-800 active:scale-[0.98]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2.6} />
              Add Item
            </button>
          </div>
        </div>

        {outing.foodItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#D8CFC3] bg-white/70 px-5 py-7 text-center">
            <p className="text-sm font-semibold text-stone-700">No food items added yet</p>
            <p className="mt-1 text-xs text-stone-500">
              Upload a bill photo/screenshot, paste invoice text, or add dishes manually.
            </p>
            <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-teal-700 px-4 text-xs font-bold text-white shadow-xs transition hover:bg-teal-800"
              >
                <ScanLine className="h-4 w-4" />
                Upload / Scan Bill
              </button>
              <button
                type="button"
                onClick={openAddItem}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#DFD7CC] bg-white px-4 text-xs font-bold text-stone-700 transition hover:bg-stone-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Manually
              </button>
            </div>
          </div>
        ) : (
          <ul className="space-y-2">
            {outing.foodItems.map((item) => {
              const subtotal = computeItemSubtotalPaise(item.qty, item.unitPricePaise);
              const breakdown = itemBreakdownMap.get(item.id);
              const recipientCount = breakdown?.recipientIds.length ?? 0;

              return (
                <li
                  key={item.id}
                  className="rounded-2xl border border-[#E6DFD5] bg-white p-3.5 shadow-[0_1px_6px_rgba(28,25,23,0.03)]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-stone-900">{item.name}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium tabular-nums text-stone-500">
                          {item.qty} × {formatMoney(item.unitPricePaise, currency)}
                        </span>
                        <AllocationBadge mode={item.allocation} count={recipientCount} />
                        {typeof item.gstPercent === 'number' && (
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                              item.gstPercent === 0
                                ? 'bg-stone-100 text-stone-600'
                                : 'bg-teal-50 text-teal-800'
                            }`}
                          >
                            {item.gstPercent === 0 ? '0% GST' : `+${item.gstPercent}% GST`}
                          </span>
                        )}
                        {item.payerId && item.payerId !== outing.payerId && (
                          <span className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold text-teal-800">
                            Paid by {friendsById.get(item.payerId)?.name ?? '?'}
                          </span>
                        )}
                        {item.allocation === 'custom' && item.customSplitStrategy && item.customSplitStrategy !== 'equal' && (
                          <span className="rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-violet-900">
                            {item.customSplitStrategy}
                          </span>
                        )}
                        {item.allocation === 'custom' && recipientCount > 0 && (
                          <span className="truncate text-[11px] text-stone-400">
                            {breakdown!.recipientIds
                              .map((id) => friendsById.get(id)?.name ?? '?')
                              .join(', ')}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <span className="mr-1 text-sm font-extrabold tabular-nums text-stone-900">
                        {formatMoney(subtotal, currency)}
                      </span>
                      <button
                        type="button"
                        onClick={() => openEditItem(item)}
                        aria-label={`Edit ${item.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 hover:bg-stone-100 hover:text-stone-900"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteItem(item.id)}
                        aria-label={`Delete ${item.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Taxes, Fees & Discounts */}
      <section className="space-y-3.5 rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-stone-500">
            Taxes, Fees & Discounts
          </h3>
          <span className="text-xs font-bold tabular-nums text-stone-800">
            Subtotal {formatMoney(calc.foodSubtotalPaise, currency)}
          </span>
        </div>

        {/* Tax / GST */}
        <div>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="charge-tax" className="flex items-center gap-1.5 text-xs font-bold text-stone-700">
              <span>GST / Tax</span>
              {calc.hasPerItemGst ? (
                <span className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold text-teal-800">
                  Per item
                </span>
              ) : (
                calc.autoTaxPercent !== null && (
                  <span className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold text-teal-800">
                    Auto {calc.autoTaxPercent}%
                  </span>
                )
              )}
            </label>
            <div className="flex gap-1">
              {[0, 5, 12, 18].map((pct) => {
                const isActive = !calc.hasPerItemGst && calc.autoTaxPercent === pct;
                return (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => applyGstPercent(pct)}
                    className={`rounded-lg px-2 py-0.5 text-[11px] font-bold transition ${
                      isActive
                        ? 'bg-teal-700 text-white'
                        : 'bg-stone-100 text-stone-600 hover:bg-teal-100 hover:text-teal-900'
                    }`}
                  >
                    {pct}%
                  </button>
                );
              })}
            </div>
          </div>
          <AmountInput
            id="charge-tax"
            currency={currency}
            ariaLabel="GST or Tax amount"
            valuePaise={calc.taxPaise}
            onChangePaise={(paise) =>
              onUpdateOuting((prev) => ({
                ...prev,
                foodItems: prev.foodItems.map((it) =>
                  it.gstPercent !== undefined ? { ...it, gstPercent: undefined } : it,
                ),
                charges: { ...prev.charges, autoTaxPercent: null, taxPaise: paise },
              }))
            }
          />
        </div>

        {/* Delivery / Service / Packaging */}
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label htmlFor="charge-delivery" className="mb-1 block text-[11px] font-bold text-stone-600">
              Delivery
            </label>
            <AmountInput
              id="charge-delivery"
              currency={currency}
              ariaLabel="Delivery fee"
              valuePaise={outing.charges.deliveryFeePaise}
              onChangePaise={(paise) =>
                onUpdateOuting((prev) => ({
                  ...prev,
                  charges: { ...prev.charges, deliveryFeePaise: paise },
                }))
              }
            />
          </div>
          <div>
            <label htmlFor="charge-service" className="mb-1 block text-[11px] font-bold text-stone-600">
              Service
            </label>
            <AmountInput
              id="charge-service"
              currency={currency}
              ariaLabel="Service fee"
              valuePaise={outing.charges.serviceFeePaise}
              onChangePaise={(paise) =>
                onUpdateOuting((prev) => ({
                  ...prev,
                  charges: { ...prev.charges, serviceFeePaise: paise },
                }))
              }
            />
          </div>
          <div>
            <label htmlFor="charge-pkg" className="mb-1 block text-[11px] font-bold text-stone-600">
              Packaging
            </label>
            <AmountInput
              id="charge-pkg"
              currency={currency}
              ariaLabel="Packaging fee"
              valuePaise={outing.charges.packagingFeePaise}
              onChangePaise={(paise) =>
                onUpdateOuting((prev) => ({
                  ...prev,
                  charges: { ...prev.charges, packagingFeePaise: paise },
                }))
              }
            />
          </div>
        </div>

        {/* Discounts */}
        <div className="space-y-2 border-t border-stone-100 pt-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-stone-700">
              Discounts ({outing.charges.discounts.length})
            </span>
            <button
              type="button"
              onClick={() => setDiscModalOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-stone-100 px-2.5 py-1 text-[11px] font-bold text-stone-700 transition hover:bg-teal-100 hover:text-teal-900"
            >
              <Plus className="h-3 w-3" />
              Add Discount
            </button>
          </div>

          {outing.charges.discounts.length > 0 && (
            <ul className="space-y-1.5">
              {outing.charges.discounts.map((d) => (
                <li
                  key={d.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-xs font-semibold text-stone-800">{d.label}</span>
                    <DiscountScopeBadge scope={d.scope} />
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="text-xs font-extrabold tabular-nums text-green-700">
                      -{formatMoney(d.amountPaise, currency)}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove discount ${d.label}`}
                      onClick={() =>
                        onUpdateOuting((prev) => ({
                          ...prev,
                          charges: {
                            ...prev.charges,
                            discounts: prev.charges.discounts.filter((item) => item.id !== d.id),
                          },
                        }))
                      }
                      className="rounded-lg p-1 text-stone-400 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Optional final paid override */}
        <div className="border-t border-stone-100 pt-2.5">
          <button
            type="button"
            onClick={() => setOverrideOpen((o) => !o)}
            className="flex w-full items-center justify-between text-xs font-semibold text-stone-500 hover:text-stone-800"
          >
            <span>Actual amount paid override (for card rounding)</span>
            {overrideOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          {overrideOpen && (
            <div className="mt-2 space-y-1.5">
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  <AmountInput
                    currency={currency}
                    ariaLabel="Actual paid override"
                    allowEmptyNull
                    placeholder={String(currency === 'JPY' ? calc.computedFinalPayablePaise : calc.computedFinalPayablePaise / 100)}
                    valuePaise={outing.charges.finalPaidOverridePaise ?? null}
                    onChangePaise={() => undefined}
                    onChangeNullablePaise={(paise) =>
                      onUpdateOuting((prev) => ({
                        ...prev,
                        charges: { ...prev.charges, finalPaidOverridePaise: paise },
                      }))
                    }
                  />
                </div>
                {calc.hasFinalPaidOverride && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateOuting((prev) => ({
                        ...prev,
                        charges: { ...prev.charges, finalPaidOverridePaise: null },
                      }))
                    }
                    className="min-h-[42px] rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 text-xs font-bold text-stone-600"
                  >
                    Clear
                  </button>
                )}
              </div>
              <p className="text-[11px] text-stone-500">
                Computed total: {formatMoney(calc.computedFinalPayablePaise, currency, { showDecimals: 'always' })}. Leave blank to use computed total.
              </p>
            </div>
          )}
        </div>

        {/* Live Multiplier summary */}
        <div className="rounded-xl border border-teal-200 bg-teal-50/80 px-3.5 py-3">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-teal-800">
                Food Tax Multiplier
              </p>
              <p className="mt-0.5 text-[11px] tabular-nums text-teal-900/80">
                {formatMoney(calc.finalFoodPayablePaise, currency, { showDecimals: 'always' })} ÷{' '}
                {formatMoney(calc.eligibleFoodSubtotalPaise, currency, { showDecimals: 'always' })}
              </p>
            </div>
            <span className="text-xl font-extrabold tabular-nums text-teal-950">
              ×{calc.multiplier.toFixed(4)}
            </span>
          </div>
        </div>
      </section>

      {/* Food item modal */}
      <ModalSheet
        open={itemModalOpen}
        onClose={() => setItemModalOpen(false)}
        title={editingItem ? 'Edit Food Item' : 'Add Food Item'}
        subtitle="Line total = Qty × Unit Price."
      >
        <form onSubmit={handleSaveItem} className="space-y-4">
          <div>
            <label htmlFor="item-name" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Dish / Item Name
            </label>
            <input
              id="item-name"
              type="text"
              autoFocus
              value={itemName}
              onChange={(e) => {
                setItemName(e.target.value);
                if (itemError) setItemError('');
              }}
              placeholder="e.g. Paneer Tikka"
              className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
          </div>

          <div className="grid grid-cols-5 gap-3">
            <div className="col-span-2">
              <label htmlFor="item-qty" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                Qty
              </label>
              <input
                id="item-qty"
                type="number"
                step="any"
                min="0.1"
                value={itemQtyText}
                onChange={(e) => setItemQtyText(e.target.value)}
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3 py-2.5 text-sm font-bold tabular-nums text-stone-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>
            <div className="col-span-3">
              <label htmlFor="item-price" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                Unit Price
              </label>
              <AmountInput
                id="item-price"
                currency={currency}
                ariaLabel="Item unit price"
                valuePaise={itemPricePaise}
                onChangePaise={setItemPricePaise}
              />
            </div>
          </div>

          <div className="space-y-1 rounded-xl bg-stone-100 px-3.5 py-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-stone-600">Line Subtotal</span>
              <span className="font-bold tabular-nums text-stone-800">
                {formatMoney(previewLineTotal, currency, { showDecimals: 'always' })}
              </span>
            </div>
            {itemGstPercent !== null ? (
              <div className="flex items-center justify-between border-t border-stone-200/80 pt-1">
                <span className="font-semibold text-stone-600">
                  {itemGstPercent === 0 ? 'GST (included / 0%)' : `+ ${itemGstPercent}% GST`}
                </span>
                <span className="text-sm font-extrabold tabular-nums text-teal-900">
                  {formatMoney(previewLineTotal + previewGstPaise, currency, { showDecimals: 'always' })}
                </span>
              </div>
            ) : (
              <div className="flex items-center justify-between border-t border-stone-200/80 pt-1">
                <span className="font-semibold text-stone-500">Uses bill GST amount</span>
                <span className="text-xs font-bold tabular-nums text-stone-700">
                  + bill share
                </span>
              </div>
            )}
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              GST for this item
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {[0, 5, 12, 18].map((pct) => {
                const selected = itemGstPercent === pct;
                return (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setItemGstPercent(pct)}
                    className={`flex min-h-[40px] flex-col items-center justify-center rounded-xl border px-1 text-xs font-bold transition ${
                      selected
                        ? 'border-teal-600 bg-teal-50 text-teal-950'
                        : 'border-[#DFD7CC] bg-white text-stone-600 hover:bg-stone-50'
                    }`}
                  >
                    <span>{pct}%</span>
                    <span className="text-[9px] font-semibold opacity-70">
                      {pct === 0 ? 'Incl.' : 'Extra'}
                    </span>
                  </button>
                );
              })}
            </div>
            {outing.charges.autoTaxPercent === null && outing.charges.taxPaise > 0 && (
              <button
                type="button"
                onClick={() => setItemGstPercent(null)}
                className={`mt-1.5 w-full rounded-lg border px-2 py-1 text-[11px] font-bold transition ${
                  itemGstPercent === null
                    ? 'border-teal-600 bg-teal-50 text-teal-900'
                    : 'border-stone-200 bg-white text-stone-500'
                }`}
              >
                Use bill GST ({formatMoney(outing.charges.taxPaise, currency)})
              </button>
            )}
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Assign To
            </span>
            <div className="grid grid-cols-2 gap-2">
              {availableAllocationModes.map((mode) => {
                const selected = itemAllocation === mode.id;
                const count =
                  mode.id === 'veg'
                    ? calc.vegAttendeeIds.length
                    : mode.id === 'non-veg'
                      ? calc.nonVegAttendeeIds.length
                      : mode.id === 'all'
                        ? outing.attendeeIds.length
                        : itemCustomIds.length;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      if (mode.id === 'custom') {
                        setItemAllocation('custom');
                        setCustomPickerOpen(true);
                      } else {
                        setItemAllocation(mode.id);
                      }
                    }}
                    className={`flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition ${
                      selected
                        ? mode.id === 'veg'
                          ? 'border-green-600 bg-green-50 text-green-950'
                          : mode.id === 'non-veg'
                            ? 'border-red-600 bg-red-50 text-red-950'
                            : mode.id === 'custom'
                              ? 'border-violet-600 bg-violet-50 text-violet-950'
                              : 'border-sky-600 bg-sky-50 text-sky-950'
                        : 'border-[#DFD7CC] bg-white text-stone-700 hover:bg-stone-50'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 text-sm font-bold">
                      {(mode.id === 'veg' || mode.id === 'non-veg') && <DietDot tag={mode.id} size="xs" />}
                      {mode.label}
                      <span className="text-xs font-semibold opacity-70">({count})</span>
                    </span>
                    <span className="text-[11px] opacity-75">{mode.hint}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {itemAllocation === 'custom' && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50/50 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-violet-800">
                  Selected ({itemCustomIds.length})
                </p>
                <p className="truncate text-xs font-semibold text-violet-950">
                  {itemCustomIds.length > 0
                    ? itemCustomIds.map((id) => friendsById.get(id)?.name ?? '?').join(', ')
                    : 'No one selected yet'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustomPickerOpen(true)}
                className="shrink-0 rounded-lg bg-violet-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-violet-800"
              >
                Choose
              </button>
            </div>
          )}

          <div>
            <label htmlFor="item-payer" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Paid By (Optional)
            </label>
            <select
              id="item-payer"
              value={itemPayerId}
              onChange={(e) => setItemPayerId(e.target.value)}
              className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            >
              <option value="">
                Bill payer ({friendsById.get(outing.payerId)?.name ?? 'Primary'})
              </option>
              {sortedFriends
                .filter((f) => f.id !== outing.payerId)
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </select>
          </div>

          {itemError && <p className="text-xs font-semibold text-red-600">{itemError}</p>}

          <button
            type="submit"
            className="min-h-[48px] w-full rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800"
          >
            {editingItem ? 'Save Item' : 'Add Item to Bill'}
          </button>
        </form>
      </ModalSheet>

      {/* Discount modal */}
      <ModalSheet
        open={discModalOpen}
        onClose={() => setDiscModalOpen(false)}
        title="Add Discount"
        subtitle="Whole-bill discounts scale with GST & fees. Veg/Non-Veg offers reduce only that group's eligible subtotal."
      >
        <form onSubmit={handleAddDiscount} className="space-y-4">
          <div>
            <label htmlFor="disc-label" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Label
            </label>
            <input
              id="disc-label"
              type="text"
              autoFocus
              value={discLabel}
              onChange={(e) => setDiscLabel(e.target.value)}
              placeholder="e.g. HDFC 10% Off or Veg Combo"
              className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
          </div>

          <div>
            <label htmlFor="disc-amount" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Discount Amount
            </label>
            <AmountInput
              id="disc-amount"
              currency={currency}
              ariaLabel="Discount amount"
              valuePaise={discAmountPaise}
              onChangePaise={setDiscAmountPaise}
            />
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Applies To
            </span>
            <div className="grid grid-cols-3 gap-2">
              {DISCOUNT_SCOPES.map((scope) => {
                const active = discScope === scope.id;
                return (
                  <button
                    key={scope.id}
                    type="button"
                    onClick={() => setDiscScope(scope.id)}
                    className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-2 text-xs font-bold transition ${
                      active
                        ? scope.id === 'veg'
                          ? 'border-green-600 bg-green-50 text-green-900'
                          : scope.id === 'non-veg'
                            ? 'border-red-600 bg-red-50 text-red-900'
                            : 'border-teal-600 bg-teal-50 text-teal-900'
                        : 'border-[#DFD7CC] bg-white text-stone-600'
                    }`}
                  >
                    {scope.label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={discAmountPaise <= 0}
            className="min-h-[48px] w-full rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-50"
          >
            Apply Discount
          </button>
        </form>
      </ModalSheet>

      <BillImportSheet
        open={importOpen}
        onClose={() => setImportOpen(false)}
        existingItemCount={outing.foodItems.length}
        attendeeIds={outing.attendeeIds}
        friends={friends}
        dietaryOverrides={outing.dietaryOverrides}
        currency={currency}
        onApplyImport={handleBillImport}
      />

      <CustomAttendeesModal
        open={customPickerOpen}
        itemName={itemName}
        attendeeIds={outing.attendeeIds}
        friendsById={friendsById}
        initialSelectedIds={itemCustomIds}
        initialStrategy={itemCustomStrategy}
        initialValues={itemCustomValues}
        lineSubtotalPaise={previewLineTotal}
        currency={currency}
        onClose={() => setCustomPickerOpen(false)}
        onConfirm={(selectedIds, strategy, values) => {
          setItemCustomIds(selectedIds);
          setItemCustomStrategy(strategy);
          setItemCustomValues(values);
          setItemAllocation('custom');
          setCustomPickerOpen(false);
          if (itemError) setItemError('');
        }}
      />
    </div>
  );
}
