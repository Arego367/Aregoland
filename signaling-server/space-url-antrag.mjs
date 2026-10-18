/**
 * Aregoland Signaling — Adress-Anträge auflisten und freischalten (Aufgabe 3398h)
 *
 * Bis hierhin gab es für `POST /admin/space-url-activate` kein Werkzeug: die
 * `requestId` kam aus der Datenbank von Hand, der Aufruf per curl mit dem
 * Token. Das Skript ist derselbe schlanke Weg wie `space-founder-transfer.mjs`
 * — es redet über HTTP mit dem laufenden Server, nicht mit der Datenbank, damit
 * jede Prüfung des Endpunkts (Gründer-Nachweis, Kürzel-Form, belegt) dieselbe
 * bleibt und es keine zweite Stelle gibt, die freischaltet.
 *
 * Auf dev ruft es kz-host für einen Prüflauf auf (`dev-space-url`, card 6
 * checklist head): ein Prüf-Haus braucht eine aktive Adresse, und auf dev gibt
 * es keinen Menschen, der sie freischaltet. Auf live bleibt es Aras' Hand.
 *
 * Aufruf auf dem Server (das Skript liegt im Image, siehe COPY-Liste im Dockerfile):
 *
 *   docker exec aregoland-signaling node space-url-antrag.mjs liste
 *   docker exec aregoland-signaling node space-url-antrag.mjs liste --alle
 *   docker exec aregoland-signaling node space-url-antrag.mjs freigeben 12
 *   docker exec aregoland-signaling node space-url-antrag.mjs freigeben 12 anderes-kuerzel
 */

const PORT = process.env.PORT || 3001;
const BASE = process.env.AREGOLAND_ADMIN_BASE || `http://127.0.0.1:${PORT}`;
const TOKEN = process.env.AREGOLAND_ADMIN_TOKEN || '';

function hilfe(nachricht) {
  if (nachricht) console.error(`\n  ${nachricht}\n`);
  console.error(`  Aufruf:
    node space-url-antrag.mjs liste [--alle]
    node space-url-antrag.mjs freigeben <antrag-id> [<kuerzel, wenn ein anderes als gewuenscht>]
`);
  process.exit(1);
}

async function ruf(pfad, init = {}) {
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
    docker exec aregoland-signaling node space-url-antrag.mjs liste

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
    request_not_found: 'Diesen Antrag gibt es nicht (mehr). Offene Antraege laufen ab, wenn sich lange nichts bewegt.',
    already_rejected: 'Der Antrag ist schon abgelehnt. Der Gruender muss neu beantragen.',
    founder_unverified: 'An diesem Antrag ist kein Gruender-Nachweis gefuehrt worden. Er muss in der App neu gestellt werden.',
    founder_mismatch: 'Der Antragsteller ist heute nicht mehr Gruender dieses Hauses (oder der Server kennt das Haus nicht). Das Haus einmal mit Internet oeffnen und neu beantragen.',
    invalid_slug: `Das Kuerzel geht nicht (${antwort.json?.reason ?? '?'}).`,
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
  const antwort = await ruf(`/admin/space-url-requests${alle ? '?alle=1' : ''}`);
  if (!antwort.ok) absage(antwort);
  const liste = antwort.json?.requests ?? [];
  if (!liste.length) {
    console.log(alle ? '\n  Keine Antraege.\n' : '\n  Kein offener Antrag.\n');
    process.exit(0);
  }
  for (const r of liste) {
    console.log(`  Antrag ${r.id}\t[${r.status}]\t${r.slug_wish}\t${r.founder_verified ? 'Nachweis ok' : 'OHNE Nachweis'}\t${r.created_at}`);
  }
  process.exit(0);
}

if (befehl === 'freigeben') {
  const [idText, kuerzel] = rest;
  const requestId = Number(idText);
  if (!Number.isInteger(requestId) || requestId <= 0) hilfe('Die Antrag-ID ist eine Zahl (siehe `liste`).');
  const antwort = await ruf('/admin/space-url-activate', {
    method: 'POST',
    body: JSON.stringify({ requestId, ...(kuerzel ? { finalSlug: kuerzel } : {}) }),
  });
  if (!antwort.ok) absage(antwort);
  const a = antwort.json ?? {};
  console.log(`\n  Freigeschaltet: ${a.slug ?? '?'}${a.already_active ? ' (war schon aktiv)' : ''}${a.url ? `\n  ${a.url}` : ''}\n`);
  process.exit(0);
}

hilfe(befehl ? `Unbekannter Befehl: ${befehl}` : '');
