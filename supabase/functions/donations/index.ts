// Донаты с DonationAlerts: подключение аккаунта владельца и проверка новых раз в пять минут.
// Ключи приложения лежат в секретах DA_CLIENT_ID и DA_CLIENT_SECRET. Доступ только на чтение списка донатов.
import { createClient } from "npm:@supabase/supabase-js@2";

const DA = "https://www.donationalerts.com";
const SITE = "https://smithmaksss-cmyk.github.io/SPQR/";
const SCOPE = "oauth-donation-index";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const home = (how: string) => new Response(null, { status: 302, headers: { Location: `${SITE}#/support/${how}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });
async function sql(fn: string, args: Record<string, unknown> = {}): Promise<any> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.code ?? "error"}`);
  return data;
}
const app = () => ({ client_id: Deno.env.get("DA_CLIENT_ID")?.trim() ?? "", client_secret: Deno.env.get("DA_CLIENT_SECRET")?.trim() ?? "" });
const back = () => `${Deno.env.get("SUPABASE_URL")}/functions/v1/donations`;

class Stop extends Error {}
async function token(extra: Record<string, string>) {
  const res = await fetch(`${DA}/oauth/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...app(), ...extra }), signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  const r = await res?.json().catch(() => null);
  if (!res?.ok || !r?.access_token) throw new Stop(res && res.status < 500 ? "DonationAlerts не принял ключи. Подключи заново" : "DonationAlerts не отвечает");
  return r as { access_token: string; refresh_token?: string };
}
const list = async (access: string, page: number) => {
  const res = await fetch(`${DA}/api/v1/alerts/donations?page=${page}`, { headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (res?.status === 401) return null;
  const r = res?.ok ? await res.json().catch(() => null) : null;
  if (!Array.isArray(r?.data)) throw new Stop("DonationAlerts не отвечает");
  return r.data as any[];
};

async function check() {
  const s = await sql("da_get");
  if (!s?.refresh) return;
  const fresh: any[] = [];
  let bad: string | null = null, access = s.access as string, foreign = 0;
  try {
    for (let page = 1; page <= 20; page++) {
      let rows = await list(access, page);
      if (!rows) {
        const t = await token({ grant_type: "refresh_token", refresh_token: s.refresh, scope: SCOPE });
        access = t.access_token;
        await sql("da_keep", { p_access: access, p_refresh: t.refresh_token ?? s.refresh, p_since: null });
        rows = await list(access, page);
        if (!rows) throw new Stop("DonationAlerts не принял ключи. Подключи заново");
      }
      const next = rows.filter((x) => Number(x.id) > Number(s.since));
      fresh.push(...next);
      if (!rows.length || next.length < rows.length) break;
      await new Promise((r) => setTimeout(r, 1100));
    }
  } catch (e) { bad = e instanceof Stop ? e.message : "Проверка не удалась"; }
  // Оборвались на середине: ничего не пишем, иначе старые донаты потеряются. В следующий раз возьмём всё сразу
  const rows = bad ? [] : fresh.reverse().flatMap((x) => {
    const amount = Number(x.amount_in_user_currency ?? (x.currency === "RUB" ? x.amount : NaN));
    if (!(amount >= 0.01)) { foreign++; return []; }
    return [{ id: Number(x.id), name: String(x.username ?? "").slice(0, 80), message: String(x.message ?? "").slice(0, 500), amount: Math.min(amount, 10_000_000), at: String(x.created_at ?? "") }];
  });
  await sql("da_import", { p_rows: rows, p_error: bad ?? (foreign ? "Пришёл донат в другой валюте, запиши его вручную" : null) });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const later = (p: Promise<unknown>) => (globalThis as any).EdgeRuntime.waitUntil(p.catch((e) => console.error("donations failed", (e as Error)?.message ?? "unknown")));
  // DonationAlerts вернул владельца обратно. Метка одноразовая, её выдали только ему
  if (req.method === "GET") {
    const q = new URL(req.url).searchParams, code = q.get("code"), state = q.get("state") ?? "";
    if (!/^[0-9a-f]{64}$/.test(state) || await sql("da_take", { p_state: state }).catch(() => false) !== true) return home("old");
    if (!code) return home("no");
    try {
      const t = await token({ grant_type: "authorization_code", code, redirect_uri: back() });
      if (!t.refresh_token) return home("no");
      // Прошлые донаты к этому сбору не относятся, считаем только новые
      const rows = await list(t.access_token, 1);
      await sql("da_keep", { p_access: t.access_token, p_refresh: t.refresh_token, p_since: Math.max(0, ...(rows ?? []).map((x) => Number(x.id))) });
      later(check());
      return home("done");
    } catch (e) { console.error("donations connect", e instanceof Stop ? e.message : "failed"); return home("no"); }
  }
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);
  const cron = req.headers.get("x-cron-token");
  if (cron) {
    if (await sql("discord_cron_ok", { token: cron }).catch(() => false) !== true) return reply({ error: "Нет доступа" }, 403);
    later(check());
    return reply({ ok: true });
  }
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await db.auth.getUser(jwt).catch(() => ({ data: null as any }));
  if (!auth?.user) return reply({ error: "Нужно войти" }, 401);
  if (await sql("is_admin_user", { p_user: auth.user.id }).catch(() => null) !== "owner") return reply({ error: "Подключает только владелец сайта" }, 403);
  if (!app().client_id || !app().client_secret) return reply({ no_keys: true, back: back() });
  const state = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await sql("da_state", { p_state: state });
  return reply({ url: `${DA}/oauth/authorize?${new URLSearchParams({ client_id: app().client_id, redirect_uri: back(), response_type: "code", scope: SCOPE, state })}` });
});
