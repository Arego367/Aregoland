// Was kann dieses Gerät beim Melden wirklich — und wer kann es auflösen?
//
// Anlass (1336): Auf Aras' Windows-PC standen sechs Schalter auf „an", während
// das Betriebssystem alles abwies. Er sah „alles eingeschaltet" und bekam nie
// etwas. Genau das wortlose „geht nicht" verbietet **P14**: Der Grund gehört
// dorthin, wo es nicht ging, und er muss sagen, WER ihn auflösen kann.
//
// `notifCapability()` ist die EINE Stelle, die das beantwortet. Sie wird an zwei
// Orten gelesen — im sichtbaren Hinweis der Benachrichtigungs-Einstellungen und
// im Diagnose-Mitschnitt. Läuft sie auseinander, sagt die App dem Nutzer etwas
// anderes, als im Mitschnitt steht, und dann stimmt eine von beiden Angaben
// nicht mehr. Darum hier festgenagelt.
//
// GRENZE, ehrlich benannt: Geprüft ist der Zweig „Browser/PWA/PC-App" — also
// genau die Windows-Fälle aus 1336. Der Zweig der Android-Hülle (FCM) steigt
// eine Zeile vorher aus und ist hier NICHT abgedeckt: `getShellInfo()` lässt
// sich nur über `initNativeBridge()` füllen, und das braucht einen echten
// Tauri-Invoke. Diese Maschinerie nachzubauen prüfte den Nachbau, nicht die App.
//
// Läuft als:  npx tsx tests/notif-capability.smoke.mjs

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Umgebung stellen ────────────────────────────────────────────────────────
// Die drei Dinge, die `notifCapability()` liest. `permission` ist absichtlich
// über einen Getter gestellt: So kann jeder Fall ihn umstellen, ohne das Modul
// neu zu laden (die Auswertung passiert bei jedem Aufruf frisch).
let permission = 'default';
let hasServiceWorker = true;
let hasPushManager = true;

globalThis.Notification = class {};
Object.defineProperty(globalThis.Notification, 'permission', { get: () => permission });

// `'serviceWorker' in navigator` muss steuerbar sein — ein Getter auf der
// Eigenschaft reicht NICHT, der `in`-Operator fragt nach ihrem Vorhandensein,
// nicht nach ihrem Wert. Darum ein Proxy mit eigener `has`-Falle.
// `navigator` ist in Node 22 nur lesbar (eingebauter Getter) — es muss deshalb
// per defineProperty überschrieben werden, eine Zuweisung wirft.
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: new Proxy({}, {
    has: (_t, k) => (k === 'serviceWorker' ? hasServiceWorker : false),
    get: () => ({}),
  }),
});

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: new Proxy({
    addEventListener: () => {},
    removeEventListener: () => {},
    location: { protocol: 'https:', host: 'localhost', origin: 'https://localhost', hash: '' },
  }, {
    has: (t, k) => (k === 'PushManager' ? hasPushManager : Reflect.has(t, k)),
    get: (t, k) => Reflect.get(t, k),
  }),
});

const { notifCapability, wakeChannelText } =
  await import('../src/app/lib/notif-capability.ts');

/** Einen Fall stellen und messen. */
function fall({ perm, sw = true, push = true }) {
  permission = perm;
  hasServiceWorker = sw;
  hasPushManager = push;
  return notifCapability();
}

// ── 1. Der Mensch hat verboten ──────────────────────────────────────────────
// Der Fall von Aras' PC. Entscheidend ist nicht nur „geht nicht", sondern dass
// die App weiß, dass NUR DER MENSCH es auflösen kann — daraus wird der Satz,
// der ihn zu den Browser-Einstellungen schickt.
console.log('\n— Erlaubnis verweigert: der Mensch löst es auf —');
let c = fall({ perm: 'denied' });
ok(c.reason === 'permission-denied', `Grund ist „permission-denied" (war „${c.reason}")`);
ok(c.resolvableBy === 'user', 'auflösbar durch: der Mensch');
ok(c.systemNotifications === false, 'keine System-Meldung');
ok(c.wakeWhenClosed === false, 'kein Wecken bei geschlossener App');
ok(wakeChannelText(c) === 'keiner', `Weck-Kanal heißt „keiner" (war „${wakeChannelText(c)}")`);

// ── 2. Noch nie gefragt ─────────────────────────────────────────────────────
// Muss von „verboten" UNTERSCHEIDBAR bleiben: Hier darf die App noch einmal
// fragen (und bietet den Knopf an), bei „denied" wäre der Knopf eine Lüge —
// der Browser fragt dann nicht mehr.
console.log('\n— Noch nicht gefragt: nachfragen ist möglich —');
c = fall({ perm: 'default' });
ok(c.reason === 'permission-default', `Grund ist „permission-default" (war „${c.reason}")`);
ok(c.resolvableBy === 'user', 'auflösbar durch: der Mensch');
ok(c.systemNotifications === false, 'bis dahin keine System-Meldung');

// ── 3. Erlaubt, mit Weck-Weg ────────────────────────────────────────────────
console.log('\n— Erlaubt und weckbar: kein Hinweis —');
c = fall({ perm: 'granted' });
ok(c.reason === 'ok', `Grund ist „ok" (war „${c.reason}")`);
ok(c.resolvableBy === null, 'niemand muss etwas auflösen');
ok(c.systemNotifications === true && c.wakeWhenClosed === true, 'beides geht');
ok(wakeChannelText(c) === 'Web-Push/PWA', `Weck-Kanal „Web-Push/PWA" (war „${wakeChannelText(c)}")`);

// ── 4. Erlaubt, aber kein Weck-Weg (die PC-App) ─────────────────────────────
// Der Fall, den die frühere Fassung falsch beschrieb: Sie sagte für ALLES, was
// keine native Hülle ist, „Web-Push/PWA" — auch für die PC-App, die auf
// `tauri.localhost` gar keinen Service Worker bekommt. Der Mitschnitt behauptete
// also einen Weck-Weg, den es nicht gab. Und der Nutzer kann daran NICHTS
// ändern: Das ist unsere Baustelle, nicht seine.
console.log('\n— Erlaubt, aber nicht weckbar: das ist unsere Baustelle —');
c = fall({ perm: 'granted', sw: false, push: false });
ok(c.reason === 'no-wake-channel', `Grund ist „no-wake-channel" (war „${c.reason}")`);
ok(c.resolvableBy === 'us', 'auflösbar durch: wir — NICHT der Nutzer');
ok(c.systemNotifications === true, 'bei offener App erscheint sehr wohl etwas');
ok(c.wakeWhenClosed === false, 'aber geweckt wird nichts');
ok(
  wakeChannelText(c) === 'keiner (nur bei offener App)',
  `Weck-Kanal sagt die Wahrheit (war „${wakeChannelText(c)}")`,
);
// Der eigentliche Rückfall, gegen den dieser Block steht.
ok(wakeChannelText(c) !== 'Web-Push/PWA', 'und behauptet NICHT „Web-Push/PWA"');

// Halber Weg (Service Worker da, PushManager fehlt) zählt genauso wenig: Ohne
// beides gibt es kein Abo. Sonst stünde „weckbar" auf einem Gerät, das nie weckt.
c = fall({ perm: 'granted', sw: true, push: false });
ok(c.wakeWhenClosed === false, 'Service Worker ohne PushManager weckt auch nicht');

// ── 5. Gar keine Notification-API ───────────────────────────────────────────
// Niemand kann das auflösen — dann sagen wir wenigstens, dass es so ist,
// statt zu schweigen.
console.log('\n— Kein Notification-API: niemand kann es auflösen —');
delete globalThis.Notification;
c = notifCapability();
ok(c.reason === 'unsupported', `Grund ist „unsupported" (war „${c.reason}")`);
ok(c.resolvableBy === null, 'niemand kann es auflösen — und das steht auch so da');
ok(c.systemNotifications === false && c.wakeWhenClosed === false, 'nichts geht');

console.log('');
if (failed === 0) {
  console.log('— Melde-Fähigkeit OK —');
} else {
  console.error(`— ${failed} Abweichung(en) —`);
  process.exit(1);
}
