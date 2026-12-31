// Ник и аватарка Steam для карточек «Базы игроков» и «Врагов народа». Зовёт сама база, когда в карточке появился Steam.
// Статус «в сети» и игру из ответа Steam не берём и не храним.
import { createClient } from "npm:@supabase/supabase-js@2";

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);
  const { data: ok } = await db.rpc("discord_cron_ok", { token: req.headers.get("x-cron-token") ?? "" });
  if (ok !== true) return reply({ error: "Нет доступа" }, 403);
  try {
    const { data: ids, error } = await db.rpc("cards_due");
    if (error) throw error;
    if (!ids?.length) return reply({ updated: 0 });
    const res = await fetch(`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?${new URLSearchParams({ key: Deno.env.get("STEAM_API_KEY")!.trim(), steamids: ids.join(",") })}`, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!res?.ok) return reply({ error: "Steam не отвечает" }, 502);
    const rows = ((await res.json())?.response?.players ?? []).map((p: any) => ({ id: p.steamid, name: String(p.personaname ?? "").slice(0, 80), avatar: p.avatarfull }));
    const { error: bad } = await db.rpc("cards_apply", { rows });
    if (bad) throw bad;
    return reply({ updated: rows.length });
  } catch (e) {
    console.error("cards failed", (e as any)?.message ?? "unknown");
    return reply({ error: "Не удалось обновить карточки" }, 500);
  }
});
