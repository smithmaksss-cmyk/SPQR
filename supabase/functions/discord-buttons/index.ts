// Сюда Discord присылает нажатия кнопок под сообщениями о сборах. Подлинность проверяем подписью Discord
import { createClient } from "npm:@supabase/supabase-js@2";

const serverKey = (() => {
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (key) return key as string;
  } catch { /* старый формат ключей ниже */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const bytes = (hex: string) => new Uint8Array((hex.match(/../g) ?? []).map((x) => parseInt(x, 16)));

let key: CryptoKey | null = null;
async function appKey() {
  if (key) return key;
  const { data } = await db.rpc("discord_app_key");
  if (!/^[0-9a-f]{64}$/.test(String(data))) return null;
  key = await crypto.subtle.importKey("raw", bytes(data as string), { name: "Ed25519" }, false, ["verify"]);
  return key;
}

const ANSWERS = [["yes", "Буду", "✅", 3], ["maybe", "Может быть", "🤔", 2], ["no", "Не буду", "❌", 4]] as const;
// Тот же вид, что рисует meet-view: в личке отмечен выбор, в чате на кнопках счёт
const keys = (id: string, f: any) => [{ type: 1, components: ANSWERS.map(([k, name, mark, style]) => ({
  type: 2, custom_id: `m:${id}:${k}`, style: f.mine && f.mine !== k ? 2 : f.mine === k && k === "maybe" ? 1 : style, label: f.count ? `${name} · ${f.count[k]}` : f.mine === k ? `${mark} ${name}` : name })) }];

Deno.serve(async (req) => {
  const sign = req.headers.get("x-signature-ed25519") ?? "", time = req.headers.get("x-signature-timestamp") ?? "";
  if (req.method !== "POST" || !/^[0-9a-f]{128}$/i.test(sign) || !/^\d{1,12}$/.test(time)) return reply({ error: "Нет доступа" }, 401);
  const raw = await req.text();
  const k = await appKey().catch(() => null);
  const real = k && await crypto.subtle.verify("Ed25519", k, bytes(sign), new TextEncoder().encode(time + raw)).catch(() => false);
  if (!real || Math.abs(Date.now() / 1000 - Number(time)) > 300) return reply({ error: "Нет доступа" }, 401);

  const x = JSON.parse(raw);
  if (x.type === 1) return reply({ type: 1 });
  // 64: ответ видит только тот, кто нажал
  const say = (content: string) => reply({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });
  const m = x.type === 3 ? String(x.data?.custom_id ?? "").match(/^m:([0-9a-f-]{36}):(yes|maybe|no)$/) : null;
  const who = x.member?.user?.id ?? x.user?.id;
  if (!m || !who) return say("Эта кнопка больше не работает.");
  const { data, error } = await db.rpc("meet_press", { p_who: String(who), p_id: m[1], p_answer: m[2], p_chat: String(x.channel_id ?? ""), p_msg: String(x.message?.id ?? "") });
  if (error) console.error("meet_press failed", error.code ?? "error");
  if (error || !data?.ok || !data.face) return say(error ? "Не получилось записать ответ. Попробуй ещё раз." : data.text);
  // 7: меняем само сообщение, под которым нажали
  return reply({ type: 7, data: { content: data.face.text, components: keys(m[1], data.face), allowed_mentions: { parse: [] } } });
});
