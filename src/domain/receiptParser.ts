import { createId } from './id';
import { computeItemSubtotalPaise, rupeesToPaise } from './money';
import type { AllocationMode, CustomSplitStrategy, DiscountScope } from './types';

export interface ParsedBillItem {
  id: string;
  name: string;
  qty: number;
  unitPricePaise: number;
  allocation: AllocationMode;
  customAttendeeIds?: string[];
  customSplitStrategy?: CustomSplitStrategy;
  customSplitValues?: Record<string, number>;
  included: boolean;
  /** Optional left-column serial number from the printed receipt (e.g. 1..7). */
  serial?: number;
  /** True when reconstructed or inserted as a placeholder from a serial-number gap. */
  needsReview?: boolean;
  /** Raw OCR text seen inside the gap when a serial row couldn't be parsed cleanly. */
  gapHint?: string;
}

export interface ParsedDiscount {
  id: string;
  label: string;
  amountPaise: number;
  scope: DiscountScope;
  included: boolean;
}

export interface ParsedReceipt {
  items: ParsedBillItem[];
  taxPaise: number;
  deliveryFeePaise: number;
  serviceFeePaise: number;
  packagingFeePaise: number;
  roundOffPaise: number;
  discounts: ParsedDiscount[];
  detectedSubtotalPaise: number | null;
  detectedGrandTotalPaise: number | null;
  detectedQtyTotal: number | null;
  detectedItemCount: number | null;
  missingSerials: number[];
  maxSerial: number | null;
  itemsSumPaise: number;
  itemsQtySum: number;
  rawLineCount: number;
}

// Includes common English, Hindi & South Indian / Telugu dish words.
// NOTE: "eggless" is handled explicitly BEFORE NON_VEG_PATTERN so "Bulls Eye Eggless" -> veg!
const NON_VEG_PATTERN =
  /(\b(chicken|chkn|murgh|murg|kodi|natu\s*kodi|kori|kozhi|mutton|lamb|gosht|mamsam|erachi|keema|kheema|beef|pork|bacon|ham|salami|pepperoni|sausage|sausages|steak|fish|chepa|chepala|meen|karimeen|prawn|prawns|royyala|royyalu|shrimp|crab|peethalu|lobster|seafood|squid|calamari|egg|eggs|anda|guddu|muttai|omelette|omelet|shawarma|meat|drumstick|wings)\b|non[- ]?veg)/i;

const EXPLICIT_VEG_OVERRIDE_PATTERN =
  /\b(veg|vegetarian|paneer|panner|tofu|soya|soy|mushroom|mock\s*meat|plant[- ]?based|eggless)\b/i;

const SHARED_ALL_PATTERN =
  /\b(naan|roti|kulcha|chapati|chapathi|paratha|parotta|phulka|bread|garlic\s*bread|water|bisleri|kinley|mineral|soft\s*drink|coke|coca\s*cola|pepsi|sprite|fanta|thums\s*up|thumbs\s*up|soda|lemonade|lime\s*soda|mocktail|juice|shake|milkshake|smoothie|frappe|mocha|coffee|tea|chai|lassi|buttermilk|chaas|raita|papad|fryums|salad|fries|french\s*fries|dessert|ice\s*cream|brownie|gulab\s*jamun|rasmalai|halwa|kheer|cake|pastry|apricot|jeera\s*rice|steamed\s*rice|plain\s*rice|curd\s*rice|rice)\b/i;

const VEG_DISH_PATTERN =
  /\b(paneer|panner|veg|vegetarian|vegetable|dal|daal|makhani|tadka|chana|chole|rajma|aloo|potato|gobi|gobhi|bhindi|palak|saag|mushroom|soya|tofu|hara\s*bhara|malai\s*kofta|margherita|dosa|idli|vada|garelu|mokkajonna|kothimeera|uttapam|upma|poha|subzi|sabzi|bharta|corn|pulao|pulav|manchurian|eggless|alfredo|penne|pasta)\b/i;

const EXPLICIT_NON_VEG_MARKER = /^(\[\s*nv\s*\]|\(\s*nv\s*\)|nv\s*[:\-]|non[- ]?veg\s*[:\-])/i;
const EXPLICIT_VEG_MARKER = /^(\[\s*v\s*\]|\(\s*v\s*\)|v\s*[:\-]|veg\s*[:\-])\s+/i;

/**
 * Classifies a dish name into 'non-veg', 'veg', or 'all' (shared default).
 * Safe against "Bulls Eye Eggless" (veg), "Veg Shawarma" (veg), "Mix Non Veg Biryani" (non-veg),
 * "Velluli Karam Royyala Pulav" (non-veg), and "Minced Lamb Steak" (non-veg).
 */
export function classifyDishDiet(name: string): AllocationMode {
  const trimmed = name.trim();
  if (!trimmed) return 'all';

  if (EXPLICIT_NON_VEG_MARKER.test(trimmed)) return 'non-veg';
  if (EXPLICIT_VEG_MARKER.test(trimmed) && !NON_VEG_PATTERN.test(trimmed.replace(/\beggless\b/gi, ''))) {
    return 'veg';
  }

  // Strip "eggless" before testing non-veg keywords so "Bulls Eye Eggless" / "Eggless Cake" don't false-match "egg"
  const withoutEggless = trimmed.replace(/\beggless\b/gi, '');

  if (NON_VEG_PATTERN.test(withoutEggless)) {
    const hasExplicitNonVegPhrase = /non[- ]?veg/i.test(withoutEggless);
    const looksExplicitlyVegVariant =
      !hasExplicitNonVegPhrase &&
      /\b(veg|vegetarian|soya|soy|tofu|paneer|panner|mock|plant)\s+(keema|kheema|shawarma|kebab|kabab|burger|sausage|bacon|ham|meat|nugget|tikka)\b/i.test(
        withoutEggless,
      );
    if (!looksExplicitlyVegVariant) return 'non-veg';
  }

  // Breads, drinks, frappes, desserts, mineral water default to shared 'all' unless explicitly veg dish
  if (
    SHARED_ALL_PATTERN.test(trimmed) &&
    !/\b(paneer|panner|gobi|aloo|potato|palak|dal|daal|chana|chole|rajma|bhindi|mushroom|soya|tofu|garelu|mokkajonna|kothimeera|eggless|alfredo|penne|pasta|veg\s*biryani)\b/i.test(
      trimmed,
    )
  ) {
    return 'all';
  }

  if (VEG_DISH_PATTERN.test(trimmed) || EXPLICIT_VEG_OVERRIDE_PATTERN.test(trimmed)) {
    return 'veg';
  }

  return 'all';
}

const NOISE_LINE_PATTERN =
  /\b(gstin|gst\s*no|fssai|cin\s*:|tin\s*:|invoice\s*(no|#|num|date|\s+[a-z0-9/-]*\d)|order\s*(no|#|id|num|taking|\s+[a-z0-9]*\d)|bill\s*(no|#|num)|table\s*(no|#|\s*\d)|pax\s*[-:]|dine\s*in|take\s*away|takeaway|token\s*(no|#)|kot\s*(no|#)|waiter|cashier|server\s*:|phone|ph\s*:|mob\s*:|mobile|tel\s*:|email|www\.|https?:|dotpe|thank\s*you|thanks\s*for|visit\s*again|have\s*a\s*(nice|great)|powered\s*by|printed\s*on|date\s*:|time\s*:|address|hospitality|pvt\.?\s*ltd|upkar|extension|floor|1st|2nd|3rd|road|feet\s*road|street|sector|stage\s*\d|layout|nagar|binnamangala|indiranagar|indira\s*nagar|bengaluru|bengluru|bangalore|karnataka|whitefield|wfield|pmwfield|stwd|mumbai|delhi|hyderabad|chennai|pune|kolkata|pin\s*code|pincode|\b\d{6}\b|card\s*(no|ending)|upi\s*(ref|id)|txn\s*(id|ref)|utr|auth\s*code|approval|payment\s*summary|balance|hsn|sac\s*code|sac\s*:|^name\s*:|^\d{1,2}[:.]\d{2}\s*(am|pm)?$)\b/i;

const TABLE_HEADER_PATTERN =
  /(no[.,:;]?\s*[i1l]tem|sr\.?\s*no|s\.?\s*no|sl\.?\s*no|particulars|description|item\s*name|items?\b.*\bqty\b.*\b(price|rate|amt|amount)\b|^name\s+qty\b|\bqty\.?\b.*\b(price|rate|amt|amount)\b)/i;

const TOTALS_BOUNDARY_PATTERN =
  /\b(total\s*qty|sub\s*-?\s*total|item\s*total|food\s*total|net\s*amount|bill\s*amount|total\s*before\s*tax|total\s*tax|total\s*gst|taxes\s*(?:&|and)\s*charges|govt\.?\s*taxes|cgst|ccst|cost\s*\d|sgst|scst|5gst|sst\s*\d|igst|utgst|gst\s*@|round\s*-?\s*off|rounding|grand\s*tot[ao][l1]|bill\s*tot[ao][l1]|to\s*pay|total\s*payable|net\s*payable|amount\s*paid|final\s*tot[ao][l1]|total\s*amount|total\s*due|payable\s*amount|payment\s*summary|thank\s*you|visit\s*again|powered\s*by|\d(?:\.\d)?\s*%\s*on\b|\bon\s+\d{1,3},\d{3}\.\d{2})\b/i;

const AMOUNT_TOKEN = '(?:₹|Rs\\.?|INR|â‚¹|F)?\\s*(-?\\d{1,3}(?:,\\d{2,3})*(?:\\.\\d{1,2})?|-?\\d+(?:\\.\\d{1,2})?)';

function normalizeLine(raw: string): string {
  return raw
    .replace(/\u00A0/g, ' ')
    .replace(/[×*]/g, 'x')
    .replace(/[–—]/g, '-')
    .replace(/[|«»“”"'`~\\]+/g, ' ')
    .replace(/\s+[<>)\]}]+$/g, '')
    .replace(/\s+(?:Sf|S|J|LJ|Yl|TM|TY)\s*$/g, '')
    // Strip trailing lone decimal point on truncated OCR numbers like "199." -> "199"
    .replace(/(\d+)\.(?=\s|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function fixOcrPriceTokens(line: string): string {
  return line
    // "199 qq" -> "199.00", "44 1g" -> "44.10"
    .replace(/(\d+)\s+[gqQoO]{2}\b/g, '$1.00')
    .replace(/(\d+)\s+(\d)[gqQoO]\b/g, '$1.$20')
    .replace(/(\d+)\.[gqQoO]{2}\b/g, '$1.00')
    .replace(/(\d+)\.(\d)[gqQoO]\b/g, '$1.$20')
    // "389,00" -> "389.00" (comma misread for decimal point on Indian POS amounts, NOT "1,115.00")
    .replace(/(\d{2,}),(\d{2})(?=\s|$)/g, '$1.$2')
    // "389 00" or "389. 00" -> "389.00" (only when 2-digit paise follows a 2+ digit rupee number)
    .replace(/(\d{2,})\.\s+(\d{2})\b/g, '$1.$2')
    .replace(/(\b\d{2,})\s+(00|10|20|25|30|40|50|60|70|75|80|90|95)\b(?=\s|$)/g, '$1.$2')
    .replace(/(\d\.\d{1,2})\s+[-_]+$/g, '$1');
}

function stripLeadingMarginNoise(line: string): string {
  let out = line.replace(/^(?:[^a-zA-Z0-9]+|\d\s+)+/, '').trim();
  for (let i = 0; i < 4; i += 1) {
    const stripped = out.replace(
      /^(?:[a-z]{1,2}|[A-Z]{2,4}|[A-Za-z0-9]{1,3}[%?<>\\]|\d)\s+(?=[A-Za-z0-9])/,
      '',
    );
    if (stripped === out) break;
    const nextStartsShort = /^(?:[a-z]{1,2}|[A-Z]{2,4}|[A-Za-z0-9]{1,3}[%?<>\\]|\d)\s/.test(stripped);
    const nextStartsDishWord = /^[A-Z][a-z]{2,}/.test(stripped) || /^\(/.test(stripped);
    if (nextStartsDishWord || nextStartsShort) {
      out = stripped.trim();
    } else {
      break;
    }
  }
  return out;
}

function fixOcrSummaryTypos(text: string): string {
  return text
    .replace(/\bgrand\s*tot[ao][l1i]\b/gi, 'Grand Total')
    .replace(/\band\s*tot[ao][l1i]\b/gi, 'Grand Total')
    .replace(/\b[bg]i[l1]{2}\s*tot[ao][l1i]\b/gi, 'Bill Total')
    .replace(/\bsub\s*-?\s*tot[ao][l1i]\b/gi, 'Sub Total')
    .replace(/\btot[ao][l1i]\s*qty\b/gi, 'Total Qty')
    .replace(/\b(?:ccst|cg5t|c6st)\b/gi, 'CGST')
    .replace(/\b(?:scst|sst|5gst|s6st|5g5t)\b/gi, 'SGST')
    .replace(/\b(cost|cast)\s+(?=\d+(?:\.\d+)?\s*%?)/gi, 'CGST ');
}

function cleanItemName(raw: string): string {
  return raw
    .replace(/^\d{1,2}[.)]\s+/, '')
    .replace(/^[•·\-–—]+\s*/, '')
    .replace(/\s*[:\-–—]+\s*$/, '')
    .replace(/^(?:\[\s*(?:v|nv)\s*\]|\(\s*(?:v|nv)\s*\))\s*/i, '')
    .replace(/\s*\((?:veg|non[- ]?veg)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTrailingAmount(
  line: string,
): { label: string; amountPaise: number; isNegative: boolean } | null {
  const re = new RegExp(`^(.*?)\\s+(-\\s*)?${AMOUNT_TOKEN}\\s*(?:\\/-)?$`, 'i');
  const match = line.match(re);
  if (!match) return null;
  const label = match[1].replace(/\s*-\s*$/, '').trim();
  const hasLeadingMinus = Boolean(match[2]);
  const numStr = match[3];
  const rawPaise = rupeesToPaise(numStr);
  if (rawPaise === 0) return null;
  return {
    label,
    amountPaise: Math.abs(rawPaise),
    isNegative: hasLeadingMinus || rawPaise < 0,
  };
}

function extractSignedTrailingAmount(line: string): number | null {
  const match = line.match(/(-\s*|\+\s*)?(?:₹|Rs\.?|INR)?\s*(-?\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|-?\d+(?:\.\d{1,2})?)\s*(?:\/-)?$/i);
  if (!match) return null;
  const isNeg = Boolean(match[1]?.includes('-')) || match[2].startsWith('-');
  const paise = Math.abs(rupeesToPaise(match[2]));
  return isNeg ? -paise : paise;
}

function hasLetter(text: string): boolean {
  return /[a-zA-Z]{2,}/.test(text);
}

function isLikelyPriceOnlyLine(line: string): number | null {
  const match = line.match(/^(?:₹|Rs\.?|INR)?\s*(\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(?:\/-)?$/i);
  if (!match) return null;
  const paise = rupeesToPaise(match[1]);
  return paise > 0 ? paise : null;
}

function isZeroPricePosLine(line: string): boolean {
  // Matches free add-ons like "BBQ Sauce  1  0  0.00" or "Extra Dip 1 0.00 0.00"
  return /\s+\d+\s+0(?:\.00)?\s+0(?:\.00)?\s*$/.test(line);
}

function parsePosNumbersOnlyLine(line: string): { qty: number; unitPricePaise: number } | null {
  // Strip stray leading margin symbol/letter like "A 249 229.00"
  const clean = line.replace(/^[A-Za-z<>\\=\-]+\s+(?=\d)/, '').trim();

  // Matches "1 229 229.00", "1 211.43 271.43", "1 214.29 214.99", "I 389.00 389.00"
  const m3 = clean.match(
    /^(?:(\d{1,2})|([Il!t\]\[]))\s+(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s+(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d{1,2})?)$/,
  );
  if (m3) {
    const qty = m3[1] ? Number.parseInt(m3[1], 10) : 1;
    const ratePaise = rupeesToPaise(m3[3]);
    const lineTotalPaise = rupeesToPaise(m3[4]);
    if (qty > 0 && qty <= 50 && lineTotalPaise > 0) {
      if (ratePaise > 0 && Math.abs(qty * ratePaise - lineTotalPaise) <= Math.max(200, lineTotalPaise * 0.02)) {
        return { qty, unitPricePaise: qty === 1 && lineTotalPaise % 100 === 0 ? lineTotalPaise : ratePaise };
      }
      // Recover 1-digit OCR error when qty === 1 and paise match (e.g. "1 211.43 271.43" -> 271.43)
      // or rate & amount are within 30% on a clean 3-number POS row (e.g. "1 214.29 214.99" -> 214.29)
      if (qty === 1 && ratePaise > 0) {
        const samePaise = ratePaise % 100 === lineTotalPaise % 100 && lineTotalPaise % 100 !== 0;
        const closeWhole = Math.abs(ratePaise - lineTotalPaise) <= Math.max(3000, lineTotalPaise * 0.3);
        if (samePaise) return { qty: 1, unitPricePaise: Math.max(ratePaise, lineTotalPaise) };
        if (closeWhole && Math.abs(Math.floor(ratePaise / 100) - Math.floor(lineTotalPaise / 100)) === 0) {
          return { qty: 1, unitPricePaise: Math.min(ratePaise, lineTotalPaise) };
        }
        if (lineTotalPaise % 100 === 0 && closeWhole) {
          return { qty: 1, unitPricePaise: lineTotalPaise };
        }
      }
      const derived = Math.round(lineTotalPaise / qty);
      if (lineTotalPaise % qty === 0 && derived % 100 === 0) {
        return { qty, unitPricePaise: derived };
      }
    }
  }

  // Matches fused qty + rate followed by lineTotal (e.g. "1279 279.00", "1199 199")
  const fused = clean.match(/^([1-9])(\d{2,4}(?:\.\d{1,2})?)\s+(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d{1,2})?)$/);
  if (fused) {
    const qty = Number.parseInt(fused[1], 10);
    const ratePaise = rupeesToPaise(fused[2]);
    const lineTotalPaise = rupeesToPaise(fused[3]);
    if (qty > 0 && ratePaise > 0 && Math.abs(qty * ratePaise - lineTotalPaise) <= Math.max(200, lineTotalPaise * 0.02)) {
      return { qty, unitPricePaise: ratePaise };
    }
  }

  const m2 = clean.match(/^(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s+(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d{1,2})?)$/);
  if (m2) {
    const a = rupeesToPaise(m2[1]);
    const b = rupeesToPaise(m2[2]);
    if (a >= 1000 && b >= 1000) {
      if (Math.abs(a - b) <= Math.max(200, b * 0.02)) {
        return { qty: 1, unitPricePaise: b % 100 === 0 ? b : a };
      }
      // Recover OCR reading Qty 1 as missing + 1-digit error on rate (e.g. "249 229.00")
      if (b % 100 === 0 && Math.abs(a - b) <= 3000) {
        return { qty: 1, unitPricePaise: b };
      }
    }
  }
  return null;
}

function lineStartsWithExpectedSerial(line: string, expectedSerial: number | null): { serial: number; rest: string } | null {
  if (expectedSerial === null) return null;
  const stripped = line.replace(/^[^a-zA-Z0-9]+/, '').trim();
  const candidates = [
    stripped.match(/^(\d{1,2})[.)]?\s+([a-zA-Z].*)$/),
    stripped.match(/^(?:[a-zA-Z0-9%?<>\\=.,:;]{1,5}\s+){1,4}(\d{1,2})[.)]?\s+([a-zA-Z].*)$/),
  ];
  for (const match of candidates) {
    if (!match) continue;
    const candidate = Number.parseInt(match[1], 10);
    if (candidate === expectedSerial && hasLetter(match[2])) {
      return { serial: candidate, rest: match[2].trim() };
    }
  }
  return null;
}

function isLikelyWrappedTailLine(line: string): boolean {
  const cleaned = stripLeadingMarginNoise(line);
  if (!cleaned || NOISE_LINE_PATTERN.test(cleaned) || TOTALS_BOUNDARY_PATTERN.test(cleaned)) return false;
  if (isLikelyPriceOnlyLine(cleaned) !== null) return false;
  if (!hasLetter(cleaned)) return false;
  if (/^sub$/i.test(cleaned)) return false;
  if (/%/.test(cleaned)) return false;
  if (!/[a-zA-Z]{3,}/.test(cleaned)) return false;
  return cleaned.length <= 42 && !/\d+\.\d{2}/.test(cleaned);
}

function isLikelyWrappedNameFragment(line: string): boolean {
  // DotPe receipts wrap dish names like "(Basmat" / "i Rice)" before the "1 279 279.00" line!
  const cleaned = line.trim();
  if (!cleaned || cleaned.length > 72) return false;
  if (NOISE_LINE_PATTERN.test(cleaned) || TOTALS_BOUNDARY_PATTERN.test(cleaned)) return false;
  if (isLikelyPriceOnlyLine(cleaned) !== null || parsePosNumbersOnlyLine(cleaned) !== null) return false;
  return /[a-zA-Z]/.test(cleaned);
}

function parseLeadingItemDraft(line: string): { name: string; qty: number; explicitDiet?: AllocationMode } | null {
  let explicitDiet: AllocationMode | undefined;
  if (EXPLICIT_NON_VEG_MARKER.test(line)) explicitDiet = 'non-veg';
  else if (EXPLICIT_VEG_MARKER.test(line)) explicitDiet = 'veg';

  const leadingQty = line.match(/^(\d+(?:\.\d+)?)\s*(?:x\s+|\s+x\s+)/i);
  if (leadingQty) {
    const qty = Number.parseFloat(leadingQty[1]);
    const name = cleanItemName(line.slice(leadingQty[0].length));
    if (qty > 0 && qty <= 50 && hasLetter(name)) {
      return { name, qty, explicitDiet };
    }
  }

  const cleaned = cleanItemName(line);
  if (hasLetter(cleaned) && !NOISE_LINE_PATTERN.test(cleaned)) {
    return { name: cleaned, qty: 1, explicitDiet };
  }
  return null;
}

function detectDiscountScope(label: string): DiscountScope {
  if (/non[- ]?veg/i.test(label)) return 'non-veg';
  if (/\bveg\b/i.test(label)) return 'veg';
  return 'all';
}

interface ParsedRowResult {
  name: string;
  qty: number;
  unitPricePaise: number;
  allocation: AllocationMode;
  consumedSerial?: number;
  wasFourColumnPos: boolean;
}

function parseItemRow(
  line: string,
  expectedSerial: number | null,
  inTableWithSerial: boolean,
): ParsedRowResult | null {
  const workingBase = line.replace(/^[•·]+\s*/, '').trim();

  if (!workingBase || NOISE_LINE_PATTERN.test(workingBase) || TOTALS_BOUNDARY_PATTERN.test(workingBase)) {
    return null;
  }

  // Skip ₹0 free add-ons like "BBQ Sauce 1 0 0.00"
  if (isZeroPricePosLine(workingBase)) return null;

  let working = workingBase;
  let consumedSerial: number | undefined;

  const dottedSerial = working.match(/^(\d{1,2})[.)]\s+([a-zA-Z].*)$/);
  if (dottedSerial) {
    consumedSerial = Number.parseInt(dottedSerial[1], 10);
    working = dottedSerial[2];
  } else if (inTableWithSerial) {
    // Handle comma-only serial OCR glitch (e.g. ", Apricot 1199.00 199") when expectedSerial is known
    if (expectedSerial !== null && /^[.,:;`']+\s+[A-Za-z].*\d{2,}/.test(working)) {
      consumedSerial = expectedSerial;
      working = working.replace(/^[.,:;`']+\s+/, '');
    } else {
      const marginCleaned = working.replace(/^[^a-zA-Z0-9]+/, '').trim();
      const serialCandidates = [
        marginCleaned.match(/^(\d{1,2})\s+([a-zA-Z].*)$/),
        marginCleaned.match(/^(?:[a-zA-Z0-9%?<>\\=.,:;]{1,5}\s+){1,4}(\d{1,2})\s+([a-zA-Z].*)$/),
      ];
      for (const match of serialCandidates) {
        if (!match) continue;
        const candidate = Number.parseInt(match[1], 10);
        if (
          expectedSerial !== null &&
          candidate >= expectedSerial &&
          candidate <= expectedSerial + 2 &&
          /\d{2,}/.test(match[2])
        ) {
          consumedSerial = candidate;
          working = match[2];
          break;
        }
      }
    }
  }

  let explicitDiet: AllocationMode | undefined;
  if (EXPLICIT_NON_VEG_MARKER.test(working)) explicitDiet = 'non-veg';
  else if (EXPLICIT_VEG_MARKER.test(working)) explicitDiet = 'veg';

  const makeResult = (
    rawName: string,
    qty: number,
    unitPricePaise: number,
    wasFourColumnPos: boolean,
  ): ParsedRowResult | null => {
    const name = cleanItemName(rawName);
    if (!hasLetter(name)) return null;
    if (qty <= 0 || qty > 100 || unitPricePaise <= 0 || unitPricePaise > 5_000_000) return null;
    if (/\b(total|sub\s*total|cgst|sgst|igst|round\s*off|gst\s*no|token|bill\s*no|dine\s*in|payment|card|balance)\b/i.test(name)) {
      return null;
    }
    const allocation = explicitDiet ?? classifyDishDiet(rawName);
    return { name, qty, unitPricePaise, allocation, consumedSerial, wasFourColumnPos };
  };

  // Pattern 1: 4-column POS line: "Name  Qty  Rate  LineTotal" (e.g. "Classic Chicken Steak 1 342.86 342.86")
  const pos4 = working.match(
    /^(.*?)\s+(\d+(?:\.\d+)?)\s+(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s+(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*$/i,
  );
  if (pos4) {
    const qty = Number.parseFloat(pos4[2]);
    const ratePaise = rupeesToPaise(pos4[3]);
    const lineTotalPaise = rupeesToPaise(pos4[4]);
    if (qty > 0 && qty <= 50 && lineTotalPaise > 0) {
      const exactEnough =
        ratePaise > 0 &&
        Math.abs(Math.round(qty * ratePaise) - lineTotalPaise) <= Math.max(200, lineTotalPaise * 0.02);
      if (exactEnough) {
        const chosenUnit = qty === 1 && ratePaise !== lineTotalPaise && lineTotalPaise % 100 === 0
          ? lineTotalPaise
          : ratePaise;
        const res = makeResult(pos4[1], qty, chosenUnit, true);
        if (res) return res;
      }
      const derivedUnit = Math.round(lineTotalPaise / qty);
      if (
        qty >= 2 &&
        lineTotalPaise % Math.round(qty) === 0 &&
        derivedUnit % 100 === 0 &&
        ratePaise > 0 &&
        derivedUnit <= ratePaise * 2.5
      ) {
        const res = makeResult(pos4[1], qty, derivedUnit, true);
        if (res) return res;
      }
    }
  }

  // Pattern 1c: Qty misread as "I"/"l"/"!" or dropped between two equal prices
  const posEqualPrice = working.match(
    /^(.*?)(?:\s+[Il!t\]\[])?\s+(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s+(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*$/i,
  );
  if (posEqualPrice) {
    const ratePaise = rupeesToPaise(posEqualPrice[2]);
    const lineTotalPaise = rupeesToPaise(posEqualPrice[3]);
    if (
      ratePaise >= 1000 &&
      lineTotalPaise >= 1000 &&
      Math.abs(ratePaise - lineTotalPaise) <= Math.max(200, lineTotalPaise * 0.02)
    ) {
      const chosen = lineTotalPaise % 100 === 0 ? lineTotalPaise : ratePaise;
      const res = makeResult(posEqualPrice[1], 1, chosen, true);
      if (res) return res;
    }
  }

  // Pattern 1b: Fused Qty + Price in 4-col POS OCR (e.g. "apricot 1199.00 199.00")
  const fusedPos = working.match(
    /^(.*?)\s+([1-9])(\d{2,4}(?:\.\d{1,2})?)\s+(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*$/i,
  );
  if (fusedPos) {
    const qty = Number.parseInt(fusedPos[2], 10);
    const ratePaise = rupeesToPaise(fusedPos[3]);
    const lineTotalPaise = rupeesToPaise(fusedPos[4]);
    if (
      qty > 0 &&
      ratePaise > 0 &&
      Math.abs(qty * ratePaise - lineTotalPaise) <= Math.max(100, lineTotalPaise * 0.01)
    ) {
      const res = makeResult(fusedPos[1], qty, ratePaise, true);
      if (res) return res;
    }
  }

  // Pattern 2: Leading qty with 'x': "2 x Paneer Tikka 560"
  const leadX = working.match(
    new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*x\\s+(.*?)\\s+${AMOUNT_TOKEN}\\s*(?:\\/-)?$`, 'i'),
  );
  if (leadX) {
    const qty = Number.parseFloat(leadX[1]);
    const totalPaise = rupeesToPaise(leadX[3]);
    if (qty > 0 && totalPaise > 0) {
      const unitPaise = Math.round(totalPaise / qty);
      const res = makeResult(leadX[2], qty, unitPaise, false);
      if (res) return res;
    }
  }

  // Pattern 3: Trailing qty before price: "Paneer Tikka x2 560" or "Paneer Tikka (2) 560"
  const trailQty = working.match(
    new RegExp(
      `^(.*?)\\s+(?:x\\s*(\\d+(?:\\.\\d+)?)|\\((\\d+(?:\\.\\d+)?)\\)|(\\d+(?:\\.\\d+)?)\\s*pcs?|(\\d{1,2}))\\s+${AMOUNT_TOKEN}\\s*(?:\\/-)?$`,
      'i',
    ),
  );
  if (trailQty) {
    const qtyStr = trailQty[2] ?? trailQty[3] ?? trailQty[4] ?? trailQty[5];
    const qty = Number.parseFloat(qtyStr);
    const totalPaise = rupeesToPaise(trailQty[6]);
    if (qty > 0 && qty <= 50 && totalPaise > 0) {
      const unitPaise = Math.round(totalPaise / qty);
      const res = makeResult(trailQty[1], qty, unitPaise, false);
      if (res) return res;
    }
  }

  // Pattern 4: Leading bare qty (only when not inside a serial-numbered POS table)
  if (!inTableWithSerial) {
    const leadBare = working.match(
      new RegExp(`^(\\d{1,2})\\s+([a-zA-Z].*?)\\s+${AMOUNT_TOKEN}\\s*(?:\\/-)?$`, 'i'),
    );
    if (leadBare) {
      const qty = Number.parseInt(leadBare[1], 10);
      const totalPaise = rupeesToPaise(leadBare[3]);
      if (qty > 0 && qty <= 30 && totalPaise > 0) {
        const unitPaise = Math.round(totalPaise / qty);
        const res = makeResult(leadBare[2], qty, unitPaise, false);
        if (res) return res;
      }
    }
  }

  // Pattern 5: Simple "Dish Name  Amount"
  const simple = extractTrailingAmount(working);
  if (simple && !simple.isNegative && hasLetter(simple.label)) {
    if (simple.amountPaise < 1000 && !/\.\d{2}/.test(working)) return null;
    const res = makeResult(simple.label, 1, simple.amountPaise, false);
    if (res) return res;
  }

  return null;
}

/**
 * 3-phase receipt parser supporting Petpooja (numbered 4-col thermal), DotPe (Table/Order mixed
 * 1-line & 2-line wrapped names + free ₹0 add-ons + "Bill Total (rounded)"), and Swiggy/Zomato.
 */
export function parseReceiptText(rawText: string): ParsedReceipt {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => fixOcrPriceTokens(fixOcrSummaryTypos(normalizeLine(line))))
    .filter((line) => line.length > 0);

  const items: ParsedBillItem[] = [];
  const discounts: ParsedDiscount[] = [];

  let cgstPaise = 0;
  let sgstPaise = 0;
  let otherComponentTaxPaise = 0;
  let sawCgst = false;
  let sawSgst = false;
  let genericTaxPaise = 0;
  let totalTaxSummaryPaise: number | null = null;
  let deliveryFeePaise = 0;
  let serviceFeePaise = 0;
  let packagingFeePaise = 0;
  let roundOffPaise = 0;
  let hasExplicitRoundOff = false;
  let unroundedBillTotalPaise: number | null = null;
  let detectedSubtotalPaise: number | null = null;
  let detectedGrandTotalPaise: number | null = null;
  let detectedQtyTotal: number | null = null;
  let detectedItemCount: number | null = null;

  // Capture DotPe header counts like "5 items (5 Qty)" or "8 items (8 Qty)" BEFORE the table header
  for (const line of lines) {
    const dotPeCount = line.match(/\b(\d{1,2})\s+items?\s*\(\s*(\d{1,3})\s*qty\s*\)/i);
    if (dotPeCount) {
      detectedItemCount = Number.parseInt(dotPeCount[1], 10);
      detectedQtyTotal = Number.parseInt(dotPeCount[2], 10);
      break;
    }
  }

  const hasExplicitTableHeader = lines.some((line) => TABLE_HEADER_PATTERN.test(line));
  const tableHeaderLine = lines.find((line) => TABLE_HEADER_PATTERN.test(line)) ?? '';
  const hasSerialColumn = /(no[.,:;]?\s*[i1l]tem|sr\.?\s*no|s\.?\s*no|sl\.?\s*no)/i.test(tableHeaderLine);
  // DotPe ("Name Qty Rate Amount" or split "Name" / "Qty Rate Amount" or OCR "atv Rate Amount")
  // wraps dish names BEFORE numbers, never after a priced line!
  const isNameQtyRateHeader =
    !hasSerialColumn && /(^name\s+qty\b|\b(?:qty|atv)\.?\s+(?:rate|price)\s+amount\b)/i.test(tableHeaderLine.trim());

  type Section = 'before_items' | 'in_items' | 'in_totals';
  let section: Section = hasExplicitTableHeader ? 'before_items' : 'in_items';
  let expectedSerial = hasSerialColumn ? 1 : null;
  let lastItemWasPosRow = false;
  let awaitingSplitSubtotalAmount = false;
  let pendingItemName: { name: string; qty: number; explicitDiet?: AllocationMode; serial?: number } | null = null;
  let activeGapSerial: number | null = null;
  let lastParsedSerial: number | null = null;
  let unparsedSinceLastItem: string[] = [];
  const gapLinesBySerial = new Map<number, string[]>();
  const rawGapHintBySerial = new Map<number, string[]>();

  for (const line of lines) {
    // 1. Wait for table header when present
    if (section === 'before_items') {
      if (TABLE_HEADER_PATTERN.test(line)) {
        section = 'in_items';
      }
      continue;
    }

    // 2. Capture "Total Qty: 8" (even when combined with "Sub" or "Total 1824.00")
    const totalQtyMatch = line.match(/\btotal\s*qty\s*[:\-]?\s*(\d+(?:\.\d+)?)/i);
    if (totalQtyMatch) {
      detectedQtyTotal = Number.parseFloat(totalQtyMatch[1]);
      section = 'in_totals';
      lastItemWasPosRow = false;
      pendingItemName = null;
      const subAmount = extractTrailingAmount(line);
      if (subAmount && /\b(?:sub\s*-?\s*)?total\b/i.test(line.slice(totalQtyMatch.index! + totalQtyMatch[0].length))) {
        detectedSubtotalPaise = subAmount.amountPaise;
        awaitingSplitSubtotalAmount = false;
      } else if (/\bsub\b/i.test(line)) {
        awaitingSplitSubtotalAmount = true;
      }
      continue;
    }

    // 3. Handle split "Sub" / "Total 1824.00"
    if (awaitingSplitSubtotalAmount) {
      const subTrailing = extractTrailingAmount(line);
      if (subTrailing && /\b(sub|total)\b/i.test(line)) {
        detectedSubtotalPaise = subTrailing.amountPaise;
        awaitingSplitSubtotalAmount = false;
        section = 'in_totals';
        continue;
      }
      if (/^sub$/i.test(line)) continue;
      awaitingSplitSubtotalAmount = false;
    }

    // Skip header artifact lines like "name oo atv Rate Amount" that appear when "Qty" is OCR'd as "atv"
    if (/\b(?:qty|atv)\b.*\brate\b.*\bamount\b/i.test(line)) {
      pendingItemName = null;
      lastItemWasPosRow = false;
      continue;
    }

    // 4. Handle 2-line OCR (dish name line(s) -> price-only OR "1 229 229.00" line)
    const priceOnly = isLikelyPriceOnlyLine(line);
    const posNumsOnly = priceOnly === null ? parsePosNumbersOnlyLine(line) : null;
    if (section === 'in_items' && (priceOnly !== null || posNumsOnly !== null) && pendingItemName) {
      const qty = posNumsOnly ? posNumsOnly.qty : pendingItemName.qty;
      const unitPricePaise = posNumsOnly ? posNumsOnly.unitPricePaise : Math.round(priceOnly! / qty);
      items.push({
        id: createId('scan_i'),
        name: pendingItemName.name,
        qty,
        unitPricePaise,
        allocation: pendingItemName.explicitDiet ?? classifyDishDiet(pendingItemName.name),
        included: true,
        ...(pendingItemName.serial !== undefined ? { serial: pendingItemName.serial } : {}),
      });
      if (pendingItemName.serial !== undefined) {
        expectedSerial = pendingItemName.serial + 1;
        gapLinesBySerial.delete(pendingItemName.serial);
      }
      activeGapSerial = null;
      unparsedSinceLastItem = [];
      pendingItemName = null;
      // When numbers sat on their own line AFTER the dish name, nothing wraps after them!
      lastItemWasPosRow = false;
      continue;
    }

    // 5. Summary / charge / discount / round-off lines
    const hasTotalsKeyword = TOTALS_BOUNDARY_PATTERN.test(line);
    const trailing = extractTrailingAmount(line);
    if (trailing) {
      const labelLower = trailing.label.toLowerCase();

      // Round off
      if (/\bround\s*-?\s*(?:off|ing|ed)?\b/i.test(labelLower) && !/\bbill\s*total\b/i.test(labelLower)) {
        const signed = extractSignedTrailingAmount(line);
        if (signed !== null) {
          roundOffPaise = signed;
          hasExplicitRoundOff = true;
        }
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }

      // DotPe "Bill Total (rounded) 1,171.00" vs "Bill Total 1,170.76"
      if (/\bbill\s*total\s*\(\s*round/i.test(labelLower)) {
        detectedGrandTotalPaise = trailing.amountPaise;
        if (unroundedBillTotalPaise !== null) {
          roundOffPaise = detectedGrandTotalPaise - unroundedBillTotalPaise;
          hasExplicitRoundOff = true;
        }
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }

      if (/\bbill\s*total\b/i.test(labelLower)) {
        unroundedBillTotalPaise = trailing.amountPaise;
        detectedGrandTotalPaise = trailing.amountPaise;
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }

      // Grand total / To Pay
      if (
        /\b(grand\s*total|to\s*pay|total\s*payable|net\s*payable|amount\s*paid|final\s*total|total\s*amount|total\s*bill|total\s*due|payable\s*amount)\b/i.test(
          labelLower,
        ) ||
        (/^total\b/i.test(labelLower.trim()) &&
          !/\b(item|sub|tax|gst|disc|saving|qty|before)\b/i.test(labelLower))
      ) {
        if (detectedSubtotalPaise === null && /\bsub\b/i.test(labelLower)) {
          detectedSubtotalPaise = trailing.amountPaise;
        } else {
          detectedGrandTotalPaise = trailing.amountPaise;
        }
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }

      // Subtotal / Item total
      if (
        /\b(item\s*total|sub\s*-?\s*total|food\s*total|bill\s*amount|net\s*amount|total\s*before\s*tax)\b/i.test(
          labelLower,
        )
      ) {
        detectedSubtotalPaise = trailing.amountPaise;
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }

      // Discounts / Coupons
      if (
        /\b(discount|coupon|promo|offer|saved|savings|cashback|instant\s*off|flat\s*off|swiggy\s*one|zomato\s*gold|dineout|voucher)\b/i.test(
          labelLower,
        ) ||
        (trailing.isNegative && hasLetter(trailing.label))
      ) {
        const cleanLabel = trailing.label.replace(/[:\-–—]+$/, '').replace(/\s+/g, ' ').trim() || 'Discount';
        discounts.push({
          id: createId('scan_d'),
          label: cleanLabel,
          amountPaise: trailing.amountPaise,
          scope: detectDiscountScope(cleanLabel),
          included: true,
        });
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }

      // Explicit Total Tax / Total GST
      if (/\b(total\s*tax|total\s*gst|taxes\s*(?:&|and)\s*charges|govt\.?\s*taxes)\b/i.test(labelLower)) {
        totalTaxSummaryPaise = trailing.amountPaise;
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }

      // CGST / SGST / IGST (handles "SGST 2.5% on 1,115.00  27.88")
      if (/\bcgst\b/i.test(labelLower)) {
        sawCgst = true;
        cgstPaise += trailing.amountPaise;
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }
      if (/\bsgst\b/i.test(labelLower)) {
        sawSgst = true;
        sgstPaise += trailing.amountPaise;
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }
      if (/\b(igst|utgst)\b/i.test(labelLower)) {
        otherComponentTaxPaise += trailing.amountPaise;
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }

      // Generic GST / Tax / VAT
      if (/\b(gst|tax|taxes|vat)\b/i.test(labelLower) && !/\b(taxable|gstin|gst\s*no)\b/i.test(labelLower)) {
        genericTaxPaise += trailing.amountPaise;
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }

      if (/\b(delivery|rider|surge|distance)\b/i.test(labelLower)) {
        deliveryFeePaise += trailing.amountPaise;
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }

      if (/\b(packaging|packing|container|carry\s*bag|bag\s*fee|box\s*charge)\b/i.test(labelLower)) {
        packagingFeePaise += trailing.amountPaise;
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }

      if (/\b(service\s*charge|platform\s*fee|convenience|handling\s*fee|service\s*fee|tip)\b/i.test(labelLower)) {
        serviceFeePaise += trailing.amountPaise;
        section = 'in_totals';
        pendingItemName = null;
        lastItemWasPosRow = false;
        continue;
      }
    }

    // End item parsing on totals keywords (except Swiggy greetings before any items)
    const isGreetingOnly =
      /\b(thank\s*you|visit\s*again)\b/i.test(line) &&
      !/\b(total|sub|cgst|sgst|igst|round|gst)\b/i.test(line);
    if (isGreetingOnly && items.length === 0) continue;

    if (hasTotalsKeyword || /^sub$/i.test(line)) {
      if (/\bcgst\b/i.test(line)) sawCgst = true;
      if (/\bsgst\b/i.test(line)) sawSgst = true;
      if (/\bsub\b/i.test(line)) awaitingSplitSubtotalAmount = true;
      section = 'in_totals';
      pendingItemName = null;
      lastItemWasPosRow = false;
      continue;
    }

    if (section === 'in_totals') continue;

    // Skip ₹0 free add-ons like "BBQ Sauce  1  0  0.00"
    if (isZeroPricePosLine(line)) {
      pendingItemName = null;
      continue;
    }

    // 6. Reject obvious tax-line OCR remnants like "ey on 1,115.00", "2.5% on 1, 1.88", "Gl £ 115.00", "<4 Total 1,115.00"
    if (/\b(?:on\s+\d|%\s*on|gl\s*£)\b/i.test(line) || /^[^\w]*\d\s+total\b/i.test(line)) {
      const subAmt = extractTrailingAmount(line);
      if (subAmt && /\btotal\b/i.test(line) && detectedSubtotalPaise === null) {
        detectedSubtotalPaise = subAmt.amountPaise;
      }
      section = 'in_totals';
      pendingItemName = null;
      lastItemWasPosRow = false;
      continue;
    }

    // 6. Try parsing as a food line item
    const parsedItem = parseItemRow(line, expectedSerial, hasSerialColumn);
    if (parsedItem) {
      items.push({
        id: createId('scan_i'),
        name: parsedItem.name,
        qty: parsedItem.qty,
        unitPricePaise: parsedItem.unitPricePaise,
        allocation: parsedItem.allocation,
        included: true,
        ...(parsedItem.consumedSerial !== undefined ? { serial: parsedItem.consumedSerial } : {}),
      });
      if (parsedItem.consumedSerial !== undefined) {
        if (
          lastParsedSerial !== null &&
          parsedItem.consumedSerial > lastParsedSerial + 1 &&
          unparsedSinceLastItem.length > 0
        ) {
          const missed = lastParsedSerial + 1;
          const existing = rawGapHintBySerial.get(missed) ?? [];
          rawGapHintBySerial.set(missed, [...existing, ...unparsedSinceLastItem]);
        }
        lastParsedSerial = parsedItem.consumedSerial;
        expectedSerial = parsedItem.consumedSerial + 1;
      }
      activeGapSerial = null;
      unparsedSinceLastItem = [];
      // On DotPe ("Name Qty Rate Amount"), dish names wrap BEFORE the numbers, never after!
      lastItemWasPosRow = parsedItem.wasFourColumnPos && !isNameQtyRateHeader;
      pendingItemName = null;
      continue;
    }

    // 6b. Line starting with exact expected serial (e.g. "4 Velluli Karam" with garbled price)
    const serialStart = hasSerialColumn ? lineStartsWithExpectedSerial(line, expectedSerial) : null;
    if (serialStart) {
      const cleanStart = cleanItemName(
        serialStart.rest.replace(/\s+\d[\d.,\s]*$/, '').replace(/[\s#=*?%<>\\]+$/g, '').trim(),
      );
      if (hasLetter(cleanStart)) {
        activeGapSerial = serialStart.serial;
        const list = gapLinesBySerial.get(serialStart.serial) ?? [];
        list.push(cleanStart);
        gapLinesBySerial.set(serialStart.serial, list);
        const rawList = rawGapHintBySerial.get(serialStart.serial) ?? [];
        rawList.push(line);
        rawGapHintBySerial.set(serialStart.serial, rawList);
        pendingItemName = { name: cleanStart, qty: 1, serial: serialStart.serial };
        unparsedSinceLastItem = [];
        lastItemWasPosRow = false;
        continue;
      }
    }

    // 6c. Continuation text for active missing serial gap
    if (activeGapSerial !== null && isLikelyWrappedTailLine(line)) {
      const tail = cleanItemName(stripLeadingMarginNoise(line));
      const list = gapLinesBySerial.get(activeGapSerial) ?? [];
      list.push(tail);
      gapLinesBySerial.set(activeGapSerial, list);
      const rawList = rawGapHintBySerial.get(activeGapSerial) ?? [];
      rawList.push(line);
      rawGapHintBySerial.set(activeGapSerial, rawList);
      if (pendingItemName && pendingItemName.serial === activeGapSerial) {
        pendingItemName = {
          ...pendingItemName,
          name: `${pendingItemName.name} ${tail}`.replace(/\s+/g, ' ').trim(),
        };
      }
      continue;
    }

    // 7. Wrapped multi-line continuation AFTER a numbered POS row (Petpooja style)
    if (lastItemWasPosRow && items.length > 0 && isLikelyWrappedTailLine(line)) {
      const lastItem = items[items.length - 1];
      const cleanedTail = cleanItemName(stripLeadingMarginNoise(line));
      const mergedName = `${lastItem.name} ${cleanedTail}`.replace(/\s+/g, ' ').trim();
      lastItem.name = mergedName;
      lastItem.allocation = classifyDishDiet(mergedName);
      unparsedSinceLastItem.push(line);
      continue;
    }

    // 8. Wrapped dish name lines BEFORE price/qty-rate-amount (DotPe & Swiggy/Zomato style)
    unparsedSinceLastItem.push(line);
    if (pendingItemName && isLikelyWrappedNameFragment(line)) {
      // Join fragments like "(Basmat" + "i Rice)" cleanly without awkward space
      const trimmed = line.trim();
      const needsNoSpace =
        /^[a-z]{1,2}\s/i.test(trimmed) && /[a-z]$/i.test(pendingItemName.name) && !/[)\s]$/.test(pendingItemName.name);
      pendingItemName = {
        ...pendingItemName,
        name: (needsNoSpace ? `${pendingItemName.name}${trimmed}` : `${pendingItemName.name} ${trimmed}`)
          .replace(/\s+/g, ' ')
          .trim(),
      };
      continue;
    }

    if (!NOISE_LINE_PATTERN.test(line) && !/\b(summary|details|charges|discounts|offers|subtotal|total)\b/i.test(line)) {
      pendingItemName = parseLeadingItemDraft(line);
      lastItemWasPosRow = false;
    } else {
      pendingItemName = null;
      lastItemWasPosRow = false;
    }
  }

  // Symmetric CGST = SGST fallback: if one half is missing OR clearly truncated (e.g. "44 14" -> ₹14 vs ₹44.10)
  if (sawCgst && sawSgst) {
    if (cgstPaise === 0 && sgstPaise > 0) cgstPaise = sgstPaise;
    else if (sgstPaise === 0 && cgstPaise > 0) sgstPaise = cgstPaise;
    else if (cgstPaise > 0 && sgstPaise > 0 && Math.min(cgstPaise, sgstPaise) < Math.max(cgstPaise, sgstPaise) * 0.6) {
      const larger = Math.max(cgstPaise, sgstPaise);
      cgstPaise = larger;
      sgstPaise = larger;
    }
  }
  const componentTaxPaise = cgstPaise + sgstPaise + otherComponentTaxPaise;

  let taxPaise =
    totalTaxSummaryPaise !== null && totalTaxSummaryPaise > 0
      ? totalTaxSummaryPaise
      : componentTaxPaise > 0
        ? componentTaxPaise
        : genericTaxPaise;

  // If GST lines were garbled (e.g. "5 ao", "54 ho") on a bill that clearly shows both Sub Total and Bill Total,
  // derive exact GST = Bill Total - Sub Total when no discounts/fees are present and ratio is a plausible tax rate (1%..28%)
  const preRoundTotal = unroundedBillTotalPaise ?? detectedGrandTotalPaise;
  if (
    detectedSubtotalPaise !== null &&
    preRoundTotal !== null &&
    preRoundTotal > detectedSubtotalPaise &&
    discounts.length === 0 &&
    deliveryFeePaise + serviceFeePaise + packagingFeePaise === 0
  ) {
    const impliedTax = preRoundTotal - detectedSubtotalPaise;
    const rate = impliedTax / detectedSubtotalPaise;
    if (rate >= 0.01 && rate <= 0.28 && (taxPaise === 0 || Math.abs(taxPaise - impliedTax) > 500)) {
      taxPaise = impliedTax;
    }
  }

  // Cross-check left-column serial numbers (1..maxSerial)
  const serialSet = new Set(
    items.map((it) => it.serial).filter((s): s is number => typeof s === 'number' && s >= 1),
  );
  let maxSerial = serialSet.size > 0 ? Math.max(...serialSet) : null;
  for (const s of gapLinesBySerial.keys()) {
    if (maxSerial === null || s > maxSerial) maxSerial = s;
  }

  let missingSerials: number[] = [];
  if (hasSerialColumn && maxSerial !== null && serialSet.size >= 2) {
    for (let s = 1; s <= maxSerial; s += 1) {
      if (!serialSet.has(s)) missingSerials.push(s);
    }
  }

  // Always insert missing serial slots in exact bill order so gaps like #4 are NEVER silently hidden
  const remainingMissing: number[] = [];
  if (missingSerials.length > 0) {
    const insertInOrder = (item: ParsedBillItem) => {
      const insertIdx = items.findIndex((it) => it.serial !== undefined && it.serial > item.serial!);
      if (insertIdx >= 0) items.splice(insertIdx, 0, item);
      else items.push(item);
    };

    const currentSum = items.reduce(
      (sum, item) => sum + computeItemSubtotalPaise(item.qty, item.unitPricePaise),
      0,
    );
    const currentQty = items.reduce((sum, item) => sum + item.qty, 0);
    const canAutoPriceSingle =
      missingSerials.length === 1 &&
      detectedSubtotalPaise !== null &&
      detectedSubtotalPaise > currentSum;

    for (const missingSerial of missingSerials) {
      const gapText = (gapLinesBySerial.get(missingSerial) ?? []).join(' ').trim();
      const rawHint = (rawGapHintBySerial.get(missingSerial) ?? []).join(' / ').trim();
      const recoveredName = gapText || `Item #${missingSerial} (missing in OCR)`;

      let qty = 1;
      let unitPricePaise = 0;
      if (canAutoPriceSingle) {
        const missingAmountPaise = detectedSubtotalPaise! - currentSum;
        const rawMissingQty =
          detectedQtyTotal !== null && detectedQtyTotal > currentQty
            ? Math.round(detectedQtyTotal - currentQty)
            : 1;
        if (rawMissingQty >= 1 && missingAmountPaise % rawMissingQty === 0) {
          qty = rawMissingQty;
          unitPricePaise = Math.round(missingAmountPaise / rawMissingQty);
        } else {
          qty = 1;
          unitPricePaise = missingAmountPaise;
        }
      } else {
        remainingMissing.push(missingSerial);
      }

      insertInOrder({
        id: createId('scan_i'),
        name: recoveredName,
        qty,
        unitPricePaise,
        allocation: classifyDishDiet(recoveredName),
        included: true,
        serial: missingSerial,
        needsReview: true,
        ...(rawHint ? { gapHint: rawHint } : {}),
      });
      serialSet.add(missingSerial);
    }
    missingSerials = remainingMissing;
  }

  const itemsSumPaise = items.reduce(
    (sum, item) => sum + computeItemSubtotalPaise(item.qty, item.unitPricePaise),
    0,
  );
  const itemsQtySum = items.reduce((sum, item) => sum + item.qty, 0);

  // Guard against OCR turning "₹" into "2" on Grand Total (e.g. "₹1912.00" -> "21913.00")
  const rawDiscountsSum = discounts.reduce((sum, d) => sum + d.amountPaise, 0);
  const estimatedGrandTotal = Math.max(
    0,
    (detectedSubtotalPaise ?? itemsSumPaise) +
      taxPaise +
      deliveryFeePaise +
      serviceFeePaise +
      packagingFeePaise -
      rawDiscountsSum,
  );
  if (detectedGrandTotalPaise !== null && estimatedGrandTotal > 0) {
    if (
      detectedGrandTotalPaise > estimatedGrandTotal * 1.5 ||
      detectedGrandTotalPaise < estimatedGrandTotal * 0.5
    ) {
      const grandStr = String(detectedGrandTotalPaise);
      const strippedPaise = grandStr.startsWith('2') ? Number.parseInt(grandStr.slice(1), 10) : 0;
      if (strippedPaise > 0 && Math.abs(strippedPaise - estimatedGrandTotal) <= 500) {
        detectedGrandTotalPaise = strippedPaise;
      } else {
        detectedGrandTotalPaise = null;
      }
    }
  }

  // If Bill Total (rounded) wasn't labeled explicitly, still keep roundOffPaise clean
  if (!hasExplicitRoundOff && detectedGrandTotalPaise !== null && unroundedBillTotalPaise !== null) {
    roundOffPaise = detectedGrandTotalPaise - unroundedBillTotalPaise;
  }

  return {
    items,
    taxPaise,
    deliveryFeePaise,
    serviceFeePaise,
    packagingFeePaise,
    roundOffPaise,
    discounts,
    detectedSubtotalPaise,
    detectedGrandTotalPaise,
    detectedQtyTotal,
    detectedItemCount,
    missingSerials,
    maxSerial,
    itemsSumPaise,
    itemsQtySum,
    rawLineCount: lines.length,
  };
}

export interface BillGapDiagnosis {
  kind: 'ok' | 'missing_items' | 'over_counted' | 'qty_only' | 'serial_gap';
  missingQty: number;
  missingAmountPaise: number;
  missingUnitPaise: number;
  matchedItemId: string | null;
  matchedItemName: string | null;
  matchedNewQty: number | null;
  reason: string;
}

/**
 * Produces a plain-English explanation (plus optional 1-tap quantity/item recovery hints)
 * when the read items don't match the receipt's detected subtotal, total quantity, or serials.
 */
export function diagnoseBillGap(params: {
  items: ParsedBillItem[];
  detectedSubtotalPaise: number | null;
  detectedQtyTotal: number | null;
  missingSerials: number[];
  formatAmount: (paise: number) => string;
}): BillGapDiagnosis {
  const { items, detectedSubtotalPaise, detectedQtyTotal, missingSerials, formatAmount } = params;
  const sumPaise = items.reduce(
    (sum, item) => sum + computeItemSubtotalPaise(item.qty, item.unitPricePaise),
    0,
  );
  const qtySum = items.reduce((sum, item) => sum + item.qty, 0);
  const diffPaise = detectedSubtotalPaise !== null ? sumPaise - detectedSubtotalPaise : null;
  const missingQty =
    detectedQtyTotal !== null && qtySum < detectedQtyTotal ? Math.round(detectedQtyTotal - qtySum) : 0;

  if (missingSerials.length > 0) {
    const label = missingSerials.map((n) => `#${n}`).join(', ');
    return {
      kind: 'serial_gap',
      missingQty,
      missingAmountPaise: diffPaise !== null && diffPaise < 0 ? Math.abs(diffPaise) : 0,
      missingUnitPaise: diffPaise !== null && diffPaise < 0 ? Math.abs(diffPaise) : 0,
      matchedItemId: null,
      matchedItemName: null,
      matchedNewQty: null,
      reason: `Row ${label} on the bill couldn't be read clearly. Check the photo and fill in the missing item below.`,
    };
  }

  if (diffPaise !== null && diffPaise < 0) {
    const missingAmountPaise = Math.abs(diffPaise);
    const effectiveQty = missingQty >= 1 ? missingQty : 1;
    const missingUnitPaise = Math.round(missingAmountPaise / effectiveQty);

    // Check if the missing amount matches an existing item's unit price (e.g. Qty 2 misread as 1,
    // or a second item with the exact same price was skipped).
    const match =
      missingAmountPaise % effectiveQty === 0
        ? items.find((item) => Math.abs(item.unitPricePaise - missingUnitPaise) <= 100)
        : undefined;

    if (match) {
      const nextQty = Math.round((match.qty + effectiveQty) * 100) / 100;
      const qtyLabel = missingQty >= 1 ? `${missingQty} item${missingQty === 1 ? '' : 's'}` : 'Part of the bill';
      return {
        kind: 'missing_items',
        missingQty: effectiveQty,
        missingAmountPaise,
        missingUnitPaise,
        matchedItemId: match.id,
        matchedItemName: match.name,
        matchedNewQty: nextQty,
        reason: `${qtyLabel} worth ${formatAmount(missingAmountPaise)} wasn't picked up — either "${match.name}" has Qty ${nextQty} instead of ${match.qty}, or another ${formatAmount(missingUnitPaise)} dish was missed.`,
      };
    }

    const qtyText =
      missingQty >= 1
        ? `${missingQty} item${missingQty === 1 ? '' : 's'} worth ${formatAmount(missingAmountPaise)} couldn't be read clearly from the photo (often a blurred top/bottom row).`
        : `${formatAmount(missingAmountPaise)} is missing compared to the bill subtotal — a dish may have been skipped or a price/quantity misread.`;

    return {
      kind: 'missing_items',
      missingQty: effectiveQty,
      missingAmountPaise,
      missingUnitPaise,
      matchedItemId: null,
      matchedItemName: null,
      matchedNewQty: null,
      reason: qtyText,
    };
  }

  if (diffPaise !== null && diffPaise > 0) {
    return {
      kind: 'over_counted',
      missingQty: 0,
      missingAmountPaise: 0,
      missingUnitPaise: 0,
      matchedItemId: null,
      matchedItemName: null,
      matchedNewQty: null,
      reason: `Read total is ${formatAmount(diffPaise)} higher than the bill subtotal — a row may be duplicated or a price misread.`,
    };
  }

  if (detectedQtyTotal !== null && qtySum !== detectedQtyTotal) {
    const gap = Math.round(detectedQtyTotal - qtySum);
    return {
      kind: 'qty_only',
      missingQty: Math.max(0, gap),
      missingAmountPaise: 0,
      missingUnitPaise: 0,
      matchedItemId: null,
      matchedItemName: null,
      matchedNewQty: null,
      reason:
        gap > 0
          ? `Bill shows ${detectedQtyTotal} total qty, but only ${qtySum} was read — check the photo for ${gap} missed item${gap === 1 ? '' : 's'} or a quantity of 2.`
          : `Bill shows ${detectedQtyTotal} total qty, while ${qtySum} was read — check if a quantity was doubled.`,
    };
  }

  return {
    kind: 'ok',
    missingQty: 0,
    missingAmountPaise: 0,
    missingUnitPaise: 0,
    matchedItemId: null,
    matchedItemName: null,
    matchedNewQty: null,
    reason: '',
  };
}
