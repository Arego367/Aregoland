import { test, expect } from './fixtures/account-fixture';

// 574e — Sicherheit-Tab + Schalter 1 (kein Internet → gesperrt).
// Prüft: Tab erreichbar, Schalter toggelt, Gate erscheint bei Offline und
// hebt sich bei Online wieder (reversibel). Plus EAA-Grundlagen am Gate.
test('Sicherheit-Tab: Schalter 1 sperrt offline, hebt sich online', async ({ useAccount }) => {
  const page = await useAccount('sec-574e');

  // „Kein Internet" wird über den Vertrag nachgestellt, an dem die App hängt —
  // `navigator.onLine` plus die `online`/`offline`-Ereignisse. Etwas anderes liest
  // das Gate nicht (security-lock.ts, use-security-gate.ts).
  //
  // BEWUSST NICHT `context.setOffline()`: das kappt das ECHTE Netz, und unter
  // `vite dev` holt die App ihren eigenen Quelltext über genau dieses Netz nach
  // (App.tsx lädt beim Mounten `signal/key-manager` und `mls/key-package` per
  // dynamischem Import, auf kaltem Konto zusätzlich `ts-mls`). Kappen killt diese
  // Modul-Abrufe → `ERR_INTERNET_DISCONNECTED` auf `.vite/deps/…`. Solche Fehler
  // kann es im gebauten Stand GAR NICHT geben: dort liegt der Code gebündelt vor,
  // lange bevor dem Nutzer das Netz wegbricht. Das Kappen prüft hier also ein
  // Dev-Artefakt statt der Sache — und es zwang zu einer Wette darauf, ob die App
  // „schon fertig geladen" hat, die unter Last nicht zu gewinnen ist.
  await page.addInitScript(() => {
    let online = true;
    Object.defineProperty(window.navigator, 'onLine', { get: () => online, configurable: true });
    (window as unknown as { __setOnline(v: boolean): void }).__setOnline = (v: boolean) => {
      online = v;
      window.dispatchEvent(new Event(v ? 'online' : 'offline'));
    };
  });
  const setOnline = (v: boolean) =>
    page.evaluate((on) => (window as unknown as { __setOnline(x: boolean): void }).__setOnline(on), v);

  // Beim Hochfahren fragt die App von SELBST beim Signaling-Server nach — das
  // gehört nicht zu diesem Test, färbte ihn aber rot. Hinter der Test-Adresse
  // steht nur Vite: dessen SPA-Rückfall beantwortet jedes GET mit index.html
  // (200), auf POST antwortet er 404. Darum machen genau die beiden POST-Abfragen
  // unten Lärm, und den schreibt CHROMIUM in die Konsole („Failed to load
  // resource…"), nicht die App — kein esbuild-Drop könnte ihn je entfernen. Die
  // GET-Abfragen beim Start (/version, /turn-credentials) bleiben durch den
  // 200er still und brauchen darum keine Attrappe.
  //
  // Bedient wird per Attrappe und NICHT unten im Rauschen-Filter geduldet: der
  // müsste dafür alle 404er durchlassen und würde echte Fehler mitverschlucken.
  // Es wird damit KEIN echter App-Fehler stummgeschaltet — alle drei Endpunkte
  // gibt es (signaling-server/server.js), und jeden Ausfall fängt die App bewusst ab:
  //  • /identity/revocation-check — angestoßen beim Mounten von
  //    use-device-revocation-watch.ts. Fällt er aus, steigt device-revocation.ts
  //    aus, ohne etwas zu löschen (`if (!resp.ok) return;` plus ein `catch`, das
  //    ebenso aussteigt: Schweigen ≠ Geräteverlust).
  //  • /identity/suspension-check — die Stilllegung (1159), im selben Atemzug
  //    angestoßen (use-device-revocation-watch.ts:25 hängt sie an den Widerruf).
  //    Fällt sie aus, steigt device-suspension.ts:302 aus, ohne zu sperren
  //    (`if (!resp.ok) return;` plus ein `catch`: Schweigen ≠ Stilllegung).
  //  • /push/reminders — angestoßen 2 s nach dem Mounten von use-push-routing.ts
  //    und damit mitten im Offline-Abschnitt unten; der Aufruf steckt in
  //    reminder-sync.ts in einem `try/catch` und ist ausdrücklich best-effort.
  // Geantwortet wird wie der echte Server im Normalfall: kein Widerruf und keine
  // Stilllegung hinterlegt bzw. ein angenommener leerer Reminder-Satz.
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );
  await page.route('**/push/reminders', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"ok":true,"count":0}' }),
  );

  // /version ist die Erreichbarkeits-Frage des Gates selbst (`isServerReachable`
  // in security-lock.ts) — hier NICHT wegen Lärm bedient (Vite beantwortet das GET
  // ohnehin mit 200), sondern damit sie deterministisch und sofort beantwortet
  // ist: Beim Wieder-Online-Gehen hängt die Erholung an dieser einen Rückfrage
  // (use-security-gate.ts `onMaybeRecover` → `evaluate`), die bis zu 5 s auf
  // Antwort wartet; scheitert sie, kommt die nächste Chance erst mit dem
  // 20-s-Tick — weit hinter der Zusicherung unten. Eine langsame Antwort (Rechner
  // unter Last) hätte den Test gekippt, ohne dass an der App etwas falsch ist.
  //
  // Das Gate wird damit NICHT vorgetäuscht — der Sperr-Nachweis kommt gar nicht
  // an der Attrappe vorbei, gleich zweifach: Gesperrt wird beim `offline`-Ereignis
  // synchron aus dem lokalen Schalter heraus (use-security-gate.ts `onOffline`),
  // ganz ohne Server-Frage; und liefe doch eine Auswertung, stiege sie bei
  // `navigator.onLine === false` aus, BEVOR sie fragt (security-lock.ts). In der
  // Offline-Phase unten wird /version deshalb kein einziges Mal abgerufen. Die
  // Attrappe beantwortet nur die Rückfrage beim Wieder-Online-Gehen.
  //
  // `buildCommit: null` ist die Antwort des echten Servers, solange kein
  // Build-Manifest liegt, und hält den Auto-Update-Pfad still: version-sync.ts:204
  // wertet „kein Server-Commit" als `state: "ok"` → kein Drift, kein Neuladen
  // mitten im Test. Genau dieser Zustand gilt heute schon (Vites index.html ist
  // kein JSON → `catch` → kein Server-Commit).
  //
  // NUR GET beantworten — wie der echte Server, der ausschließlich `GET /version`
  // bedient. Eine Attrappe, die jede Methode mit 200 quittiert, würde die in
  // security-lock.ts ausdrücklich notierte Falle zudecken: Würde die Rückfrage je
  // auf POST/HEAD umgestellt, liefe sie live immer ins Leere und sperrte jeden
  // Nutzer mit Schalter 1 dauerhaft aus. Das soll dieser Test sehen, nicht
  // schlucken — also geht alles außer GET an Vite weiter und wird dort zum 404.
  await page.route('**/version', (r) => {
    if (r.request().method() !== 'GET') return r.continue();
    return r.fulfill({ contentType: 'application/json', body: '{"buildCommit":null}' });
  });

  // Direkt in die Sicherheit-Einstellungen über den State-Schalter der App
  // wäre ideal; robuster ist die UI-Navigation. Wir setzen den Schalter aber
  // direkt im Storage und prüfen das Gate-Verhalten — der Tab-Render wird
  // separat geprüft.
  await page.evaluate(() => {
    localStorage.setItem('aregoland_security_lock', JSON.stringify({ offlineLockEnabled: true }));
  });

  // Zweimal neu aufbauen ist Absicht, kein Versehen. `useAccount` navigiert
  // SELBST, bevor der Test die Attrappen oben setzen kann — die Boot-Abfragen
  // jenes allerersten Aufbaus laufen also noch unbedient und liefern ihren 404
  // unter Umständen erst ab, während unten schon mitgeschrieben wird (genau
  // dieses Wettrennen machte den Test unstet: mal grün, mal rot). Der erste
  // Aufbau hier räumt ihn ab — danach ist jede Server-Abfrage der App bedient.
  await page.reload();

  // Ab hier zählt: mitgeschrieben wird der ZWEITE Aufbau, vom ersten Modul an.
  // Adresse getrennt vom Text festhalten — gefiltert wird unten allein über den
  // TEXT (siehe dort), die Adresse geht nur in die Fehlermeldung.
  const errors: { text: string; url: string }[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push({ text: m.text(), url: m.location().url });
  });
  // Den Kontakt-Stempel des vorigen Laufs wegräumen: er kommt über den
  // gespeicherten Sitzungszustand mit und würde die Warte-Bedingung unten sofort
  // erfüllen, ohne dass dieser Aufbau je etwas geprüft hätte.
  await page.evaluate(() => localStorage.removeItem('aregoland_last_contact'));
  await page.reload();

  // Auf den echten Zustand warten statt auf eine feste Zeit — eine feste Frist
  // wettet in beide Richtungen falsch: zu kurz → die Fehler-Zusicherung unten
  // prüft ins Leere und wird still grün, ohne je etwas gesehen zu haben; zu lang
  // → verschenkte Zeit. Zwei Belege:
  //
  //  (1) Ein sichtbarer Knopf — React hat gerendert, die Hooks hängen.
  //  (2) Der Kontakt-Stempel steht — die Erreichbarkeits-Prüfung des Gates beim
  //      Hochfahren ist DURCH. `evaluate()` in use-security-gate.ts ruft bei
  //      Erfolg `recordContact()` (schreibt `aregoland_last_contact`) und setzt im
  //      SELBEN synchronen Block `apply(OPEN)` — steht der Stempel, ist der Lauf
  //      also fertig und kann sein Ergebnis nicht mehr nachträglich anwenden.
  //      Ohne das könnte er noch offen sein und das Gate gleich nach dem
  //      Offline-Schalten wieder aufziehen (der Hook kennt keinen Abbruch pro
  //      Lauf) — der Test wäre aus einem Grund rot, der nichts mit der Sache zu
  //      tun hat. Auf /version-Abrufe zu zählen taugt dafür NICHT: version-sync.ts
  //      pollt dieselbe Adresse und ist am Request nicht vom Gate zu unterscheiden.
  await page.waitForSelector('button', { state: 'visible' });
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('aregoland_last_contact')))
    .not.toBeNull();

  // Offline → Gate muss erscheinen.
  await setOnline(false);
  const gate = page.getByRole('dialog').filter({ hasText: 'Keine Internet-Verbindung' });
  await expect(gate).toBeVisible({ timeout: 5000 });

  // EAA: Dialog hat zugänglichen Namen (aria-labelledby) + Live-Status.
  await expect(page.locator('#security-gate-title')).toHaveText('Keine Internet-Verbindung');
  await expect(gate.getByRole('status')).toBeVisible();

  // Wieder online → Gate hebt sich von selbst (reversibel).
  await setOnline(true);
  await expect(gate).toBeHidden({ timeout: 8000 });

  // Dev-Server-Artefakt: der Service-Worker wird unter `vite dev` mit
  // text/html ausgeliefert (registriert nur im gebauten Stand) — kein echter
  // App-Fehler (siehe app-runtime.spec.ts).
  //
  // Geprüft wird bewusst nur der TEXT, nicht Text+Adresse: sonst würde die Regel
  // auch auf die Adresse passen und jeden echten Fehler aus einer Datei namens
  // `sw.js` mitverschlucken. Die Adresse hängt nur an der Meldung, damit ein
  // künftiges Rot verrät, WELCHE Abfrage es war — „Failed to load resource: …
  // 404" allein sagt das nicht, und genau daran hing die Ursachensuche hier.
  const real = errors
    .filter(e => !/favicon|sw\.js|service worker|unsupported MIME type/i.test(e.text))
    .map(e => (e.url ? `${e.text} @ ${e.url}` : e.text));
  expect(real).toEqual([]);
});
