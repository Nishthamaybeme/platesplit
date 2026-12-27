// Supabase Edge Function: scan-receipt
// Holds GEMINI_API_KEY as a server-side secret so PlateSplit users never need
// to paste an API key or use Copy Prompt to scan faded/curved thermal bills.
//
// Deploy:
//   supabase secrets set GEMINI_API_KEY=your_free_google_ai_studio_key
//   supabase functions deploy scan-receipt

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const PROMPT = `Parse this restaurant or food delivery bill image.
Return ONLY valid JSON matching:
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
Skip headers, addresses, GSTIN, totals/taxes inside items, and free 0-price add-ons. Merge wrapped names, classify Indian/regional veg/non-veg accurately, sum CGST+SGST once, and output plain numbers.`;

const MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) {
    return new Response(
      JSON.stringify({ error: 'Server GEMINI_API_KEY secret is not configured.' }),
      { status: 500, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } },
    );
  }

  try {
    const { mimeType, base64 } = await req.json();
    if (!base64 || typeof base64 !== 'string') {
      return new Response(JSON.stringify({ error: 'Missing base64 image.' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    let lastStatus = 500;
    let lastError = 'Gemini request failed';

    for (const model of MODELS) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: PROMPT },
                { inline_data: { mime_type: mimeType || 'image/jpeg', data: base64 } },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0,
          },
        }),
      });

      if (res.status === 404) continue;
      if (!res.ok) {
        lastStatus = res.status;
        lastError = await res.text();
        break;
      }

      const data = await res.json();
      const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      return new Response(JSON.stringify({ rawJson, model }), {
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: lastError }), {
      status: lastStatus,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
});
