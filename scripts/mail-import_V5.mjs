// Returix Mail-Import V5 (= V4 + persönliche Adressen <alias>@in.returix.de).
// Neu (V7-Stand, Dateiname bleibt): Verarbeitete Mails werden nicht mehr sofort gelöscht, sondern
//   7 Tage im Ordner "Returix-verarbeitet" aufgehoben (zum Nachprüfen falsch erkannter Bestellungen)
//   und danach automatisch gelöscht (Carolins Entscheidung vom 15.12.2026).
// Neu (V6-Stand): DKIM-Prüfung der Absender-Domain; nicht zuordenbare Mails werden
//   in den Ordner "Returix-nicht-zugeordnet" verschoben statt gelöscht.
// Neu in V5: Jede Nutzerin hat eine eigene Adresse (profiles.forward_alias + "@in.returix.de").
//   Die Subdomain läuft per Catch-All in dasselbe Strato-Postfach. Das Skript liest den Alias aus
//   den Umschlag-Headern (Delivered-To / X-Original-To / Envelope-To / Received "for <…>") und
//   schickt ihn als "alias" an inbound-order. Damit ist die Zuordnung eindeutig – egal, aus wie vielen
//   Postfächern (Gmail, GMX, Outlook …) eine Person weiterleitet. import@returix.de funktioniert weiter.
// Bisher V4: Verbindung wird IMMER sauber beendet.
// Ursache des Hängens in V1–V3: Bei "Keine neuen Mails" sprang das Skript vor dem Abmelden heraus,
// die offene Verbindung hielt das Programm am Leben, bis GitHub es abbrach.
// holt Bestell-Weiterleitungen aus dem Strato-Postfach
// und übergibt sie an die Supabase-Funktion "inbound-order".
// Läuft per GitHub Action alle 10 Minuten.
//
// Änderungen gegenüber V1:
//  - (V1–V6) Verarbeitete Mails wurden sofort gelöscht; seit V7 7 Tage Aufbewahrung, siehe oben.
//  - Mails werden über ihre feste UID angesprochen (V1 mischte Positionsnummer und UID,
//    dadurch konnte die falsche Mail verschoben werden).
//  - Das Datum der Mail wird mitgeschickt (für korrektes Bestelldatum und Frist).
//  - Logs enthalten keine Betreffzeilen oder Adressen mehr.
// Alles im Postfach, das nicht an die Import-Adresse ging, bleibt unberührt.
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { dkimVerify } from 'mailauth';

const IMPORT_ADDRESS = 'import@returix.de';
const ALIAS_DOMAIN = 'in.returix.de';
const DONE_FOLDER = 'Returix-verarbeitet';
// Mails, die keinem Konto sicher zugeordnet werden können, landen hier (statt gelöscht zu werden)
const HOLD_FOLDER = 'Returix-nicht-zugeordnet';

const { IMAP_HOST, IMAP_USER, IMAP_PASS, INBOUND_URL } = process.env;
// V7: Aufbewahrungsdauer verarbeiteter Mails in Tagen (Env RETENTION_DAYS, Standard 7; 0 = sofort löschen)
const RETENTION_DAYS = Number.isFinite(parseInt(process.env.RETENTION_DAYS ?? '', 10)) ? parseInt(process.env.RETENTION_DAYS, 10) : 7;
if (!IMAP_HOST || !IMAP_USER || !IMAP_PASS || !INBOUND_URL) {
  console.error('Fehlende Secrets: IMAP_HOST, IMAP_USER, IMAP_PASS, INBOUND_URL');
  process.exit(1);
}

const client = new ImapFlow({
  host: IMAP_HOST,
  port: 993,
  secure: true,
  auth: { user: IMAP_USER, pass: IMAP_PASS },
  logger: false,
  // V3: nicht endlos warten, sondern nach kurzer Zeit mit klarer Meldung abbrechen
  connectionTimeout: 30000,
  greetingTimeout: 20000,
  socketTimeout: 60000,
});

// V3: Schritt-Protokoll ohne persönliche Daten
const step = (msg) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);

// V5: Alle Header-Werte als Text (mailparser liefert je nach Header String, Objekt oder Array)
function headerTexts(parsed, name) {
  const v = parsed.headers.get(name);
  if (v == null) return [];
  const arr = Array.isArray(v) ? v : [v];
  return arr.map(x => typeof x === 'string' ? x : (x?.text ?? x?.value?.map?.(a => a.address).join(' ') ?? ''));
}

// V5: Persönlichen Alias finden. Umschlag-Header zuerst, weil bei automatischer Weiterleitung
// im "To" noch die Original-Adresse der Nutzerin steht.
function findAlias(parsed) {
  const re = new RegExp('([a-z0-9]{4,32})@' + ALIAS_DOMAIN.replace(/\./g, '\\.'), 'i');
  const order = ['delivered-to', 'x-original-to', 'envelope-to', 'x-forwarded-to', 'x-forwarded-for', 'to', 'cc', 'received'];
  for (const h of order) {
    for (const t of headerTexts(parsed, h)) {
      const m = String(t).match(re);
      if (m) return m[1].toLowerCase();
    }
  }
  return null;
}

// Prüft, ob die Mail an die Import-Adresse gerichtet war (To/Cc/Delivered-To/X-Forwarded-To)
function isForImport(parsed) {
  const fields = [];
  for (const key of ['to', 'cc']) {
    const v = parsed[key];
    if (v?.value) fields.push(...v.value.map(a => a.address ?? ''));
  }
  for (const h of ['delivered-to', 'x-forwarded-to', 'x-original-to', 'envelope-to']) {
    const v = parsed.headers.get(h);
    if (typeof v === 'string') fields.push(v);
    else if (v?.text) fields.push(v.text);
  }
  return fields.some(f => String(f).toLowerCase().includes(IMPORT_ADDRESS)) || !!findAlias(parsed);
}

// V8: Newsletter und Werbung tragen Abmelde-/Listen-Header (List-Unsubscribe, List-Id, Precedence: bulk).
// Nur ein Hinweis für inbound-order: manche Bestellbestätigungen haben sie auch.
function isBulk(parsed) {
  if (parsed.headers.has('list-unsubscribe') || parsed.headers.has('list-id')) return true;
  return headerTexts(parsed, 'precedence').some(t => /bulk|list|junk/i.test(String(t)));
}

// Bei manuellen Weiterleitungen steht der Shop-Absender oft im Text ("Von: Zalando <...>")
function findOriginalFrom(text) {
  const m = text.match(/(?:^|\n)\s*(?:Von|From):\s*([^\n]{0,120})/i);
  return m ? m[1].trim() : '';
}

// Welche Adresse gehört zum Returix-Nutzer?
// - manuelle Weiterleitung: Absender = Nutzer
// - automatische Weiterleitung (Gmail-Filter): Absender = Shop, Nutzer steht in
//   X-Forwarded-For / Delivered-To / X-Original-To / Return-Path
function collectCandidates(parsed) {
  const out = [];
  const push = (v) => {
    if (!v) return;
    const s = typeof v === 'string' ? v : (v.text ?? '');
    for (const m of String(s).toLowerCase().matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g)) out.push(m[0]);
  };
  push(parsed.from?.value?.[0]?.address);
  for (const h of ['x-forwarded-for', 'delivered-to', 'x-original-to', 'envelope-to', 'return-path', 'reply-to']) {
    push(parsed.headers.get(h));
  }
  // Import-Adresse selbst ist nie der Nutzer
  return [...new Set(out)].filter(a => !a.includes(IMPORT_ADDRESS.split('@')[0] + '@') && !a.endsWith('@' + ALIAS_DOMAIN));
}

const run = async () => {
  step(`Verbinde mit ${IMAP_HOST}:993 …`);
  await client.connect();
  step('Verbunden und angemeldet.');

  if (RETENTION_DAYS > 0) {
    try { await client.mailboxCreate(DONE_FOLDER); } catch { /* existiert schon */ }
    // V7: Alles, was älter als RETENTION_DAYS ist, endgültig löschen
    const old = await client.getMailboxLock(DONE_FOLDER);
    try {
      const before = new Date(Date.now() - RETENTION_DAYS * 86400000);
      const expired = await client.search({ before }, { uid: true });
      if (expired && expired.length) {
        await client.messageDelete(expired.join(','), { uid: true });
        step(`Aufbewahrung: ${expired.length} Mail(s) älter als ${RETENTION_DAYS} Tage gelöscht.`);
      }
    } finally { old.release(); }
  }
  try { await client.mailboxCreate(HOLD_FOLDER); } catch { /* existiert schon */ }

  const lock = await client.getMailboxLock('INBOX');
  step('Posteingang geöffnet.');
  let processed = 0, skipped = 0, failed = 0;
  try {
    // UIDs statt Positionsnummern: bleiben stabil, auch wenn zwischendurch Mails entfernt werden
    const unseen = await client.search({ seen: false }, { uid: true });
    step(`Ungelesene Mails: ${unseen ? unseen.length : 0}`);
    if (!unseen || unseen.length === 0) { console.log('Keine neuen Mails.'); return; }

    for (const uid of unseen) {
      const { content } = await client.download(String(uid), undefined, { uid: true });
      const raw = [];
      for await (const chunk of content) raw.push(chunk);
      const rawBuf = Buffer.concat(raw);
      const parsed = await simpleParser(rawBuf, { keepCidLinks: true }); // V7: eingebettete Bilder nicht als riesige data:-URLs ins HTML

      if (!isForImport(parsed)) { skipped++; continue; } // private Mail → nicht anfassen

      const text = (parsed.text || parsed.html || '').slice(0, 20000);
      // V6: Echte Absender-Domains per DKIM-Signatur prüfen. Nur damit darf inbound-order
      // eine Mail ohne bekannte Returix-Adresse über die Absenderadresse zuordnen.
      let dkimDomains = [];
      try {
        const v = await dkimVerify(rawBuf);
        dkimDomains = [...new Set((v.results || []).filter(r => r.status?.result === 'pass' && r.signingDomain)
          .map(r => r.signingDomain.toLowerCase()))];
      } catch { /* Prüfung fehlgeschlagen → gilt als nicht geprüft */ }
      const payload = {
        alias: findAlias(parsed),                         // V5: persönliche Returix-Adresse (oder null)
        from: parsed.from?.value?.[0]?.address ?? '',
        candidates: collectCandidates(parsed),            // mögliche Nutzer-Adressen
        orig_from: (parsed.from?.value?.[0]?.address ?? '') + ' ' + findOriginalFrom(parsed.text || ''),
        subject: parsed.subject ?? '',
        text,
        html: typeof parsed.html === 'string' ? parsed.html.slice(0, 400000) : '', // V7: für Artikel, Preise und Produktfotos
        date: parsed.date instanceof Date ? parsed.date.toISOString() : null,
        dkim_domains: dkimDomains,                        // V6: per DKIM bestätigte Absender-Domains
        bulk: isBulk(parsed),                             // V8: Newsletter-/Massenmail-Merkmale im Kopf
      };

      const res = await fetch(INBOUND_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      // Nur Ergebnis-Art loggen, keine Inhalte
      let info = {};
      try { info = await res.json(); } catch { /* keine JSON-Antwort */ }
      const result = info.kind ?? (info.skipped ? 'übersprungen' : info.error ? 'Fehler' : 'unbekannt');
      console.log(`Mail UID ${uid} → ${res.status} ${result}`);

      if (res.ok && info.kind === 'held') {
        await client.messageMove(String(uid), HOLD_FOLDER, { uid: true }); // nicht sicher zuordenbar → aufheben
        processed++;
      } else if (res.ok) {
        // V7: ein paar Tage aufheben (siehe RETENTION_DAYS), danach löscht der Lauf oben sie automatisch
        if (RETENTION_DAYS > 0) await client.messageMove(String(uid), DONE_FOLDER, { uid: true });
        else await client.messageDelete(String(uid), { uid: true });
        processed++;
      } else {
        failed++; // bleibt ungelesen im Posteingang und wird beim nächsten Lauf erneut versucht
      }
    }
    console.log(`Fertig: ${processed} verarbeitet, ${skipped} ignoriert, ${failed} fehlgeschlagen.`);
  } finally {
    lock.release();
    // V4: Abmelden passiert jetzt in jedem Fall – auch bei "Keine neuen Mails" oder einem Fehler
    await client.logout().catch(() => {});
    step('Abgemeldet.');
  }
};

// V3: verständliche Fehlerausgabe (Art des Fehlers, ohne Zugangsdaten)
run().then(() => process.exit(0)).catch(err => {
  const info = [err.code, err.authenticationFailed ? 'ANMELDUNG FEHLGESCHLAGEN (Benutzer/Passwort prüfen)' : '', err.responseText, err.message]
    .filter(Boolean).join(' | ');
  console.error('FEHLER: ' + info);
  process.exit(1);
});
// V3: Notbremse, falls trotz Zeitlimits etwas hängt
setTimeout(() => { console.error('FEHLER: Abbruch nach 3 Minuten ohne Abschluss.'); process.exit(1); }, 180000).unref();
