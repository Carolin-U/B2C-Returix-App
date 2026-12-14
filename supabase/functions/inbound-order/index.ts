// Returix — Inbound-Order v14 (Strato-Variante)
// Neu in v14: Versandmails legen im Paket-Tracking eine Sendung an (source = 'email').
//   Sendungsnummer und Carrier werden aus Tracking-Links (DHL, DPD, Hermes, GLS, UPS) oder aus
//   „Sendungsnummer: …“ im Text gelesen. Gleiche Sendungsnummer = gleiche Sendung; eine
//   Zustell-Mail setzt den Status auf „zugestellt“. Ohne erkennbare Nummer gibt es höchstens
//   eine Sendung pro Bestellung.
// Bisher (v13):
// Neu in v13: Neue Bestellungen mit bereits abgelaufener Rückgabefrist werden NICHT mehr angelegt
//   (nur aktive Bestellungen zählen; alte Mails, die z. B. durch einen Filter nachträglich weitergeleitet
//   werden, landen nicht im Dashboard). Bereits bekannte Bestellungen werden weiter aktualisiert.
// Bisher (v12):
// Neu in v12: Persönliche Weiterleitungs-Adressen <alias>@in.returix.de.
//   Das Abhol-Skript (V5) schickt den Alias mit ("alias"). Die Zuordnung läuft dann zuerst über
//   profiles.forward_alias – eindeutig, egal aus wie vielen Postfächern eine Person weiterleitet.
//   Auch die Gmail-Bestätigung wird über den Alias zugeordnet. Ohne Alias (alte Adresse
//   import@returix.de) gilt die bisherige Zuordnung über Absender-/Konto-Adressen.
// Bisher (v11): Thalia ergänzt; unbekannte Shops bekommen ihren Namen aus dem Absender der Originalmail
//   (Anzeigename oder Domain, z. B. info@zara.com → "Zara") statt "Unbekannter Shop".
// Bisher (v10):
//   Das ECHTE Bestelldatum wird aus dem Mail-Text gelesen
//   (1. "Bestelldatum: …" im Text, 2. Datum im Kopf einer weitergeleiteten Mail, 3. Datum der Mail).
//   Bestellungen mit abgelaufener Frist werden direkt als "abgelaufen" angelegt.
//   Wird eine schon vorhandene Bestellung erneut weitergeleitet, werden Datum/Frist korrigiert.
// Bisher (v9): Gmail-Code ODER Bestätigungs-Link wird gefunden; Code robuster gesucht (HTML entfernt, unsichtbare Zeichen entfernt,
//   mehrere Suchmuster, Links ausgeblendet); Diagnose zeigt die maskierte Form des Betreffs.
// Bisher (v8):
//  - Gmail-Bestätigung robuster erkannt; nicht zuordenbare Bestätigung → Status 409,
//    damit das Abhol-Skript die Mail im Postfach LIEGEN LÄSST (statt sie zu löschen)
//  - Diagnose-Protokoll (nur Gründe/Zähler/Domains, keine Adressen oder Inhalte)
// Bisher (v7):
// Nimmt weitergeleitete Bestell-Mails vom Abhol-Skript entgegen (JSON) und legt Bestellungen an.
//  - Gmail-Bestätigungscode für die automatische Weiterleitung wird dem Nutzer in der App angezeigt
//  - Keine Duplikate mehr: gleiche Bestellnummer = gleiche Bestellung
//  - Versandmail aktualisiert die Rückgabefrist der vorhandenen Bestellung
//  - Bestelldatum = Datum der Mail (statt Verarbeitungstag)
//  - Antworten enthalten keine E-Mail-Adressen mehr (landen sonst im Log)
// Die Rohmail wird NICHT gespeichert.
// Auth: Header "x-inbound-secret" ODER ?secret= muss INBOUND_SECRET entsprechen.
import { createClient } from "jsr:@supabase/supabase-js@2";

const ALIAS_DOMAIN = "in.returix.de";

// Rückgabefristen in Tagen (Annahmen, bitte regelmäßig gegen die Shop-AGB prüfen)
const SHOP_MAP: Record<string, { name: string; returnDays: number }> = {
  "zalando": { name: "Zalando", returnDays: 30 }, // seit 07.01.2025 in DE 30 statt 100 Tage
  "amazon": { name: "Amazon", returnDays: 30 },
  "otto": { name: "Otto", returnDays: 30 },
  "aboutyou": { name: "About You", returnDays: 100 },
  "about-you": { name: "About You", returnDays: 100 },
  "hm.com": { name: "H&M", returnDays: 28 },
  "asos": { name: "Asos", returnDays: 28 },
  "bonprix": { name: "Bonprix", returnDays: 15 },
  "mediamarkt": { name: "MediaMarkt", returnDays: 14 },
  "ikea": { name: "IKEA", returnDays: 365 },
  "shein": { name: "SHEIN", returnDays: 35 },
  "thalia": { name: "Thalia", returnDays: 14 }, // laut billiger.de: 14 Tage kostenfreie Rücksendung
};

// Private Mail-Anbieter: Absender mit diesen Domains sind Personen, keine Shops
const PERSONAL_DOMAINS = ["gmail.com", "googlemail.com", "gmx.de", "gmx.net", "gmx.at", "gmx.ch", "web.de", "outlook.com", "outlook.de",
  "hotmail.com", "hotmail.de", "live.com", "live.de", "icloud.com", "me.com", "mac.com", "yahoo.com", "yahoo.de", "t-online.de",
  "aol.com", "freenet.de", "posteo.de", "mail.de", "proton.me", "protonmail.com", "returix.de"];
const isPersonal = (domain: string) => PERSONAL_DOMAINS.some((d) => domain === d || domain.endsWith("." + d));
const GENERIC_NAMES = /^(service|info|noreply|no-reply|kundenservice|customer ?service|bestellung|order|shop|newsletter|team)$/i;

// Shop-Name aus dem Absender der Originalmail ableiten (Rückfall für unbekannte Shops)
function shopFromSender(origFrom: string, text: string): string | null {
  const t = text.replace(/\r/g, "");
  const fwd = t.match(/(?:^|\n)\s*\*?(?:von|from)\*?\s*:\s*([^\n]{3,160})/i);
  const lines = [fwd ? fwd[1] : "", origFrom];
  for (const line of lines) {
    // Anzeigename = Text vor "<…>", z. B. "Thalia <info@thalia.de>" → "Thalia"
    const display = line.includes("<") ? line.split("<")[0].replace(/["']/g, "").trim() : "";
    for (const m of line.matchAll(/[a-z0-9._%+-]+@([a-z0-9.-]+\.[a-z]{2,})/gi)) {
      const domain = m[1].toLowerCase();
      if (isPersonal(domain)) continue;
      if (display && !GENERIC_NAMES.test(display) && !display.includes("@")) return display.slice(0, 40);
      const parts = domain.split(".");
      const base = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
      if (base && base.length >= 2) return base.charAt(0).toUpperCase() + base.slice(1);
    }
  }
  return null;
}

const ORDER_RE = /bestell|order|bestätigung|confirmation|vielen dank für (deinen|ihren) (ein)?kauf|versandbestätigung/i;
const SHIP_RE = /versandbestätigung|versendet|verschickt|ist unterwegs|auf dem weg|shipped|dispatched|zugestellt|geliefert|delivered/i;
const DAY_MS = 86400000;
const DELIVERED_RE = /zugestellt|wurde geliefert|ist angekommen|delivered/i;

// ── Sendungsnummer aus Versandmails ──
type Tracking = { carrier: string; number: string | null };
const TRACK_LINKS: [string, RegExp][] = [
  ["dhl", /dhl\.(?:de|com)\/[^\s"'<>]*?(?:piececode|idc|tracking-id|trackingnumber|AWB)=([A-Z0-9]{8,35})/i],
  ["dpd", /dpd\.(?:de|com)\/[^\s"'<>]*?(?:parcel\/|query=|parcelNumber=)([0-9]{14})/i],
  ["hermes", /myhermes\.de\/[^\s"'<>]*?[#/=]([0-9]{14,16}|H[0-9A-Z]{15,19})/i],
  ["gls", /gls-(?:group\.eu|pakete\.de)\/[^\s"'<>]*?(?:match|txtRefNo|parcelNo)=([0-9A-Z]{8,20})/i],
  ["ups", /ups\.com\/[^\s"'<>]*?(?:tracknum|trackNums|InquiryNumber1)=(1Z[0-9A-Z]{16})/i],
];
const CARRIER_WORDS: [string, RegExp][] = [
  ["dhl", /\bdhl\b|deutsche post/i], ["dpd", /\bdpd\b/i], ["hermes", /\bhermes\b/i],
  ["gls", /\bgls\b/i], ["ups", /\bups\b/i], ["fedex", /\bfedex\b/i], ["amazon", /amazon logistics|swiship/i],
];
function parseTracking(text: string): Tracking {
  for (const [carrier, re] of TRACK_LINKS) {
    const m = text.match(re);
    if (m) return { carrier, number: m[1].toUpperCase() };
  }
  const ups = text.match(/\b(1Z[0-9A-Z]{16})\b/);
  if (ups) return { carrier: "ups", number: ups[1] };
  const word = CARRIER_WORDS.find(([, re]) => re.test(text));
  const labelled = text.match(/(?:sendungsnummer|sendungs-?nr\.?|tracking-?(?:nummer|number|id|code)|paketnummer|paket-?nr\.?|sendungs-?id|trackingnr\.?)[^A-Z0-9]{0,12}([A-Z0-9]{8,35})/i);
  const number = labelled && /\d{6}/.test(labelled[1]) ? labelled[1].toUpperCase() : null;
  const byFormat = number && /^(JJD|JVGL|00340)/.test(number) ? "dhl" : null;
  return { carrier: byFormat ?? (word ? word[0] : "sonstige"), number };
}

async function recordShipment(
  db: any, userId: string, orderId: string | null, label: string, text: string, subject: string,
): Promise<string> {
  const t = parseTracking(subject + "\n" + text);
  const delivered = DELIVERED_RE.test(subject);
  const status = delivered ? "zugestellt" : "unterwegs";
  let q = db.from("shipments").select("id,status").eq("user_id", userId).eq("direction", "inbound").limit(1);
  q = t.number ? q.eq("tracking_number", t.number) : (orderId ? q.eq("order_id", orderId) : null);
  const { data: found } = q ? await q : { data: null };
  const existing = found && found[0];
  const now = new Date().toISOString();
  if (existing) {
    if (delivered && existing.status !== "zugestellt") {
      await db.from("shipments").update({ status, delivered_at: isoDay(new Date()), updated_at: now }).eq("id", existing.id);
      diag("shipment_delivered", { has_number: !!t.number, carrier: t.carrier });
      return "shipment_delivered";
    }
    return "shipment_known";
  }
  const { error } = await db.from("shipments").insert({
    user_id: userId, order_id: orderId, label: label.slice(0, 120), carrier: t.carrier,
    tracking_number: t.number, direction: "inbound", status, source: "email",
    delivered_at: delivered ? isoDay(new Date()) : null,
  });
  if (error) { diag("shipment_error", { msg: error.message }); return "shipment_error"; }
  diag("shipment_created", { has_number: !!t.number, carrier: t.carrier, delivered });
  return "shipment_created";
}

function detectShop(hint: string): { name: string; returnDays: number } {
  const hay = hint.toLowerCase();
  for (const key of Object.keys(SHOP_MAP)) if (hay.includes(key)) return SHOP_MAP[key];
  return { name: "Unbekannter Shop", returnDays: 14 };
}

function parseAmount(text: string): number | null {
  const pref = text.match(/(?:gesamt|summe|total|gesamtbetrag)[^\d]{0,20}(\d{1,5}[.,]\d{2})/i);
  const any = pref ?? text.match(/(\d{1,5}[.,]\d{2})\s*(?:€|EUR)/i);
  if (!any) return null;
  return parseFloat(any[1].replace(",", "."));
}

// Eine Bestellnummer muss mindestens eine Ziffer enthalten
// (sonst würde aus "Order Confirmation" die Nummer "Confirmation").
function parseOrderNumber(text: string): string | null {
  const re = /(?:bestellnummer|bestell-nr\.?|order(?: number| no\.?| id)?|auftragsnummer)[^\w#]{0,10}#?\s*([A-Z0-9][A-Z0-9-]{5,24})/gi;
  for (const m of text.matchAll(re)) if (/\d/.test(m[1])) return m[1];
  return null;
}

function emailsIn(s: unknown): string[] {
  return [...String(s ?? "").toLowerCase().matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g)].map((m) => m[0]);
}

// Datum der Mail; bei fehlendem, zukünftigem oder unplausibel altem Datum: heute
function mailDate(raw: unknown): Date {
  const now = new Date();
  const d = new Date(String(raw ?? ""));
  if (isNaN(d.getTime()) || d.getTime() > now.getTime() || now.getTime() - d.getTime() > 400 * DAY_MS) return now;
  return d;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

// Monatsnamen deutsch/englisch (auch abgekürzt) → Monatsindex 0–11
const MONTHS: Record<string, number> = {
  jan: 0, januar: 0, january: 0, jän: 0, feb: 1, februar: 1, february: 1, mär: 2, maer: 2, märz: 2, maerz: 2, mar: 2, march: 2,
  apr: 3, april: 3, mai: 4, may: 4, jun: 5, juni: 5, june: 5, jul: 6, juli: 6, july: 6, aug: 7, august: 7,
  sep: 8, sept: 8, september: 8, okt: 9, oktober: 9, oct: 9, october: 9, nov: 10, november: 10, dez: 11, dezember: 11, dec: 11, december: 11,
};

// Liest ein Datum aus freiem Text: "14.11.2025", "14. Nov. 2025", "Do., 14. Nov. 2025 um 10:22",
// "Thu, Nov 14, 2025 at 10:22 AM", "14 November 2025", "2025-11-14". Mittag UTC, damit kein Tageswechsel passiert.
function parseLooseDate(str: string): Date | null {
  const t = str.toLowerCase();
  const mk = (y: number, m: number, d: number) => {
    if (y < 100) y += 2000;
    const dt = new Date(Date.UTC(y, m, d, 12));
    return dt.getUTCMonth() === m && dt.getUTCDate() === d ? dt : null;
  };
  let m = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m) return mk(+m[1], +m[2] - 1, +m[3]);
  m = t.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})\b/);
  if (m) return mk(+m[3], +m[2] - 1, +m[1]);
  m = t.match(/\b(\d{1,2})\.?\s*([a-zäö]{3,9})\.?,?\s+(\d{4})\b/);           // 14. Nov. 2025 / 14 November 2025
  if (m && m[2] in MONTHS) return mk(+m[3], MONTHS[m[2]], +m[1]);
  m = t.match(/\b([a-zäö]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/);              // Nov 14, 2025
  if (m && m[1] in MONTHS) return mk(+m[3], MONTHS[m[1]], +m[2]);
  return null;
}

// Plausibel: nicht in der Zukunft, nicht älter als 3 Jahre
function plausible(d: Date | null): Date | null {
  if (!d) return null;
  const now = Date.now();
  return d.getTime() <= now + DAY_MS && now - d.getTime() <= 3 * 365 * DAY_MS ? d : null;
}

// Echtes Bestelldatum ermitteln
function findOrderDate(text: string, fallbackRaw: unknown): { date: Date; source: string } {
  const t = text.replace(/\r/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ");
  // 1) Ausdrücklich genanntes Bestelldatum
  const o = t.match(/(?:bestelldatum|bestellt am|datum der bestellung|bestellung vom|bestellung aufgegeben am|order date|ordered on|order placed)\s*:?\s*([^\n]{4,50})/i);
  const d1 = plausible(o ? parseLooseDate(o[1]) : null);
  if (d1) return { date: d1, source: "bestelldatum" };
  // 2) Datum im Kopf einer weitergeleiteten Nachricht
  const f = t.match(/(?:weitergeleitete nachricht|forwarded message|ursprüngliche nachricht|original message|begin forwarded message|anfang der weitergeleiteten)[\s\S]{0,800}?(?:^|\n)\s*\*?(?:date|datum|gesendet|sent)\*?\s*:\s*([^\n]{4,80})/i);
  const d2 = plausible(f ? parseLooseDate(f[1]) : null);
  if (d2) return { date: d2, source: "weiterleitung" };
  // 3) Datum der Mail selbst
  return { date: mailDate(fallbackRaw), source: "maildatum" };
}

// Gmail schickt beim Einrichten der automatischen Weiterleitung einen Bestätigungscode
// an die Zieladresse. Code steht im Betreff "(#123456789)" und im Text.
function isGmailForwardingMail(from: string, subject: string): boolean {
  return /forwarding-noreply@google\.com/i.test(from) ||
    (/google\.com/i.test(from) && /weiterleitung|forwarding/i.test(subject));
}

// Text vereinfachen: HTML-Tags und Entities raus, unsichtbare Zeichen raus, Links ausblenden
function plain(s: string): string {
  return s.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, "").replace(/https?:\/\/\S+/gi, " ")
    .replace(/\s+/g, " ");
}

function findGmailCode(subject: string, text: string): string | null {
  const s = plain(subject), t = plain(text);
  const patterns: [string, RegExp][] = [
    [s, /\(\s*#?\s*(\d{6,12})\s*\)/],                                        // "(#123456789) …"
    [s, /#\s*(\d{6,12})\b/],                                                    // "#123456789"
    [t, /(?:bestätigungs-?\s*code|bestaetigungscode|confirmation\s+code|code)\D{0,60}?(\d{6,12})\b/i],
    [s, /\b(\d{8,10})\b/],                                                     // einzelne lange Zahl im Betreff
    [t, /\b(\d{9})\b/],                                                        // Gmail-Codes sind i. d. R. 9-stellig
  ];
  for (const [hay, re] of patterns) { const m = hay.match(re); if (m) return m[1]; }
  return null;
}

// Maskierte Form für die Diagnose: Adressen und Ziffern unkenntlich
const masked = (x: string) => plain(x).replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "<mail>").replace(/\d/g, "9").slice(0, 160);

// Bestätigungs-Link von Gmail (Klick bestätigt die Weiterleitung)
function findGmailLink(text: string): string | null {
  const m = text.replace(/&amp;/g, "&").match(/https:\/\/(?:mail-settings\.google\.com|mail\.google\.com)\/mail\/[^\s"'<>)\]]*vf-[^\s"'<>)\]]+/i);
  return m ? m[0] : null;
}

function gmailForwarding(from: string, subject: string, text: string): { code: string | null; link: string | null; emails: string[] } | null {
  if (!isGmailForwardingMail(from, subject)) return null;
  const code = findGmailCode(subject, text);
  const link = findGmailLink(text);
  if (!code && !link) return null;
  const emails = [...new Set(emailsIn(subject + " " + text))]
    .filter((e) => !e.endsWith("@google.com") && !e.endsWith("@returix.de"));
  return { code, link, emails };
}

type Match = { userId: string; matched: string; via: "alias" | "email" };

// v12: Nutzer über persönlichen Alias finden. Fehler (z. B. Spalte fehlt) → null, dann greift der Rückfall.
// deno-lint-ignore no-explicit-any
async function findUserByAlias(db: any, alias: string | null, candidates: string[]): Promise<Match | null> {
  if (!alias) return null;
  const { data, error } = await db.from("profiles").select("id").eq("forward_alias", alias).limit(1);
  if (error || !data || !data.length) return null;
  // Aus welchem Postfach kam die Mail? Erste private Adresse unter den Kandidaten, sonst der Alias selbst.
  const mailbox = candidates.find((c) => isPersonal(c.split("@")[1] ?? "") && !c.endsWith("@returix.de") && !c.endsWith("@" + ALIAS_DOMAIN));
  return { userId: data[0].id, matched: mailbox ?? `${alias}@${ALIAS_DOMAIN}`, via: "alias" };
}

// Nutzer über Konto-E-Mail, dann über verknüpfte Adressen finden
// deno-lint-ignore no-explicit-any
async function findUser(db: any, emails: string[]): Promise<Match | null> {
  if (!emails.length) return null;
  const { data: profs } = await db.from("profiles").select("id,email").in("email", emails);
  if (profs && profs.length) return { userId: profs[0].id, matched: profs[0].email ?? "", via: "email" };
  const { data: links } = await db.from("linked_accounts").select("user_id,email").in("email", emails);
  if (links && links.length) return { userId: links[0].user_id, matched: links[0].email ?? "", via: "email" };
  return null;
}

// Diagnose ohne personenbezogene Daten: nur Ereignis, Gründe, Zähler, Domains
const domainOf = (addr: string) => (addr.split("@")[1] ?? "").toLowerCase();
const diag = (event: string, data: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ fn: "inbound-order", v: 14, event, ...data }));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const secret = Deno.env.get("INBOUND_SECRET");
  if (!secret) return json({ error: "INBOUND_SECRET nicht konfiguriert" }, 503);
  const url = new URL(req.url);
  const provided = req.headers.get("x-inbound-secret") ?? url.searchParams.get("secret");
  if (provided !== secret) return new Response("Unauthorized", { status: 401 });

  let candidates: string[] = [], subject = "", text = "", origFrom = "", from = "", rawDate: unknown = null;
  let alias: string | null = null;
  try {
    const b = await req.json();
    from = String(b.from ?? "");
    const a = String(b.alias ?? "").toLowerCase().trim();
    alias = /^[a-z0-9]{4,32}$/.test(a) ? a : null;
    candidates = Array.isArray(b.candidates) && b.candidates.length
      ? b.candidates.map((c: string) => String(c).toLowerCase())
      : emailsIn(b.from);
    origFrom = String(b.orig_from ?? b.from ?? "");
    subject = String(b.subject ?? "");
    text = String(b.text ?? "").slice(0, 20000);
    rawDate = b.date ?? null;
  } catch {
    return new Response("Bad request body", { status: 400 });
  }

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // 1) Gmail-Bestätigungscode → als Hinweis in die App
  diag("received", {
    from_domain: domainOf(from), candidates: candidates.length, has_alias: !!alias,
    subject_len: subject.length, text_len: text.length, has_date: rawDate != null,
  });
  if (isGmailForwardingMail(from, subject) && !gmailForwarding(from, subject, text)) {
    diag("gmail_code_not_found", { subject_shape: masked(subject), text_start_shape: masked(text).slice(0, 120) });
    return json({ error: "Gmail-Bestätigung erkannt, aber kein Code gefunden" }, 422); // Mail bleibt liegen
  }
  const gm = gmailForwarding(from, subject, text);
  if (gm) {
    const u = (await findUserByAlias(db, alias, gm.emails)) ?? (await findUser(db, gm.emails));
    if (!u) {
      diag("gmail_unassigned", { has_alias: !!alias, emails_found: gm.emails.length, domains: [...new Set(gm.emails.map(domainOf))] });
      return json({ skipped: "Gmail-Bestätigung keinem Konto zugeordnet" }, 409); // Mail bleibt liegen
    }
    diag("gmail_assigned", { via: u.via, has_code: !!gm.code, has_link: !!gm.link });
    const { error } = await db.from("notifications").insert({
      user_id: u.userId,
      type: "info",
      title: gm.code ? `Gmail-Bestätigungscode: ${gm.code}` : "Gmail-Weiterleitung bestätigen",
      body: (gm.code
        ? "Trage diesen Code in Gmail unter Einstellungen → „Weiterleitung & POP/IMAP“ ein, um die automatische Weiterleitung an Returix zu aktivieren."
        : "Öffne diesen Link, um die automatische Weiterleitung an Returix zu bestätigen:") +
        (gm.link ? `\n${gm.link}` : ""),
    });
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, kind: "gmail_confirmation" });
  }

  // 2) Nutzer zuordnen: zuerst persönlicher Alias, sonst Absender-/Konto-Adressen
  if (!alias && !candidates.length) return new Response("Absender fehlt", { status: 400 });
  const u = (await findUserByAlias(db, alias, candidates)) ?? (await findUser(db, candidates));
  if (!u) {
    diag("unassigned", { has_alias: !!alias, candidate_domains: [...new Set(candidates.map(domainOf))] });
    return json({ skipped: "Absender keinem Konto zugeordnet" });
  }
  diag("assigned", { via: u.via });

  // 3) Art der Mail
  const isShipping = SHIP_RE.test(subject);
  const isOrder = ORDER_RE.test(subject + " " + text.slice(0, 500));
  if (!isShipping && !isOrder) {
    diag("not_an_order");
    return json({ skipped: "keine Bestell- oder Versandmail" });
  }

  const known = detectShop(origFrom + " " + subject + " " + text.slice(0, 1500));
  const guessed = known.name === "Unbekannter Shop" ? shopFromSender(origFrom, text) : null;
  const shop = guessed ? { name: guessed, returnDays: 14 } : known;
  if (guessed) diag("shop_guessed");
  const { date, source: dateSource } = findOrderDate(text, rawDate);
  const deadline = isoDay(new Date(date.getTime() + shop.returnDays * DAY_MS));
  const expired = deadline < isoDay(new Date());
  diag("date", { source: dateSource, expired });
  const orderNumber = parseOrderNumber(subject + " " + text);

  // 4) Schon bekannt? Dann nicht doppelt anlegen; Versandmail verlängert nur die Frist.
  if (orderNumber) {
    const { data: found } = await db.from("orders").select("id,return_deadline,order_date,product_name,shop")
      .eq("user_id", u.userId).eq("order_number", orderNumber).limit(1);
    const existing = found && found[0];
    if (existing) {
      const shipment = isShipping
        ? await recordShipment(db, u.userId, existing.id, `${existing.shop}: ${existing.product_name}`, text, subject)
        : null;
      // Korrektur: echtes Bestelldatum gefunden, gespeichertes weicht ab (z. B. aus v9 falsch angelegt)
      if (!isShipping && dateSource !== "maildatum" && String(existing.order_date) !== isoDay(date)) {
        const { error } = await db.from("orders").update({
          order_date: isoDay(date), return_deadline: deadline,
          status: expired ? "expired" : "active", updated_at: new Date().toISOString(),
        }).eq("id", existing.id);
        if (error) return json({ error: error.message }, 500);
        diag("date_corrected");
        return json({ ok: true, kind: "date_corrected", order_id: existing.id });
      }
      if (isShipping && deadline > String(existing.return_deadline)) {
        const { error } = await db.from("orders")
          .update({ return_deadline: deadline, updated_at: new Date().toISOString() }).eq("id", existing.id);
        if (error) return json({ error: error.message }, 500);
        await db.from("notifications").insert({
          user_id: u.userId,
          order_id: existing.id,
          type: "info",
          title: `Versand bei ${shop.name} erkannt`,
          body: `Rückgabefrist angepasst auf ${new Date(deadline).toLocaleDateString("de-DE")} (${shop.returnDays} Tage ab Versand angenommen).`,
        });
        return json({ ok: true, kind: "deadline_updated", order_id: existing.id, shipment });
      }
      return json({ ok: true, kind: "duplicate", order_id: existing.id, shipment });
    }
  }

  // 5) Neue Bestellung – nur, wenn die Rückgabefrist noch läuft (v13)
  if (expired) {
    // Frist abgelaufen, aber das Paket kann trotzdem noch unterwegs sein
    if (isShipping && !DELIVERED_RE.test(subject)) await recordShipment(db, u.userId, null, `Paket von ${shop.name}`, text, subject);
    diag("skipped_expired");
    return json({ ok: true, kind: "skipped_expired" }); // 200 → Abhol-Skript löscht die Mail
  }
  const product = subject.replace(/^((re|aw|fwd?|wg):\s*)+/i, "")
    .replace(/bestellbestätigung|versandbestätigung|ihre bestellung|deine bestellung|order confirmation/gi, "")
    .replace(/[-–—:|]+/g, " ").trim().slice(0, 120) || `Bestellung bei ${shop.name}`;

  const { data: order, error } = await db.from("orders").insert({
    user_id: u.userId,
    shop: shop.name,
    product_name: product,
    order_date: isoDay(date),
    return_deadline: deadline,
    amount_eur: parseAmount(text),
    order_number: orderNumber,
    source_email: u.matched,
    status: expired ? "expired" : "active",
  }).select("id").single();
  if (error) return json({ error: error.message }, 500);
  const shipment = isShipping
    ? await recordShipment(db, u.userId, order.id, `${shop.name}: ${product}`, text, subject)
    : null;

  await db.from("notifications").insert({
    user_id: u.userId,
    order_id: order.id,
    type: "info",
    title: `Bestellung bei ${shop.name} automatisch erfasst`,
    body: expired
      ? `Bestellung vom ${date.toLocaleDateString("de-DE")} – Rückgabefrist bereits abgelaufen (${new Date(deadline).toLocaleDateString("de-DE")}). Als „abgelaufen“ gespeichert.`
      : `Rückgabefrist bis ${new Date(deadline).toLocaleDateString("de-DE")} (${shop.returnDays} Tage ab ${isShipping ? "Versand" : "Bestellung"} angenommen). Bitte prüfen.`,
  });
  await db.from("linked_accounts").update({ last_scan: new Date().toISOString() })
    .eq("user_id", u.userId).eq("provider", "forwarding");

  return json({ ok: true, kind: "created", order_id: order.id, shipment });
});
