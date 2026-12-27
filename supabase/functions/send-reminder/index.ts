// Optional Supabase Edge Function template for Web Push reminders.
// Deploy with:
//   supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:you@example.com
//   supabase functions deploy send-reminder
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface ReminderRequestBody {
  roomId: string;
  title: string;
  body: string;
  url?: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return Response.json({ error: 'Unauthorized' }, { status: 401, headers: CORS_HEADERS });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY');
    const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY');
    const vapidSubject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:noreply@platesplit.app';

    if (!vapidPublic || !vapidPrivate) {
      return Response.json(
        { error: 'Missing VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY secrets.' },
        { status: 500, headers: CORS_HEADERS },
      );
    }

    webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { roomId, title, body, url } = (await req.json()) as ReminderRequestBody;
    if (!roomId || !title) {
      return Response.json({ error: 'roomId and title are required.' }, { status: 400, headers: CORS_HEADERS });
    }

    const { data: subs, error } = await supabase
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .eq('room_id', roomId);

    if (error) {
      return Response.json({ error: error.message }, { status: 400, headers: CORS_HEADERS });
    }

    let sent = 0;
    let failed = 0;
    const payload = JSON.stringify({ title, body, url: url ?? '/' });

    for (const sub of subs ?? []) {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
        );
        sent += 1;
      } catch {
        failed += 1;
      }
    }

    return Response.json({ sent, failed }, { headers: CORS_HEADERS });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Reminder dispatch failed.' },
      { status: 500, headers: CORS_HEADERS },
    );
  }
});
