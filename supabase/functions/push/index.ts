// DB(send_push)가 부르면 기기들로 웹 푸시를 보낸다.
// 비밀 키와 확인용 값은 DB 의 push_config 에 있고, 이 함수만 service role 로 읽는다.
// DB 가 직접 부르므로 Verify JWT 는 끄고 x-push-secret 헤더로 확인한다.
import webpush from 'npm:web-push@3';
import { createClient } from 'npm:@supabase/supabase-js@2';

declare const Deno: any;

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

let cached: { secret: string; vapid_public: string; vapid_private: string; subject: string } | null = null;

function same(a: string, b: string) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return new Response('no', { status: 405 });
  if (!cached) {
    const { data, error } = await db.from('push_config').select('secret, vapid_public, vapid_private, subject').eq('id', 1).single();
    if (error || !data) return new Response('not configured', { status: 503 });
    cached = data;
  }
  if (!same(req.headers.get('x-push-secret') ?? '', cached.secret)) return new Response('no', { status: 401 });

  let data: any;
  try {
    data = await req.json();
  } catch {
    return new Response('bad request', { status: 400 });
  }
  webpush.setVapidDetails(cached.subject, cached.vapid_public, cached.vapid_private);
  const payload = JSON.stringify({ title: data.title, body: data.body, link: data.link });
  const subs = Array.isArray(data.subscriptions) ? data.subscriptions.slice(0, 500) : [];
  const results = await Promise.allSettled(
    subs.map((s: any) => webpush.sendNotification(s, payload, { TTL: 86400, urgency: 'high' })),
  );
  // 지워졌거나 만료된 기기는 목록에서 뺀다
  const gone = results
    .map((r, i) => (r.status === 'rejected' && [404, 410].includes((r as any).reason?.statusCode) ? subs[i].endpoint : null))
    .filter(Boolean);
  if (gone.length) await db.from('push_subscriptions').delete().in('endpoint', gone);
  const failed = results.filter((r) => r.status === 'rejected').length;
  return Response.json({ sent: results.length - failed, failed, removed: gone.length });
});
