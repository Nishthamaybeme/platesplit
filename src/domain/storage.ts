import { isValidCurrencyCode, type CurrencyCode } from './currency';
import type {
  AllocationMode,
  CabExpense,
  CustomSplitStrategy,
  DietaryTag,
  Discount,
  DiscountScope,
  FoodItem,
  Friend,
  Outing,
  PlateSplitState,
} from './types';

export const STORAGE_KEY = 'platesplit_state_v1';

const VALID_DIET: ReadonlySet<DietaryTag> = new Set(['veg', 'non-veg']);
const VALID_ALLOCATION: ReadonlySet<AllocationMode> = new Set(['veg', 'non-veg', 'all', 'custom']);
const VALID_CUSTOM_STRATEGY: ReadonlySet<CustomSplitStrategy> = new Set(['equal', 'percent', 'ratio', 'exact']);
const VALID_DISCOUNT_SCOPE: ReadonlySet<DiscountScope> = new Set(['all', 'veg', 'non-veg']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonNegativeInt(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return Math.round(value);
}

function asPositiveNumber(value: unknown, fallback = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return value;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.filter((item): item is string => typeof item === 'string' && item.length > 0)));
}

function sanitizeRecord<T>(
  input: unknown,
  validator: (value: unknown) => value is T,
): Record<string, T> {
  const output: Record<string, T> = {};
  if (!isRecord(input)) return output;
  for (const [key, value] of Object.entries(input)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (validator(value)) {
      output[key] = value;
    }
  }
  return output;
}

export interface BackupPayload {
  app: 'PlateSplit';
  version: 1;
  exportedAt: string;
  data: {
    friends: Friend[];
    outings: Outing[];
  };
}

export function exportBackupJson(state: PlateSplitState): string {
  const payload: BackupPayload = {
    app: 'PlateSplit',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: {
      friends: state.friends,
      outings: state.outings,
    },
  };
  return JSON.stringify(payload, null, 2);
}

export type ParseBackupResult =
  | { ok: true; state: PlateSplitState }
  | { ok: false; error: string };

export function parseAndValidateBackupJson(raw: string): ParseBackupResult {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'Backup file is empty.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax. Please check the file contents.' };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: 'Backup JSON must be an object.' };
  }

  const root = isRecord(parsed.data) ? parsed.data : parsed;
  if (!Array.isArray(root.friends) || !Array.isArray(root.outings)) {
    return { ok: false, error: 'Backup is missing valid "friends" or "outings" arrays.' };
  }

  const friends: Friend[] = [];
  const seenFriendIds = new Set<string>();

  for (let i = 0; i < root.friends.length; i += 1) {
    const rawFriend = root.friends[i];
    if (!isRecord(rawFriend)) {
      return { ok: false, error: `Friend at index ${i} is invalid.` };
    }
    if (typeof rawFriend.id !== 'string' || !rawFriend.id.trim()) {
      return { ok: false, error: `Friend at index ${i} is missing an id.` };
    }
    if (typeof rawFriend.name !== 'string' || !rawFriend.name.trim()) {
      return { ok: false, error: `Friend at index ${i} is missing a name.` };
    }
    if (!VALID_DIET.has(rawFriend.dietaryTag as DietaryTag)) {
      return { ok: false, error: `Friend "${rawFriend.name}" has an invalid dietary tag.` };
    }
    if (seenFriendIds.has(rawFriend.id)) {
      continue;
    }
    seenFriendIds.add(rawFriend.id);

    const upiId = typeof rawFriend.upiId === 'string' && rawFriend.upiId.trim()
      ? rawFriend.upiId.trim()
      : undefined;
    const phone = typeof rawFriend.phone === 'string' && rawFriend.phone.trim()
      ? rawFriend.phone.trim()
      : undefined;
    const email = typeof rawFriend.email === 'string' && rawFriend.email.trim()
      ? rawFriend.email.trim()
      : undefined;

    const userId = typeof rawFriend.userId === 'string' && rawFriend.userId.trim()
      ? rawFriend.userId.trim()
      : undefined;
    const guestNote = typeof rawFriend.guestNote === 'string' && rawFriend.guestNote.trim()
      ? rawFriend.guestNote.trim()
      : undefined;

    friends.push({
      id: rawFriend.id,
      name: rawFriend.name.trim(),
      dietaryTag: rawFriend.dietaryTag as DietaryTag,
      isPayer: Boolean(rawFriend.isPayer),
      ...(rawFriend.isMe ? { isMe: true } : {}),
      ...(userId ? { userId } : {}),
      ...(rawFriend.isGuest && !userId ? { isGuest: true } : {}),
      ...(guestNote ? { guestNote } : {}),
      ...(upiId ? { upiId } : {}),
      ...(phone ? { phone } : {}),
      ...(email ? { email } : {}),
    });
  }

  const outings: Outing[] = [];
  const seenOutingIds = new Set<string>();

  for (let i = 0; i < root.outings.length; i += 1) {
    const rawOuting = root.outings[i];
    if (!isRecord(rawOuting)) {
      return { ok: false, error: `Outing at index ${i} is invalid.` };
    }
    if (typeof rawOuting.id !== 'string' || !rawOuting.id.trim()) {
      return { ok: false, error: `Outing at index ${i} is missing an id.` };
    }
    if (typeof rawOuting.title !== 'string' || !rawOuting.title.trim()) {
      return { ok: false, error: `Outing at index ${i} is missing a title.` };
    }
    if (seenOutingIds.has(rawOuting.id)) {
      continue;
    }
    seenOutingIds.add(rawOuting.id);

    const foodItems: FoodItem[] = [];
    if (Array.isArray(rawOuting.foodItems)) {
      for (const rawItem of rawOuting.foodItems) {
        if (!isRecord(rawItem) || typeof rawItem.id !== 'string' || typeof rawItem.name !== 'string') {
          return { ok: false, error: `Outing "${rawOuting.title}" contains an invalid food item.` };
        }
        const allocation = rawItem.allocation as AllocationMode;
        if (!VALID_ALLOCATION.has(allocation)) {
          return { ok: false, error: `Food item "${rawItem.name}" has an invalid allocation mode.` };
        }
        const strategy = VALID_CUSTOM_STRATEGY.has(rawItem.customSplitStrategy as CustomSplitStrategy)
          ? (rawItem.customSplitStrategy as CustomSplitStrategy)
          : undefined;
        const customSplitValues = sanitizeRecord<number>(
          rawItem.customSplitValues,
          (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0,
        );
        const itemPayerId =
          typeof rawItem.payerId === 'string' && rawItem.payerId.trim()
            ? rawItem.payerId.trim()
            : undefined;
        const rawGst = rawItem.gstPercent;
        const gstPercent =
          typeof rawGst === 'number' && Number.isFinite(rawGst) && rawGst >= 0 && rawGst <= 100
            ? rawGst
            : rawGst === null
              ? null
              : undefined;
        foodItems.push({
          id: rawItem.id,
          name: rawItem.name.trim() || 'Item',
          qty: asPositiveNumber(rawItem.qty, 1),
          unitPricePaise: asNonNegativeInt(rawItem.unitPricePaise, 0),
          allocation,
          customAttendeeIds: asStringArray(rawItem.customAttendeeIds),
          ...(strategy ? { customSplitStrategy: strategy } : {}),
          ...(Object.keys(customSplitValues).length > 0 ? { customSplitValues } : {}),
          ...(itemPayerId ? { payerId: itemPayerId } : {}),
          ...(gstPercent !== undefined ? { gstPercent } : {}),
        });
      }
    }

    const rawCharges = isRecord(rawOuting.charges) ? rawOuting.charges : {};
    const discounts: Discount[] = [];
    if (Array.isArray(rawCharges.discounts)) {
      for (const rawDiscount of rawCharges.discounts) {
        if (!isRecord(rawDiscount) || typeof rawDiscount.id !== 'string') {
          return { ok: false, error: `Outing "${rawOuting.title}" contains an invalid discount.` };
        }
        const scope = rawDiscount.scope as DiscountScope;
        if (!VALID_DISCOUNT_SCOPE.has(scope)) {
          return { ok: false, error: `Outing "${rawOuting.title}" contains an invalid discount scope.` };
        }
        discounts.push({
          id: rawDiscount.id,
          label: typeof rawDiscount.label === 'string' && rawDiscount.label.trim()
            ? rawDiscount.label.trim()
            : 'Discount',
          amountPaise: asNonNegativeInt(rawDiscount.amountPaise, 0),
          scope,
        });
      }
    }

    const cabExpenses: CabExpense[] = [];
    if (Array.isArray(rawOuting.cabExpenses)) {
      for (const rawCab of rawOuting.cabExpenses) {
        if (!isRecord(rawCab) || typeof rawCab.id !== 'string' || typeof rawCab.title !== 'string') {
          return { ok: false, error: `Outing "${rawOuting.title}" contains an invalid cab expense.` };
        }
        cabExpenses.push({
          id: rawCab.id,
          title: rawCab.title.trim() || 'Cab / Misc',
          amountPaise: asNonNegativeInt(rawCab.amountPaise, 0),
          attendeeIds: asStringArray(rawCab.attendeeIds),
          ...(typeof rawCab.payerId === 'string' && rawCab.payerId.trim()
            ? { payerId: rawCab.payerId.trim() }
            : {}),
        });
      }
    }

    const overrideRaw = rawCharges.finalPaidOverridePaise;
    const finalPaidOverridePaise =
      typeof overrideRaw === 'number' && Number.isFinite(overrideRaw) && overrideRaw >= 0
        ? Math.round(overrideRaw)
        : null;

    const autoTaxRaw = rawCharges.autoTaxPercent;
    const autoTaxPercent =
      typeof autoTaxRaw === 'number' && Number.isFinite(autoTaxRaw) && autoTaxRaw >= 0 && autoTaxRaw <= 100
        ? autoTaxRaw
        : autoTaxRaw === null
          ? null
          : undefined;

    const dietaryOverrides = sanitizeRecord<DietaryTag>(
      rawOuting.dietaryOverrides,
      (v): v is DietaryTag => VALID_DIET.has(v as DietaryTag),
    );
    const paidTransferKeys = sanitizeRecord<boolean>(
      rawOuting.paidTransferKeys,
      (v): v is boolean => typeof v === 'boolean',
    );

    const currency: CurrencyCode | undefined = isValidCurrencyCode(rawOuting.currency)
      ? rawOuting.currency
      : undefined;

    outings.push({
      id: rawOuting.id,
      title: rawOuting.title.trim(),
      date: typeof rawOuting.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawOuting.date)
        ? rawOuting.date
        : new Date().toISOString().slice(0, 10),
      ...(currency ? { currency } : {}),
      payerId: typeof rawOuting.payerId === 'string' ? rawOuting.payerId : '',
      attendeeIds: asStringArray(rawOuting.attendeeIds),
      ...(Object.keys(dietaryOverrides).length > 0 ? { dietaryOverrides } : {}),
      foodItems,
      charges: {
        taxPaise: asNonNegativeInt(rawCharges.taxPaise, 0),
        ...(autoTaxPercent !== undefined ? { autoTaxPercent } : {}),
        deliveryFeePaise: asNonNegativeInt(rawCharges.deliveryFeePaise, 0),
        serviceFeePaise: asNonNegativeInt(rawCharges.serviceFeePaise, 0),
        packagingFeePaise: asNonNegativeInt(rawCharges.packagingFeePaise, 0),
        discounts,
        finalPaidOverridePaise,
      },
      cabExpenses,
      paidTransferKeys,
      ...(typeof rawOuting.receiptPhotoPath === 'string' && rawOuting.receiptPhotoPath.trim()
        ? { receiptPhotoPath: rawOuting.receiptPhotoPath.trim() }
        : {}),
      ...(rawOuting.hasLocalReceiptPhoto ? { hasLocalReceiptPhoto: true } : {}),
      ...(typeof rawOuting.notes === 'string' && rawOuting.notes.trim()
        ? { notes: rawOuting.notes.trim() }
        : {}),
    });
  }

  return {
    ok: true,
    state: {
      version: 1,
      friends,
      outings,
      ...(isValidCurrencyCode(parsed.defaultCurrency)
        ? { defaultCurrency: parsed.defaultCurrency }
        : isValidCurrencyCode(root.defaultCurrency)
          ? { defaultCurrency: root.defaultCurrency }
          : {}),
      isSampleData: Boolean(parsed.isSampleData),
    },
  };
}

export function loadStateFromStorage(storage?: Storage): PlateSplitState | null {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!store) return null;
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return null;
    const result = parseAndValidateBackupJson(raw);
    return result.ok ? result.state : null;
  } catch {
    return null;
  }
}

export function saveStateToStorage(state: PlateSplitState, storage?: Storage): boolean {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!store) return false;
    store.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
