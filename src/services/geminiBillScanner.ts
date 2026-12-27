import { createId } from '../domain/id';
import { computeItemSubtotalPaise, rupeesToPaise } from '../domain/money';
import { classifyDishDiet, type ParsedReceipt } from '../domain/receiptParser';
import type { AllocationMode, DiscountScope } from '../domain/types';

export const GEMINI_KEY_STORAGE_KEY = 'platesplit_gemini_api_key';
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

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

async function fileToResizedBase64Jpeg(file: File): Promise<{ base64: string; mimeType: string }> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return { base64: btoa(binary), mimeType: file.type || 'image/jpeg' };
  }

  const bitmap = await createImageBitmap(file);
  const maxDim = 1600;
  const scale = Math.max(bitmap.width, bitmap.height) > maxDim
    ? maxDim / Math.max(bitmap.width, bitmap.height)
    : 1;
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Could not prepare image for AI scan.');
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
  const base64 = dataUrl.split(',')[1] ?? '';
  return { base64, mimeType: 'image/jpeg' };
}

interface GeminiBillResponse {
  items?: Array<{
    name?: string;
    qty?: number;
    unitPrice?: number;
    lineTotal?: number;
    diet?: string;
  }>;
  subtotal?: number | null;
  taxTotal?: number;
  deliveryFee?: number;
  serviceFee?: number;
  packagingFee?: number;
  roundOff?: number;
  discounts?: Array<{
    label?: string;
    amount?: number;
    scope?: string;
  }>;
  grandTotal?: number | null;
  totalQty?: number | null;
}

const PROMPT = `You are parsing an Indian restaurant or food delivery bill image (Swiggy, Zomato, Dineout, Petpooja, or thermal POS receipt).
Extract ONLY the structured JSON matching this schema:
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
- IGNORE restaurant name, address, phone, GSTIN/GST NO, FSSAI, date/time, table/dine-in count, cashier, bill no, token no, and "Thank you".
- NEVER include "Total Qty", "Sub Total", "CGST", "SGST", "Round off", or "Grand Total" inside "items".
- NEVER confuse the serial number column (1, 2, 3...) with qty! Use the Qty column.
- Merge wrapped multi-line dish names into one full name (e.g., "Velluli Karam" + "Royyala Pulav" -> "Velluli Karam Royyala Pulav").
- Verify qty * unitPrice ≈ lineTotal.
- Set diet accurately using Indian & regional dish meanings: chicken/kodi/mutton/mamsam/fish/chepa/prawn/royyala/egg/guddu/non-veg -> "non-veg"; paneer/veg/dal/gobi/aloo/dosa/idli/mokkajonna/garelu/kothimeera -> "veg"; shared water/breads/naan/roti/drinks/desserts/unknown -> "all".
- Sum CGST + SGST + IGST into taxTotal ONCE (do not double-count Total Tax).
- roundOff is signed (e.g., -0.20 or +0.35) and must NOT be placed in discounts.
- All currency values are plain rupee numbers (not strings, no ₹ symbol).`;

function normalizeDiet(raw: string | undefined, name: string): AllocationMode {
  if (raw === 'veg' || raw === 'non-veg' || raw === 'all') return raw;
  return classifyDishDiet(name);
}

function normalizeScope(raw: string | undefined): DiscountScope {
  if (raw === 'veg' || raw === 'non-veg' || raw === 'all') return raw;
  return 'all';
}

export async function scanReceiptWithGemini(
  file: File,
  apiKey: string,
  model = DEFAULT_GEMINI_MODEL,
): Promise<{ parsed: ParsedReceipt; rawJson: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('Enter your Gemini API key first.');
  }

  const { base64, mimeType } = await fileToResizedBase64Jpeg(file);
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
            { text: PROMPT },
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

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      response.status === 400 || response.status === 403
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

  const data = JSON.parse(rawJson) as GeminiBillResponse;
  const items = (data.items ?? [])
    .filter((it) => it && typeof it.name === 'string' && it.name.trim())
    .map((it) => {
      const name = it.name!.trim();
      const qty = typeof it.qty === 'number' && it.qty > 0 ? it.qty : 1;
      let unitPricePaise = typeof it.unitPrice === 'number' && it.unitPrice > 0
        ? rupeesToPaise(it.unitPrice)
        : 0;
      if (unitPricePaise === 0 && typeof it.lineTotal === 'number' && it.lineTotal > 0) {
        unitPricePaise = Math.round(rupeesToPaise(it.lineTotal) / qty);
      }
      return {
        id: createId('ai_i'),
        name,
        qty,
        unitPricePaise,
        allocation: normalizeDiet(it.diet, name),
        included: true,
      };
    });

  const discounts = (data.discounts ?? [])
    .filter((d) => d && typeof d.amount === 'number' && d.amount > 0)
    .map((d) => ({
      id: createId('ai_d'),
      label: typeof d.label === 'string' && d.label.trim() ? d.label.trim() : 'Discount',
      amountPaise: rupeesToPaise(d.amount!),
      scope: normalizeScope(d.scope),
      included: true,
    }));

  const itemsSumPaise = items.reduce(
    (sum, item) => sum + computeItemSubtotalPaise(item.qty, item.unitPricePaise),
    0,
  );
  const itemsQtySum = items.reduce((sum, item) => sum + item.qty, 0);

  return {
    parsed: {
      items,
      taxPaise: typeof data.taxTotal === 'number' && data.taxTotal > 0 ? rupeesToPaise(data.taxTotal) : 0,
      deliveryFeePaise: typeof data.deliveryFee === 'number' && data.deliveryFee > 0 ? rupeesToPaise(data.deliveryFee) : 0,
      serviceFeePaise: typeof data.serviceFee === 'number' && data.serviceFee > 0 ? rupeesToPaise(data.serviceFee) : 0,
      packagingFeePaise: typeof data.packagingFee === 'number' && data.packagingFee > 0 ? rupeesToPaise(data.packagingFee) : 0,
      roundOffPaise: typeof data.roundOff === 'number' ? rupeesToPaise(data.roundOff) : 0,
      discounts,
      detectedSubtotalPaise: typeof data.subtotal === 'number' && data.subtotal > 0 ? rupeesToPaise(data.subtotal) : null,
      detectedGrandTotalPaise: typeof data.grandTotal === 'number' && data.grandTotal > 0 ? rupeesToPaise(data.grandTotal) : null,
      detectedQtyTotal: typeof data.totalQty === 'number' && data.totalQty > 0 ? data.totalQty : null,
      detectedItemCount: items.length,
      missingSerials: [],
      maxSerial: null,
      itemsSumPaise,
      itemsQtySum,
      rawLineCount: items.length,
    },
    rawJson,
  };
}
