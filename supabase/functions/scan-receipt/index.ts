// Supabase Edge Function: scan-receipt
// Holds GEMINI_API_KEY as a server-side secret so PlateSplit users never need
// to paste an API key or use Copy Prompt to scan faded/curved thermal bills.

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

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) {
    return Response.json(
      { error: 'Server GEMINI_API_KEY secret is not configured yet. Add it in Supabase Edge Function secrets.' },
      { status: 500, headers: CORS_HEADERS },
    );
  }

  try {
    const { mimeType, base64 } = await req.json();
    if (!base64 || typeof base64 !== 'string') {
      return Response.json({ error: 'Missing base64 image.' }, { status: 400, headers: CORS_HEADERS });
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
      return Response.json({ rawJson, model }, { status: 200, headers: CORS_HEADERS });
    }

    return Response.json({ error: lastError }, { status: lastStatus, headers: CORS_HEADERS });
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500, headers: CORS_HEADERS });
  }
});
