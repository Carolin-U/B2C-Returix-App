// Returix — Inbound-Order v19 (Strato-Variante)
// Neu in v19: Sale-/Rabatt-Bestellungen bekommen die kürzere Sale-Frist des Shops (H&M: 14 statt 30 Tage).
//   Erkannt an Wörtern wie „Sale“, „reduziert“, „Letzte Chance“, „Rabatt“, „-30 %“, „statt“ oder an
//   durchgestrichenen Preisen im HTML. Im Zweifel lieber zu kurz als zu lang.
//   Außerdem: Betrag/Bestellnummer werden auch aus reinen HTML-Mails gelesen; Betreffs wie
//   „Bestellstatus: Bestellung bestätigt“ ergeben „Bestellung bei <Shop>“ statt eines leeren Produktnamens.
// Neu in v18: Freischalt-/Bestätigungsmails anderer Anbieter (z. B. freenet „PIN Code zur Freischaltung“)
//   werden nicht mehr als Bestellung angelegt, sondern als Hinweis mit Code (oder Text) gespeichert.
// Neu in v17: Ohne bekannte Returix-Adresse wird nur noch über einen per DKIM bestätigten Absender
//   zugeordnet (Fälschungsschutz). Nicht sicher zuordenbare Mails → kind "held"; das Abhol-Skript
//   legt sie im Ordner "Returix-nicht-zugeordnet" ab, statt sie zu löschen.
// Neu in v16: "Ihre Lieferung zu Auftrag …" (z. B. Thalia) wird als Versandmail erkannt.
// Neu in v15: Frühere persönliche Adressen bleiben gültig (Tabelle profile_aliases).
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
// saleDays: kürzere Frist für reduzierte Artikel (Sale), falls der Shop eine hat
type Shop = { name: string; returnDays: number; saleDays?: number };
const SHOP_MAP: Record<string, Shop> = {
  "zalando": { name: "Zalando", returnDays: 30 }, // seit 07.01.2025 in DE 30 statt 100 Tage
  "amazon": { name: "Amazon", returnDays: 30 },
  "otto": { name: "Otto", returnDays: 30 },
  "aboutyou": { name: "About You", returnDays: 30 }, // AGB Stand 07/2026: 30 Tage ab Warenerhalt
  "about-you": { name: "About You", returnDays: 30 },
  // hm.com/de_de Kundenservice (geprüft 12/2026): Vollpreis 30 Tage, Sale & „Letzte Chance“ nur 14 Tage ab Erhalt
  "hm.com": { name: "H&M", returnDays: 30, saleDays: 14 },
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

const ORDER_RE = /bestell|auftrag|order|bestätigung|confirmation|vielen dank für (deinen|ihren) (ein)?kauf|versandbestätigung/i;
const SHIP_RE = /versandbestätigung|ihre lieferung|deine lieferung|versendet|verschickt|ist unterwegs|auf dem weg|shipped|dispatched|zugestellt|geliefert|delivered/i;
const DAY_MS = 86400000;
// v18: Betreff einer Freischalt-/Bestätigungsmail (nicht: Bestellbestätigung)
const VERIFY_RE = /\b(pin|code)\b|freischalt|verifizier|weiterleitung/i;
function findVerifyCode(text: string): string | null {
  const t = text.replace(/<[^>]+>/g, " ").replace(/https?:\/\/\S+/gi, " ");
  const m = t.match(/(?:pin|code)[\s\S]{0,80}?\b(?=[A-Za-z0-9]{4,12}\b)([A-Za-z]*\d[A-Za-z0-9]*)\b/i);
  return m ? m[1] : null;
}

function detectShop(hint: string): Shop {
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
// v19: Hinweise auf reduzierte Ware (Sale/Rabatt). Rohtext, damit auch <s>/<del>/line-through zählen.
const SALE_RE = /\bsale\b|reduziert|letzte chance|rabatt|preisnachlass|ersparnis|\b(du sparst|sie sparen)\b|\bstatt\s*\d|\buvp\b|ursprünglich(er)? preis|-\s?\d{1,2}\s?%|<(s|del|strike)\b|line-through/i;
const isSaleOrder = (subject: string, text: string) => SALE_RE.test(subject + " " + text);

// v19: HTML-Mail in lesbaren Text umwandeln (Zeilenumbrüche bleiben), damit Betrag/Nummer gefunden werden
function readable(s: string): string {
  return s.replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|div|tr|td|th|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&euro;/gi, "€").replace(/&amp;/gi, "&")
    .replace(/&[a-z#0-9]+;/gi, " ").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
}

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

// v17: Ist die Absenderadresse durch eine gültige DKIM-Signatur ihrer Domain gedeckt?
const dkimCovers = (addr: string, dkim: string[]) => {
  const d = domainOf(addr);
  return !!d && dkim.some((k) => d === k || d.endsWith("." + k));
};

type Match = { userId: string; matched: string; via: "alias" | "email" };

// v12: Nutzer über persönlichen Alias finden. Fehler (z. B. Spalte fehlt) → null, dann greift der Rückfall.
// deno-lint-ignore no-explicit-any
async function findUserByAlias(db: any, alias: string | null, candidates: string[]): Promise<Match | null> {
  if (!alias) return null;
  let { data, error } = await db.from("profiles").select("id").eq("forward_alias", alias).limit(1);
  if (!error && (!data || !data.length)) {
    // v15: frühere Adressen einer Person bleiben gültig (Tabelle profile_aliases)
    const old = await db.from("profile_aliases").select("user_id").eq("alias", alias).limit(1);
    if (!old.error && old.data?.length) data = [{ id: old.data[0].user_id }];
  }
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
  console.log(JSON.stringify({ fn: "inbound-order", v: 19, event, ...data }));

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
  let dkim: string[] = [];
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
    dkim = Array.isArray(b.dkim_domains) ? b.dkim_domains.map((d: unknown) => String(d).toLowerCase()) : [];
  } catch {
    return new Response("Bad request body", { status: 400 });
  }

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // 1) Gmail-Bestätigungscode → als Hinweis in die App
  diag("received", {
    from_domain: domainOf(from), candidates: candidates.length, has_alias: !!alias,
    subject_len: subject.length, text_len: text.length, has_date: rawDate != null, dkim: dkim.length,
  });
  if (isGmailForwardingMail(from, subject) && !gmailForwarding(from, subject, text)) {
    diag("gmail_code_not_found", { subject_shape: masked(subject), text_start_shape: masked(text).slice(0, 120) });
    return json({ error: "Gmail-Bestätigung erkannt, aber kein Code gefunden" }, 422); // Mail bleibt liegen
  }
  const gm = gmailForwarding(from, subject, text);
  if (gm) {
    // Ohne bekannte Adresse nur, wenn die Mail nachweislich von Google signiert ist
    const googleSigned = dkim.some((d) => d === "google.com" || d.endsWith(".google.com"));
    const u = (await findUserByAlias(db, alias, gm.emails)) ?? (googleSigned ? await findUser(db, gm.emails) : null);
    if (!u) {
      diag("gmail_unassigned", { has_alias: !!alias, google_signed: googleSigned, emails_found: gm.emails.length });
      return json({ kind: "held", skipped: "Gmail-Bestätigung keinem Konto sicher zuzuordnen" });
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
  // Rückfall nur über die Absenderadresse, und nur wenn deren Domain per DKIM bestätigt ist
  const verifiedFrom = emailsIn(from).filter((a) => dkimCovers(a, dkim));
  const u = (await findUserByAlias(db, alias, candidates)) ?? (await findUser(db, verifiedFrom));
  if (!u) {
    diag("unassigned", { has_alias: !!alias, from_verified: verifiedFrom.length > 0, from_domain: domainOf(from) });
    return json({ kind: "held", skipped: "Absender keinem Konto sicher zuzuordnen" });
  }
  diag("assigned", { via: u.via });

  // v18: Freischalt-/Bestätigungsmails (z. B. freenet-Weiterleitung) → Hinweis mit Code, keine Bestellung
  if (VERIFY_RE.test(subject)) {
    const code = findVerifyCode(text);
    const readable = text.replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 1500);
    const { error } = await db.from("notifications").insert({
      user_id: u.userId,
      type: "info",
      title: code ? `Bestätigungscode: ${code}` : `Bestätigungsmail: ${subject.slice(0, 80)}`,
      body: readable,
    });
    if (error) return json({ error: error.message }, 500);
    diag("verification_mail", { has_code: !!code, from_domain: domainOf(from) });
    return json({ ok: true, kind: "verification" });
  }

  // 3) Art der Mail
  const isShipping = SHIP_RE.test(subject);
  const isOrder = ORDER_RE.test(subject + " " + text.slice(0, 500));
  if (!isShipping && !isOrder) {
    diag("not_an_order");
    return json({ skipped: "keine Bestell- oder Versandmail" });
  }

  const known = detectShop(origFrom + " " + subject + " " + text.slice(0, 1500));
  const guessed = known.name === "Unbekannter Shop" ? shopFromSender(origFrom, text) : null;
  const shop: Shop = guessed ? { name: guessed, returnDays: 14 } : known;
  if (guessed) diag("shop_guessed");
  // v19: Sale-Bestellung → kürzere Sale-Frist des Shops
  const sale = !!shop.saleDays && isSaleOrder(subject, text);
  let days = sale ? shop.saleDays! : shop.returnDays;
  let daysNote = sale ? `${days} Tage für Sale-Artikel` : `${days} Tage`;
  let saleHint = !sale && shop.saleDays ? ` Achtung: Für Sale-Artikel gelten bei ${shop.name} nur ${shop.saleDays} Tage.` : "";
  const { date, source: dateSource } = findOrderDate(text, rawDate);
  let deadline = isoDay(new Date(date.getTime() + days * DAY_MS));
  const expired = deadline < isoDay(new Date());
  diag("date", { source: dateSource, expired, sale });
  const clean = readable(text);
  const orderNumber = parseOrderNumber(subject + " " + text) ?? parseOrderNumber(subject + "\n" + clean);

  // 4) Schon bekannt? Dann nicht doppelt anlegen; Versandmail verlängert nur die Frist.
  if (orderNumber) {
    const { data: found } = await db.from("orders").select("id,return_deadline,order_date")
      .eq("user_id", u.userId).eq("order_number", orderNumber).limit(1);
    const existing = found && found[0];
    if (existing) {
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
      // v19: War die Bestellung als Sale erfasst (Frist ≤ Sale-Frist), bleibt es beim Versand bei der Sale-Frist
      const wasSale = !!shop.saleDays &&
        (Date.parse(String(existing.return_deadline)) - Date.parse(String(existing.order_date))) / DAY_MS <= shop.saleDays;
      if (isShipping && wasSale && !sale) {
        days = shop.saleDays!;
        daysNote = `${days} Tage für Sale-Artikel`;
        saleHint = "";
        deadline = isoDay(new Date(date.getTime() + days * DAY_MS));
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
          body: `Rückgabefrist angepasst auf ${new Date(deadline).toLocaleDateString("de-DE")} (${daysNote} ab Versand angenommen).${saleHint}`,
        });
        return json({ ok: true, kind: "deadline_updated", order_id: existing.id });
      }
      return json({ ok: true, kind: "duplicate", order_id: existing.id });
    }
  }

  // 5) Neue Bestellung – nur, wenn die Rückgabefrist noch läuft (v13)
  if (expired) {
    diag("skipped_expired");
    return json({ ok: true, kind: "skipped_expired" }); // 200 → Abhol-Skript löscht die Mail
  }
  const product = subject.replace(/^((re|aw|fwd?|wg|wtr):\s*)+/i, "")
    .replace(/bestellbestätigung|versandbestätigung|bestellstatus|bestellung (ist )?(bestätigt|eingegangen)|ihre bestellung|deine bestellung|order confirmation|vielen dank|danke/gi, "")
    .replace(/[-–—:|!,.]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  const productName = product.length >= 3 ? product : `Bestellung bei ${shop.name}`;

  const { data: order, error } = await db.from("orders").insert({
    user_id: u.userId,
    shop: shop.name,
    product_name: productName,
    order_date: isoDay(date),
    return_deadline: deadline,
    amount_eur: parseAmount(text) ?? parseAmount(clean),
    order_number: orderNumber,
    source_email: u.matched,
    status: expired ? "expired" : "active",
  }).select("id").single();
  if (error) return json({ error: error.message }, 500);

  await db.from("notifications").insert({
    user_id: u.userId,
    order_id: order.id,
    type: "info",
    title: `Bestellung bei ${shop.name} automatisch erfasst`,
    body: expired
      ? `Bestellung vom ${date.toLocaleDateString("de-DE")} – Rückgabefrist bereits abgelaufen (${new Date(deadline).toLocaleDateString("de-DE")}). Als „abgelaufen“ gespeichert.`
      : `Rückgabefrist bis ${new Date(deadline).toLocaleDateString("de-DE")} (${daysNote} ab ${isShipping ? "Versand" : "Bestellung"} angenommen). Bitte prüfen.${saleHint}`,
  });
  await db.from("linked_accounts").update({ last_scan: new Date().toISOString() })
    .eq("user_id", u.userId).eq("provider", "forwarding");

  return json({ ok: true, kind: "created", order_id: order.id });
});
