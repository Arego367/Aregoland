#!/usr/bin/env node
// Gegenprobe fuer die Notweg-Zaehler (Deckblatt 1838b).
//
// WOZU: „Reserviert" heisst beim Notweg nicht „benutzt". Jedes Geraet holt
// sich beim Verbindungsaufbau vorsorglich einen Relay, und die Pruefpakete
// (ICE-Checks) laufen auch ueber ihn — auch dann, wenn am Ende der direkte Weg
// gewinnt. Ein Zaehler „wirklich durchgereicht" muss darum an zwei Faellen
// gemessen werden, nicht an einem:
//
//   --mode=direct      beide Seiten duerfen alles; der direkte Weg gewinnt.
//                      Darf NICHT als benutzt zaehlen.
//   --mode=relay-one   eine Seite nur ueber den Notweg (iceTransportPolicy
//                      'relay'), die andere direkt erreichbar: der Relay
//                      reicht zu einer Adresse draussen durch.
//   --mode=relay-both  beide nur ueber den Notweg: der Server reicht von einem
//                      seiner Relays zum anderen (laeuft bei ihm ueber `lo`).
//                      Beide Relay-Faelle MUESSEN zaehlen.
//
// Alle drei schicken dieselbe Menge ueber einen Datenkanal (--bytes), damit
// sich die Faelle nur im Weg unterscheiden, nicht in der Last. Der echte
// Browser (Chromium aus Playwright) statt eines nachgebauten Clients, weil es
// um genau das Verhalten geht, das der Browser beim Aufbau zeigt.
//
// --pool=N ZWINGT die Reservierung. Gemessen am 11.09.2026: stehen beide
// Seiten auf derselben Maschine, ist der direkte Weg nach einer halben Sekunde
// da — und Chromium reserviert dann gar keinen Relay, die Zaehler bleiben auf
// null. Damit waere der Fall, um den es geht („reserviert, aber nicht
// benutzt"), gar nicht hergestellt. `iceCandidatePoolSize` laesst Chromium die
// Kandidaten VOR dem Angebot sammeln; der Relay wird also reserviert, und der
// direkte Weg gewinnt trotzdem.
//
// --transport=udp|tcp schneidet die TURN-Adressen zu. Nur so ist zu pruefen,
// ob die Zaehler auch den Weg ueber TCP sehen; ueber TLS (5349) sieht sie
// niemand, das ist verschluesselt.
//
// --answer-delay=MS haelt die Antwort der Gegenseite zurueck. Auch mit --pool
// reservierte Chromium am 11.09.2026 keinen Relay, wenn der direkte Weg
// sofort steht (gemessen: 0 Allocate ueber 180 s) — der Fall „reserviert,
// geprueft, aber nicht gewaehlt" kam damit gar nicht vor. Mit einer Pause vor
// der Antwort sammelt Chromium erst zu Ende, bevor die Verbindung steht; der
// Relay ist reserviert, und der direkte Weg gewinnt trotzdem. GENAU DAS ist
// der Fall, an dem sich die Schwelle fuer „wirklich durchgereicht" entscheidet.
//
// Die Zaehler selbst liest dieser Lauf NICHT — das tut, wer ihn aufruft,
// vorher und nachher (`notweg-zaehler.sh stand` auf dem Aregoland-Server).
// Grund: der Lauf braucht dafuer keinen Zugang zum Server, und die Messung
// bleibt an dem Ort, der sie auch im Betrieb liefert.
//
// Aufruf (aus dem Repo, Playwright muss installiert sein):
//   node deploy/notweg-zaehler/gegenprobe.mjs --mode=direct --bytes=2000000 --hold=0
//
// WO ER LAEUFT: nirgends von selbst, und das ist Absicht. Er benutzt den
// echten Notweg in Betrieb und braucht dessen Zugangsdaten — im Deploy-Gate
// hiesse das, bei jedem Deploy Last auf den Live-Server zu legen, und ein
// Netz-Wackler dort hielte den Deploy fuer alle an.

import { chromium } from '@playwright/test'

const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const [k, ...v] = a.replace(/^--/, '').split('=')
  return [k, v.join('=')]
}))
const mode = args.mode ?? 'direct'
const bytes = Number(args.bytes ?? 2_000_000)
const holdS = Number(args.hold ?? 0)
const pool = Number(args.pool ?? 0)
const answerDelayMs = Number(args['answer-delay'] ?? 0)
const transport = args.transport ?? 'all'
const credsUrl = args.creds ?? 'https://app.aregoland.de/turn-credentials'
if (!['direct', 'relay-one', 'relay-both'].includes(mode)) {
  console.error(`unknown mode: ${mode}`)
  process.exit(2)
}

// 2961e: /turn-credentials antwortet nur einer angemeldeten Sitzung
// (`x-session-token` aus dem signierten WS-Login, ohne ihn 401). Den Token
// eines eigenen Geraets mitgeben: --session=<token> oder AREGOLAND_SESSION_TOKEN
// (in der App: localStorage `aregoland_session_token`).
const sessionToken = args.session ?? process.env.AREGOLAND_SESSION_TOKEN ?? ''
const credsRes = await fetch(credsUrl, sessionToken ? { headers: { 'x-session-token': sessionToken } } : {})
if (credsRes.status === 401) {
  console.error(`${credsUrl} wants a session: pass --session=<token> (2961e)`)
  process.exit(2)
}
const creds = await credsRes.json()
if (!creds.urls?.length || !creds.username) {
  console.error(`no TURN credentials from ${credsUrl}`)
  process.exit(2)
}
const turnUrls = transport === 'all'
  ? creds.urls
  : creds.urls.filter(u => (transport === 'tcp' ? /transport=tcp/.test(u) : /^turn:/.test(u) && !/transport=tcp/.test(u)))
if (!turnUrls.length) {
  console.error(`no TURN url for transport=${transport}`)
  process.exit(2)
}
const iceServers = [
  { urls: creds.stunUrls },
  { urls: turnUrls, username: creds.username, credential: creds.credential },
]

// Ohne diesen Schalter tarnt Chromium die eigenen Adressen als `.local`-Namen;
// zwei Verbindungen in derselben Seite finden sich dann trotzdem, aber der
// Kandidaten-Typ in der Auswertung hiesse nichts mehr.
const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] })
try {
  const page = await browser.newPage()
  const result = await page.evaluate(async ({ iceServers, mode, bytes, holdS, pool, answerDelayMs }) => {
    const pc1 = new RTCPeerConnection({
      iceServers,
      iceTransportPolicy: mode === 'direct' ? 'all' : 'relay',
      iceCandidatePoolSize: pool,
    })
    const pc2 = new RTCPeerConnection({
      iceServers,
      iceTransportPolicy: mode === 'relay-both' ? 'relay' : 'all',
      iceCandidatePoolSize: pool,
    })
    pc1.onicecandidate = e => { if (e.candidate) void pc2.addIceCandidate(e.candidate) }
    pc2.onicecandidate = e => { if (e.candidate) void pc1.addIceCandidate(e.candidate) }
    const dc = pc1.createDataChannel('probe', { ordered: true })
    const received = new Promise(resolve => {
      let n = 0
      pc2.ondatachannel = ev => {
        ev.channel.binaryType = 'arraybuffer'
        ev.channel.onmessage = m => { n += m.data.byteLength; if (n >= bytes) resolve(n) }
      }
    })
    await pc1.setLocalDescription(await pc1.createOffer())
    if (answerDelayMs > 0) await new Promise(r => setTimeout(r, answerDelayMs))
    await pc2.setRemoteDescription(pc1.localDescription)
    await pc2.setLocalDescription(await pc2.createAnswer())
    await pc1.setRemoteDescription(pc2.localDescription)
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('data channel did not open within 30 s')), 30_000)
      dc.onopen = () => { clearTimeout(t); resolve() }
    })
    const chunk = new Uint8Array(16_384)
    const t0 = performance.now()
    let sent = 0
    while (sent < bytes) {
      if (dc.bufferedAmount > 1 << 20) { await new Promise(r => setTimeout(r, 5)); continue }
      const n = Math.min(chunk.length, bytes - sent)
      dc.send(chunk.subarray(0, n))
      sent += n
    }
    const got = bytes > 0 ? await received : 0
    const ms = Math.round(performance.now() - t0)
    await new Promise(r => setTimeout(r, holdS * 1000))

    // Welcher Weg hat gewonnen? Ohne diese Angabe ist „direkt" nur ein Name.
    const stats = await pc1.getStats()
    const cands = {}
    let pair = null
    stats.forEach(s => { if (s.type === 'local-candidate' || s.type === 'remote-candidate') cands[s.id] = s })
    stats.forEach(s => { if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId) })
    const path = pair
      ? {
          local: cands[pair.localCandidateId]?.candidateType,
          remote: cands[pair.remoteCandidateId]?.candidateType,
          bytesSent: pair.bytesSent,
          bytesReceived: pair.bytesReceived,
        }
      : null
    const gathered = [...new Set(Object.values(cands)
      .filter(c => c.type === 'local-candidate')
      .map(c => `${c.candidateType}/${c.relayProtocol ?? c.protocol}`))].sort()
    pc1.close()
    pc2.close()
    return { sent, got, ms, path, gathered }
  }, { iceServers, mode, bytes, holdS, pool, answerDelayMs })
  console.log(JSON.stringify({ mode, bytes, holdS, pool, transport, answerDelayMs, ...result }))
} finally {
  await browser.close()
}
