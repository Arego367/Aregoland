/**
 * Aregoland Signaling — Gründer-Übertragung von Hand entscheiden (Aufgabe 1617d)
 *
 * Aras' Auftrag (1617c): „Wenn ein Gründer weg will, soll er dann das bei uns
 * beantragen, nicht einfach selber machen. Das wir das bei uns eintragen, das
 * der und der ein Gründer ist. Es geht um die Sicherheit z.b. eines Gemeindes,
 * wir sollten es bestätigen und nicht bestätigung von App kommen."
 *
 * Dieses Skript ist die Stelle, an der WIR bestätigen. Es gibt keine zweite:
 * ohne Freigabe hier wandert kein Gründer-Anker.
 *
 * WAS ES NICHT TUT — und das ist der Kern, nicht eine Einschränkung:
 *
 *   Die Freigabe ÜBERTRÄGT NICHTS. Sie legt die vom abgebenden Gründer
 *   unterschriebene Übergabe für den künftigen Gründer bereit; annehmen muss der
 *   in seiner App selbst, mit seiner eigenen Unterschrift. Erst dann wandert der
 *   Anker.
 *
 *   Der Grund steht in 1521ag: Eine gespeicherte Kennung bei der Eintragung
 *   AUFZULÖSEN wäre keine Prüfung — sie beantwortet nur, wer das Etikett gerade
 *   hält. Hat es zwischendurch jemand anders bekommen, ist das genau der
 *   Falsche, und von außen sieht nichts anders aus als sonst. Festzustellen ist
 *   der Mensch, nicht das Etikett; eine Live-Unterschrift stellt ihn fest.
 *
 * WORAN DU PRÜFST, steht nicht hier. Das ist Aras' Sache und keine, die sich in
 * Code gießen lässt — ein Registerauszug, ein Anruf bei der Gemeinde, ein Blick
 * ins Impressum. Gebaut ist allein der Weg, den GEPRÜFTEN Wechsel einzutragen.
 *
 * Bewusst ein schlankes Skript und kein Verwaltungs-Bereich, wie beim Gutschein
 * und beim Freibrief: das kommt selten vor. Es redet über HTTP mit dem
 * laufenden Server und nicht direkt mit der Datenbank — anders als
 * `al-id-exemption.mjs`, und mit Grund: an jeder Entscheidung hängt eine
 * Meldung an die beiden Beteiligten (**S11** — niemand wird still umgestellt),
 * und die kann nur der Prozess verschicken, der die offenen Leitungen hält.
 *
 * Aufruf auf dem Server (das Skript liegt im Image, siehe COPY-Liste im Dockerfile):
 *
 *   docker exec aregoland-signaling node space-founder-transfer.mjs liste
 *   docker exec aregoland-signaling node space-founder-transfer.mjs liste --alle
 *   docker exec aregoland-signaling node space-founder-transfer.mjs freigeben 12 "Registerauszug der Gemeinde Musterstadt lag vor, Rückruf unter der angegebenen Nummer bestätigt"
 *   docker exec aregoland-signaling node space-founder-transfer.mjs ablehnen  12 "Die angegebene Institution konnten wir nicht erreichen. Bitte mit erreichbarer Nummer neu stellen."
 */

const PORT = process.env.PORT || 3001;
const BASE = process.env.AREGOLAND_ADMIN_BASE || `http://127.0.0.1:${PORT}`;
const TOKEN = process.env.AREGOLAND_ADMIN_TOKEN || '';

// Kürzester Satz, der noch etwas erklärt — wortgleich mit der Prüfung am
// Endpunkt (`notiz_zu_kurz`). Beide Seiten müssen dieselbe Zahl fahren, sonst
// lässt die eine durch, was die andere abweist.
const NOTIZ_MIN_LEN = 10;

function hilfe(nachricht) {
  if (nachricht) console.error(`\n  ${nachricht}\n`);
  console.error(`  Aufruf:
    node space-founder-transfer.mjs liste [--alle]
    node space-founder-transfer.mjs freigeben <antrag-id> "<worauf die Pruefung stand>"
    node space-founder-transfer.mjs ablehnen  <antrag-id> "<Grund, den der Gruender lesen soll>"

  Der Satz ist Pflicht und mindestens ${NOTIZ_MIN_LEN} Zeichen lang.
  Beim Ablehnen liest ihn der Gruender an seinem Haus (P14) — schreib ihn fuer ihn.
  Beim Freigeben liest ihn in einem Jahr der, der wissen will, worauf die Pruefung stand.
`);
  process.exit(1);
}

async function ruf(pfad, init = {}) {
  // Ein nicht erreichbarer Server ist der HAeUFIGSTE Fehlgriff hier — falscher
  // Container, Server neu am Starten, Port verstellt. Ohne dieses `catch`
  // faellt an dieser Stelle ein roher `TypeError: fetch failed`-Stapel heraus,
  // und wer ihn liest, weiss nicht, ob das Werkzeug kaputt ist oder der Server
  // nicht laeuft. Ein „geht nicht" traegt seinen Grund an dem Ort, an dem es
  // nicht ging (**P14**).
  let res;
  try {
    res = await fetch(`${BASE}${pfad}`, {
      ...init,
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    });
  } catch (e) {
    console.error(`
  Der Server unter ${BASE} antwortet nicht (${e?.cause?.message || e?.message || e}).

  Das Skript gehoert IN den Container:
    docker exec aregoland-signaling node space-founder-transfer.mjs liste

  Laeuft er woanders, setz AREGOLAND_ADMIN_BASE auf seine Adresse.
`);
    process.exit(1);
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, json, text };
}

// Die Absage sagt, was zu tun ist — nicht nur, dass es nicht ging (**P14**).
function absage(antwort) {
  const code = antwort.json?.error ?? antwort.text.slice(0, 200);
  const erklaerung = {
    admin_token_missing: 'Auf dem Server ist AREGOLAND_ADMIN_TOKEN nicht gesetzt. Ohne den Token gibt es diesen Weg nicht.',
    unauthorized: 'Kein Token mitgeschickt. Setz AREGOLAND_ADMIN_TOKEN in der Umgebung dieses Aufrufs.',
    forbidden: 'Das Token stimmt nicht mit dem des Servers ueberein.',
    unknown_request: 'Diesen Antrag gibt es nicht (mehr). Anträge laufen nach sechs Monaten ohne Bewegung ab.',
    not_pending: 'Der Antrag ist nicht mehr offen — er wurde schon entschieden oder zurueckgezogen.',
    founder_mismatch: 'Der Antragsteller ist heute nicht mehr Gruender dieses Hauses. Das Haus gehoert dem, der es heute hat; der muss neu beantragen.',
    founder_unverified: 'An diesem Antrag ist kein Gruender-Nachweis geführt worden. Er muss neu gestellt werden.',
    notiz_zu_kurz: `Der Satz ist zu kurz (mindestens ${NOTIZ_MIN_LEN} Zeichen).`,
  }[code];
  console.error(`\n  Ging nicht: ${code}`);
  if (erklaerung) console.error(`  ${erklaerung}`);
  console.error('');
  process.exit(1);
}

const [befehl, ...rest] = process.argv.slice(2);

if (!TOKEN) hilfe('AREGOLAND_ADMIN_TOKEN ist nicht gesetzt.');

if (befehl === 'liste') {
  const alle = rest.includes('--alle');
  const antwort = await ruf(`/admin/space-founder-transfer${alle ? '?alle=1' : ''}`);
  if (!antwort.ok) absage(antwort);
  const liste = antwort.json?.requests ?? [];
  if (!liste.length) {
    console.log(alle ? '\n  Keine Antraege.\n' : '\n  Kein offener Antrag.\n');
    process.exit(0);
  }
  for (const r of liste) {
    console.log(`
  Antrag ${r.id}  [${r.status}]  ${r.created_at}
    Haus            ${r.space_id}
    Kuenftiger G.   ${r.empfaenger_name}        (Angabe des Antragstellers, ungeprueft)
    Institution     ${r.institution}
    E-Mail          ${r.email}
    Forgejo         ${r.forgejo_issue_number ?? '—'}
    Begruendung     ${String(r.begruendung).replace(/\n/g, '\n                    ')}`);
  }
  console.log('');
  process.exit(0);
}

if (befehl === 'freigeben' || befehl === 'ablehnen') {
  const [idRoh, ...satzTeile] = rest;
  const id = Number(idRoh);
  if (!Number.isInteger(id) || id <= 0) hilfe('Antrag-ID fehlt oder ist keine Zahl.');
  const satz = satzTeile.join(' ').trim();
  if (satz.length < NOTIZ_MIN_LEN) hilfe(`Der Satz fehlt oder ist zu kurz (mindestens ${NOTIZ_MIN_LEN} Zeichen).`);
  const antwort = await ruf('/admin/space-founder-transfer', {
    method: 'POST',
    body: JSON.stringify({ request_id: id, aktion: befehl, notiz: satz }),
  });
  if (!antwort.ok) absage(antwort);
  if (befehl === 'ablehnen') {
    console.log(`\n  Antrag ${id} abgelehnt. Der Gruender sieht den Grund an seinem Haus.\n`);
  } else {
    console.log(`\n  Antrag ${id} freigegeben.
  ES IST NOCH NICHTS UEBERTRAGEN: die Uebergabe liegt jetzt fuer den kuenftigen
  Gruender bereit. Er muss sie in seiner App selbst annehmen — erst dann wandert
  der Anker. Solange kann der Antragsteller sie auch noch zurueckziehen.\n`);
  }
  process.exit(0);
}

hilfe(befehl ? `Unbekannter Befehl: ${befehl}` : null);
