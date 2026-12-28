// Сводка каналов и последние ролики: длинные, Shorts и стримы отдельно.
// Берёт открытую страницу канала и ленты RSS, ключ YouTube не нужен.
import { createClient } from "npm:@supabase/supabase-js@2";

const KEEP_VIDEOS = 12;
// Страница канала весит больше мегабайта, поэтому сводку обновляем раз в час, а ленты каждый запуск
const STATS_MS = 55 * 60_000;
// У каждого канала есть скрытые плейлисты: длинные ролики, Shorts и трансляции
const FEEDS = [["long", "UULF"], ["short", "UUSH"], ["live", "UULV"]] as const;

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

class Missing extends Error {}
async function get(url: string) {
  const res = await fetch(url, {
    headers: { "Accept-Language": "ru,en;q=0.8", Cookie: "SOCS=CAI", "User-Agent": "Mozilla/5.0 (compatible; SPQR-site/1.0)" },
    signal: AbortSignal.timeout(12_000),
  });
  if (res.status === 404) throw new Missing("Канал не найден");
  if (!res.ok) throw new Error(`YouTube ответил ошибкой ${res.status}`);
  return await res.text();
}

// Строка из данных страницы: кавычки и переносы там записаны как в JSON
function field(text: string, name: string) {
  const m = text.match(new RegExp(`"${name}":"((?:[^"\\\\]|\\\\.)*)"`));
  if (!m) return null;
  try { return JSON.parse(`"${m[1]}"`) as string; } catch { return null; }
}
const digits = (s: string | null) => { const n = Number((s ?? "").replace(/\D/g, "")); return s && n ? n : null; };

function readPage(page: string) {
  const patch: Record<string, unknown> = {};
  const title = page.match(/<meta property="og:title" content="([^"]+)"/)?.[1];
  const image = page.match(/<meta property="og:image" content="(https:[^"]+)"/)?.[1];
  if (title) patch.title = unescape(title).trim().slice(0, 120);
  if (image) patch.avatar_url = image;
  const at = page.indexOf('"aboutChannelViewModel":{');
  if (at >= 0) {
    // Нужные поля стоят до адреса канала, дальше начинаются чужие блоки
    const end = page.indexOf('"canonicalChannelUrl"', at);
    const about = page.slice(at, end > at ? Math.min(end, at + 20_000) : at + 8_000);
    patch.description = field(about, "description")?.trim().slice(0, 1500) || null;
    patch.subscribers = field(about, "subscriberCountText")?.replace(/\s*подписчик\S*/i, "").trim().slice(0, 30) || null;
    patch.views = digits(field(about, "viewCountText"));
    patch.joined = about.match(/"joinedDateText":\{"content":"[^"]*?:\s*([^"]{4,30})"/)?.[1]?.replace(/\s*г\.$/, "") ?? null;
    patch.stats_at = new Date().toISOString();
  }
  return patch;
}

function readFeed(xml: string, channel: string, kind: string) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].slice(0, KEEP_VIDEOS).flatMap(([, e]) => {
    const id = e.match(/<yt:videoId>([\w-]{11})</)?.[1];
    const title = e.match(/<title>([\s\S]*?)<\/title>/)?.[1];
    const at = e.match(/<published>([^<]+)</)?.[1];
    return id && title && at ? [{ id, channel_id: channel, title: unescape(title).slice(0, 200), published_at: at, kind, views: Number(e.match(/<media:statistics views="(\d+)"/)?.[1] ?? 0) || null }] : [];
  });
}

type Channel = { id: string; url: string; youtube_id: string | null; stats_at: string | null };
async function syncChannel(c: Channel, force: boolean) {
  const patch: Record<string, unknown> = { synced_at: new Date().toISOString(), error: null };
  try {
    let id = c.url.match(/channel\/(UC[\w-]{22})/)?.[1] ?? c.youtube_id;
    if (force || !id || !c.stats_at || Date.now() - Date.parse(c.stats_at) > STATS_MS) {
      try {
        const page = await get(`${c.url}/about`);
        id = page.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})/)?.[1]
          ?? page.match(/"externalId":"(UC[\w-]{22})"/)?.[1] ?? id;
        Object.assign(patch, readPage(page));
      } catch (e) {
        // Известный канал можно обновить и без страницы, по лентам
        if (!id) throw e;
      }
    }
    if (!id) throw new Error("Не удалось определить канал по ссылке");
    patch.youtube_id = id;

    // Нет ленты: значит, роликов такого вида у канала нет
    const lists = await Promise.all(FEEDS.map(([kind, prefix]) => get(`https://www.youtube.com/feeds/videos.xml?playlist_id=${prefix}${id!.slice(2)}`)
      .then((xml) => readFeed(xml, c.id, kind), (e) => { if (e instanceof Missing) return []; throw e; })));
    // Трансляция может попасть и в длинные ролики, тогда считаем её трансляцией
    const byId = new Map(lists.flat().map((v) => [v.id, v]));
    const videos = [...byId.values()];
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

  const { data, error } = await db.from("channels").select("id, url, youtube_id, stats_at").order("sort").limit(20);
  if (error) return reply({ error: "База не отвечает" }, 500);
  // Ручное обновление из настроек берёт и свежую сводку
  for (const c of data) await syncChannel(c, !cronToken);
  return reply({ channels: data.length });
});
