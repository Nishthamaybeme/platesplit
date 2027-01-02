import {
  apportionByWeights,
  computeItemSubtotalPaise,
  sanitizeNonNegativeInt,
  splitEqually,
} from './money';
import type {
  AllocationMode,
  CabBreakdown,
  CabShareDetail,
  CalculationWarning,
  DietaryTag,
  Friend,
  ItemBreakdown,
  MemberBreakdown,
  Outing,
  OutingCalculation,
  OutingTransfer,
} from './types';

export function hasMixedDiet(vegCount: number, nonVegCount: number): boolean {
  return vegCount > 0 && nonVegCount > 0;
}

/**
 * Returns allocation buttons to show when splitting a food item.
 * When all attendees share the same diet (e.g. an all-Veg group or all-Veg outing),
 * hide Veg/Non-Veg buttons and show just Split Equally ('all') and Custom ('custom'),
 * while preserving a legacy explicit tag if the user is editing an older item.
 */
export function getAvailableAllocationModes(
  vegCount: number,
  nonVegCount: number,
  currentMode?: AllocationMode,
): AllocationMode[] {
  if (hasMixedDiet(vegCount, nonVegCount)) {
    return ['veg', 'non-veg', 'all', 'custom'];
  }
  const modes: AllocationMode[] = ['all', 'custom'];
  if (currentMode === 'veg' || currentMode === 'non-veg') {
    modes.splice(1, 0, currentMode);
  }
  return modes;
}

export function makeTransferKey(debtorId: string, creditorId: string): string {
  return `${debtorId}::${creditorId}`;
}

export function getEffectiveDietaryTag(
  outing: Outing,
  friendId: string,
  friendsById: Map<string, Friend>,
): DietaryTag {
  return outing.dietaryOverrides?.[friendId] ?? friendsById.get(friendId)?.dietaryTag ?? 'veg';
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values));
}

function addToMap(map: Map<string, number>, key: string, amount: number): void {
  if (amount === 0) return;
  map.set(key, (map.get(key) ?? 0) + amount);
}

/**
 * Pure domain calculation for a single outing.
 *
 * Food multiplier invariant:
 *   EligibleFoodSubtotal = AllocatedFoodSubtotal - AppliedVegDiscount - AppliedNonVegDiscount
 *   ComputedFinalPayable = EligibleFoodSubtotal + Tax + Fees - WholeBillDiscounts
 *   FinalFoodPayable     = FinalPaidOverride ?? max(0, ComputedFinalPayable)
 *   Multiplier           = FinalFoodPayable / EligibleFoodSubtotal (1 when eligible is 0)
 *
 * Cabs & Misc are split independently and NEVER enter the food multiplier.
 */
export function calculateOuting(
  outing: Outing,
  friendsById: Map<string, Friend>,
): OutingCalculation {
  const warnings: CalculationWarning[] = [];
  const attendeeIds = uniqueStrings(outing.attendeeIds);
  const attendeeSet = new Set(attendeeIds);

  if (attendeeIds.length === 0) {
    warnings.push({
      code: 'no_attendees',
      message: 'Select at least one attendee for this outing.',
    });
  }

  if (!outing.payerId) {
    warnings.push({
      code: 'missing_payer',
      message: 'Select who paid the food bill.',
    });
  }

  const vegAttendeeIds = attendeeIds.filter(
    (id) => getEffectiveDietaryTag(outing, id, friendsById) === 'veg',
  );
  const nonVegAttendeeIds = attendeeIds.filter(
    (id) => getEffectiveDietaryTag(outing, id, friendsById) === 'non-veg',
  );

  const foodPreTaxByMember = new Map<string, number>();
  const foodItemPaidPreTaxByPayer = new Map<string, number>();
  const vegItemShareByMember = new Map<string, number>();
  const nonVegItemShareByMember = new Map<string, number>();
  const explicitItemRawTaxByMember = new Map<string, number>();
  const unsetTaxPreTaxByMember = new Map<string, number>();

  const hasPerItemGst = outing.foodItems.some(
    (it) => typeof it.gstPercent === 'number' && Number.isFinite(it.gstPercent) && it.gstPercent >= 0,
  );
  const autoTaxRawInit = outing.charges.autoTaxPercent;
  const fallbackAutoTaxPct =
    autoTaxRawInit !== null &&
    autoTaxRawInit !== undefined &&
    Number.isFinite(autoTaxRawInit) &&
    autoTaxRawInit >= 0
      ? autoTaxRawInit
      : null;

  let foodSubtotalPaise = 0;
  let allocatedFoodSubtotalPaise = 0;
  let vegItemsTotalPaise = 0;
  let nonVegItemsTotalPaise = 0;
  let allItemsTotalPaise = 0;
  let customItemsTotalPaise = 0;

  const itemBreakdowns: ItemBreakdown[] = [];

  for (const item of outing.foodItems) {
    const subtotalPaise = computeItemSubtotalPaise(item.qty, item.unitPricePaise);
    foodSubtotalPaise += subtotalPaise;

    if (item.allocation === 'veg') vegItemsTotalPaise += subtotalPaise;
    else if (item.allocation === 'non-veg') nonVegItemsTotalPaise += subtotalPaise;
    else if (item.allocation === 'all') allItemsTotalPaise += subtotalPaise;
    else customItemsTotalPaise += subtotalPaise;

    let recipientIds: string[] = [];
    if (item.allocation === 'all') {
      recipientIds = attendeeIds;
    } else if (item.allocation === 'veg') {
      recipientIds = vegAttendeeIds;
    } else if (item.allocation === 'non-veg') {
      recipientIds = nonVegAttendeeIds;
    } else {
      const requested = uniqueStrings(item.customAttendeeIds);
      const outside = requested.filter((id) => !attendeeSet.has(id));
      if (outside.length > 0) {
        warnings.push({
          code: 'custom_attendee_outside_outing',
          entityId: item.id,
          message: `"${item.name}" had ${outside.length} custom member(s) who are not checked as attending this outing and were excluded.`,
        });
      }
      recipientIds = requested.filter((id) => attendeeSet.has(id));
    }

    if (recipientIds.length === 0 && subtotalPaise > 0) {
      warnings.push({
        code: 'unallocated_item',
        entityId: item.id,
        message: `"${item.name}" has no eligible ${item.allocation === 'all' ? '' : `${item.allocation} `}attendees selected.`,
      });
      itemBreakdowns.push({
        itemId: item.id,
        name: item.name,
        allocation: item.allocation,
        subtotalPaise,
        recipientIds: [],
        sharesPaise: {},
      });
      continue;
    }

    let sharesPaise: Record<string, number>;
    if (item.allocation === 'custom' && item.customSplitStrategy && item.customSplitStrategy !== 'equal') {
      const values = item.customSplitValues ?? {};
      if (item.customSplitStrategy === 'percent') {
        const entries = recipientIds.map((id) => ({
          id,
          weight: Number.isFinite(values[id]) && values[id] > 0 ? values[id] : 0,
        }));
        const percentSum = entries.reduce((s, e) => s + e.weight, 0);
        if (Math.abs(percentSum - 100) > 0.01) {
          warnings.push({
            code: 'custom_split_mismatch',
            entityId: item.id,
            message: `"${item.name}" percentages sum to ${percentSum.toFixed(1)}% instead of 100%; scaled proportionally.`,
          });
        }
        sharesPaise = percentSum > 0
          ? apportionByWeights(subtotalPaise, entries)
          : splitEqually(subtotalPaise, recipientIds);
      } else if (item.customSplitStrategy === 'ratio') {
        const entries = recipientIds.map((id) => ({
          id,
          weight: Number.isFinite(values[id]) && values[id] > 0 ? values[id] : 0,
        }));
        const ratioSum = entries.reduce((s, e) => s + e.weight, 0);
        sharesPaise = ratioSum > 0
          ? apportionByWeights(subtotalPaise, entries)
          : splitEqually(subtotalPaise, recipientIds);
      } else {
        // 'exact': use explicit minor-unit amounts per recipient; warn if sum differs from subtotal
        sharesPaise = {};
        let exactSum = 0;
        for (const id of recipientIds) {
          const v = sanitizeNonNegativeInt(values[id] ?? 0);
          sharesPaise[id] = v;
          exactSum += v;
        }
        if (exactSum !== subtotalPaise) {
          warnings.push({
            code: 'custom_split_mismatch',
            entityId: item.id,
            message: `"${item.name}" exact shares do not equal the item subtotal (difference of ${Math.abs(subtotalPaise - exactSum)} minor units).`,
          });
        }
      }
    } else {
      sharesPaise = splitEqually(subtotalPaise, recipientIds);
    }

    const allocatedThisItem = Object.values(sharesPaise).reduce((s, v) => s + v, 0);
    allocatedFoodSubtotalPaise += allocatedThisItem;
    const itemPayerId = item.payerId || outing.payerId;
    if (itemPayerId && allocatedThisItem > 0) {
      addToMap(foodItemPaidPreTaxByPayer, itemPayerId, allocatedThisItem);
    }

    const itemGstPct =
      typeof item.gstPercent === 'number' && Number.isFinite(item.gstPercent) && item.gstPercent >= 0
        ? item.gstPercent
        : null;

    for (const [memberId, share] of Object.entries(sharesPaise)) {
      addToMap(foodPreTaxByMember, memberId, share);
      if (item.allocation === 'veg') {
        addToMap(vegItemShareByMember, memberId, share);
      } else if (item.allocation === 'non-veg') {
        addToMap(nonVegItemShareByMember, memberId, share);
      }
      if (itemGstPct !== null) {
        addToMap(explicitItemRawTaxByMember, memberId, (share * itemGstPct) / 100);
      } else if (fallbackAutoTaxPct !== null) {
        addToMap(explicitItemRawTaxByMember, memberId, (share * fallbackAutoTaxPct) / 100);
      } else {
        addToMap(unsetTaxPreTaxByMember, memberId, share);
      }
    }

    itemBreakdowns.push({
      itemId: item.id,
      name: item.name,
      allocation: item.allocation,
      subtotalPaise,
      recipientIds,
      sharesPaise,
    });
  }

  const unallocatedFoodPaise = foodSubtotalPaise - allocatedFoodSubtotalPaise;

  // Partition discounts into whole-bill, veg-specific, and non-veg-specific
  let wholeBillDiscountPaise = 0;
  let rawVegDiscountPaise = 0;
  let rawNonVegDiscountPaise = 0;

  for (const discount of outing.charges.discounts) {
    const amount = sanitizeNonNegativeInt(discount.amountPaise);
    if (discount.scope === 'all') wholeBillDiscountPaise += amount;
    else if (discount.scope === 'veg') rawVegDiscountPaise += amount;
    else rawNonVegDiscountPaise += amount;
  }

  const allocateCategoryDiscount = (
    scope: 'veg' | 'non-veg',
    rawAmountPaise: number,
    categoryItemShareMap: Map<string, number>,
    categoryAttendeeIds: string[],
  ): { appliedPaise: number; sharesByMember: Record<string, number> } => {
    if (rawAmountPaise <= 0) {
      return { appliedPaise: 0, sharesByMember: {} };
    }

    const itemEntries = Array.from(categoryItemShareMap.entries())
      .filter(([, value]) => value > 0)
      .map(([id, weight]) => ({ id, weight }));
    const itemTotal = itemEntries.reduce((sum, e) => sum + e.weight, 0);

    let eligibleEntries = itemEntries;
    let eligibleTotal = itemTotal;

    if (eligibleTotal <= 0) {
      // Fallback: if no items were explicitly tagged veg/non-veg, apply to matching attendees' pre-tax food share
      const fallbackEntries = categoryAttendeeIds
        .map((id) => ({ id, weight: foodPreTaxByMember.get(id) ?? 0 }))
        .filter((e) => e.weight > 0);
      const fallbackTotal = fallbackEntries.reduce((sum, e) => sum + e.weight, 0);

      if (fallbackTotal <= 0) {
        warnings.push({
          code: 'unallocated_discount',
          message: `The ${scope} discount could not be applied because there are no eligible ${scope} items or attendees.`,
        });
        return { appliedPaise: 0, sharesByMember: {} };
      }

      warnings.push({
        code: 'discount_fallback_attendees',
        message: `No ${scope}-tagged items found, so the ${scope} discount was split across ${scope} attendees' food share.`,
      });
      eligibleEntries = fallbackEntries;
      eligibleTotal = fallbackTotal;
    }

    let appliedPaise = rawAmountPaise;
    if (rawAmountPaise > eligibleTotal) {
      appliedPaise = eligibleTotal;
      warnings.push({
        code: 'discount_exceeds_eligible',
        message: `The ${scope} discount exceeds the eligible ${scope} subtotal and was capped at the eligible amount.`,
      });
    }

    return {
      appliedPaise,
      sharesByMember: apportionByWeights(appliedPaise, eligibleEntries),
    };
  };

  const vegDiscountResult = allocateCategoryDiscount(
    'veg',
    rawVegDiscountPaise,
    vegItemShareByMember,
    vegAttendeeIds,
  );
  const nonVegDiscountResult = allocateCategoryDiscount(
    'non-veg',
    rawNonVegDiscountPaise,
    nonVegItemShareByMember,
    nonVegAttendeeIds,
  );

  const appliedVegDiscountPaise = vegDiscountResult.appliedPaise;
  const appliedNonVegDiscountPaise = nonVegDiscountResult.appliedPaise;
  const totalAppliedDiscountPaise =
    appliedVegDiscountPaise + appliedNonVegDiscountPaise + wholeBillDiscountPaise;

  const eligibleFoodByMember = new Map<string, number>();
  let eligibleFoodSubtotalPaise = 0;

  for (const memberId of attendeeIds) {
    const preTax = foodPreTaxByMember.get(memberId) ?? 0;
    const vegDisc = vegDiscountResult.sharesByMember[memberId] ?? 0;
    const nonVegDisc = nonVegDiscountResult.sharesByMember[memberId] ?? 0;
    const eligible = Math.max(0, preTax - vegDisc - nonVegDisc);
    eligibleFoodByMember.set(memberId, eligible);
    eligibleFoodSubtotalPaise += eligible;
  }

  const autoTaxRaw = outing.charges.autoTaxPercent;
  const autoTaxPercent =
    autoTaxRaw !== null && autoTaxRaw !== undefined && Number.isFinite(autoTaxRaw) && autoTaxRaw >= 0
      ? autoTaxRaw
      : null;

  let taxPaise = 0;
  let taxByMember: Record<string, number> | null = null;
  if (hasPerItemGst) {
    // Scale each member's explicit/fallback item GST by post-category-discount eligible ratio.
    const rawTaxByMember = new Map<string, number>();
    let rawExplicitSum = 0;
    for (const memberId of attendeeIds) {
      const preTax = foodPreTaxByMember.get(memberId) ?? 0;
      const eligible = eligibleFoodByMember.get(memberId) ?? 0;
      const ratio = preTax > 0 ? eligible / preTax : 0;
      const memberTax = (explicitItemRawTaxByMember.get(memberId) ?? 0) * ratio;
      rawTaxByMember.set(memberId, memberTax);
      rawExplicitSum += memberTax;
    }

    const explicitTaxPaise = Math.round(rawExplicitSum);
    const explicitTaxShares = apportionByWeights(
      explicitTaxPaise,
      attendeeIds.map((id) => ({ id, weight: rawTaxByMember.get(id) ?? 0 })),
    );

    let extraFixedTaxPaise = 0;
    let fixedTaxShares: Record<string, number> = {};
    const fixedBillTax = autoTaxPercent === null ? sanitizeNonNegativeInt(outing.charges.taxPaise) : 0;
    const unsetEntries = attendeeIds
      .map((id) => {
        const preTax = foodPreTaxByMember.get(id) ?? 0;
        const eligible = eligibleFoodByMember.get(id) ?? 0;
        const ratio = preTax > 0 ? eligible / preTax : 0;
        return { id, weight: (unsetTaxPreTaxByMember.get(id) ?? 0) * ratio };
      })
      .filter((e) => e.weight > 0);
    if (fixedBillTax > 0 && unsetEntries.length > 0) {
      extraFixedTaxPaise = fixedBillTax;
      fixedTaxShares = apportionByWeights(fixedBillTax, unsetEntries);
    }

    taxPaise = explicitTaxPaise + extraFixedTaxPaise;
    taxByMember = {};
    for (const memberId of attendeeIds) {
      taxByMember[memberId] = (explicitTaxShares[memberId] ?? 0) + (fixedTaxShares[memberId] ?? 0);
    }
  } else {
    taxPaise =
      autoTaxPercent !== null
        ? Math.round((eligibleFoodSubtotalPaise * autoTaxPercent) / 100)
        : sanitizeNonNegativeInt(outing.charges.taxPaise);
  }
  const deliveryFeePaise = sanitizeNonNegativeInt(outing.charges.deliveryFeePaise);
  const serviceFeePaise = sanitizeNonNegativeInt(outing.charges.serviceFeePaise);
  const packagingFeePaise = sanitizeNonNegativeInt(outing.charges.packagingFeePaise);
  const totalFeesPaise = deliveryFeePaise + serviceFeePaise + packagingFeePaise;

  const rawComputedFinalPayable =
    eligibleFoodSubtotalPaise + taxPaise + totalFeesPaise - wholeBillDiscountPaise;

  if (rawComputedFinalPayable < 0) {
    warnings.push({
      code: 'negative_final_payable',
      message: 'Discounts exceed the food bill and charges. Final payable was clamped to ₹0.',
    });
  }

  const computedFinalPayablePaise = Math.max(0, rawComputedFinalPayable);
  const overrideRaw = outing.charges.finalPaidOverridePaise;
  const hasFinalPaidOverride =
    overrideRaw !== null && overrideRaw !== undefined && Number.isFinite(overrideRaw) && overrideRaw >= 0;

  const finalFoodPayablePaise = hasFinalPaidOverride
    ? Math.round(overrideRaw)
    : computedFinalPayablePaise;
  const roundingOverrideDeltaPaise = finalFoodPayablePaise - computedFinalPayablePaise;

  const multiplier =
    eligibleFoodSubtotalPaise > 0 ? finalFoodPayablePaise / eligibleFoodSubtotalPaise : 1;

  const eligibleEntries = attendeeIds.map((id) => ({
    id,
    weight: eligibleFoodByMember.get(id) ?? 0,
  }));
  let foodFinalByMember: Record<string, number>;
  if (taxByMember) {
    const baseTotal = eligibleFoodSubtotalPaise + taxPaise;
    const wholeBillAdj = finalFoodPayablePaise - baseTotal;
    const adjShares = apportionByWeights(wholeBillAdj, eligibleEntries);
    foodFinalByMember = {};
    for (const id of attendeeIds) {
      foodFinalByMember[id] =
        (eligibleFoodByMember.get(id) ?? 0) + (taxByMember[id] ?? 0) + (adjShares[id] ?? 0);
    }
  } else {
    foodFinalByMember = apportionByWeights(finalFoodPayablePaise, eligibleEntries);
  }

  // Independent Cabs & Misc calculation — never touches the food multiplier.
  const cabBreakdowns: CabBreakdown[] = [];
  const cabShareByMember = new Map<string, number>();
  const cabDetailsByMember = new Map<string, CabShareDetail[]>();
  const cabPaidByMember = new Map<string, number>();
  const pairwiseDebt = new Map<string, number>(); // key -> net amount owed from debtor to creditor

  let cabTotalPaise = 0;

  const addPairwiseDebt = (debtorId: string, creditorId: string, amountPaise: number) => {
    if (!debtorId || !creditorId || debtorId === creditorId || amountPaise <= 0) return;
    const key = makeTransferKey(debtorId, creditorId);
    pairwiseDebt.set(key, (pairwiseDebt.get(key) ?? 0) + amountPaise);
  };

  // Credit each food payer proportionally to the items they paid so sum === finalFoodPayablePaise
  const foodPayerIds = Array.from(foodItemPaidPreTaxByPayer.keys()).filter(
    (id) => (foodItemPaidPreTaxByPayer.get(id) ?? 0) > 0,
  );
  const hasMultipleFoodPayers =
    foodPayerIds.length > 1 ||
    (foodPayerIds.length === 1 && foodPayerIds[0] !== outing.payerId);

  const foodPaidByMember: Record<string, number> = {};
  if (!hasMultipleFoodPayers) {
    if (outing.payerId && finalFoodPayablePaise > 0) {
      foodPaidByMember[outing.payerId] = finalFoodPayablePaise;
    }
    for (const memberId of attendeeIds) {
      const finalFood = foodFinalByMember[memberId] ?? 0;
      if (outing.payerId && memberId !== outing.payerId && finalFood > 0) {
        addPairwiseDebt(memberId, outing.payerId, finalFood);
      }
    }
  } else {
    const apportionedPaid = apportionByWeights(
      finalFoodPayablePaise,
      foodPayerIds.map((id) => ({
        id,
        weight: foodItemPaidPreTaxByPayer.get(id) ?? 0,
      })),
    );
    Object.assign(foodPaidByMember, apportionedPaid);

    // Greedy minimum-transfer matching on net food positions (creditor -> debtor)
    const foodPeople = Array.from(new Set([...attendeeIds, ...foodPayerIds]));
    const creditors = foodPeople
      .map((id) => ({
        id,
        amount: (foodPaidByMember[id] ?? 0) - (foodFinalByMember[id] ?? 0),
      }))
      .filter((x) => x.amount > 0)
      .sort((a, b) => b.amount - a.amount);
    const debtors = foodPeople
      .map((id) => ({
        id,
        amount: (foodFinalByMember[id] ?? 0) - (foodPaidByMember[id] ?? 0),
      }))
      .filter((x) => x.amount > 0)
      .sort((a, b) => b.amount - a.amount);

    let ci = 0;
    let di = 0;
    while (ci < creditors.length && di < debtors.length) {
      const settle = Math.min(creditors[ci].amount, debtors[di].amount);
      if (settle > 0) {
        addPairwiseDebt(debtors[di].id, creditors[ci].id, settle);
        creditors[ci].amount -= settle;
        debtors[di].amount -= settle;
      }
      if (creditors[ci].amount <= 0) ci += 1;
      if (debtors[di].amount <= 0) di += 1;
    }
  }

  for (const cab of outing.cabExpenses) {
    const amountPaise = sanitizeNonNegativeInt(cab.amountPaise);
    const payerId = cab.payerId || outing.payerId;
    const recipientIds = uniqueStrings(cab.attendeeIds);
    cabTotalPaise += amountPaise;

    if (recipientIds.length === 0 && amountPaise > 0) {
      warnings.push({
        code: 'unallocated_cab',
        entityId: cab.id,
        message: `"${cab.title}" has no attendees selected.`,
      });
      cabBreakdowns.push({
        cabId: cab.id,
        title: cab.title,
        payerId,
        amountPaise,
        recipientIds: [],
        sharesPaise: {},
      });
      continue;
    }

    if (payerId && amountPaise > 0) {
      addToMap(cabPaidByMember, payerId, amountPaise);
    }

    const sharesPaise = splitEqually(amountPaise, recipientIds);
    for (const [memberId, share] of Object.entries(sharesPaise)) {
      if (share <= 0) continue;
      addToMap(cabShareByMember, memberId, share);
      const list = cabDetailsByMember.get(memberId) ?? [];
      list.push({
        cabId: cab.id,
        title: cab.title,
        payerId,
        amountPaise: share,
      });
      cabDetailsByMember.set(memberId, list);
      if (payerId && memberId !== payerId) {
        addPairwiseDebt(memberId, payerId, share);
      }
    }

    cabBreakdowns.push({
      cabId: cab.id,
      title: cab.title,
      payerId,
      amountPaise,
      recipientIds,
      sharesPaise,
    });
  }

  // Gather all involved member IDs (outing attendees + cab-only riders + payers)
  const memberIdSet = new Set<string>(attendeeIds);
  for (const cab of cabBreakdowns) {
    for (const id of cab.recipientIds) memberIdSet.add(id);
    if (cab.payerId && cab.amountPaise > 0) memberIdSet.add(cab.payerId);
  }
  if (outing.payerId && finalFoodPayablePaise > 0) {
    memberIdSet.add(outing.payerId);
  }
  for (const [payerId, amt] of Object.entries(foodPaidByMember)) {
    if (amt > 0) memberIdSet.add(payerId);
  }

  const memberBreakdowns: MemberBreakdown[] = Array.from(memberIdSet).map((friendId) => {
    const friend = friendsById.get(friendId);
    const dietaryTag = getEffectiveDietaryTag(outing, friendId, friendsById);
    const isOutingAttendee = attendeeSet.has(friendId);
    const foodPreTaxPaise = foodPreTaxByMember.get(friendId) ?? 0;
    const vegDiscountPaise = vegDiscountResult.sharesByMember[friendId] ?? 0;
    const nonVegDiscountPaise = nonVegDiscountResult.sharesByMember[friendId] ?? 0;
    const specificDiscountPaise = vegDiscountPaise + nonVegDiscountPaise;
    const eligibleFoodPaise = eligibleFoodByMember.get(friendId) ?? 0;
    const foodFinalPaise = foodFinalByMember[friendId] ?? 0;
    const rawFoodFinalPaise = eligibleFoodSubtotalPaise > 0 ? eligibleFoodPaise * multiplier : 0;
    const roundingDeltaPaise = foodFinalPaise - rawFoodFinalPaise;
    const foodAdjustmentPaise = foodFinalPaise - eligibleFoodPaise;
    const cabSharePaise = cabShareByMember.get(friendId) ?? 0;
    const totalSharePaise = foodFinalPaise + cabSharePaise;
    const paidFrontedPaise =
      (foodPaidByMember[friendId] ?? 0) +
      (cabPaidByMember.get(friendId) ?? 0);

    return {
      friendId,
      name: friend?.name ?? 'Unknown',
      dietaryTag,
      isOutingAttendee,
      foodPreTaxPaise,
      vegDiscountPaise,
      nonVegDiscountPaise,
      specificDiscountPaise,
      eligibleFoodPaise,
      foodAdjustmentPaise,
      rawFoodFinalPaise,
      foodFinalPaise,
      roundingDeltaPaise,
      cabSharePaise,
      cabDetails: cabDetailsByMember.get(friendId) ?? [],
      totalSharePaise,
      paidFrontedPaise,
      netPaise: paidFrontedPaise - totalSharePaise,
    };
  });

  // Net opposing pairwise transfers within the same outing (e.g. A paid food, B paid cab)
  const visitedPairs = new Set<string>();
  const transfers: OutingTransfer[] = [];

  for (const [key, amount] of pairwiseDebt.entries()) {
    const [a, b] = key.split('::');
    const canonical = [a, b].sort().join('||');
    if (visitedPairs.has(canonical)) continue;
    visitedPairs.add(canonical);

    const reverseKey = makeTransferKey(b, a);
    const reverseAmount = pairwiseDebt.get(reverseKey) ?? 0;
    const diff = amount - reverseAmount;

    if (diff > 0) {
      const transferKey = makeTransferKey(a, b);
      transfers.push({
        key: transferKey,
        debtorId: a,
        creditorId: b,
        amountPaise: diff,
        isPaid: Boolean(outing.paidTransferKeys[transferKey]),
      });
    } else if (diff < 0) {
      const transferKey = makeTransferKey(b, a);
      transfers.push({
        key: transferKey,
        debtorId: b,
        creditorId: a,
        amountPaise: -diff,
        isPaid: Boolean(outing.paidTransferKeys[transferKey]),
      });
    }
  }

  return {
    outingId: outing.id,
    payerId: outing.payerId,
    attendeeIds,
    vegAttendeeIds,
    nonVegAttendeeIds,
    foodSubtotalPaise,
    allocatedFoodSubtotalPaise,
    unallocatedFoodPaise,
    vegItemsTotalPaise,
    nonVegItemsTotalPaise,
    allItemsTotalPaise,
    customItemsTotalPaise,
    rawVegDiscountPaise,
    appliedVegDiscountPaise,
    rawNonVegDiscountPaise,
    appliedNonVegDiscountPaise,
    wholeBillDiscountPaise,
    totalAppliedDiscountPaise,
    eligibleFoodSubtotalPaise,
    taxPaise,
    autoTaxPercent,
    hasPerItemGst,
    deliveryFeePaise,
    serviceFeePaise,
    packagingFeePaise,
    totalFeesPaise,
    computedFinalPayablePaise,
    finalFoodPayablePaise,
    hasFinalPaidOverride,
    roundingOverrideDeltaPaise,
    multiplier,
    cabTotalPaise,
    grandTotalPaise: finalFoodPayablePaise + cabTotalPaise,
    itemBreakdowns,
    cabBreakdowns,
    memberBreakdowns,
    transfers,
    warnings,
  };
}
