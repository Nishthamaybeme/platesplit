import { createId } from '../domain/id';
import { computeItemSubtotalPaise, rupeesToPaise } from '../domain/money';
import { classifyDishDiet, type ParsedReceipt } from '../domain/receiptParser';
import type { AllocationMode, DiscountScope } from '../domain/types';

export const GEMINI_KEY_STORAGE_KEY = 'platesplit_gemini_api_key';
export const GEMINI_MODEL_CANDIDATES = [
  'gemini-3.5-flash-lite',
  'gemini-flash-latest',
  'gemini-2.5-flash',
  'gemini-3.8-flash',
] as const;

export const RECEIPT_EXTRACTION_PROMPT = `Parse this Indian restaurant or food delivery bill image (Swiggy, Zomato, Dineout, Petpooja, DotPe, or thermal POS receipt).
Return ONLY valid JSON matching this exact schema (no markdown explanation):
{
  "items": [{ "name": string, "qty": number, "unitPrice": number, "lineTotal": number, "diet": "veg" | "non-veg" | "all" }],
  "subtotal": number | null,
  "taxTotal": number,
  "deliveryFee": number,
  "serviceFee": number,
  "packagingFee": number,
  "roundOff": number,
  "discounts": [{ "label": string, "amount": number, "scope": "all" | "veg" | "non-veg" }],
  "grandTotal": number | null,
  "totalQty": number | null
}

Strict rules:
- Read EVERY item row carefully from top to bottom. Do NOT skip the first item row directly under the column headers (e.g. "Name  Qty  Rate  Amount").
- Do NOT deduplicate distinct rows that share the same price or similar names (e.g. two biryani rows both priced 219 must BOTH appear).
- IGNORE restaurant name, address, phone, GSTIN/GST NO, FSSAI, date/time, table/dine-in count, cashier, bill no, token no, payment summary, card, balance, and "Thank you".
- NEVER include "Total Qty", "Sub Total", "CGST", "SGST", "Round off", or "Grand Total" inside "items".
- Skip free ₹0 add-on rows (e.g. "BBQ Sauce 1 0 0.00").
- NEVER confuse the left serial number column (1, 2, 3...) with qty; use the Qty column.
- Merge wrapped multi-line dish names into one full name (e.g. "Velluli Karam" + "Royyala Pulav" -> "Velluli Karam Royyala Pulav").
- Verify qty * unitPrice ≈ lineTotal.
- Cross-check BEFORE answering: sum(items.qty) MUST equal totalQty (if printed) and sum(items.lineTotal) MUST equal subtotal (if printed). If they do not match, re-read the image line by line and include the missing row or fix the misread quantity.
- Classify diet accurately using Indian & regional dish names: chicken/kodi/mutton/lamb/mamsam/steak/sausage/fish/chepa/prawn/royyala/egg/guddu/non-veg -> "non-veg"; paneer/veg/dal/gobi/aloo/potato/dosa/idli/mokkajonna/garelu/kothimeera/eggless/pasta -> "veg"; shared water/breads/naan/roti/drinks/frappe/desserts/unknown -> "all".
- Sum CGST + SGST + IGST into taxTotal ONCE (do not double-count Total Tax).
- roundOff is signed (e.g. -0.20 or +0.24) and must NOT be placed in discounts.
- Output plain rupee numbers (no ₹ symbol, no commas).`;

export function getSavedGeminiApiKey(): string {
  try {
    return typeof window !== 'undefined'
      ? (window.localStorage.getItem(GEMINI_KEY_STORAGE_KEY) ?? '').trim()
      : '';
  } catch {
    return '';
  }
}

export function saveGeminiApiKey(key: string): void {
  try {
    if (typeof window === 'undefined') return;
    const trimmed = key.trim();
    if (trimmed) {
      window.localStorage.setItem(GEMINI_KEY_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(GEMINI_KEY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function toNumberOrZero(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/[₹,\s]/g, '').trim();
    const num = Number.parseFloat(cleaned);
    return Number.isFinite(num) ? num : 0;
  }
  return 0;
}

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = toNumberOrZero(value);
  return num > 0 ? num : null;
}

function normalizeDiet(raw: string | undefined, name: string): AllocationMode {
  if (raw === 'veg' || raw === 'non-veg' || raw === 'all') return raw;
  return classifyDishDiet(name);
}

function normalizeScope(raw: string | undefined): DiscountScope {
  if (raw === 'veg' || raw === 'non-veg' || raw === 'all') return raw;
  return 'all';
}

interface RawAiBillJson {
  items?: Array<{
    name?: unknown;
    qty?: unknown;
    unitPrice?: unknown;
    lineTotal?: unknown;
    diet?: unknown;
  }>;
  subtotal?: unknown;
  taxTotal?: unknown;
  deliveryFee?: unknown;
  serviceFee?: unknown;
  packagingFee?: unknown;
  roundOff?: unknown;
  discounts?: Array<{
    label?: unknown;
    amount?: unknown;
    scope?: unknown;
  }>;
  grandTotal?: unknown;
  totalQty?: unknown;
}

/**
 * Strips optional ```json ... ``` markdown fences and parses structured bill JSON
 * from either Gemini API or a pasted ChatGPT / Gemini / Claude app reply.
 */
export function parseStructuredBillJson(rawText: string): ParsedReceipt | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // Extract JSON object inside code fences or outermost braces
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  let candidate = fenced ? fenced[1].trim() : trimmed;
  if (!candidate.startsWith('{')) {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      candidate = candidate.slice(firstBrace, lastBrace + 1);
    } else {
      return null;
    }
  }

  let data: RawAiBillJson;
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    data = parsed as RawAiBillJson;
  } catch {
    return null;
  }

  if (!Array.isArray(data.items)) return null;

  const items = data.items
    .filter((it) => it && typeof it === 'object' && typeof it.name === 'string' && it.name.trim())
    .map((it) => {
      const name = String(it.name).trim();
      const qtyRaw = toNumberOrZero(it.qty);
      const qty = qtyRaw > 0 ? qtyRaw : 1;
      const unitNum = toNumberOrZero(it.unitPrice);
      const lineNum = toNumberOrZero(it.lineTotal);
      let unitPricePaise = unitNum > 0 ? rupeesToPaise(unitNum) : 0;
      if (unitPricePaise === 0 && lineNum > 0) {
        unitPricePaise = Math.round(rupeesToPaise(lineNum) / qty);
      }
      // Skip accidental ₹0 add-on rows
      if (unitPricePaise <= 0) return null;
      return {
        id: createId('ai_i'),
        name,
        qty,
        unitPricePaise,
        allocation: normalizeDiet(typeof it.diet === 'string' ? it.diet : undefined, name),
        included: true,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const discounts = (Array.isArray(data.discounts) ? data.discounts : [])
    .filter((d) => d && typeof d === 'object' && toNumberOrZero(d.amount) > 0)
    .map((d) => ({
      id: createId('ai_d'),
      label: typeof d.label === 'string' && d.label.trim() ? d.label.trim() : 'Discount',
      amountPaise: rupeesToPaise(toNumberOrZero(d.amount)),
      scope: normalizeScope(typeof d.scope === 'string' ? d.scope : undefined),
      included: true,
    }));

  const itemsSumPaise = items.reduce(
    (sum, item) => sum + computeItemSubtotalPaise(item.qty, item.unitPricePaise),
    0,
  );
  const itemsQtySum = items.reduce((sum, item) => sum + item.qty, 0);
  const subtotalNum = toNumberOrNull(data.subtotal);
  const grandTotalNum = toNumberOrNull(data.grandTotal);
  const totalQtyNum = toNumberOrNull(data.totalQty);
  const roundOffNum = toNumberOrZero(data.roundOff);

  return {
    items,
    taxPaise: Math.max(0, rupeesToPaise(toNumberOrZero(data.taxTotal))),
    deliveryFeePaise: Math.max(0, rupeesToPaise(toNumberOrZero(data.deliveryFee))),
    serviceFeePaise: Math.max(0, rupeesToPaise(toNumberOrZero(data.serviceFee))),
    packagingFeePaise: Math.max(0, rupeesToPaise(toNumberOrZero(data.packagingFee))),
    roundOffPaise: rupeesToPaise(roundOffNum),
    discounts,
    detectedSubtotalPaise: subtotalNum !== null ? rupeesToPaise(subtotalNum) : null,
    detectedGrandTotalPaise: grandTotalNum !== null ? rupeesToPaise(grandTotalNum) : null,
    detectedQtyTotal: totalQtyNum,
    detectedItemCount: items.length,
    missingSerials: [],
    maxSerial: null,
    itemsSumPaise,
    itemsQtySum,
    rawLineCount: items.length,
  };
}

export async function fileToResizedBase64Jpeg(
  file: File,
  rotationDeg = 0,
): Promise<{ base64: string; mimeType: string }> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return { base64: btoa(binary), mimeType: file.type || 'image/jpeg' };
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bitmap = await createImageBitmap(file);
  }

  const maxDim = 1280;
  const normalizedRot = ((rotationDeg % 360) + 360) % 360;
  const swap = normalizedRot === 90 || normalizedRot === 270;
  const srcW = swap ? bitmap.height : bitmap.width;
  const srcH = swap ? bitmap.width : bitmap.height;
  const scale = Math.max(srcW, srcH) > maxDim ? maxDim / Math.max(srcW, srcH) : 1;
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Could not prepare image for AI scan.');
  }

  ctx.translate(width / 2, height / 2);
  ctx.rotate((normalizedRot * Math.PI) / 180);
  const drawW = swap ? height : width;
  const drawH = swap ? width : height;
  ctx.drawImage(bitmap, -drawW / 2, -drawH / 2, drawW, drawH);
  bitmap.close();

  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  const base64 = dataUrl.split(',')[1] ?? '';
  return { base64, mimeType: 'image/jpeg' };
}

export async function testGeminiApiKey(apiKey: string): Promise<{ ok: boolean; message: string; model?: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return { ok: false, message: 'Enter a Gemini API key first.' };
  }

  for (const model of GEMINI_MODEL_CANDIDATES) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'Reply with OK' }] }],
          generationConfig: { maxOutputTokens: 5 },
        }),
      });
      if (res.ok) {
        return { ok: true, message: `Key works! Connected to ${model}.`, model };
      }
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return {
          ok: false,
          message: 'API key was rejected. Double-check it at aistudio.google.com/apikey.',
        };
      }
      if (res.status === 429) {
        return { ok: false, message: 'Rate limit hit on free tier — key looks valid, wait a few seconds.' };
      }
      // 404 model unavailable -> try next candidate
    } catch {
      return { ok: false, message: 'Network error reaching Google Gemini API.' };
    }
  }
  return { ok: false, message: 'No supported Gemini Flash model responded for this key.' };
}

export async function scanReceiptWithGemini(
  file: File,
  apiKey: string,
  rotationDeg = 0,
): Promise<{ parsed: ParsedReceipt; rawJson: string; model: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('Enter your Gemini API key first.');
  }

  const { base64, mimeType } = await fileToResizedBase64Jpeg(file, rotationDeg);
  let lastError = 'Gemini scan failed.';

  for (const model of GEMINI_MODEL_CANDIDATES) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: RECEIPT_EXTRACTION_PROMPT },
              { inline_data: { mime_type: mimeType, data: base64 } },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0,
        },
      }),
    });

    if (response.status === 404) {
      // Model not enabled / deprecated — try next fallback candidate
      lastError = `Model ${model} unavailable.`;
      continue;
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(
        response.status === 400 || response.status === 401 || response.status === 403
          ? 'Gemini rejected the API key or request. Check your key at aistudio.google.com/apikey.'
          : response.status === 429
            ? 'Gemini free-tier rate limit hit. Wait a moment and try again.'
            : `Gemini scan failed (${response.status}). ${detail.slice(0, 120)}`,
      );
    }

    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawJson = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    if (!rawJson.trim()) {
      throw new Error('Gemini returned an empty response for this image.');
    }

    const parsed = parseStructuredBillJson(rawJson);
    if (!parsed) {
      throw new Error('Could not parse Gemini JSON output. Try again or paste the bill text.');
    }

    return { parsed, rawJson, model };
  }

  throw new Error(lastError);
}
