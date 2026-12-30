// Supabase Edge Function: scan-receipt
// Holds GEMINI_API_KEY as a server-side secret so PlateSplit users never need
// to paste an API key or use Copy Prompt to scan faded/curved thermal bills.

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const PROMPT = `Parse this Indian restaurant or food delivery bill image (Swiggy, Zomato, Dineout, Petpooja, DotPe, or thermal POS receipt).
Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):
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
- Skip free 0-price add-on rows (e.g. "BBQ Sauce 1 0 0.00").
- NEVER confuse the left serial number column (1, 2, 3...) with qty; always read the Qty column.
- Merge wrapped multi-line dish names into one full name (e.g. "(Basmat" + "i Rice)" -> "(Basmati Rice)").
- Verify qty * unitPrice ≈ lineTotal for every item.
- Cross-check BEFORE answering: sum(items.qty) MUST equal totalQty (if printed) and sum(items.lineTotal) MUST equal subtotal (if printed). If they do not match, re-read the photo line by line and recover the missing row or fix the misread quantity.
- Classify diet accurately using Indian & regional dish names: chicken/kodi/mutton/lamb/mamsam/steak/sausage/fish/chepa/prawn/royyala/egg/guddu/non-veg -> "non-veg"; paneer/veg/dal/gobi/aloo/potato/dosa/idli/mokkajonna/garelu/kothimeera/eggless/pasta -> "veg"; shared water/breads/naan/roti/drinks/frappe/desserts/unknown -> "all".
- Sum CGST + SGST + IGST into taxTotal ONCE (do not double-count Total Tax).
- roundOff is signed (e.g. -0.36 or +0.24) and must NOT be placed in discounts.
- Output plain rupee numbers (no ₹ symbol, no commas).`;

const MODEL_CONFIGS: Array<{ name: string; thinkingLevel?: 'MINIMAL' | 'LOW' }> = [
  { name: 'gemini-3.5-flash-lite', thinkingLevel: 'MINIMAL' },
  { name: 'gemini-flash-latest' },
  { name: 'gemini-2.5-flash' },
  { name: 'gemini-3.8-flash', thinkingLevel: 'LOW' },
];

const PER_MODEL_TIMEOUT_MS = 10_000;
const MAX_TOTAL_MS = 22_000;

function jsonResponse(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: CORS_HEADERS });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  const startedAt = Date.now();
  const rawKey = Deno.env.get('GEMINI_API_KEY') ?? '';
  const apiKey = rawKey.trim();
  if (!apiKey) {
    console.error('scan-receipt error', { stage: 'config', hasKey: false });
    return jsonResponse(
      { error: 'Scanner secret is not configured yet.', code: 'missing_key' },
      503,
    );
  }

  try {
    const body = await req.json().catch(() => null);
    const base64 = typeof body?.base64 === 'string' ? body.base64.trim() : '';
    const mimeType =
      typeof body?.mimeType === 'string' && body.mimeType.startsWith('image/')
        ? body.mimeType
        : 'image/jpeg';

    if (!base64) {
      return jsonResponse({ error: 'Missing image data.', code: 'bad_request' }, 400);
    }

    console.log('scan-receipt start', {
      mimeType,
      base64Len: base64.length,
      keyLen: apiKey.length,
    });

    let lastStatus = 502;
    let lastCode = 'upstream_error';
    let lastModel = '';
    let lastDetail = 'Gemini request failed';

    for (const { name: model, thinkingLevel } of MODEL_CONFIGS) {
      const remainingMs = MAX_TOTAL_MS - (Date.now() - startedAt);
      if (remainingMs < 1500) {
        lastStatus = 504;
        lastCode = 'timeout';
        lastDetail = 'Scanner timed out.';
        break;
      }

      lastModel = model;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const generationConfig: Record<string, unknown> = {
        responseMimeType: 'application/json',
        temperature: 0,
        maxOutputTokens: 2048,
      };
      if (thinkingLevel) {
        generationConfig.thinkingConfig = { thinkingLevel };
      }

      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          signal: AbortSignal.timeout(Math.min(PER_MODEL_TIMEOUT_MS, remainingMs)),
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: PROMPT },
                  { inline_data: { mime_type: mimeType, data: base64 } },
                ],
              },
            ],
            generationConfig,
          }),
        });
      } catch (fetchErr) {
        console.error('scan-receipt fetch failed', {
          model,
          elapsedMs: Date.now() - startedAt,
          message: String(fetchErr).slice(0, 200).replaceAll(apiKey, '[redacted]'),
        });
        lastStatus = 504;
        lastCode = 'timeout';
        lastDetail = `Model ${model} timed out`;
        continue;
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const snippet = text.slice(0, 260).replaceAll(apiKey, '[redacted]');
        console.error('scan-receipt upstream non-ok', {
          model,
          status: res.status,
          mimeType,
          base64Len: base64.length,
          keyLen: apiKey.length,
          elapsedMs: Date.now() - startedAt,
          snippet,
        });

        const lower = snippet.toLowerCase();
        const modelUnavailable =
          res.status === 404 ||
          (res.status === 400 &&
            (lower.includes('thinking') ||
              (lower.includes('model') &&
                (lower.includes('not found') || lower.includes('unsupported') || lower.includes('deprecated')))));
        if (modelUnavailable) {
          lastStatus = 502;
          lastCode = 'model_not_found';
          lastDetail = `Model ${model} unavailable`;
          continue;
        }
        if (res.status === 429 || res.status === 503) {
          lastStatus = res.status === 429 ? 429 : 503;
          lastCode = res.status === 429 ? 'rate_limited' : 'upstream_busy';
          lastDetail = snippet;
          continue;
        }

        const isAuth =
          res.status === 401 || res.status === 403 || lower.includes('api_key') || lower.includes('api key');
        return jsonResponse(
          {
            error: isAuth
              ? 'Scanner API key was rejected.'
              : 'Scanner request failed.',
            code: isAuth ? 'auth_rejected' : 'upstream_error',
            upstreamStatus: res.status,
            model,
          },
          isAuth ? 502 : res.status >= 400 && res.status < 600 ? res.status : 502,
        );
      }

      const data = await res.json();
      const parts = Array.isArray(data?.candidates?.[0]?.content?.parts)
        ? data.candidates[0].content.parts
        : [];
      const rawJson = parts
        .map((p: { text?: string }) => (typeof p?.text === 'string' ? p.text : ''))
        .join('')
        .trim();

      if (!rawJson) {
        console.error('scan-receipt empty response', {
          model,
          finishReason: data?.candidates?.[0]?.finishReason ?? null,
          elapsedMs: Date.now() - startedAt,
        });
        lastStatus = 502;
        lastCode = 'empty_output';
        lastDetail = 'Empty model output';
        continue;
      }

      console.log('scan-receipt ok', {
        model,
        mimeType,
        base64Len: base64.length,
        rawLen: rawJson.length,
        elapsedMs: Date.now() - startedAt,
      });
      return jsonResponse({ rawJson, model }, 200);
    }

    return jsonResponse(
      { error: lastDetail, code: lastCode, model: lastModel },
      lastStatus,
    );
  } catch (err) {
    console.error('scan-receipt exception', {
      message: String(err).slice(0, 260).replaceAll(apiKey, '[redacted]'),
      elapsedMs: Date.now() - startedAt,
    });
    return jsonResponse({ error: 'Scanner internal error.', code: 'internal_error' }, 500);
  }
});
