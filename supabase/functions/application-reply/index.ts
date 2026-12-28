// Ответ кандидату личным сообщением в Discord. Запускает только владелец сайта, после решения по заявке.
// Текст берётся из базы: его владелец увидел и подтвердил в окне решения.
import { createClient } from "npm:@supabase/supabase-js@2";

const API = "https://discord.com/api/v10";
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
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });

const post = (path: string, body: unknown) => fetch(API + path, {
  method: "POST",
  headers: {
    Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN")!.trim()}`, "Content-Type": "application/json",
    "User-Agent": "DiscordBot (https://smithmaksss-cmyk.github.io/SPQR/, 1.0)",
  },
  body: JSON.stringify(body),
  signal: AbortSignal.timeout(10_000),
});

// sent: доставлено, closed: личка закрыта или нет общего сервера, error: Discord сейчас не принял
async function deliver(userId: string, text: string): Promise<"sent" | "closed" | "error"> {
  try {
    const dm = await post("/users/@me/channels", { recipient_id: userId });
    if (dm.status === 400 || dm.status === 403) return "closed";
    if (!dm.ok) return "error";
    const { id } = await dm.json();
    const res = await post(`/channels/${id}/messages`, { content: text, allowed_mentions: { parse: [] } });
    if (res.ok) return "sent";
    console.warn("application reply", res.status, (await res.text()).slice(0, 200));
    return res.status === 403 ? "closed" : "error";
  } catch {
    return "error";
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Нужен POST" }, 405);

  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await db.auth.getUser(jwt);
  if (!auth?.user) return reply({ error: "Нужно войти" }, 401);
  const { data: me } = await db.from("profiles").select("access").eq("id", auth.user.id).maybeSingle();
  if (me?.access !== "owner") return reply({ error: "Нет доступа" }, 403);
  if (!Deno.env.get("DISCORD_BOT_TOKEN")?.trim()) return reply({ error: "Бот Discord ещё не подключён" }, 409);

  const body = await req.json().catch(() => ({}));
  if (typeof body.id !== "string" || !/^[0-9a-f-]{36}$/.test(body.id)) return reply({ error: "Неверный запрос" }, 400);
  const { data: a, error } = await db.from("applications").select("status, reply, delivery, profile_id").eq("id", body.id).maybeSingle();
  if (error) { console.error("application-reply", error.message); return reply({ error: "Не удалось прочитать заявку" }, 500); }
  if (!a || a.status === "new" || !a.reply) return reply({ error: "По этой заявке ещё нет ответа" }, 400);
  if (a.delivery === "sent") return reply({ delivery: "sent" });
  const { data: who } = await db.from("profiles").select("discord_id").eq("id", a.profile_id ?? "00000000-0000-0000-0000-000000000000").maybeSingle();
  if (!who?.discord_id) return reply({ error: "Кандидат не входил через Discord, писать некуда" }, 409);

  const delivery = await deliver(who.discord_id, a.reply);
  await db.from("applications").update({ delivery }).eq("id", body.id);
  return reply({ delivery });
});
