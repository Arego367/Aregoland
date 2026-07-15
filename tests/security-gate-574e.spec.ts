import { test, expect } from './fixtures/account-fixture';

// 574e — Sicherheit-Tab + Schalter 1 (kein Internet → gesperrt).
// Prüft: Tab erreichbar, Schalter toggelt, Gate erscheint bei Offline und
// hebt sich bei Online wieder (reversibel). Plus EAA-Grundlagen am Gate.
test('Sicherheit-Tab: Schalter 1 sperrt offline, hebt sich online', async ({ useAccount }) => {
  const page = await useAccount('sec-574e');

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
  // Es wird damit KEIN echter App-Fehler stummgeschaltet — beide Endpunkte gibt
  // es (signaling-server/server.js), und beide Ausfälle fängt die App bewusst ab:
  //  • /identity/revocation-check — angestoßen beim Mounten von
  //    use-device-revocation-watch.ts. Fällt er aus, steigt device-revocation.ts
  //    aus, ohne etwas zu löschen (`if (!resp.ok) return;` plus ein `catch`, das
  //    ebenso aussteigt: Schweigen ≠ Geräteverlust).
  //  • /push/reminders — angestoßen 2 s nach dem Mounten von use-push-routing.ts
  //    und damit mitten im Offline-Abschnitt unten; der Aufruf steckt in
  //    reminder-sync.ts in einem `try/catch` und ist ausdrücklich best-effort.
  // Geantwortet wird wie der echte Server im Normalfall: kein Widerruf
  // hinterlegt bzw. ein angenommener leerer Reminder-Satz.
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  await page.route('**/push/reminders', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"ok":true,"count":0}' }),
  );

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
  await page.reload();
  await page.waitForTimeout(800);

  // Offline erzwingen → Gate muss erscheinen.
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  const gate = page.getByRole('dialog').filter({ hasText: 'Keine Internet-Verbindung' });
  await expect(gate).toBeVisible({ timeout: 5000 });

  // EAA: Dialog hat zugänglichen Namen (aria-labelledby) + Live-Status.
  await expect(page.locator('#security-gate-title')).toHaveText('Keine Internet-Verbindung');
  await expect(gate.getByRole('status')).toBeVisible();

  // Wieder online → Gate hebt sich von selbst (reversibel).
  await page.context().setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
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
