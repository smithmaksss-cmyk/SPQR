// Привязка своего Steam к профилю, в который человек уже вошёл через Discord.
// Функция не создаёт учётных записей и не выдаёт сессий: только подтверждает у Steam,
// что аккаунт принадлежит человеку, и записывает SteamID в его собственный профиль.
// start -> Steam -> back -> сайт с одноразовым кодом -> finish (нужна сессия сайта).
import { createClient } from "npm:@supabase/supabase-js@2";

const SITE = "https://smithmaksss-cmyk.github.io/SPQR/";
const BASE = Deno.env.get("SUPABASE_URL")!;
const SELF = `${BASE}/functions/v1/steam-link`;
const OPENID = "https://steamcommunity.com/openid/login";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const go = (url: string) => new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
const toSite = (params: Record<string, string>) => go(`${SITE}#${new URLSearchParams(params)}`);

const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(BASE, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });
const goodNonce = (n: string | null): n is string => !!n && /^[0-9a-f]{32}$/.test(n);

function start(nonce: string) {
  const select = "http://specs.openid.net/auth/2.0/identifier_select";
  return go(`${OPENID}?${new URLSearchParams({
    "openid.ns": "http://specs.openid.net/auth/2.0",
    "openid.mode": "checkid_setup",
    "openid.return_to": `${SELF}?step=back&n=${nonce}`,
    "openid.realm": BASE,
    "openid.identity": select,
    "openid.claimed_id": select,
  })}`);
}

async function back(q: URLSearchParams) {
  const n = q.get("n");
  if (!goodNonce(n)) return toSite({ steam_error: "Привязка устарела. Попробуй ещё раз" });
  if (q.get("openid.mode") !== "id_res") return toSite({ steam_error: "Привязка Steam отменена" });
  const steamId = q.get("openid.claimed_id")?.match(/^https:\/\/steamcommunity\.com\/openid\/id\/(7656119\d{10})$/)?.[1];
  const signed = (q.get("openid.signed") ?? "").split(",");
  const ok = steamId
    && q.get("openid.op_endpoint") === OPENID
    && q.get("openid.identity") === q.get("openid.claimed_id")
    && q.get("openid.return_to") === `${SELF}?step=back&n=${n}`
    && ["op_endpoint", "claimed_id", "identity", "return_to", "response_nonce", "assoc_handle"].every((k) => signed.includes(k));
  if (!ok) return toSite({ steam_error: "Steam вернул непонятный ответ. Попробуй ещё раз" });

  // Подпись проверяет сам Steam
  const check = new URLSearchParams();
  for (const [k, v] of q) if (k.startsWith("openid.")) check.set(k, v);
  check.set("openid.mode", "check_authentication");
  try {
    const res = await fetch(OPENID, { method: "POST", body: check, signal: AbortSignal.timeout(10_000) });
    if (!/^is_valid\s*:\s*true\s*$/m.test(await res.text())) return toSite({ steam_error: "Steam не подтвердил аккаунт. Попробуй ещё раз" });
  } catch {
    return toSite({ steam_error: "Steam не отвечает. Попробуй позже" });
  }
  const { data: code, error } = await db.rpc("ticket_create", { p_kind: "steam", p_steam: steamId, p_profile: null });
  if (error) throw error;
  return toSite({ steam: code, n });
}

// Ник и аватар сразу, часы догрузит обычное обновление
async function loadProfile(steamId: string) {
  const key = Deno.env.get("STEAM_API_KEY")?.trim();
  if (!key) return;
  try {
    const url = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?${new URLSearchParams({ key, steamids: steamId })}`;
    const r = await (await fetch(url, { signal: AbortSignal.timeout(8_000) })).json();
    const p = r?.response?.players?.[0];
    if (!p) return;
    await db.rpc("steam_apply", { rows: [{
      steam_id: p.steamid, nickname: p.personaname, avatar_url: p.avatarfull, profile_url: p.profileurl,
      is_public: p.communityvisibilitystate === 3, persona_state: p.personastate ?? 0,
      game_id: p.gameid ?? null, game_name: p.gameextrainfo ?? null,
      steam_created_at: p.timecreated ? new Date(p.timecreated * 1000).toISOString() : null,
    }] });
  } catch { /* загрузится при следующем обновлении */ }
}

async function finish(req: Request, code: string, extra: boolean) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await db.auth.getUser(jwt);
  if (!auth?.user) return reply({ error: "Сначала войди на сайт" }, 401);
  const { data: mine } = await db.from("profiles").select("id, steam_id, discord_id").eq("id", auth.user.id).maybeSingle();
  if (!mine) return reply({ error: "Профиль не найден" }, 403);

  const { data: tickets, error } = await db.rpc("ticket_use", { p_code: code, p_kind: "steam" });
  if (error) throw error;
  const steamId = tickets?.[0]?.steam_id;
  if (!steamId) return reply({ error: "Привязка устарела. Попробуй ещё раз" }, 400);

  // Ещё один аккаунт того же человека. Все проверки внутри базы
  if (extra) {
    const { error: refused } = await db.rpc("steam_add", { p_profile: mine.id, p_steam: steamId });
    if (refused?.code === "P0001") return reply({ error: refused.message }, 409);
    if (refused) throw refused;
    await loadProfile(steamId);
    return reply({ ok: true });
  }

  if (mine.steam_id && mine.steam_id !== steamId) return reply({ error: "К профилю уже привязан другой Steam" }, 409);

  if (!mine.steam_id) {
    const { data: other } = await db.from("players").select("discord_id").eq("steam_id", steamId).not("main_id", "is", null).maybeSingle();
    if (other && other.discord_id !== mine.discord_id) return reply({ error: "Этот Steam уже добавлен другому игроку" }, 409);
    const { error: taken } = await db.from("profiles").update({ steam_id: steamId }).eq("id", mine.id).is("steam_id", null);
    if (taken?.code === "23505") return reply({ error: "Этот Steam уже привязан к другому профилю" }, 409);
    if (taken) throw taken;
  }
  const { error: failed } = await db.rpc("login_welcome", { p_steam: steamId });
  if (failed) throw failed;
  await loadProfile(steamId);
  return reply({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (req.method === "GET") {
      const q = new URL(req.url).searchParams;
      if (q.get("step") === "start" && goodNonce(q.get("n"))) return start(q.get("n")!);
      if (q.get("step") === "back") return await back(q);
      return go(SITE);
    }
    const body = await req.json().catch(() => ({}));
    if (body.action === "finish" && typeof body.code === "string" && /^[0-9a-f]{64}$/.test(body.code)) return await finish(req, body.code, body.extra === true);
    return reply({ error: "Неверный запрос" }, 400);
  } catch (e) {
    console.error("steam-link failed", (e as any)?.message ?? "unknown");
    const text = "Привязка сейчас не работает. Попробуй позже";
    return req.method === "GET" ? toSite({ steam_error: text }) : reply({ error: text }, 500);
  }
});
