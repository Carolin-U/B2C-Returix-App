// Returix — Artikel aus Bestellmails lesen (v22)
// Liest aus dem HTML einer Bestellbestätigung die einzelnen Artikel: Name, Variante (Größe/Farbe),
// Menge, Preis und das Produktfoto. Reine Funktionen ohne Netzwerkzugriff, damit sie sich testen lassen.
// Ohne HTML gibt es einen einfachen Rückfall für Textzeilen wie „1 x Pullover 29,99 €“.

export type Item = {
  name: string;
  variant?: string;   // z. B. „Größe M · Farbe Schwarz“
  qty?: number;
  price?: number;     // Preis in EUR (Zeilenpreis, wie in der Mail angegeben)
  image_url?: string; // Original-URL des Fotos (wird von index.ts kopiert und danach nicht gespeichert)
  image_path?: string; // Pfad im Storage-Bucket order-images
};

const MAX_ITEMS = 12;

// Bilder, die sicher keine Produktfotos sind
const NOT_PRODUCT = /logo|icon|social|facebook|instagram|pinterest|tiktok|youtube|twitter|linkedin|whatsapp|app-?store|google-?play|play-?badge|badge|banner|header|footer|spacer|pixel|track|beacon|open\?|\/o\/|blank|transparent|divider|arrow|button|btn|rating|stars?\b|trustpilot|klarna|paypal|visa|mastercard|amex|sofort|giropay|dhl|hermes|dpd|gls|ups\b|fedex|newsletter|signature|qr/i;

// Abschnitte mit Empfehlungen (keine bestellten Artikel) – ab hier wird nicht weitergelesen
const RECO = /(könnte|koennte) (dir|ihnen|euch) (auch )?gefallen|das (gefällt|gefaellt) (dir|ihnen)|empfehlungen für|unsere empfehlung|you (may|might) also like|recommended for you|neu eingetroffen|entdecke (mehr|jetzt|unsere)|jetzt entdecken|inspiration für/i;
// Summenblock: Artikel stehen in Bestellmails fast immer davor
const TOTALS = /zwischensumme|gesamtsumme|gesamtbetrag|summe artikel|warenwert|subtotal|order total|bestellwert/i;

const PRICE_RE = /(?:€|eur)\s*(\d{1,5}(?:\.\d{3})*,\d{2}|\d{1,5}\.\d{2})|(\d{1,5}(?:\.\d{3})*,\d{2}|\d{1,5}\.\d{2})\s*(?:€|eur\b)/i;
const QTY_RE = /(?:menge|anzahl|stück|stk\.?|qty|quantity|anz\.?)\s*:?\s*(\d{1,3})\b|\b(\d{1,2})\s*[x×]\s/i;
const VARIANT_RE = /^(größe|groesse|gr\.|size|farbe|color|colour|variante|ausführung|länge|weite|inch|schuhgröße)\b/i;
const LABEL_ONLY = /^(menge|anzahl|preis|einzelpreis|gesamtpreis|stückpreis|artikel|art\.?-?nr\.?|artikelnummer|bestellnummer|lieferung|versand|summe|gesamt|mwst|inkl\.?.*|zzgl\.?.*|qty|price|total|item|größe|farbe|size|color)\s*:?\s*$/i;
const NOISE_LINE = /^(art\.?-?nr|artikelnummer|artikel-nr|sku|ean|item no|lieferzeit|lieferbar|auf lager|versandkostenfrei|reduziert|sale|statt|uvp|-\s?\d+\s?%)/i;

const decode = (s: string) => s.replace(/&nbsp;|&#160;/gi, " ").replace(/&euro;|&#8364;/gi, "€").replace(/&amp;/gi, "&")
  .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&auml;/g, "ä").replace(/&ouml;/g, "ö").replace(/&uuml;/g, "ü")
  .replace(/&Auml;/g, "Ä").replace(/&Ouml;/g, "Ö").replace(/&Uuml;/g, "Ü").replace(/&szlig;/g, "ß").replace(/&times;/g, "×")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&[a-z]+;/gi, " ")
  .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, "");

export function parsePrice(s: string): number | undefined {
  const m = s.match(PRICE_RE);
  if (!m) return undefined;
  const raw = m[1] ?? m[2];
  const n = raw.includes(",") ? parseFloat(raw.replace(/\./g, "").replace(",", ".")) : parseFloat(raw);
  return isFinite(n) && n > 0 && n < 100000 ? n : undefined;
}

// Attribut aus einem Tag lesen
const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? decode(m[2] ?? m[3] ?? m[4] ?? "").trim() : "";
};

// Größe aus width/height-Attribut oder style
function dim(tag: string, name: "width" | "height"): number | null {
  const a = attr(tag, name);
  if (a && /^\d+/.test(a)) return parseInt(a, 10);
  const st = attr(tag, "style").match(new RegExp(`(?:^|;|\\s)${name}\\s*:\\s*(\\d+)px`, "i"));
  return st ? parseInt(st[1], 10) : null;
}

type Tok = { img: string; alt: string } | { text: string };

// HTML in eine Folge aus Bildern und Textzeilen zerlegen (Reihenfolge wie in der Mail)
function tokenize(html: string): Tok[] {
  // Durchgestrichene Preise (alter Preis bei Sale) weglassen, damit der bezahlte Preis zählt
  const h = html.replace(/<(style|script|head|title)[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(s|del|strike)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(span|div|td|p|font)\b[^>]*line-through[^>]*>[^<]*<\/\1>/gi, " ");
  const out: Tok[] = [];
  const re = /<img\b[^>]*>|<br\s*\/?>|<\/(?:p|div|tr|td|th|li|h\d|table|span|a|strong|b)>|<[^>]+>|[^<]+/gi;
  let buf = "";
  const flush = () => {
    for (const line of decode(buf).split("\n")) {
      const t = line.replace(/\s+/g, " ").trim();
      if (t) out.push({ text: t });
    }
    buf = "";
  };
  for (const m of h.matchAll(re)) {
    const s = m[0];
    if (/^<img\b/i.test(s)) {
      flush();
      const src = attr(s, "src");
      const w = dim(s, "width"), hgt = dim(s, "height");
      const small = (w !== null && w < 50) || (hgt !== null && hgt < 50);
      const alt = attr(s, "alt");
      if (/^https:\/\//i.test(src) && !small && !/\.gif(\?|$)/i.test(src) && !NOT_PRODUCT.test(src) && !NOT_PRODUCT.test(alt)) {
        out.push({ img: src, alt });
      } else out.push({ text: "" }); // Trenner, damit Text von Logos nicht an Produkte rutscht
    } else if (/^<br|^<\/(p|div|tr|td|th|li|h\d|table)>/i.test(s)) buf += "\n";
    else if (/^<\/(span|a|strong|b)>/i.test(s)) buf += " ";
    else if (s.startsWith("<")) buf += " ";
    else buf += s;
  }
  flush();
  return out;
}

const goodName = (t: string) =>
  t.length >= 3 && t.length <= 120 && /[a-zäöüß]{3}/i.test(t) && !/^[\d\s.,€eur*-]+$/i.test(t) &&
  !LABEL_ONLY.test(t) && !NOISE_LINE.test(t) && !VARIANT_RE.test(t) && !/^(\d|€)/.test(t) && !TOTALS.test(t) &&
  !/bestellnummer|bestelldatum|lieferadresse|rechnungsadresse|zahlungsart|versandart|hallo|vielen dank|kundennummer/i.test(t);

// Aus HTML die bestellten Artikel lesen. shopName hilft, Logos mit dem Shopnamen als alt-Text auszusortieren.
export function extractItems(html: string, shopName = ""): Item[] {
  if (!html || !/<img\b/i.test(html)) return [];
  let toks = tokenize(html);
  // Bis zu den Empfehlungen lesen
  const reco = toks.findIndex((t) => "text" in t && RECO.test(t.text));
  if (reco > 0) toks = toks.slice(0, reco);
  // Liegen Produktbilder vor der Summe, nur bis zur Summe lesen
  const tot = toks.findIndex((t) => "text" in t && TOTALS.test(t.text));
  if (tot > 0 && toks.slice(0, tot).some((t) => "img" in t)) toks = toks.slice(0, tot);

  const shop = shopName.toLowerCase();
  const items: Item[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < toks.length && items.length < MAX_ITEMS; i++) {
    const t = toks[i];
    if (!("img" in t)) continue;
    if (shop && t.alt.toLowerCase() === shop) continue;
    // Text bis zum nächsten Bild (höchstens 14 Zeilen) gehört zu diesem Artikel
    const lines: string[] = [];
    for (let j = i + 1; j < toks.length && lines.length < 14; j++) {
      const n = toks[j];
      if ("img" in n) break;
      if (n.text) lines.push(n.text);
    }
    const ni = lines.findIndex(goodName);
    let name = ni >= 0 ? lines[ni] : (goodName(t.alt) ? t.alt : "");
    // Marke in eigener Zeile (z. B. Zalando: „Nike Sportswear“ / „AIR FORCE 1 - Sneaker low“) → zusammenfügen
    if (ni >= 0 && name.length <= 25 && lines[ni + 1] && goodName(lines[ni + 1]) && lines[ni + 1].length > name.length) {
      name = `${name} – ${lines[ni + 1]}`;
    } else if (goodName(t.alt) && t.alt.length > name.length && t.alt.toLowerCase().includes(name.toLowerCase())) name = t.alt;
    const price = lines.map(parsePrice).find((p) => p !== undefined);
    if (!name || price === undefined) continue; // ohne Name und Preis ist es eher Werbung
    const qtyLine = lines.find((l) => QTY_RE.test(l));
    const qm = qtyLine?.match(QTY_RE);
    const qty = qm ? parseInt(qm[1] ?? qm[2], 10) : undefined;
    let variant = lines.filter((l) => VARIANT_RE.test(l)).map((l) => l.replace(/\s*:\s*/, " ").slice(0, 40)).slice(0, 3).join(" · ");
    // Asos & Co.: „Schwarz / EU 36 / Anzahl 1“ in einer Zeile
    if (!variant) {
      const sl = lines.find((l) => /^[^/]{1,30}(\s\/\s[^/]{1,30}){1,3}$/.test(l) && !PRICE_RE.test(l));
      if (sl) variant = sl.split(/\s\/\s/).filter((p) => !QTY_RE.test(p + " ")).map((p) => p.trim()).join(" · ").slice(0, 60);
    }
    const key = name.toLowerCase() + "|" + (variant || "");
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ name: name.slice(0, 120), ...(variant ? { variant } : {}), ...(qty && qty > 0 && qty < 100 ? { qty } : {}), price, image_url: t.img });
  }
  return items;
}

// Rückfall ohne HTML: Zeilen wie „1 x Pullover Basic 29,99 €“ oder „2× Socken – 9,98 EUR“
export function extractItemsFromText(text: string): Item[] {
  const items: Item[] = [];
  const re = /^\s*(\d{1,2})\s*[x×]\s+(.{3,100}?)\s*[-–:]?\s*((?:€\s*)?\d{1,5}(?:\.\d{3})*,\d{2}\s*(?:€|eur)?)\s*$/gim;
  for (const m of text.matchAll(re)) {
    const price = parsePrice(m[3].includes("€") || /eur/i.test(m[3]) ? m[3] : m[3] + " €");
    if (!/[a-zäöü]{3}/i.test(m[2])) continue;
    items.push({ name: m[2].trim().slice(0, 120), qty: parseInt(m[1], 10), ...(price !== undefined ? { price } : {}) });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

// Produktname für die Übersicht: „Pullover + 2 weitere“
export function summaryName(items: Item[]): string | null {
  if (!items.length) return null;
  const first = items[0].name;
  return items.length === 1 ? first : `${first.slice(0, 80)} + ${items.length - 1} weitere${items.length - 1 === 1 ? "r Artikel" : " Artikel"}`;
}
