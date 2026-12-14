// Returix — Erinnerungsmails vor Ablauf der Rückgabefrist (send-reminders v1)
//
// Wird täglich von pg_cron (Job "deadline-reminders") aufgerufen.
//   Erinnerung 3 Tage und 1 Tag vor Fristablauf (Free und Premium gleich, Carolins Wunsch 2026-12-14).
//   Der Job läuft täglich, verschickt aber nur an diesen beiden Tagen eine Mail.
// Pro Person höchstens EINE Mail pro Lauf (alle fälligen Bestellungen gesammelt).
// Keine Doppelversände: jede Stufe (order_id, stage) wird in public.reminder_log festgehalten,
// BEVOR die Mail rausgeht (Primärschlüssel = Sperre gegen parallele Läufe). Schlägt der Versand fehl,
// wird der Eintrag wieder entfernt, damit der nächste Lauf es erneut versucht.
// Kommt eine Bestellung erst spät dazu (z. B. 2 Tage vor Frist), gilt die nächstdringende Stufe (hier 3).
//
// Abmelden: GET/POST ?unsubscribe=<user_id>&t=<hmac> → profiles.reminder_emails = false.
//   GET leitet auf die App weiter, POST (One-Click aus dem Mailprogramm, RFC 8058) antwortet 200.
//
// Secrets: RESEND_API_KEY (Edge-Function-Secret); Cron-Secret kommt aus dem Vault ("reminder_secret").
//   SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY stellt Supabase automatisch bereit.
// Testmail: POST ?preview=<user_id> (mit Secret) schickt eine Beispiel-Erinnerung an diese Person.
// verify_jwt = false (Aufruf per Cron-Secret bzw. signiertem Abmelde-Link).
import { createClient } from "jsr:@supabase/supabase-js@2";

const APP_URL = "https://app.returix.de";
const FROM = "Returix <erinnerung@returix.de>";
const REPLY_TO = "mail@returix.de";
const STAGES_PREMIUM = [3, 1];
const STAGES_FREE = [3, 1];
const MAX_DAYS = 3;

const resendKey = () => Deno.env.get("RESEND_API_KEY") ?? "";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
// Gemeinsames Secret mit dem Cron-Job: liegt nur im Vault ("reminder_secret"),
// gelesen über die Funktion public.get_reminder_secret() (nur service_role).
let SECRET = "";
async function loadSecret(): Promise<string> {
  if (SECRET) return SECRET;
  const { data, error } = await db.rpc("get_reminder_secret");
  if (error) console.error("secret:", error.message);
  SECRET = typeof data === "string" ? data : "";
  return SECRET;
}
const FN_URL = `${Deno.env.get("SUPABASE_URL")}/functions/v1/send-reminders`;

// ── Hilfsfunktionen ──
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// Heutiges Datum in Deutschland als YYYY-MM-DD
function todayBerlin(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date());
}
function addDays(dateStr: string, n: number): string {
  const d = new Date(dateStr + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function diffDays(from: string, to: string): number {
  return Math.round((Date.parse(to + "T12:00:00Z") - Date.parse(from + "T12:00:00Z")) / 86400000);
}
function fmtDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-");
  return `${d}.${m}.${y}`;
}
const fmtEur = (n: number | null) =>
  n == null ? "" : Number(n).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const whenText = (d: number) => (d <= 0 ? "heute" : d === 1 ? "morgen" : `in ${d} Tagen`);

async function hmac(text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("unsubscribe:" + text));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// Fällige Stufe: die dringendste Stufe, deren Zeitpunkt erreicht ist (kleinste Stufe ≥ Resttage).
function dueStage(daysLeft: number, stages: number[]): number | null {
  const fitting = stages.filter((s) => s >= daysLeft).sort((a, b) => a - b);
  return fitting.length ? fitting[0] : null;
}

type Order = {
  id: string; user_id: string; shop: string | null; product_name: string | null;
  return_deadline: string; amount_eur: number | null;
};
type Profile = { id: string; email: string | null; name: string | null; plan: string | null; reminder_emails: boolean | null };

// ── Mail ──
function buildMail(p: Profile, items: { o: Order; d: number }[], unsubUrl: string) {
  items.sort((a, b) => a.d - b.d);
  const first = items[0];
  const shop = first.o.shop || "Eine Bestellung";
  const subject = items.length === 1
    ? `Rückgabefrist: ${shop} läuft ${whenText(first.d)} ab`
    : `${items.length} Rückgabefristen laufen bald ab`;
  const hello = p.name ? `Hallo ${esc(p.name.split(" ")[0])},` : "Hallo,";
  const intro = items.length === 1
    ? "die Rückgabefrist für diese Bestellung läuft bald ab:"
    : "die Rückgabefristen für diese Bestellungen laufen bald ab:";

  const rows = items.map(({ o, d }) => {
    const color = d <= 1 ? "#B83232" : d <= 3 ? "#92550A" : "#1A5E38";
    const bg = d <= 1 ? "#FDF0F0" : d <= 3 ? "#FDF4E8" : "#EAF3EE";
    const title = [o.shop, o.product_name].filter(Boolean).join(" · ") || "Bestellung";
    return `<tr>
      <td style="padding:12px 0;border-bottom:1px solid #E8E5DE">
        <div style="font-size:15px;font-weight:500;color:#0E0E0C">${esc(title)}</div>
        <div style="font-size:13px;color:#5A5A56">Frist bis ${fmtDate(o.return_deadline)}${o.amount_eur != null ? " · " + esc(fmtEur(o.amount_eur)) : ""}</div>
      </td>
      <td style="padding:12px 0 12px 12px;border-bottom:1px solid #E8E5DE;text-align:right;white-space:nowrap">
        <span style="display:inline-block;background:${bg};color:${color};font-size:12px;font-weight:600;border-radius:99px;padding:3px 10px">${whenText(d)}</span>
      </td>
    </tr>`;
  }).join("");


  const heading = items.length === 1 ? "Deine Rückgabefrist läuft bald ab." : "Deine Rückgabefristen laufen bald ab.";
  // Schriften: selbst gehostet auf app.returix.de (Apple Mail, iOS, Thunderbird laden sie; Gmail/Outlook nehmen Georgia/Arial)
  const html = `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
  <link rel="stylesheet" href="${APP_URL}/fonts/fonts.css">
  <style>.serif{font-family:'Playfair Display',Georgia,'Times New Roman',serif!important;font-style:italic}</style></head>
  <body style="margin:0;background:#F5F3EE;font-family:Roboto,'Helvetica Neue',Arial,sans-serif;color:#0E0E0C">
  <div style="max-width:560px;margin:0 auto;padding:28px 16px">
    <a href="${APP_URL}" style="display:inline-block;margin-bottom:18px"><img src="${APP_URL}/icons/mail-logo.png" width="119" height="40" alt="Returix" style="display:block;border:0;width:119px;height:40px"></a>
    <div style="background:#FFFFFF;border:1px solid #E8E5DE;border-radius:16px;padding:24px">
      <h1 class="serif" style="font-family:'Playfair Display',Georgia,'Times New Roman',serif;font-style:italic;font-weight:400;font-size:26px;line-height:1.2;letter-spacing:-0.3px;margin:0 0 16px">${heading}</h1>
      <p style="font-size:15px;margin:0 0 6px">${hello}</p>
      <p style="font-size:15px;margin:0 0 14px">${intro}</p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse">${rows}</table>
      <p style="font-size:14px;color:#5A5A56;margin:18px 0 20px">Wenn du etwas zurückschicken willst, melde die Retoure jetzt beim Shop an. Behältst du es, markiere es in Returix als „Behalten“, dann erinnern wir dich nicht mehr.</p>
      <a href="${APP_URL}" style="display:inline-block;background:#0E0E0C;color:#F5F3EE;text-decoration:none;font-size:14px;font-weight:500;border-radius:8px;padding:11px 20px">Fristen in Returix ansehen</a>
    </div>
    <p style="font-size:11.5px;color:#9A9A95;line-height:1.5;margin:18px 4px 0">
      Du bekommst diese Mail, weil du in Returix Erinnerungen an Rückgabefristen aktiviert hast.
      <a href="${unsubUrl}" style="color:#9A9A95">Keine Erinnerungen mehr per Mail</a> ·
      <a href="${APP_URL}/impressum.html" style="color:#9A9A95">Impressum</a> ·
      <a href="${APP_URL}/datenschutz.html" style="color:#9A9A95">Datenschutz</a>
    </p>
  </div></body></html>`;

  const text = [
    p.name ? `Hallo ${p.name.split(" ")[0]},` : "Hallo,",
    "",
    intro,
    "",
    ...items.map(({ o, d }) =>
      `- ${[o.shop, o.product_name].filter(Boolean).join(" · ") || "Bestellung"}: Frist bis ${fmtDate(o.return_deadline)} (${whenText(d)})`),
    "",
    "Wenn du etwas zurückschicken willst, melde die Retoure jetzt beim Shop an. Behältst du es, markiere es in Returix als „Behalten“.",
    "",
    `Zu deinen Fristen: ${APP_URL}`,
    "",
    `Keine Erinnerungen mehr per Mail: ${unsubUrl}`,
  ].join("\n");

  return { subject, html, text };
}

async function sendMail(to: string, mail: { subject: string; html: string; text: string }, unsubUrl: string, idemKey: string) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${resendKey()}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idemKey,
    },
    body: JSON.stringify({
      from: FROM,
      to: [to],
      reply_to: REPLY_TO,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      headers: {
        "List-Unsubscribe": `<${unsubUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

// ── Abmelden ──
async function handleUnsubscribe(req: Request, url: URL): Promise<Response> {
  const uid = url.searchParams.get("unsubscribe") ?? "";
  const t = url.searchParams.get("t") ?? "";
  const ok = SECRET && /^[0-9a-f-]{36}$/i.test(uid) && safeEqual(t, await hmac(uid));
  if (ok) {
    const { error } = await db.from("profiles").update({ reminder_emails: false, updated_at: new Date().toISOString() }).eq("id", uid);
    if (error) console.error("unsubscribe failed:", error.message);
  }
  if (req.method === "POST") return new Response(ok ? "ok" : "invalid", { status: ok ? 200 : 400 });
  return Response.redirect(`${APP_URL}/?erinnerungen=${ok ? "aus" : "fehler"}`, 302);
}

// ── Täglicher Lauf ──
async function run(dryRun: boolean) {
  const today = todayBerlin();
  const { data: orders, error: oErr } = await db.from("orders")
    .select("id,user_id,shop,product_name,return_deadline,amount_eur")
    .eq("status", "active")
    .gte("return_deadline", today)
    .lte("return_deadline", addDays(today, MAX_DAYS));
  if (oErr) throw new Error("orders: " + oErr.message);
  if (!orders?.length) return { today, users: 0, mails: 0, orders: 0 };

  const userIds = [...new Set(orders.map((o) => o.user_id))];
  const orderIds = orders.map((o) => o.id);
  const [{ data: profiles, error: pErr }, { data: logs, error: lErr }] = await Promise.all([
    db.from("profiles").select("id,email,name,plan,reminder_emails").in("id", userIds),
    db.from("reminder_log").select("order_id,stage").in("order_id", orderIds),
  ]);
  if (pErr) throw new Error("profiles: " + pErr.message);
  if (lErr) throw new Error("reminder_log: " + lErr.message);

  const profById = new Map((profiles ?? []).map((p) => [p.id, p as Profile]));
  const sentStages = new Map<string, number[]>();
  for (const l of logs ?? []) sentStages.set(l.order_id, [...(sentStages.get(l.order_id) ?? []), l.stage]);

  // Fällige Erinnerungen pro Person sammeln
  const perUser = new Map<string, { o: Order; d: number; stage: number }[]>();
  for (const o of orders as Order[]) {
    const p = profById.get(o.user_id);
    if (!p?.email || p.reminder_emails === false) continue;
    const d = diffDays(today, o.return_deadline);
    const stage = dueStage(d, p.plan === "premium" ? STAGES_PREMIUM : STAGES_FREE);
    if (stage == null) continue;
    // Diese oder eine dringendere Stufe wurde schon verschickt → nichts tun
    if ((sentStages.get(o.id) ?? []).some((s) => s <= stage)) continue;
    perUser.set(o.user_id, [...(perUser.get(o.user_id) ?? []), { o, d, stage }]);
  }

  let mails = 0, sentOrders = 0, failed = 0;
  for (const [uid, items] of perUser) {
    const p = profById.get(uid)!;
    if (dryRun) { mails++; sentOrders += items.length; continue; }

    // Sperre setzen (Primärschlüssel verhindert Doppelversand bei parallelen Läufen)
    const { data: claimed, error: cErr } = await db.from("reminder_log")
      .upsert(items.map(({ o, stage }) => ({ order_id: o.id, stage, user_id: uid, deadline: o.return_deadline })),
        { onConflict: "order_id,stage", ignoreDuplicates: true })
      .select("order_id,stage");
    if (cErr) { console.error("claim failed:", cErr.message); failed++; continue; }
    const claimedKeys = new Set((claimed ?? []).map((c) => `${c.order_id}:${c.stage}`));
    const mine = items.filter(({ o, stage }) => claimedKeys.has(`${o.id}:${stage}`));
    if (!mine.length) continue;

    const unsubUrl = `${FN_URL}?unsubscribe=${uid}&t=${await hmac(uid)}`;
    const mail = buildMail(p, mine.map(({ o, d }) => ({ o, d })), unsubUrl);
    try {
      await sendMail(p.email!, mail, unsubUrl, `reminder-${uid}-${today}`);
      mails++; sentOrders += mine.length;
    } catch (e) {
      failed++;
      console.error("send failed:", (e as Error).message);
      for (const { o, stage } of mine) {
        await db.from("reminder_log").delete().eq("order_id", o.id).eq("stage", stage);
      }
    }
  }
  return { today, users: perUser.size, mails, orders: sentOrders, failed, dryRun };
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  await loadSecret();
  if (url.searchParams.has("unsubscribe")) return handleUnsubscribe(req, url);

  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const given = req.headers.get("x-reminder-secret") ?? "";
  if (!SECRET || !safeEqual(given, SECRET)) return new Response("Unauthorized", { status: 401 });
  // Testmail mit Beispiel-Bestellungen an die eigene Profil-Adresse (nichts wird protokolliert)
  const preview = url.searchParams.get("preview");
  if (preview) {
    if (!resendKey()) return new Response(JSON.stringify({ error: "RESEND_API_KEY fehlt" }), { status: 500 });
    const { data: p } = await db.from("profiles").select("id,email,name,plan,reminder_emails").eq("id", preview).maybeSingle();
    if (!p?.email) return new Response(JSON.stringify({ error: "Profil nicht gefunden" }), { status: 404 });
    const today = todayBerlin();
    const sample = (id: string, shop: string, product: string, d: number, amount: number) =>
      ({ o: { id, user_id: p.id, shop, product_name: product, return_deadline: addDays(today, d), amount_eur: amount }, d });
    const mail = buildMail(p as Profile, [sample("t1", "Zalando", "Wollmantel", 1, 89.95), sample("t2", "About You", "Sneaker", 3, 64.99)],
      `${FN_URL}?unsubscribe=${p.id}&t=${await hmac(p.id)}`);
    mail.subject = "[Test] " + mail.subject;
    try {
      await sendMail(p.email, mail, `${FN_URL}?unsubscribe=${p.id}&t=${await hmac(p.id)}`, `preview-${p.id}-${Date.now()}`);
      return new Response(JSON.stringify({ preview: "sent" }), { headers: { "Content-Type": "application/json" } });
    } catch (e) {
      return new Response(JSON.stringify({ error: (e as Error).message }), { status: 502 });
    }
  }

  const dryRun = url.searchParams.get("dry") === "1";
  if (!dryRun && !resendKey()) return new Response(JSON.stringify({ error: "RESEND_API_KEY fehlt" }), { status: 500 });

  try {
    const result = await run(dryRun);
    console.log("reminders:", JSON.stringify(result)); // nur Zähler, keine Adressen
    return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
  } catch (e) {
    console.error("run failed:", (e as Error).message);
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500 });
  }
});
