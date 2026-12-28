// Название, аватар и последние видео каналов для главной страницы.
// Берёт открытую страницу канала и его RSS, ключ YouTube не нужен.
import { createClient } from "npm:@supabase/supabase-js@2";

const KEEP_VIDEOS = 12;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const unescape = (s: string) => s
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");

async function get(url: string) {
  const res = await fetch(url, {
    headers: { "Accept-Language": "ru,en;q=0.8", Cookie: "SOCS=CAI", "User-Agent": "Mozilla/5.0 (compatible; SPQR-site/1.0)" },
    signal: AbortSignal.timeout(12_000),
  });
  if (res.status === 404) throw new Error("Канал не найден");
  if (!res.ok) throw new Error(`YouTube ответил ошибкой ${res.status}`);
  return await res.text();
}

async function syncChannel(c: { id: string; url: string; youtube_id: string | null }) {
  const patch: Record<string, unknown> = { synced_at: new Date().toISOString(), error: null };
  try {
    let id = c.url.match(/channel\/(UC[\w-]{22})/)?.[1] ?? c.youtube_id;
    try {
      const page = await get(c.url);
      id = page.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/)?.[1]
        ?? page.match(/"externalId":"(UC[\w-]{22})"/)?.[1] ?? id;
      const title = page.match(/<meta property="og:title" content="([^"]+)"/)?.[1];
      const image = page.match(/<meta property="og:image" content="(https:[^"]+)"/)?.[1];
      if (title) patch.title = unescape(title).slice(0, 120);
      if (image) patch.avatar_url = image;
    } catch (e) {
      // Известный канал можно обновить и без страницы, по RSS
      if (!id) throw e;
    }
    if (!id) throw new Error("Не удалось определить канал по ссылке");
    patch.youtube_id = id;

    const xml = await get(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`);
    const videos = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].slice(0, KEEP_VIDEOS).flatMap(([, e]) => {
      const vid = e.match(/<yt:videoId>([\w-]{11})</)?.[1];
      const title = e.match(/<title>([\s\S]*?)<\/title>/)?.[1];
      const at = e.match(/<published>([^<]+)</)?.[1];
      return vid && title && at ? [{ id: vid, channel_id: c.id, title: unescape(title).slice(0, 200), published_at: at }] : [];
    });
    if (videos.length) {
      const { error } = await db.from("videos").upsert(videos);
      if (error) throw new Error("База не отвечает");
      await db.from("videos").delete().eq("channel_id", c.id).not("id", "in", `(${videos.map((v) => `"${v.id}"`).join(",")})`);
    }
  } catch (e) {
    const m = (e as Error).message;
    patch.error = /[а-я]/i.test(m) ? m : "YouTube не отвечает";
  }
  await db.from("channels").update(patch).eq("id", c.id);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);

  const cronToken = req.headers.get("x-cron-token");
  if (cronToken) {
    const { data } = await db.rpc("discord_cron_ok", { token: cronToken });
    if (data !== true) return reply({ error: "Нет доступа" }, 403);
  } else {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!jwt) return reply({ error: "Нужно войти" }, 401);
    const { data: auth } = await db.auth.getUser(jwt);
    if (!auth?.user) return reply({ error: "Нужно войти" }, 401);
    const { data: profile } = await db.from("profiles").select("access").eq("id", auth.user.id).maybeSingle();
    if (profile?.access !== "admin" && profile?.access !== "owner") return reply({ error: "Нет доступа" }, 403);
  }

  const { data, error } = await db.from("channels").select("id, url, youtube_id").order("sort").limit(20);
  if (error) return reply({ error: "База не отвечает" }, 500);
  for (const c of data) await syncChannel(c);
  return reply({ channels: data.length });
});
