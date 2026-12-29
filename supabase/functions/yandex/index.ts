// Переводчик между Яндексом и входом Supabase. Supabase просит данные аккаунта в общем виде и с заголовком Bearer,
// Яндекс отвечает по-своему и ждёт заголовок OAuth. Функция ничего не хранит и никому, кроме владельца токена, ничего не отдаёт.
// Настоящую почту не передаём: Яндекс не обещает, что она подтверждена, а по чужой почте можно было бы войти в чужой профиль.
// Вместо неё технический адрес с номером аккаунта, письма туда не ходят
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  if (req.method !== "GET") return reply({ error: "GET only" }, 405);
  const token = /^(?:Bearer|OAuth)\s+([\w.~+/=-]{10,4000})$/i.exec(req.headers.get("Authorization") ?? "")?.[1];
  if (!token) return reply({ error: "no token" }, 401);
  try {
    const res = await fetch("https://login.yandex.ru/info?format=json", { headers: { Authorization: `OAuth ${token}` }, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) { await res.body?.cancel(); return reply({ error: "yandex refused" }, res.status === 401 || res.status === 403 ? 401 : 502); }
    const y = await res.json(), id = String(y?.id ?? "");
    if (!/^\d{1,20}$/.test(id)) return reply({ error: "no id" }, 502);
    const name = String(y.login || y.display_name || `Яндекс ${id}`).slice(0, 100);
    return reply({ sub: id, name, preferred_username: name, email: `yandex-${id}@users.invalid`, email_verified: true });
  } catch (e) {
    console.error("yandex info failed", (e as Error)?.name ?? "unknown");
    return reply({ error: "yandex is silent" }, 502);
  }
});
