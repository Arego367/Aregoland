# Kinderschutz

## Was ist das?

Kinderschutz ist eine der **fünf Säulen** von Aregoland. Wir bauen die App von Anfang an so, dass Kinder sicher kommunizieren können — nicht als nachträgliche Filter-Schicht, sondern als grundlegender Teil der Architektur. Eltern haben definierte Eingriffsmöglichkeiten, das Kind hat klar definierte Schutzräume, und es gibt eine Notfall-Anlaufstelle, die niemand sperren kann — auch nicht die Eltern.

## Die Grundprinzipien

* **Kind-Konten sind eigene Konten** — das Kind hat eine eigene Aregoland-ID, eigene Schlüssel, eigenes Profil. Nicht „ein Eltern-Konto mit Kinder-Modus".
* **Eltern (Verwalter) sind Helfer**, nicht Eigentümer — sie schalten frei, was das Kind tun darf, sehen aber nicht alles, was das Kind tut.
* **Notfall-Anlaufstelle ist absolut frei** — Eltern können sie nicht sperren, nicht einsehen, nicht beschränken. Bewusste Entscheidung, weil Missbrauch oft aus dem nahen Umfeld kommt.
* **Altersfreigabe (FSK) als Boden, nicht als Käfig** — die Stufen 6/12/16/18 schalten progressiv mehr Funktionen frei, das Kind wächst in die App rein.
* **Aregoland macht keine Inhaltsanalyse** — keine KI scannt Nachrichten der Kinder. Schutz kommt durch Architektur (wer mit wem kommunizieren darf), nicht durch Überwachung.

## Was kann ich als Eltern machen?

* **Ein Kind-Konto einrichten** — auf dem Gerät des Kindes mit deinem Eltern-QR
* **Anrufe für das Kind erlauben/sperren**
* **Spitznamen-Änderung erlauben** — darf das Kind seinen Spitznamen selbst wählen?
* **Kontakte für das Kind hinzufügen** — Kind kann selbst keine Kontakte anlegen
* **Sehen, wenn das Kind Profil-Änderungen macht** — Echtzeit-Benachrichtigung
* **Bestätigen wenn das Kind in einen Raum eingeladen wird** *(geplant)*

## Was kann ich als Eltern NICHT machen?

* **Du kannst die Notfall-Anlaufstelle deines Kindes nicht sperren oder einsehen** — das ist der Schutzraum des Kindes
* **Du kannst keine Chats des Kindes mitlesen** — Verschlüsselung gilt auch dort
* **Du kannst keine Anrufe des Kindes belauschen oder aufzeichnen** — Anrufe sind verschlüsselt, Aufnahmen brauchen Zustimmung aller Teilnehmer
* **Du kannst nicht sehen, mit wem genau dein Kind chattet** — nur die Tatsache, dass eine Chat-Aktivität läuft, wäre über das Gerät selbst erkennbar
* **Du kannst dein Kind nicht durch fremde Augen ausfindig machen** — Kind-Konten sind nicht im öffentlichen Verzeichnis (zwingend)

## Was tun Aregoland-Architektur-Schutz für Kinder?

### FSK-Stufen schalten Funktionen frei

| Stufe | Bedeutung | Was ist freigeschaltet |
|---|---|---|
| **FSK 6** | Standard für Kind-Konten | Kommunikation mit von Eltern freigegebenen Kontakten |
| **FSK 12** | nach Verifikation | erweiterte Funktionen, mehr Räume |
| **FSK 16** | nach Verifikation | Soziale Profil-Felder (Instagram, TikTok etc.), mehr |
| **FSK 18** | nach Verifikation | volle Funktion |

Die Verifikation läuft über die EU Digital Identity Wallet (EUDI) — die Stufe wird **bewiesen**, ohne dass Aregoland weiß, wie alt du genau bist. Mehr in `Bedienung/EUDI.md`.

**Bei Kind-Konten** ist die Stufe von Anfang an auf 6 gesetzt durch den Verwalter (Eltern), nicht durch EUDI — Kinder haben (noch) keine EUDI-Wallet.

### Kind-Konten sind nie im öffentlichen Verzeichnis

Auch wenn das Kind den Toggle „Im Verzeichnis auffindbar" anschaltet, hat das **keine Wirkung**. Der Server lehnt Verzeichnis-Einträge für Kind-Konten ab. So kann ein Fremder dein Kind nicht über die Suche finden.

### Kind kann selbst keine Kontakte anlegen

Nur der Verwalter (Eltern) kann Kontakte zu einem Kind-Konto hinzufügen. Wenn das Kind einen QR-Code scannt, der einen Aregoland-Kontakt enthält, kommt eine Bestätigungs-Anfrage beim Verwalter — erst nach Bestätigung wird der Kontakt aktiv. *(Diese Eltern-Bestätigung des Kontakts wird gerade scharf geschaltet — bis dahin: bitte Kontakte selbst auf dem Eltern-Gerät anlegen und ans Kind übertragen.)*

### Kind-Profil-Änderungen werden Eltern gemeldet

Wenn das Kind seinen Spitznamen ändert (sofern Eltern das erlaubt haben), bekommen die Eltern eine **Echtzeit-Benachrichtigung** — kein Polling, kein Verzug. So weißt du als Eltern was sich ändert.

### Aufnahme-Zustimmung gilt auch für Kinder

Wenn jemand einen Anruf mit deinem Kind aufzeichnen will, muss das Kind aktiv zustimmen. Kein heimliches Aufnehmen. Roter Indikator zeigt während der ganzen Aufnahme, dass aufgezeichnet wird.

## Notfall-Anlaufstelle (kommt)

Geplant: ein eigener Bereich im Hilfe-Menü mit direktem Zugang zu vertrauenswürdigen externen Hilfen:

* **Nummer gegen Kummer** (116 111)
* **Telefonseelsorge** (0800 111 0 111 / 0800 111 0 222)
* **Hilfe-Telefon Sexueller Missbrauch** (0800 22 55 530)
* **Hilfe-Telefon Gewalt gegen Frauen** (08000 116 016)
* **Kinderschutzbund**, **bke Online-Beratung**, **\[U25] Suizidprävention**, **Weisser Ring**
* … pro EU-Land lokalisiert

**Wichtig:** Eltern können diesen Bereich **nicht** sperren, **nicht** einsehen, **nicht** beschränken. Auch nicht „in dringenden Fällen". Auch nicht „mit gutem Willen". Niemals.

Begründung: in der überwältigenden Mehrheit der Missbrauchsfälle kommt der Täter aus dem nahen familiären oder bekannten Umfeld. Wäre die Anlaufstelle elternseitig kontrollierbar, wäre sie wertlos für das Kind, das genau diesen Schutz braucht. Deshalb ist die Architektur kompromisslos: das Kind hat hier echte Privatsphäre gegenüber den Eltern.

Mehr in `Bedienung/2.3 Hilfe.md` (geplante Sektion: Externe Notfall-Hilfe).

## Was bedeutet das Briefkasten-Prinzip für Kinder?

Wenn ein Kind in Aregoland Opfer einer Straftat wird (z.B. Missbrauch in einem Chat), und die Tat zur Anzeige kommt:

1. **Behörde wendet sich an Aregoland** mit konkreter Anfrage zu einem konkreten Vorfall
2. **Aregoland gibt** den **EUDI-Hash** des Beschuldigten heraus — soweit vorhanden
3. **Behörde fragt** die EUDI-Authority nach der **realen Identität** zu diesem Hash
4. **Aregoland selbst** weiß den Klarnamen **nicht** — wir sind „Briefkasten", nicht „Ermittler"
5. **Aregoland blockt das Konto nicht eigenmächtig** — der Rechtsstaat führt das Verfahren

So bleibt die Privatsphäre intakt für die Mehrheit der ehrlichen Nutzer, und im Ernstfall ist trotzdem eine staatlich kontrollierte Aufklärung möglich.

## Wie richte ich ein Kind-Konto ein?

Schritt für Schritt — Details siehe `Bedienung/3 Willkommen.md`:

1. **Auf dem Gerät des Kindes**: Aregoland-App öffnen → Willkommen-Screen → **„Kind-Konto einrichten"** → QR-Scanner öffnet sich
2. **Auf deinem Eltern-Gerät**: Mein Konto → QR-Code → **„Mein Code"** → halte ihn vor die Kamera des Kind-Geräts
3. **Das Kind-Gerät** legt automatisch ein Kind-Konto an — eigene Aregoland-ID, eigenes Schlüsselpaar, mit dir als **Verwalter** verknüpft
4. **FSK wird auf 6 gesetzt** — durch dich als Verwalter, nicht über EUDI
5. **Du siehst das verknüpfte Kind** ab jetzt im Familien-Tab deiner Einstellungen — von dort steuerst du die Eltern-Einstellungen

## Eltern-Einstellungen pro Kind

Mein Konto → Einstellungen → **Familien-Tab** → wähle ein Kind:

* **Anrufe erlaubt** — wenn aus, kann das Kind keine Anrufe machen oder empfangen
* **Spitzname selbst ändern** — wenn aus, muss der Spitzname von dir gesetzt werden

(Weitere Eltern-Einstellungen kommen mit der Zeit. Ziel ist, dass du nicht alles steuerst, sondern Architektur und Defaults das Meiste schon richtig machen.)

## Wichtig zu wissen

* **Du brauchst kein eigenes Kind-Gerät** zwingend, aber empfohlen. Kinder unter 12 sollten nicht parallel auf dem gleichen Gerät wie ein Erwachsener arbeiten — Auto-Login und Cookies können verwirren.
* **Backup für das Kind-Konto** kannst nur du als Verwalter machen (über das Kind-Gerät). Bei Geräteverlust des Kind-Geräts ist nur über dein Backup wiederherstellbar.
* **Wenn das Kind 16/18 wird**: Verifikation über EUDI macht aus dem „Verwalter-geschützten" Konto ein eigenständiges Erwachsenen-Konto. Alte Aregoland-ID bleibt, FSK-Stufe wird angehoben, Verwalter-Verknüpfung gelockert (wird aufgelöst — geplant).
* **Kein zwangsläufiges Tracking**: Du kannst sehen, dass Aktivität läuft (Online-Status), aber **nicht inhaltlich was** passiert. Wenn du als Eltern Bedenken hast, ist Gespräch mit dem Kind die richtige Antwort, nicht heimliches Mitlesen — geht hier eh nicht.

## Häufige Fragen

Mein Kind ist 8, soll Aregoland nutzen — geht das?
Ja, mit Kind-Konto. FSK 6 ist Standard, viele Funktionen sind freigeschaltet, soziale Profil-Felder erst ab 16. Du als Eltern kontrollierst Anrufe und Kontaktanlage.

Was wenn mein Kind 13 ist und mehr Funktionen will?
FSK 12 schaltet weitere Funktionen frei. Ohne EUDI-Verifikation (Kind hat keine Wallet) bleibt es im Kind-Modus — die Stufe wird also vom Verwalter gesetzt, nicht über staatliche Verifikation. Wenn euer Kind 13 ist, kannst du als Eltern entscheiden FSK 12 zuzulassen.

Wie schütze ich mein Kind vor Cybermobbing?
Architektonisch durch Block-Funktion (siehe `Bedienung/4 Post.md`) und Notfall-Anlaufstelle. Inhaltlich durch Gespräche und Aufmerksamkeit — Aregoland scannt keine Inhalte, das ist nicht unser Job.

Mein Kind chattet mit jemandem, der mir komisch vorkommt — was tun?
Dein Kind hat Einblick (es chattet ja selbst), du nicht. Was du tun kannst:
1. Mit dem Kind reden — direkt, offen, ohne Drama.
2. Wenn nötig: Kontakt aus der Liste deines Kindes entfernen (du als Verwalter kannst Kontakte verwalten).
3. Bei akuter Gefahr: Polizei. Behörden erfragen den EUDI-Hash über Aregoland und können die Person identifizieren.
4. Erinnere dein Kind an die Notfall-Anlaufstelle.

Kann ich die Anrufe meines Kindes mithören?
Nein. Anrufe sind Ende-zu-Ende verschlüsselt. Aufnahmen brauchen Zustimmung aller Teilnehmer.

Kann ich die Chats meines Kindes lesen?
Nein. Chats sind verschlüsselt. Wenn du das Gerät selbst entsperrst und die App offen ist, siehst du natürlich was auf dem Bildschirm ist — wie bei jeder App. Aber Aregoland zeigt dir nicht „die Chats deines Kindes" auf deinem Gerät.

Wie merkt mein Kind dass es eine Notfall-Anlaufstelle gibt?
Geplant: in einer kindgerechten, immer sichtbaren Stelle in der App, die niemand übersehen kann. Sobald die Funktion live ist, beschreiben wir das hier konkret.

Was wenn ich das Vertrauen meines Kindes verloren habe und es mich aussperrt?
Du bleibst Verwalter, kannst aber technisch nicht alles erzwingen — z.B. Notfall-Anlaufstelle nicht sperren. Aregoland ist hier kein Werkzeug zur Familien-Krisen-Bewältigung, sondern eine Plattform mit klar definierten Grenzen. Bei tieferen Konflikten → Familien-Beratung suchen.

Kann mein Kind selbst eine Schuld-Aktion machen wenn es etwas Falsches getan hat?
Aktuell: keine spezielle Kind-Selbstmelde-Funktion. Geplant: ein Schul-Melde-Button im Klassenraum (siehe `Bedienung/8 Räume.md`). Allgemein: über den normalen Support-Chat (`Bedienung/2.3 Hilfe.md`).

Kann mein Kind in den Politik-Räumen mitmachen?
Nein, Politik-Räume sind explizit für EUDI-verifizierte Erwachsene. Sehr wahrscheinlich FSK 18.

Was wenn ich getrennt lebe und Co-Verwaltung mit dem anderen Elternteil will?
Mehrere Verwalter pro Kind sind technisch vorgesehen (DB-Tabelle erlaubt das), die UI zur Hinzufügung kommt aber noch. Aktuell ein Verwalter pro Kind. Wir bauen das aus.

Mein Teenager will Aregoland nutzen ohne dass ich Verwalter bin — geht das?
Mit EUDI-Verifikation (sobald Wallet allgemein verfügbar) und passender FSK-Stufe ja. Bis dahin: ohne EUDI bleibt FSK auf 11 (unbestätigt), und wer ein Kind-Konto hat, hat einen Verwalter. Eltern ↔ Teenager-Übergang gestaltet sich progressiv mit EUDI.

Wer hat sich das Konzept ausgedacht?
Aras, der Gründer von Aregoland. Er ist alleinerziehender Vater von zwei Mädchen (9 und 7). Die Kompromisslosigkeit der Notfall-Anlaufstelle stammt aus genau dieser persönlichen Erfahrung — kein Eltern-Override, weil sonst der Schutz wertlos wäre.
