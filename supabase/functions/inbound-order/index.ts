// Returix — Inbound-Order v27 (Strato-Variante)
// Neu in v27: Verkaufsmails (z. B. Vinted, eBay, Kleinanzeigen: „Du hast … verkauft“, „Bitte versende den Artikel“)
//   und Nachrichten von Käufern legen keine Bestellung an – die Nutzerin hat dort verkauft, nicht gekauft.
//   Deichmann in der Shop-Tabelle (30 Tage statt Standard 14).
// Neu in v26: Neue Bestellungen entstehen NUR noch aus Bestellbestätigungen. Werbung/Newsletter
//   („12 % auf Alles“, „Letzter Bestelltag“, „Pre Access“), Rechnungen, Lieferpapiere und Versandmails
//   legen keine Bestellung mehr an. Versandmails aktualisieren nur noch eine schon bekannte Bestellung.
//   Ohne Bestellnummer: gleiche Bestellung (Shop + Name) innerhalb von 3 Tagen wird nicht doppelt angelegt.
//   Das Abhol-Skript (V8) schickt dafür "bulk" (List-Unsubscribe/List-Id/Precedence). Alles regelbasiert, keine KI.
// Neu in v25: Teilerstattung – passt der erstattete Betrag eindeutig zu einer Auswahl der bestellten Artikel,
//   werden genau diese als „zurück“ gespeichert (returns.items), die übrigen gelten als behalten.
// Neu in v24: Retouren- und Erstattungsmails werden erkannt und NIE als neue Bestellung angelegt.
//   Zuordnung zur Bestellung: 1) Bestellnummer, 2) gleicher Shop + gleicher Betrag, 3) einzige offene
//   Bestellung dieses Shops (letzte 120 Tage). Retourenmail → Retoure anlegen, Bestellung „retourniert“;
//   Rücksende-Sendungsnummer → ausgehende Sendung mit Bestellung verknüpft. Erstattungsmail → Retoure
//   „erstattet“ (Betrag aus der Mail). Nicht zuordenbar → nur Hinweis in der App. Alles regelbasiert, keine KI.
// Neu in v23: Lässt sich ein Produktfoto nicht kopieren (Asos blockiert Server), bleibt seine https-URL im
//   Artikel und die App lädt es direkt vom Shop.
// Neu in v22: Die einzelnen Artikel (Name, Größe/Farbe, Menge, Preis, Produktfoto) werden aus dem HTML der
//   Bestellmail gelesen (items.ts) und in orders.items gespeichert. Fotos werden einmal vom Shop geladen und
//   in den privaten Storage-Bucket „order-images“ kopiert (Ordner = Nutzer-ID), damit die App keine Bilder
//   von Shop-Servern nachlädt. Wird eine bekannte Bestellung ohne Artikel erneut weitergeleitet, werden die
//   Artikel nachgetragen. Das Abhol-Skript (V7) schickt dafür zusätzlich "html".
// Neu in v21: Bestelldatum aus weitergeleiteten HTML-Mails (Apple Mail), Produktart nur aus Betreff und Mailanfang,
//   Tücher zählen als Mode.
// Neu in v20: Viel größere Shop-Tabelle (Stand 12/2026) mit Sale-Fristen (H&M-Gruppe) und Produktarten
//   (z. B. Amazon: meist 14 Tage, Mode 30). Steht die Frist ausdrücklich in der Mail („Rückgabe bis …“),
//   gilt diese. Unbekannte Shops: „30 Tage Rückgaberecht“ aus der Mail, sonst 14 Tage.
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
import { extractItems, extractItemsFromText, type Item, summaryName } from "./items.ts";

const ALIAS_DOMAIN = "in.returix.de";

// Rückgabefristen in Tagen (Stand 12/2026, Quellen: Shop-Seiten, refundradar.de 11/2026, retourenheld.de).
// Bitte regelmäßig gegen die Shop-AGB prüfen. Gezählt wird ab Bestell- bzw. Versanddatum; die meisten Shops
// zählen erst ab Erhalt – Returix liegt damit absichtlich ein paar Tage zu früh, nie zu spät.
// Weihnachts-Verlängerungen werden bewusst NICHT eingerechnet (sie machen die Frist nur länger).
//  - saleDays: kürzere Frist für reduzierte Ware (v19)
//  - rules:    Produktarten mit eigener Frist; die kürzeste passende Frist gewinnt (v20)
//  - note:     Zusatz-Hinweis für die Mitteilung
type Rule = { re: RegExp; days: number; label: string };
type Shop = { name: string; returnDays: number; saleDays?: number; rules?: Rule[]; note?: string };

// Amazon: seit 2024/2025/09-2026 für die meisten Kategorien nur noch 14 Tage (gesetzlicher Widerruf).
// 30 Tage gibt es fast nur noch für Mode, Schuhe, Schmuck/Uhren, Sport. Deshalb Standard 14, Mode 30.
const FASHION_RE = /\b(jeans|hose|shirt|t-shirt|bluse|kleid|rock|pullover|pulli|hoodie|sweatshirt|strickjacke|jacke|mantel|weste|blazer|sakko|anzug|socken|unterwäsche|boxershorts|bh|leggings|shorts|bikini|badeanzug|schuh|schuhe|sneaker|stiefel|sandalen|pumps|ballerinas|hausschuhe|mütze|schal|tuch|kopftuch|halstuch|handschuhe|gürtel|armbanduhr|kette|ring|ohrringe|armband|sportbekleidung|trainingsanzug)\b/i;
const ELECTRONICS_RE = /\b(smartphone|handy|iphone|tablet|ipad|laptop|notebook|kopfhörer|earbuds|kamera|konsole|playstation|xbox|nintendo|ladegerät|powerbank|smartwatch|fernseher|monitor|drucker|router|elektronik)\b/i;
const SHOP_MAP: Record<string, Shop> = {
  // Mode
  "zalando": { name: "Zalando", returnDays: 30 }, // seit 07.01.2025 30 statt 100 Tage; Sale gleiche Frist
  "aboutyou": { name: "About You", returnDays: 30 }, // AGB 07/2026: 30 Tage ab Warenerhalt; Sale gleiche Frist
  "about-you": { name: "About You", returnDays: 30 },
  // H&M-Gruppe: Vollpreis 30 Tage, Sale/„Letzte Chance“ nur 14 Tage ab Erhalt (jeweilige Kundenservice-Seite, 12/2026)
  "hm.com": { name: "H&M", returnDays: 30, saleDays: 14 },
  "cos.com": { name: "COS", returnDays: 30, saleDays: 14 },
  "arket.com": { name: "Arket", returnDays: 30, saleDays: 14 },
  "weekday.com": { name: "Weekday", returnDays: 30, saleDays: 14 },
  "stories.com": { name: "& Other Stories", returnDays: 30, saleDays: 14 },
  "asos": { name: "Asos", returnDays: 28 }, // ab Lieferung
  "zara.com": { name: "Zara", returnDays: 30 }, // ab Versanddatum
  "massimodutti": { name: "Massimo Dutti", returnDays: 30 },
  "mango.com": { name: "Mango", returnDays: 30 },
  "c-and-a.com": { name: "C&A", returnDays: 28 }, // ab Versand
  "bonprix": { name: "Bonprix", returnDays: 30 },
  "ernstings-family": { name: "Ernsting's family", returnDays: 28 }, // mit Family Card 100
  "peek-cloppenburg": { name: "Peek & Cloppenburg", returnDays: 62 },
  "deichmann": { name: "Deichmann", returnDays: 30 }, // deichmann.com/de-de/faq-returns (12/2026): 30 Tage ab Erhalt
  "shein": { name: "SHEIN", returnDays: 30, rules: [{ re: /\b(bademode|bikini|badeanzug|unterwäsche|dessous|schmuck|kosmetik|beauty)\b/i, days: 14, label: "diese Produktart" }] }, // einige Kategorien 14
  "temu": { name: "Temu", returnDays: 90, rules: [{ re: ELECTRONICS_RE, days: 45, label: "Elektronik" }] }, // 90 ab Kauf, Elektronik teils 45/60
  // Kaufhäuser / Marktplätze
  "amazon": { name: "Amazon", returnDays: 14, rules: [{ re: FASHION_RE, days: 30, label: "Mode/Schuhe/Schmuck" }, { re: ELECTRONICS_RE, days: 14, label: "Elektronik" }],
    note: "Bei Amazon gelten je nach Produktart 14 oder 30 Tage, die genaue Frist steht in deiner Bestellung." },
  "otto": { name: "Otto", returnDays: 30, note: "Bei Marktplatz-Händlern auf Otto kann die Frist abweichen." },
  "galeria": { name: "Galeria", returnDays: 30 },
  "lidl": { name: "Lidl", returnDays: 30 },
  "tchibo": { name: "Tchibo", returnDays: 30 }, // Lebensmittel (Kaffee) ausgenommen
  "ikea": { name: "IKEA", returnDays: 365 },
  "decathlon": { name: "Decathlon", returnDays: 30 }, // ab Kauf; Marktplatz-Partner abweichend
  "galaxus": { name: "Galaxus", returnDays: 30 },
  "fressnapf": { name: "Fressnapf", returnDays: 30 },
  "lego.com": { name: "LEGO", returnDays: 35 },
  // Elektronik
  "mediamarkt": { name: "MediaMarkt", returnDays: 30 },
  "saturn.de": { name: "Saturn", returnDays: 30 },
  "cyberport": { name: "Cyberport", returnDays: 30 },
  "notebooksbilliger": { name: "notebooksbilliger.de", returnDays: 30 },
  "alternate.de": { name: "Alternate", returnDays: 30 },
  "apple.com": { name: "Apple", returnDays: 14 },
  "thomann": { name: "Thomann", returnDays: 30 },
  // Drogerie / Beauty / Bücher
  "douglas": { name: "Douglas", returnDays: 14 },
  "flaconi": { name: "Flaconi", returnDays: 120, note: "Geöffnete Produkte nur innerhalb von 14 Tagen." },
  "dm.de": { name: "dm", returnDays: 14 },
  "mueller.de": { name: "Müller", returnDays: 14 },
  "shop-apotheke": { name: "Shop Apotheke", returnDays: 14 },
  "thalia": { name: "Thalia", returnDays: 14 },
};

// v20: Steht die Frist ausdrücklich in der Mail? („Rückgabe bis 12.01.2027“, „bis zum 31. Januar 2027 zurückgeben“)
function findStatedDeadline(text: string): Date | null {
  const t = readable(text);
  const re = /(?:rückgabe|rücksendung|retoure|zurückgeben|zurücksenden|zurückschicken|umtausch|rückgabefrist|return)[^\n]{0,60}?(?:bis(?: zum| spätestens)?|spätestens(?: am| bis)?|until|by)\s*:?\s*([^\n]{6,30})/gi;
  const re2 = /(?:bis(?: zum| spätestens)?|spätestens(?: am| bis)?)\s*([^\n]{6,25}?)\s+(?:kostenlos\s+)?(?:zurückgeben|zurücksenden|zurückschicken|retournieren|umtauschen)/gi;
  for (const m of [...t.matchAll(re), ...t.matchAll(re2)]) {
    const d = parseLooseDate(m[1]);
    if (d && d.getTime() > Date.now() - 400 * DAY_MS && d.getTime() < Date.now() + 400 * DAY_MS) return d;
  }
  return null;
}

// v20: Nennt die Mail eine Frist in Tagen? („30 Tage Rückgaberecht“, „innerhalb von 14 Tagen zurücksenden“)
function findStatedDays(text: string): number | null {
  const t = readable(text);
  const m = t.match(/(\d{2,3})\s*(?:-\s*)?tage?\s*(?:kostenlose[sn]?\s*)?(?:rückgabe|rückgaberecht|rückversand|umtausch|retoure)/i) ??
    t.match(/innerhalb\s+(?:von\s+)?(\d{2,3})\s*tagen[^\n]{0,40}(?:zurück|rückgabe|retoure)/i);
  const n = m ? parseInt(m[1], 10) : NaN;
  return n >= 14 && n <= 365 ? n : null;
}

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
  const re = /(?:bestellnummer|bestell-nr\.?|bestellnr\.?|order(?: number| no\.?| id)?|auftragsnummer)[^\w#]{0,10}#?\s*([A-Z0-9][A-Z0-9-]{5,24})/gi;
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
  // v21: HTML wird mit Zeilenumbrüchen lesbar gemacht (Apple Mail/iCloud leitet als HTML ohne Umbrüche weiter)
  const t = readable(text.replace(/\r/g, ""));
  // 1) Ausdrücklich genanntes Bestelldatum
  const o = t.match(/(?:bestelldatum|bestellt am|datum der bestellung|bestellung vom|bestellung aufgegeben am|order date|ordered on|order placed)\s*:?\s*([^\n]{4,50})/i);
  const d1 = plausible(o ? parseLooseDate(o[1]) : null);
  if (d1) return { date: d1, source: "bestelldatum" };
  // 2) Datum im Kopf einer weitergeleiteten Nachricht (Gmail, Apple Mail, Outlook, GMX/Web.de)
  const marker = t.search(/weitergeleitete nachricht|forwarded message|ursprüngliche nachricht|original message|begin forwarded message|anfang der weitergeleiteten|weitergeleitete e-mail/i);
  if (marker >= 0) {
    const head = t.slice(marker, marker + 1200);
    const f = head.match(/(?:^|\n|\s)\*?(?:date|datum|gesendet|sent)\*?\s*:\s*\*?\s*([^\n]{4,80})/i);
    const d2 = plausible(f ? parseLooseDate(f[1]) : null);
    if (d2) return { date: d2, source: "weiterleitung" };
    // Rückfall: erstes plausibles Datum direkt nach dem Weiterleitungs-Hinweis
    for (const line of head.split("\n").slice(0, 15)) {
      const d3 = plausible(parseLooseDate(line));
      if (d3) return { date: d3, source: "weiterleitung" };
    }
  }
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

// ── v23: Retouren und Erstattungen ──
// Nur Betreff und Mailanfang zählen: Bestellbestätigungen erwähnen „Rückgabe“ oft im Kleingedruckten.
const REFUND_RE = /rückerstattung|erstattung|erstattet|rückzahlung|geld (ist )?(auf dem weg )?zurück|refund|gutschrift (zu|für|deiner|ihrer) [^\n]{0,30}(rücksendung|retoure|rückgabe|bestellung)/i;
const RETURN_RE = /rücksendung|retoure|retournier|rückgabe|zurückgesendet|zurückgeschickt|rücksende(etikett|schein|label|nummer)|retourenschein|retourenlabel|\breturn (received|started|label|request|confirmation)|\byour return\b|\bdeine return\b/i;
const RETURN_BODY_RE = /(rücksendung|retoure|rückgabe)\s+(ist\s+)?(bei uns\s+)?(eingegangen|erhalten|angekommen|angemeldet|registriert|bearbeitet)|wir haben (deine|ihre) (rücksendung|retoure|rückgabe)/i;
const REFUND_BODY_RE = /(rückerstattung|erstattung) (wurde |ist )?(veranlasst|ausgelöst|angewiesen)|wir haben (dir|ihnen) [^\n]{0,40}(erstattet|gutgeschrieben)/i;
const LABEL_RE = /rücksende(etikett|schein|label)|retouren(schein|label|etikett)|return label|rücksendung (wurde )?angemeldet|retoure (wurde )?angemeldet/i;
// Bestellbestätigungen und Versandmails (an den Kunden) sind keine Retouren
const NOT_RETURN_RE = /bestellbestätigung|auftragsbestätigung|order confirmation|versandbestätigung|vielen dank für (deine|ihre) bestellung|rückgabefrist|rückgaberecht|kostenlose[nr]? (rückgabe|rücksendung|retoure)|gutschein|newsletter/i;

function returnKind(subject: string, text: string): "refund" | "return" | null {
  const s = subject.replace(/^((re|aw|fwd?|wg|wtr):\s*)+/i, "");
  if (NOT_RETURN_RE.test(s)) return null;
  const start = readable(text).slice(0, 1500);
  if (REFUND_RE.test(s)) return "refund";
  if (RETURN_RE.test(s)) return REFUND_BODY_RE.test(start) ? "refund" : "return";
  if (REFUND_BODY_RE.test(start)) return "refund";
  return RETURN_BODY_RE.test(start) ? "return" : null;
}

// ── v26: Nur echte Bestellbestätigungen legen Bestellungen an ──
// Betreff nennt ausdrücklich eine Bestellung/Bestätigung
const CONFIRM_SUBJECT_RE = new RegExp([
  "bestellbestätigung", "auftragsbestätigung", "kaufbestätigung", "bestellungsbestätigung",
  "bestellung\\s+(ist\\s+|wurde\\s+)?(bestätigt|eingegangen|erhalten|aufgegeben|angenommen|erfolgreich|abgeschlossen)",
  "(deine|ihre|eure)\\s+([\\wäöüß&.-]+\\s+){0,2}(online-?)?bestellung", "bestellung\\s+(bei|von|vom|nr|nummer|#|\\(?\\d)",
  "(danke|vielen dank|herzlichen dank)\\s+für\\s+(deine[nr]?|ihre[nr]?|den|die)\\s+(bestellung|einkauf|kauf|auftrag)",
  "^bestellt\\b", "bestellstatus", "informationen zu (deiner|ihrer) bestellung", "wir haben (deine|ihre) bestellung",
  "order confirm", "confirmation of your order", "your order", "thank(s| you) for your (order|purchase)", "order (received|placed|#|no\\.?\\s*\\d)",
  "kaufbeleg", "dein kauf bei", "ihr kauf bei",
].join("|"), "i");
// Werbung/Newsletter im Betreff: Rabatte, Aktionen, Aufforderungen („letzter Bestelltag“, „jetzt bestellen“)
const PROMO_SUBJECT_RE = /\d\s?%|%\s?(auf|rabatt|off)|rabatt|gutschein|coupon|\bsale\b|angebot|\bdeals?\b|letzte chance|bestellschluss|bestelltag|jetzt (bestellen|shoppen|sichern|entdecken|zugreifen)|newsletter|pre[- ]?access|early access|exklusiv|black (friday|week)|cyber (monday|week)|geschenk(e|ideen|tipps)|nur (noch )?(heute|bis)|gratis|kostenlos|versandkostenfrei|neuheiten|entdecke|inspiration|\bbis zu\b|\bspar|vorteil|free shipping|limited|countdown|endet (heute|bald)|wunschliste|warenkorb|vergessen\?|zurück auf lager|wieder da|empfehlung/i;
// Keine Bestellbestätigung, auch wenn „Bestellung“ vorkommt: Rechnung, Lieferpapiere, Storno, Bewertung, Mahnung
const NOT_CONFIRM_SUBJECT_RE = /rechnung|lieferpapiere|lieferschein|storn|bewert|feedback|umfrage|zufrieden|erinnerung|mahnung|zahlungs(erinnerung|aufforderung)|abholbereit/i;
// Mailanfang einer Bestellbestätigung (Rückfall, wenn der Betreff nichtssagend ist)
const CONFIRM_BODY_RE = /(vielen dank|danke)\s+für\s+(deine|ihre)\s+bestellung|bestellbestätigung|auftragsbestätigung|wir haben (deine|ihre) bestellung (erhalten|aufgenommen)|(deine|ihre) bestellung (ist )?(bei uns )?eingegangen|thank you for your order|order confirmation/i;
// Emojis im Betreff sind fast immer Werbung
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

// v27: Mails an Verkäufer auf Marktplätzen (Vinted, eBay, Kleinanzeigen, Etsy …). Nicht „Verkauft von …“ –
// das steht auch in normalen Bestellbestätigungen (Amazon).
const SELLER_RE = /\bdu hast [^\n]{0,60}verkauft|\bsie haben [^\n]{0,60}verkauft|(dein|ihr) artikel [^\n]{0,40}(wurde |ist )?verkauft|\bwurde verkauft\b|\bist verkauft\b|neuer verkauf|glückwunsch[^\n]{0,40}verkauf|(bitte )?versende (den|deinen|ihren) artikel|(bitte )?(verschicke|sende) (den|deinen) artikel|versandetikett für deinen verkauf|der käufer hat|die käuferin hat|(dein|ihr) käufer\b(?!schutz)|nachricht von (deinem|ihrem) käufer|\byou sold\b|your item (has )?sold|ship (your|the) item|verkaufserlös|auszahlung (deines|ihres) (verkaufs|guthabens)/i;
const isSellerMail = (subject: string, text: string) => SELLER_RE.test(subject + "\n" + readable(text).slice(0, 1500));

// Ergebnis: "confirm" = neue Bestellung erlaubt, sonst Grund für das Überspringen
function confirmationVerdict(subject: string, text: string, orderNumber: string | null, bulk: boolean): "confirm" | "promo" | "not_confirmation" | "other_mail" {
  const s = subject.replace(/^((re|aw|fwd?|wg|wtr|fw):\s*)+/i, "").trim();
  const strong = CONFIRM_SUBJECT_RE.test(s);
  if (NOT_CONFIRM_SUBJECT_RE.test(s)) return "other_mail";
  // Werbung: nur wenn der Betreff nicht zugleich eindeutig eine Bestellung mit Nummer bestätigt
  if ((PROMO_SUBJECT_RE.test(s) || EMOJI_RE.test(s)) && !(strong && orderNumber)) return "promo";
  if (strong) return bulk && !orderNumber && !/^bestellt\b/i.test(s) ? "promo" : "confirm";
  // Nichtssagender Betreff: Mailanfang muss die Bestellung bestätigen UND eine Bestellnummer nennen
  if (!bulk && orderNumber && CONFIRM_BODY_RE.test(readable(text).slice(0, 2000))) return "confirm";
  return "not_confirmation";
}

// Erstattungsbetrag: zuerst bei „Erstattung/Gutschrift/erstattet“, sonst wie bei Bestellungen
function parseRefundAmount(text: string): number | null {
  const m = text.match(/(?:erstattungsbetrag|erstattung|erstattet|rückerstattung|gutschrift|gutgeschrieben|rückzahlung|refund(?:ed)?(?: amount)?)[^\d\n.!?]{0,40}(\d{1,5}[.,]\d{2})/i) ??
    text.match(/(\d{1,5}[.,]\d{2})\s*(?:€|EUR)[^\n]{0,40}(?:erstattet|gutgeschrieben|zurück)/i);
  return m ? parseFloat(m[1].replace(",", ".")) : parseAmount(text);
}

// Sendungsnummer und Carrier aus Rücksendemails (Links oder „Sendungsnummer: …“)
const TRACK_LINKS: [string, RegExp][] = [
  ["dhl", /dhl\.(?:de|com)\/[^\s"'<>]*?(?:piececode|idc|tracking-id|trackingnumber|AWB)=([A-Z0-9]{8,35})/i],
  ["dpd", /dpd\.(?:de|com)\/[^\s"'<>]*?(?:parcel\/|query=|parcelNumber=)([0-9]{14})/i],
  ["hermes", /myhermes\.de\/[^\s"'<>]*?[#/=]([0-9]{14,16}|H[0-9A-Z]{15,19})/i],
  ["gls", /gls-(?:group\.eu|pakete\.de)\/[^\s"'<>]*?(?:match|txtRefNo|parcelNo)=([0-9A-Z]{8,20})/i],
  ["ups", /ups\.com\/[^\s"'<>]*?(?:tracknum|trackNums|InquiryNumber1)=(1Z[0-9A-Z]{16})/i],
];
const CARRIER_WORDS: [string, RegExp][] = [
  ["dhl", /\bdhl\b|deutsche post/i], ["dpd", /\bdpd\b/i], ["hermes", /\bhermes\b/i],
  ["gls", /\bgls\b/i], ["ups", /\bups\b/i], ["fedex", /\bfedex\b/i],
];
function parseTracking(raw: string): { carrier: string; number: string | null } {
  const text = raw.replace(/&amp;/g, "&");
  for (const [carrier, re] of TRACK_LINKS) {
    const m = text.match(re);
    if (m) return { carrier, number: m[1].toUpperCase() };
  }
  const ups = text.match(/\b(1Z[0-9A-Z]{16})\b/);
  if (ups) return { carrier: "ups", number: ups[1] };
  const t = readable(text);
  const word = CARRIER_WORDS.find(([, re]) => re.test(t));
  const labelled = t.match(/(?:sendungsnummer|sendungs-?nr\.?|tracking-?(?:nummer|number|id|code)|paketnummer|paket-?nr\.?|sendungs-?id|trackingnr\.?)[^A-Z0-9\n]{0,12}([A-Z0-9]{8,35})/i);
  const number = labelled && /\d{6}/.test(labelled[1]) ? labelled[1].toUpperCase() : null;
  const byFormat = number && /^(JJD|JVGL|00340)/.test(number) ? "dhl" : null;
  return { carrier: byFormat ?? (word ? word[0] : "sonstige"), number };
}

type OrderRow = { id: string; shop: string; product_name: string; amount_eur: number | null; status: string; order_number: string | null; items: Item[] | null };

// v25: Welche Artikel ergeben genau den erstatteten Betrag? Nur bei eindeutiger Lösung (sonst null).
function itemsForRefund(items: Item[] | null, refund: number): number[] | null {
  if (!Array.isArray(items) || items.length < 2 || items.length > 12 || items.some((i) => i.price == null)) return null;
  const cents = items.map((i) => Math.round(Number(i.price) * 100));
  const target = Math.round(refund * 100);
  let found: number[] | null = null;
  for (let mask = 1; mask < (1 << items.length) - 1; mask++) {
    let sum = 0;
    for (let k = 0; k < items.length; k++) if (mask & (1 << k)) sum += cents[k];
    if (Math.abs(sum - target) <= 1) {
      if (found) return null; // mehrdeutig
      found = items.map((_, k) => k).filter((k) => mask & (1 << k));
    }
  }
  return found;
}

// Passende Bestellung finden: Bestellnummer → Shop + Betrag → einzige offene Bestellung des Shops
// deno-lint-ignore no-explicit-any
async function findOrderForReturn(db: any, userId: string, orderNumber: string | null, shopName: string, amount: number | null):
  Promise<{ order: OrderRow; via: string } | null> {
  const cols = "id,shop,product_name,amount_eur,status,order_number,items";
  if (orderNumber) {
    const { data } = await db.from("orders").select(cols).eq("user_id", userId).eq("order_number", orderNumber).limit(1);
    if (data?.length) return { order: data[0], via: "order_number" };
  }
  if (shopName === "Unbekannter Shop") return null;
  const since = isoDay(new Date(Date.now() - 120 * DAY_MS));
  const { data: cands } = await db.from("orders").select(cols).eq("user_id", userId).eq("shop", shopName)
    .in("status", ["active", "returned", "expired"]).gte("order_date", since).order("order_date", { ascending: false }).limit(20);
  const list: OrderRow[] = cands ?? [];
  if (amount != null) {
    const same = list.filter((o) => o.amount_eur != null && Math.abs(Number(o.amount_eur) - amount) < 0.01);
    if (same.length === 1) return { order: same[0], via: "shop_amount" };
    if (same.length > 1) return null; // mehrdeutig → lieber nicht raten
  }
  const open = list.filter((o) => o.status === "active" || o.status === "returned");
  if (open.length === 1) return { order: open[0], via: "only_open_order" };
  return null;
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

// v22: Produktfotos einmal vom Shop laden und privat speichern (Bucket order-images, Ordner = Nutzer-ID).
// Nur https, keine IP-Adressen/lokalen Hosts, nur Bilder bis 2 MB, höchstens 8 Fotos je Bestellung.
// Mit Kopie wird die Original-URL verworfen. Klappt die Kopie nicht (z. B. Asos blockiert Server-Abrufe),
// bleibt die https-URL stehen und die App lädt das Foto direkt vom Shop (v23).
const IMG_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif" };
// deno-lint-ignore no-explicit-any
async function storeImages(db: any, userId: string, orderId: string, items: Item[]): Promise<Item[]> {
  const out: Item[] = [];
  let n = 0;
  for (const [i, it] of items.entries()) {
    const { image_url, ...rest } = it;
    const item: Item = { ...rest };
    if (image_url && n < 8) {
      try {
        const u = new URL(image_url);
        const host = u.hostname.toLowerCase();
        const blocked = u.protocol !== "https:" || /^[\d.]+$/.test(host) || host.includes(":") || host === "localhost" ||
          host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".");
        if (!blocked) {
          const res = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(6000), headers: { "Accept": "image/*" } });
          const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
          const len = Number(res.headers.get("content-length") ?? 0);
          if (res.ok && IMG_TYPES[type] && len <= 2_000_000) {
            const buf = new Uint8Array(await res.arrayBuffer());
            if (buf.byteLength > 1500 && buf.byteLength <= 2_000_000) {
              const path = `${userId}/${orderId}/${i}.${IMG_TYPES[type]}`;
              const { error } = await db.storage.from("order-images").upload(path, buf, { contentType: type, upsert: true });
              if (!error) { item.image_path = path; n++; }
            }
          } else await res.body?.cancel();
        }
      } catch { /* Foto nicht ladbar → Artikel ohne Foto */ }
    }
    if (!item.image_path && image_url && /^https:\/\//i.test(image_url)) item.image_url = image_url;
    out.push(item);
  }
  diag("images", { tried: items.filter((x) => x.image_url).length, stored: n });
  return out;
}

// Diagnose ohne personenbezogene Daten: nur Ereignis, Gründe, Zähler, Domains
const domainOf = (addr: string) => (addr.split("@")[1] ?? "").toLowerCase();
const diag = (event: string, data: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ fn: "inbound-order", v: 27, event, ...data }));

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
  let html = "";
  let bulk = false;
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
    html = String(b.html ?? "").slice(0, 400000);
    bulk = b.bulk === true;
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
    const readableText = text.replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 1500);
    const { error } = await db.from("notifications").insert({
      user_id: u.userId,
      type: "info",
      title: code ? `Bestätigungscode: ${code}` : `Bestätigungsmail: ${subject.slice(0, 80)}`,
      body: readableText,
    });
    if (error) return json({ error: error.message }, 500);
    diag("verification_mail", { has_code: !!code, from_domain: domainOf(from) });
    return json({ ok: true, kind: "verification" });
  }

  // v27: Verkaufsmails (Nutzerin ist Verkäuferin) – nie als Bestellung, Retoure oder Versand behandeln
  if (isSellerMail(subject, text)) {
    diag("seller_mail", { from_domain: domainOf(from) });
    return json({ ok: true, kind: "skipped_sale" });
  }

  // 3a) v23: Retouren- und Erstattungsmails – nie als neue Bestellung anlegen
  const rk = returnKind(subject, text);
  if (rk) {
    const clean0 = readable(text);
    const htmlText0 = html ? readable(html) : "";
    const all = subject + "\n" + clean0 + (htmlText0 ? "\n" + htmlText0 : "");
    const rShop0 = detectShop(origFrom + " " + subject + " " + text.slice(0, 1500));
    const rShopName = rShop0.name === "Unbekannter Shop" ? (shopFromSender(origFrom, text) ?? rShop0.name) : rShop0.name;
    const rNumber = parseOrderNumber(subject + " " + text) ?? parseOrderNumber(all);
    const rAmount = rk === "refund" ? parseRefundAmount(all) : (parseAmount(clean0) ?? (htmlText0 ? parseAmount(htmlText0) : null));
    const hit = await findOrderForReturn(db, u.userId, rNumber, rShopName, rAmount);
    diag("return_mail", { kind: rk, matched: hit?.via ?? null, has_number: !!rNumber, has_amount: rAmount != null });
    const now = new Date().toISOString();
    if (!hit) {
      await db.from("notifications").insert({
        user_id: u.userId, type: "info",
        title: rk === "refund" ? `Erstattung bei ${rShopName} erkannt` : `Retoure bei ${rShopName} erkannt`,
        body: (rk === "refund" && rAmount != null ? `Betrag: ${rAmount.toFixed(2).replace(".", ",")} €. ` : "") +
          "Returix konnte sie keiner Bestellung sicher zuordnen. Markiere die Bestellung bitte selbst über „Retoure“ bzw. „Geld erhalten“.",
      });
      return json({ ok: true, kind: rk === "refund" ? "refund_unmatched" : "return_unmatched" });
    }
    const o = hit.order;
    const { data: rets } = await db.from("returns").select("id,status,refund_eur,items").eq("order_id", o.id).order("created_at", { ascending: false }).limit(1);
    const ret = rets && rets[0];
    if (rk === "return") {
      if (!ret) {
        const { error } = await db.from("returns").insert({
          user_id: u.userId, order_id: o.id, reason: "Automatisch aus Retouren-Mail erkannt",
          status: LABEL_RE.test(subject + " " + clean0.slice(0, 800)) ? "pending" : "sent",
          refund_eur: o.amount_eur, returned_at: isoDay(new Date()),
        });
        if (error) return json({ error: error.message }, 500);
      }
      if (o.status !== "returned") await db.from("orders").update({ status: "returned", updated_at: now }).eq("id", o.id);
      // Rücksende-Sendungsnummer als ausgehende Sendung merken (gleiche Nummer = gleiche Sendung)
      const t = parseTracking(subject + "\n" + text + "\n" + html);
      let tracked = false;
      if (t.number) {
        const { data: sh } = await db.from("shipments").select("id").eq("user_id", u.userId).eq("tracking_number", t.number).limit(1);
        if (sh?.length) { await db.from("shipments").update({ order_id: o.id, updated_at: now }).eq("id", sh[0].id); tracked = true; }
        else {
          const { error } = await db.from("shipments").insert({
            user_id: u.userId, order_id: o.id, label: `Retoure ${o.shop}: ${o.product_name}`.slice(0, 120),
            carrier: t.carrier, tracking_number: t.number, direction: "outbound", status: "unterwegs",
          });
          tracked = !error;
          if (error) diag("return_shipment_error", { msg: error.message });
        }
      }
      if (!ret) await db.from("notifications").insert({
        user_id: u.userId, order_id: o.id, type: "info",
        title: `Retoure bei ${o.shop} erkannt`,
        body: `„${o.product_name}“ ist jetzt als retourniert markiert. Returix verfolgt die Erstattung${o.amount_eur != null ? ` über ${Number(o.amount_eur).toFixed(2).replace(".", ",")} €` : ""}.` +
          (tracked ? ` Sendungsnummer ${t.number} gespeichert.` : ""),
      });
      return json({ ok: true, kind: ret ? "return_known" : "return_recorded", order_id: o.id, matched: hit.via, tracked });
    }
    // Erstattung
    const refund = rAmount ?? (ret?.refund_eur != null ? Number(ret.refund_eur) : o.amount_eur);
    if (ret?.status === "refunded") return json({ ok: true, kind: "refund_known", order_id: o.id });
    const partial = refund != null && o.amount_eur != null && refund + 0.01 < Number(o.amount_eur);
    // v25: Teilerstattung → zurückgeschickte Artikel aus dem Betrag ableiten (nur wenn noch nicht von Hand gewählt)
    const partItems = partial && !(Array.isArray(ret?.items) && ret.items.length) ? itemsForRefund(o.items, refund!) : null;
    if (partItems) diag("refund_items", { picked: partItems.length, of: o.items?.length ?? 0 });
    if (ret) {
      const { error } = await db.from("returns").update({ status: "refunded", refund_eur: refund, updated_at: now, ...(partItems ? { items: partItems } : {}) }).eq("id", ret.id);
      if (error) return json({ error: error.message }, 500);
    } else {
      const { error } = await db.from("returns").insert({
        user_id: u.userId, order_id: o.id, reason: "Automatisch aus Erstattungs-Mail erkannt",
        status: "refunded", refund_eur: refund, returned_at: isoDay(new Date()), ...(partItems ? { items: partItems } : {}),
      });
      if (error) return json({ error: error.message }, 500);
    }
    if (o.status !== "returned") await db.from("orders").update({ status: "returned", updated_at: now }).eq("id", o.id);
    const keptNames = partItems && o.items ? o.items.filter((_, k) => !partItems.includes(k)).map((i) => i.name).slice(0, 3).join(", ") : "";
    await db.from("notifications").insert({
      user_id: u.userId, order_id: o.id, type: "info",
      title: `Erstattung von ${o.shop} erhalten`,
      body: `${refund != null ? `${Number(refund).toFixed(2).replace(".", ",")} € für` : "Erstattung für"} „${o.product_name}“ erkannt und als erstattet markiert.` +
        (keptNames ? ` Teilerstattung: Behalten hast du demnach ${keptNames}.`
          : partial ? ` Das ist weniger als der Bestellwert (${Number(o.amount_eur).toFixed(2).replace(".", ",")} €), vielleicht eine Teilerstattung.` : ""),
    });
    return json({ ok: true, kind: "refund_recorded", order_id: o.id, matched: hit.via });
  }

  // 3) Art der Mail
  const isShipping = SHIP_RE.test(subject);
  const isOrder = ORDER_RE.test(subject + " " + text.slice(0, 500));
  if (!isShipping && !isOrder) {
    diag("not_an_order", { bulk });
    return json({ skipped: "keine Bestell- oder Versandmail" });
  }

  const known = detectShop(origFrom + " " + subject + " " + text.slice(0, 1500));
  const guessed = known.name === "Unbekannter Shop" ? shopFromSender(origFrom, text) : null;
  const shop: Shop = guessed ? { name: guessed, returnDays: 14 } : known;
  if (guessed) diag("shop_guessed");
  // v19/v20: Frist bestimmen – 1) ausdrücklich in der Mail, 2) Produktart, 3) Sale, 4) Shop-Standard.
  // Bei mehreren passenden Regeln gewinnt die kürzere (lieber zu früh erinnern als zu spät).
  const sale = !!shop.saleDays && isSaleOrder(subject, text);
  // v21: Produktart nur aus Betreff und Mailanfang lesen – Fußzeilen (z. B. Amazon-Werbung für Handys) verfälschen sonst
  const hay = subject + "\n" + readable(text).slice(0, 2500);
  const matched = (shop.rules ?? []).filter((r) => r.re.test(hay));
  let days = shop.returnDays;
  let reason = "";
  if (matched.length) {
    const r = matched.reduce((a, b) => (b.days < a.days ? b : a));
    days = r.days; reason = ` für ${r.label}`;
  }
  if (sale && shop.saleDays! < days) { days = shop.saleDays!; reason = " für Sale-Artikel"; }
  const statedDays = guessed || known.name === "Unbekannter Shop" ? findStatedDays(text) : null;
  if (statedDays) { days = statedDays; reason = " laut Mail"; }
  let daysNote = `${days} Tage${reason}`;
  let saleHint = (!sale && shop.saleDays ? ` Achtung: Für Sale-Artikel gelten bei ${shop.name} nur ${shop.saleDays} Tage.` : "") +
    (shop.note ? ` ${shop.note}` : "");
  const { date, source: dateSource } = findOrderDate(text, rawDate);
  let deadline = isoDay(new Date(date.getTime() + days * DAY_MS));
  const stated = findStatedDeadline(text);
  // Bei Sale nie über die Sale-Frist hinaus (Aktions-Verlängerungen gelten oft nicht für reduzierte Ware)
  if (stated && stated.getTime() >= date.getTime() && !(sale && isoDay(stated) > deadline)) {
    deadline = isoDay(stated);
    daysNote = "laut Mail";
    saleHint = "";
  }
  const expired = deadline < isoDay(new Date());
  diag("date", { source: dateSource, expired, sale });
  const clean = readable(text);
  const htmlText = html ? readable(html) : "";
  const orderNumber = parseOrderNumber(subject + " " + text) ?? parseOrderNumber(subject + "\n" + clean) ??
    (htmlText ? parseOrderNumber(subject + "\n" + htmlText) : null);
  // v22: bestellte Artikel (mit Foto-URL) aus dem HTML, sonst einfache Textzeilen
  let items: Item[] = extractItems(html || (/<img\b/i.test(text) ? text : ""), shop.name);
  if (!items.length) items = extractItemsFromText(clean);
  diag("items", { count: items.length, with_image: items.filter((i) => i.image_url).length });

  // 4) Schon bekannt? Dann nicht doppelt anlegen; Versandmail verlängert nur die Frist.
  if (orderNumber) {
    const { data: found } = await db.from("orders").select("id,return_deadline,order_date,items")
      .eq("user_id", u.userId).eq("order_number", orderNumber).limit(1);
    const existing = found && found[0];
    if (existing) {
      // v22: Artikel nachtragen, wenn die Bestellung noch keine hat (z. B. vor v22 angelegt)
      if (items.length && !(Array.isArray(existing.items) && existing.items.length)) {
        const stored = await storeImages(db, u.userId, existing.id, items);
        const upd: Record<string, unknown> = { items: stored, product_name: summaryName(stored), updated_at: new Date().toISOString() };
        await db.from("orders").update(upd).eq("id", existing.id);
        diag("items_added");
      }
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
      if (isShipping && wasSale && !sale && !stated) {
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
          body: `Rückgabefrist angepasst auf ${new Date(deadline).toLocaleDateString("de-DE")} (${daysNote === "laut Mail" ? "laut Mail" : `${daysNote} ab Versand angenommen`}).${saleHint}`,
        });
        return json({ ok: true, kind: "deadline_updated", order_id: existing.id });
      }
      return json({ ok: true, kind: "duplicate", order_id: existing.id });
    }
  }

  // 5) v26: Neue Bestellung nur aus einer echten Bestellbestätigung – keine Werbung, Rechnung oder Versandmail
  const verdict = isShipping ? "shipping_unmatched" : confirmationVerdict(subject, text, orderNumber, bulk);
  if (verdict !== "confirm") {
    diag("not_created", { reason: verdict, bulk, has_number: !!orderNumber, from_domain: domainOf(from) });
    return json({ ok: true, kind: "skipped_" + verdict }); // 200 → Abhol-Skript legt die Mail als verarbeitet ab
  }
  // Neue Bestellung – nur, wenn die Rückgabefrist noch läuft (v13)
  if (expired) {
    diag("skipped_expired");
    return json({ ok: true, kind: "skipped_expired" }); // 200 → Abhol-Skript löscht die Mail
  }
  const product = subject.replace(/^((re|aw|fwd?|wg|wtr):\s*)+/i, "")
    .replace(/bestellbestätigung|versandbestätigung|bestellstatus|bestellung (ist )?(bestätigt|eingegangen)|ihre bestellung|deine bestellung|order confirmation|vielen dank|danke/gi, "")
    .replace(/[-–—:|!,.]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  const productName = summaryName(items) ?? (product.length >= 3 ? product : `Bestellung bei ${shop.name}`);
  const itemSum = items.length && items.every((i) => i.price !== undefined)
    ? Math.round(items.reduce((s, i) => s + i.price!, 0) * 100) / 100 : null;

  // v26: Ohne Bestellnummer – gleiche Bestellung (Shop + Name) in den letzten 3 Tagen nicht doppelt anlegen
  if (!orderNumber) {
    const { data: dup } = await db.from("orders").select("id").eq("user_id", u.userId).eq("shop", shop.name)
      .eq("product_name", productName).gte("order_date", isoDay(new Date(date.getTime() - 3 * DAY_MS))).limit(1);
    if (dup?.length) {
      diag("duplicate_without_number");
      return json({ ok: true, kind: "duplicate", order_id: dup[0].id });
    }
  }

  const { data: order, error } = await db.from("orders").insert({
    user_id: u.userId,
    shop: shop.name,
    product_name: productName,
    order_date: isoDay(date),
    return_deadline: deadline,
    amount_eur: parseAmount(text) ?? parseAmount(clean) ?? (htmlText ? parseAmount(htmlText) : null) ?? itemSum,
    order_number: orderNumber,
    source_email: u.matched,
    status: expired ? "expired" : "active",
  }).select("id").single();
  if (error) return json({ error: error.message }, 500);
  // v22: Fotos kopieren und Artikel speichern (Fehler hier verhindern die Bestellung nicht)
  if (items.length) {
    const stored = await storeImages(db, u.userId, order.id, items);
    const { error: e2 } = await db.from("orders").update({ items: stored }).eq("id", order.id);
    if (e2) diag("items_save_failed");
  }

  await db.from("notifications").insert({
    user_id: u.userId,
    order_id: order.id,
    type: "info",
    title: `Bestellung bei ${shop.name} automatisch erfasst`,
    body: expired
      ? `Bestellung vom ${date.toLocaleDateString("de-DE")} – Rückgabefrist bereits abgelaufen (${new Date(deadline).toLocaleDateString("de-DE")}). Als „abgelaufen“ gespeichert.`
      : `Rückgabefrist bis ${new Date(deadline).toLocaleDateString("de-DE")} (${daysNote === "laut Mail" ? "laut Mail" : `${daysNote} ab ${isShipping ? "Versand" : "Bestellung"} angenommen`}). Bitte prüfen.${saleHint}`,
  });
  await db.from("linked_accounts").update({ last_scan: new Date().toISOString() })
    .eq("user_id", u.userId).eq("provider", "forwarding");

  return json({ ok: true, kind: "created", order_id: order.id });
});
