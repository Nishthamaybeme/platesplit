import type { CurrencyCode } from './currency';

export type DietaryTag = 'veg' | 'non-veg';

export type AllocationMode = 'veg' | 'non-veg' | 'all' | 'custom';

export type CustomSplitStrategy = 'equal' | 'percent' | 'ratio' | 'exact';

export type DiscountScope = 'all' | 'veg' | 'non-veg';

export interface Friend {
  id: string;
  name: string;
  dietaryTag: DietaryTag;
  isPayer: boolean;
  /** Viewer-local flag (never relied upon inside shared room JSON; recomputed from userId). */
  isMe?: boolean;
  /** Linked Supabase auth user ID when this friend is a connected room member. */
  userId?: string;
  /** True when added as a placeholder/guest (not on the app yet, or someone's +1). */
  isGuest?: boolean;
  /** Optional label for a guest (e.g. "Friend's +1" or "Paying cash"). */
  guestNote?: string;
  upiId?: string;
  phone?: string;
  email?: string;
}

export interface FoodItem {
  id: string;
  name: string;
  qty: number;
  /** Unit price in integer minor units (e.g. paise/cents; 1 JPY = 1 unit). Line total is qty * unitPricePaise. */
  unitPricePaise: number;
  allocation: AllocationMode;
  /** Selected attendee IDs used when allocation === 'custom'. */
  customAttendeeIds: string[];
  /** Split strategy when allocation === 'custom' (defaults to 'equal'). */
  customSplitStrategy?: CustomSplitStrategy;
  /**
   * Per-attendee values when allocation === 'custom':
   *  - 'percent': percentage points (e.g. 60, 40)
   *  - 'ratio': relative share weight (e.g. 2, 1)
   *  - 'exact': exact integer minor units (e.g. paise/cents)
   */
  customSplitValues?: Record<string, number>;
  /** Optional per-item payer override; defaults to outing.payerId when unset. */
  payerId?: string;
  /** Optional per-item GST rate (%). Undefined uses the outing GST setting; 0 means GST already included/exempt. */
  gstPercent?: number | null;
}

export interface Discount {
  id: string;
  label: string;
  /** Discount amount in integer paise (>= 0). */
  amountPaise: number;
  /**
   * 'all' scales with the whole-bill multiplier alongside tax and fees.
   * 'veg' / 'non-veg' reduce only the matching category's eligible pre-tax subtotal.
   */
  scope: DiscountScope;
}

export interface FoodBillCharges {
  taxPaise: number;
  /**
   * When set (default 5 on new outings), GST/tax is computed automatically as
   * Math.round(eligibleFoodSubtotalPaise * autoTaxPercent / 100) and updates live as items change.
   * Set to null when entering a fixed manual ₹ tax amount or importing an exact bill tax.
   */
  autoTaxPercent?: number | null;
  deliveryFeePaise: number;
  serviceFeePaise: number;
  packagingFeePaise: number;
  discounts: Discount[];
  /**
   * Optional actual amount charged on card (in integer paise).
   * When set (e.g. restaurant rounded ₹1,234.48 to ₹1,234), the rounding difference
   * is reconciled automatically through Multiplier = FinalPayable / EligibleSubtotal.
   */
  finalPaidOverridePaise?: number | null;
}

export interface CabExpense {
  id: string;
  title: string;
  amountPaise: number;
  /** Independent attendee checkboxes; never mixed into the food tax multiplier. */
  attendeeIds: string[];
  /** Optional payer override; defaults to the outing's primary payer. */
  payerId?: string;
}

export interface Outing {
  id: string;
  title: string;
  /** ISO calendar date YYYY-MM-DD. */
  date: string;
  /** Optional ISO currency code (defaults to 'INR'). */
  currency?: CurrencyCode;
  payerId: string;
  attendeeIds: string[];
  /** Optional per-outing dietary override so past bills remain stable. */
  dietaryOverrides?: Record<string, DietaryTag>;
  foodItems: FoodItem[];
  charges: FoodBillCharges;
  cabExpenses: CabExpense[];
  /** Map of `${debtorId}::${creditorId}` -> true when settled. */
  paidTransferKeys: Record<string, boolean>;
  /** Optional Supabase Storage path or local IndexedDB flag when a receipt photo is saved. */
  receiptPhotoPath?: string;
  hasLocalReceiptPhoto?: boolean;
  notes?: string;
}

export interface PlateSplitState {
  version: 1;
  friends: Friend[];
  outings: Outing[];
  defaultCurrency?: CurrencyCode;
  isSampleData?: boolean;
}

export type CalculationWarningCode =
  | 'no_attendees'
  | 'unallocated_item'
  | 'custom_attendee_outside_outing'
  | 'custom_split_mismatch'
  | 'discount_fallback_attendees'
  | 'unallocated_discount'
  | 'discount_exceeds_eligible'
  | 'negative_final_payable'
  | 'unallocated_cab'
  | 'missing_payer';

export interface CalculationWarning {
  code: CalculationWarningCode;
  message: string;
  entityId?: string;
}

export interface ItemBreakdown {
  itemId: string;
  name: string;
  allocation: AllocationMode;
  subtotalPaise: number;
  recipientIds: string[];
  sharesPaise: Record<string, number>;
}

export interface CabShareDetail {
  cabId: string;
  title: string;
  payerId: string;
  amountPaise: number;
}

export interface CabBreakdown {
  cabId: string;
  title: string;
  payerId: string;
  amountPaise: number;
  recipientIds: string[];
  sharesPaise: Record<string, number>;
}

export interface MemberBreakdown {
  friendId: string;
  name: string;
  dietaryTag: DietaryTag;
  isOutingAttendee: boolean;
  foodPreTaxPaise: number;
  vegDiscountPaise: number;
  nonVegDiscountPaise: number;
  specificDiscountPaise: number;
  eligibleFoodPaise: number;
  /** Exact proportional share of GST + fees - whole-bill discounts + rounding reconciliation. */
  foodAdjustmentPaise: number;
  /** Unrounded exact share: eligibleFoodPaise * multiplier. */
  rawFoodFinalPaise: number;
  foodFinalPaise: number;
  /** Rounding delta applied to this member: foodFinalPaise - rawFoodFinalPaise. */
  roundingDeltaPaise: number;
  cabSharePaise: number;
  cabDetails: CabShareDetail[];
  totalSharePaise: number;
  /** Total money fronted by this member (food bill if outing payer + any cabs they paid). */
  paidFrontedPaise: number;
  /** Net position in this outing: paidFrontedPaise - totalSharePaise. */
  netPaise: number;
}

export interface OutingTransfer {
  key: string;
  debtorId: string;
  creditorId: string;
  amountPaise: number;
  isPaid: boolean;
}

export interface OutingCalculation {
  outingId: string;
  payerId: string;
  attendeeIds: string[];
  vegAttendeeIds: string[];
  nonVegAttendeeIds: string[];

  foodSubtotalPaise: number;
  allocatedFoodSubtotalPaise: number;
  unallocatedFoodPaise: number;
  vegItemsTotalPaise: number;
  nonVegItemsTotalPaise: number;
  allItemsTotalPaise: number;
  customItemsTotalPaise: number;

  rawVegDiscountPaise: number;
  appliedVegDiscountPaise: number;
  rawNonVegDiscountPaise: number;
  appliedNonVegDiscountPaise: number;
  wholeBillDiscountPaise: number;
  totalAppliedDiscountPaise: number;

  eligibleFoodSubtotalPaise: number;
  taxPaise: number;
  autoTaxPercent: number | null;
  hasPerItemGst: boolean;
  deliveryFeePaise: number;
  serviceFeePaise: number;
  packagingFeePaise: number;
  totalFeesPaise: number;

  computedFinalPayablePaise: number;
  finalFoodPayablePaise: number;
  hasFinalPaidOverride: boolean;
  roundingOverrideDeltaPaise: number;
  /** FinalPayable / EligibleSubtotal (1 when eligible subtotal is 0). */
  multiplier: number;

  cabTotalPaise: number;
  grandTotalPaise: number;

  itemBreakdowns: ItemBreakdown[];
  cabBreakdowns: CabBreakdown[];
  memberBreakdowns: MemberBreakdown[];
  transfers: OutingTransfer[];
  warnings: CalculationWarning[];
}

export interface TransferContribution {
  outingId: string;
  outingTitle: string;
  outingDate: string;
  /** Positive means debtor owes creditor; negative means opposite direction netted in. */
  signedAmountPaise: number;
  transferKey: string;
}

export interface NetBalancePair {
  debtorId: string;
  creditorId: string;
  netAmountPaise: number;
  contributions: TransferContribution[];
}

export interface FriendBalanceSummary {
  friendId: string;
  name: string;
  dietaryTag: DietaryTag;
  upiId?: string;
  totalOwedUnpaidPaise: number;
  totalReceivableUnpaidPaise: number;
  netUnpaidPaise: number;
  totalSettledPaidPaise: number;
  totalShareAcrossOutingsPaise: number;
  outingsCount: number;
}

export interface CumulativeBalances {
  netPairs: NetBalancePair[];
  friendSummaries: FriendBalanceSummary[];
  outingCalculations: Record<string, OutingCalculation>;
  totalGroupSpendPaise: number;
  totalUnpaidPaise: number;
  totalSettledPaise: number;
}
