# Sicherheit

## Was ist das?

Dieser Bereich erklärt, **wie Aregoland deine Daten schützt** — was verschlüsselt ist, was nicht, was Aregoland kann und was bewusst nicht. Ehrliche Antworten, ohne Marketing-Sprache. Wo Grenzen sind, sagen wir das auch.

## Was schützt Aregoland?

* **Deine Nachrichten** — niemand außer du und dein Gegenüber kann sie lesen
* **Deine Anrufe** — Audio und Video sind Ende-zu-Ende verschlüsselt
* **Deine Identität** — dein Privat-Schlüssel verlässt nie dein Gerät
* **Deine Backups** — verschlüsselt, bevor sie das Gerät verlassen
* **Deine Kontakte** — liegen lokal auf deinem Gerät, nicht in einer Server-Datenbank
* **Deine Anrufhistorie und der Kalender** — lokal auf dem Gerät

## Was Aregoland NICHT kann (bewusst)

* **Aregoland kann deine Nachrichten nicht entschlüsseln** — auch nicht auf Anfrage von Behörden, weil der Schlüssel beim Server schlicht nicht existiert
* **Aregoland kann deine verlorenen Daten nicht zurückholen** — wenn du Backup-Schlüssel verlierst und kein EUDI hinterlegt hast, sind die Daten weg. Auch ein Aregoland-Mitarbeiter kann da nicht helfen.
* **Aregoland kann nicht sagen, wer welche Aregoland-Konten zur selben Person gehören** — es sei denn, du verknüpfst sie selbst über EUDI

Das ist gewollt. Würde Aregoland eines davon können, hätten Behörden, Hacker oder ein böser Mitarbeiter ein Werkzeug, mit dem sie alle Nutzer angreifen könnten. Deshalb gibt es das Werkzeug schlicht nicht.

## Wie funktioniert die Verschlüsselung?

### Direkte Chats und Anrufe (1:1)

Wenn du jemandem schreibst oder ihn anrufst:

1. **Beim Verbindungsaufbau** tauscht ihr — auf eurem Gerät — kurzlebige kryptografische Schlüssel (mathematische Werte). Aregoland-Server vermittelt das wie ein Postbote, ohne den Brief aufzumachen.
2. **Aus diesen kurzlebigen Schlüsseln** berechnet jeder von euch denselben gemeinsamen Sitzungsschlüssel (AES-256, militärischer Standard). Dieser Schlüssel ist nur in eurem Speicher, nirgendwo sonst.
3. **Jede Nachricht** wird mit diesem Schlüssel verschlüsselt, bevor sie auf die Reise geht. Nur das andere Gerät kann entschlüsseln.
4. **Nach dem Gespräch** verfallen die kurzlebigen Schlüssel — wer den Datenstrom mitgeschnitten hätte, könnte ihn auch in Zukunft nicht entschlüsseln (Forward Secrecy).

Zusätzlich nutzen wir das **Signal-Protokoll** (X3DH + Double Ratchet) — dasselbe das WhatsApp und Signal nutzen. Damit:
* **tauschen eure Geräte ihre Schlüssel direkt miteinander aus, sobald ihr verbunden seid** — der Server hebt dafür keine Schlüssel auf Vorrat auf. Ist die Gegenseite gerade aus, wartet die Nachricht bei dir, bis ihr mal gleichzeitig online seid;
* **rotiert der Schlüssel pro Nachricht weiter** (selbst wenn ein Schlüssel mal kompromittiert wird, sind nur einzelne Nachrichten betroffen, nicht der ganze Verlauf).

### Räume (Spaces)

Räume sind komplexer. Aktuell:

* **Verbindung zwischen Gerät und Server** ist verschlüsselt (TLS, wie bei Online-Banking)
* **Server verteilt die Nachrichten nur live** an die gerade erreichbaren Mitglieder und hebt nichts davon auf; wer beim Senden offline war, holt die verpassten Nachrichten beim nächsten direkten Treffen über den P2P-Schnappschuss nach
* **Direkte Ende-zu-Ende-Verschlüsselung pro Raum (Sender Keys)** — die zentrale offene Lücke. Wir bauen das gerade. Dann hat jedes Mitglied einen „Sender Key", den nur die Raum-Mitglieder kennen, und der Server sieht nur Ciphertext.

Bis dahin: Aregoland-Server **könnten theoretisch** Raum-Inhalte lesen. Wir tun es nicht und werden es nicht tun, aber die kryptografische Garantie haben wir hier noch nicht. Wer kritisch sensible Inhalte in einem Raum tauschen will, sollte das wissen — bis wir Sender Keys ausgerollt haben, gilt: Räume sind „transport-verschlüsselt", aber nicht Ende-zu-Ende. Direkte 1:1-Chats sind voll Ende-zu-Ende.

### Anrufe (Audio/Video)

* **1:1-Anrufe** nutzen WebRTC mit eingebauter Verschlüsselung (DTLS-SRTP). Audio- und Videostrom sind auf dem Weg verschlüsselt. Eine zusätzliche Schicht (Insertable Streams) — wie sie Gruppen-Calls bereits haben — kommt für 1:1-Calls noch nach.
* **Gruppen-Calls bis 7 Teilnehmer** sind direkt zwischen den Geräten (Mesh) und nutzen eine eigene Frame-Verschlüsselung (AES-256). Server vermittelt nicht den Inhalt.
* **Gruppen-Calls ab 6 Teilnehmern** wechseln auf einen Mix-Server (LiveKit). Der Mix-Server **sieht nur verschlüsselte Pakete** — der Schlüssel liegt bei den Teilnehmern. Anders als z.B. Zoom kann der Server-Betreiber nicht mithören.

### Identität

* **Dein Konto-Schlüssel** ist ein **ECDSA-P256-Schlüsselpaar**. Der **private Teil** verlässt nie dein Gerät. Der **öffentliche Teil** wird gehasht — daraus entsteht deine **Aregoland-ID**. So weiß die Welt nicht, was dein Schlüssel ist; sie sieht nur die ID.
* **Aregoland sieht nie deinen privaten Schlüssel.** Wenn du dich „anmeldest", signierst du mit dem privaten Schlüssel — der Server prüft nur die Signatur. Kein Passwort, keine Datenbank-Einträge mit Hash-Salt.
* **Daher gibt's auch kein „Passwort vergessen"** — und damit keine Angriffsfläche für Phishing oder Datenbank-Lecks.

### Backups

Wenn du ein Backup machst:

1. **Auf deinem Gerät** wird ein Schlüssel berechnet — entweder aus deinem **EUDI-Hash** (aus deiner EU-Wallet) oder aus einem **Backup-Passwort**, das nur du kennst. Mit der Methode **PBKDF2 mit 310.000 Wiederholungen** (sehr aufwendig, schützt vor Brute-Force).
2. **Damit verschlüsselt** Aregoland alle Daten **lokal** auf deinem Gerät, **bevor** auch nur ein Byte das Gerät verlässt — mit AES-GCM-256.
3. **Die Datei** geht entweder in deinen Download-Ordner oder (mit Abo) in die verschlüsselte Cloud bei Hetzner (DSGVO, Server in Deutschland).
4. **Selbst Aregoland-Mitarbeiter** könnten die Datei **nicht öffnen** — der Schlüssel ist nirgendwo bei uns.

### TURN-Server für Anrufe

Wenn dein Internet-Anschluss keine direkte Verbindung zulässt (z.B. strenge Firma-Firewall), helfen Hilfs-Server (TURN), die Pakete weiterleiten. Auch dort:
* TURN-Server **sehen nur verschlüsselte Pakete** — sie können nicht mithören
* Aregoland setzt **Nutzer-IDs nicht persistent** ein, sondern generiert pro Verbindung **zeitlimitierte HMAC-Tokens** (1 Stunde). Kein TURN-Server kennt deinen Klarnamen.

## Was Aregoland-Server speichert

Bewusst minimal:

* **Aregoland-ID** + **öffentlicher Schlüssel** — damit dich andere finden und Nachrichten an dich senden können (und du dich verifizieren kannst)
* **EUDI-Hash** *(wenn du ihn hinterlegt hast)* — als Anker für FSK-Stufe und Wiederherstellung
* **Verzeichnis-Eintrag** *(wenn du „Im Verzeichnis auffindbar" angeschaltet hast)* — Anzeigename, Aregoland-ID, öffentlicher Schlüssel; mit 7-Tage-TTL (verfällt, wenn du nicht erneuerst)
* **Push-Tokens** für stille Wakeup-Pushes — keine Inhalte
* **Verwalter-Verknüpfung** für Kind-Konten — nur welche Eltern-Aregoland-ID welche Kind-Aregoland-ID verwaltet
* **Cloud-Backup-Datei** *(wenn du es nutzt)* — verschlüsselt, Server kann nichts lesen
* **Liste öffentlicher Räume** — nur Räume die der Gründer aktiv als „öffentlich auffindbar" markiert hat
* **Kein Nachrichten-Speicher** — Raum-Nachrichten und persönliche Inbox-Nachrichten hält der Server gar nicht auf (kein Store-and-Forward). Ist die Gegenseite aus, wartet die Zustellung lokal beim Absender, bis beide mal gleichzeitig erreichbar sind.

Bewusst **nicht** gespeichert:

* Nachrichten-Inhalte (in 1:1-Chats — strikt P2P)
* Anrufhistorie
* Kalender
* Kontaktliste
* Profil-Daten (nur was im Verzeichnis steht, falls aktiviert)
* Zeitblöcke
* Geburtstage
* Chat-Verläufe
* Welche Person wem gehört hat (außer Verwalter ↔ Kind)

## Wie schützt das gegen typische Angriffe?

| Angriff | Aregoland-Schutz |
|---|---|
| **Server-Hack** | Server hat keine Klartexte. Hacker bekommt nur Aregoland-IDs und öffentliche Schlüssel. |
| **Mitlesen im WLAN** | Verbindung zum Server ist TLS-verschlüsselt, Inhalte sind zusätzlich Ende-zu-Ende verschlüsselt. |
| **Behörden-Anfrage** | Aregoland kann nur Metadaten und EUDI-Hash herausgeben — keine Klartextinhalte. Behörden müssten die EUDI-Authority selbst anfragen, um die Person zu kennen. |
| **Phishing** | Aregoland nutzt kein Passwort — es gibt nichts zum Phishen. Anmeldung läuft über kryptografische Signatur, nicht über Eingabe. |
| **Geräteverlust** | Mit Backup (lokal oder Cloud): wiederherstellbar. Ohne: Daten weg, aber niemand außer dir kann sie öffnen. |
| **Man-in-the-Middle** | Die beim Verbinden ausgetauschten Schlüssel sind mit dem Konto-Schlüssel signiert, und deine Aregoland-ID ist selbst der Fingerabdruck dieses Schlüssels. Ein Angreifer (auch der Server) kann keine gefälschten Schlüssel einschleusen, ohne dass Signatur und ID nicht mehr zusammenpassen. |
| **Replay (alte Nachricht erneut senden)** | Sitzungs-Schlüssel rotieren pro Nachricht (Double Ratchet). Eine alte Nachricht wäre mit dem aktuellen Schlüssel nicht mehr gültig. |
| **Beschlagnahme eines Nicht-Home-Geräts** | Geheim-Profile existieren ausschließlich auf dem Gerät, das sie erstellt hat. Auf jedem anderen Gerät — auch auf deinen eigenen verknüpften Geräten — gibt es weder Profil-Eintrag noch Daten. Forensische Auswertung findet schlicht nichts. |

## Schlüssel im Gerät — Software vs. Hardware

Aregoland kennt drei Schlüssel-Backends. Welches verwendet wird, hängt davon ab, **womit** du Aregoland nutzt:

* **Aregoland-Android-App (Hardware automatisch)** — der private Schlüssel wird im **Android-Keystore** angelegt, bevorzugt im **StrongBox-Sicherheitschip** (eigenes hardware-isoliertes Element auf modernen Geräten), sonst im **TEE** (Trusted Execution Environment, separater CPU-Bereich, in jedem Android-Gerät seit Jahren Pflicht). Die App nutzt den Schlüssel, kann ihn aber **nicht auslesen** — auch nicht bei Root-Zugriff. In den Geräte-Einstellungen erscheint pro Gerät ein grüner Chip „Android-Keystore" mit Sub-Badge „STRONGBOX" oder „TEE".
* **Browser/PWA mit Hardware-Schlüssel (WebAuthn, opt-in)** — beim Erst-Anlegen oder Geräte-Hinzufügen kannst du „Mit Hardware-Schlüssel sichern" anhaken. Der Schlüssel landet dann auf einem **Authenticator** (Touch&nbsp;ID, Windows Hello, YubiKey, etc.). Zum Signieren bestätigst du jedes Mal kurz am Gerät — etwas mehr Klick-Aufwand, aber bestmöglicher Browser-Schutz.
* **Browser/PWA als Software (Default)** — wer den Hardware-Toggle nicht aktiviert, läuft mit einem **Software-Schlüssel** im Browser-Storage. Sicher gegen alles, was nicht das Gerät selbst auslesen kann; bei Root-/Forensik-Zugriff aber extrahierbar. Die App zeigt das mit einem amber Warnbanner („Dieses Gerät nutzt einen Software-Schlüssel — Diebstahl-Schutz reduziert").

iOS-App (Secure Enclave) kommt mit der iOS-Hülle.

**Für dich heißt das:** Wer die Aregoland-Android-App installiert, ist **automatisch auf dem Hardware-Pfad** — du musst nichts dafür tun, kein Toggle, kein Bestätigen pro Aktion. Im Browser bleibt es bei dir, ob du den WebAuthn-Toggle nutzt.

**Verlust eines Hardware-Geräts** funktioniert anders als bei Software: weil der private Schlüssel das Sicherheitselement nie verlässt, gibt es **keinen Schlüssel-Export, keine Recovery-Datei vom Hardware-Schlüssel selbst**. Der Weg ist: Gerät via „Geräte" auf einem anderen verknüpften Gerät entfernen, neues Gerät via „Konto wiederherstellen" + EUDI-Hash anlegen. Das ist gewollt — genau das macht Hardware-Schlüssel diebstahl-sicher. Wer das Handy klaut, kann den Schlüssel **nicht** aus dem Speicher kratzen.

Bestehende Software-Konten **bleiben gültig**. Wer auf Hardware umsteigen will, fügt ein neues Gerät hinzu — der neue Schlüssel ist dann hardware-gebunden, das alte Software-Gerät kann ggf. entfernt werden. Solange du auf Software-Schlüssel läufst, schützt dich der bestehende Klon-Schutz: sobald deine Aregoland-ID einmal mit einem öffentlichen Schlüssel beim Server bekannt ist, wird jeder Anmelde-Versuch mit einem anderen Schlüssel automatisch abgelehnt — und löst den Übernahme-Versuch-Banner unten aus.

## Übernahme-Versuch erkannt — was passiert?

Sobald jemand versucht, sich mit deiner Aregoland-ID anzumelden aber nicht den richtigen privaten Schlüssel besitzt, lehnt der Server den Versuch automatisch ab und schickt parallel an alle deine eingeloggten Geräte einen Live-Hinweis: ein rotes Banner oben am Bildschirm mit Zeit und IP des Versuchsgeräts. Der Versuch wird **nicht** in einem Log gespeichert — keine Persistenz, kein Cache. Sobald deine Geräte den Hinweis empfangen oder du den Banner schließt, ist er weg.

Drei Reaktions-Buttons im Banner:

* **Ignorieren** — Banner schließen, weiter machen. Sinnvoll wenn du selbst den Versuch verursacht hast (z.B. Tipp-Fehler beim EUDI-Hash auf dem neuen Gerät).
* **Selbst-Lock** — sperrt sofort dein Konto auf diesem Gerät. Die App zeigt ein Modal „Konto gesperrt", das alles blockiert bis du deinen EUDI-Hash bestätigst. Sinnvoll als Sicherheitsreflex, wenn du nicht weißt was los ist. Reaktivierung passiert lokal auf dem Gerät — kein Server-Roundtrip, deine Daten gehen nicht verloren.
* **Notfall-Kontakte** — öffnet direkt die Liste der Notfall-Anlaufstellen (Polizei, Hotlines aus dem Hilfe-Bereich). Der Server-Eintrag des Versuchsgeräts inklusive der IP-Adresse hilft der Polizei bei einer Anzeige.

Was deine Sicherheit dabei stützt: der Public-Key-Check ist heute schon scharf. Aregoland erinnert sich an deinen öffentlichen Schlüssel, sobald du das erste Mal verbindest. Jeder Anmelde-Versuch mit derselben Aregoland-ID, aber einem anderen Schlüssel, fliegt automatisch raus — und löst den Banner auf deinen anderen Geräten aus. Hardware-Schlüssel (siehe oben) verschärfen das nochmal: dann kann ein Angreifer ohne den Hardware-Chip den Schlüssel nicht mal probieren.

## Geheim-Profile — was sie schützen

Wenn du ein abgespaltenes Profil als „versteckt" markierst, behandelt Aregoland es als eigenständige Identität, deren Existenz nur das Gerät kennt, auf dem sie angelegt wurde. Andere Geräte deiner Person bekommen kein Profil-Update, kein localStorage-Eintrag, keine UI-Spur. Die Profile-Liste wird bewusst nicht zwischen deinen Geräten synchronisiert.

Reaktivierung („Sichtbar machen") des versteckten Profils erfordert die Eingabe deines EUDI-Hashes — der Vergleich passiert lokal auf dem Gerät, der Hash wird nicht ans Backend gesendet.

Use Case Whistleblower / Journalist: Du legst auf einem Laptop in einem anderen Land ein Geheim-Profil an. Auf deinem Handy taucht es nie auf. Wird das Handy beschlagnahmt, finden Forensiker nichts; das Geheim-Profil ist auf dem Laptop, geschützt durch die Geräte-Hardware und deinen EUDI-Hash. Kommt eine Nachricht ans Geheim-Profil während der Laptop offline ist, hält der Aregoland-Server nichts vor — die Zustellung wartet beim Absender, bis Laptop und Absender mal gleichzeitig erreichbar sind; der Server kann den Inhalt ohnehin nicht lesen und auch nicht erkennen, ob es ein Geheim-Profil ist, weil er nur die Aregoland-ID sieht, nicht den `is_hidden`-Status.

## Was Aregoland NICHT schützen kann

Sei dir dieser Grenzen bewusst:

* **Wenn dein Gerät selbst kompromittiert ist** (z.B. durch Pegasus-Spyware oder ein böses Browser-Plugin), kann der Angreifer alle Inhalte sehen, die auf deinem Gerät entstehen — Verschlüsselung passiert ja auf deinem Gerät, also auch dort lesbar.
* **Wenn du auf einen Phishing-Link** klickst oder eine bösartige Datei ausführst, kann das Gerät kompromittiert werden — gilt für jede App.
* **Wenn dein Gegenüber Inhalte abfotografiert** (Screenshot oder zweites Handy), kann Aregoland das nicht verhindern — Inhalt ist auf seinem Gerät, er macht damit was er will.
* **Wenn du dein Gerät verlierst**, ist die Person, die es findet, durch deine Geräte-PIN/Biometrie geschützt — und optional zusätzlich durch die Aregoland-App-Sperre (siehe unten).

## App-Sperre (Biometrie oder PIN, freiwillig)

Aregoland startet standardmäßig **ohne** zusätzliche Sperre — wenn du die App öffnest, bist du sofort drin. Das ist Absicht: die meisten Geräte haben schon eine eigene Sperre (PIN, Fingerabdruck, Gesicht), und eine zweite Sperre nervt, wenn man sie nicht ausdrücklich will.

Wenn du **doch** eine zweite Hürde haben willst, kannst du sie selbst einschalten: Einstellungen → „Privatsphäre & Sicherheit" → „App-Sperre". Es gibt zwei Faktoren, beide unabhängig:

* **Biometrie** — Touch ID, Face ID, Windows Hello oder Android-Biometrie. Aregoland fragt einmal beim Einschalten zur Bestätigung. Beim nächsten App-Start versucht die App die Biometrie automatisch. Funktioniert nur, wenn dein Gerät das anbietet — sonst bleibt der Schalter grau.
* **PIN** — du vergibst eine eigene PIN (mindestens 4 Ziffern). Sie wird **nicht** im Klartext gespeichert, sondern als PBKDF2-Hash mit zufälligem Salt auf deinem Gerät abgelegt. Selbst wer den Browser-Speicher liest, kann sie nicht auslesen.

Ist eine Sperre aktiv, blockiert Aregoland beim Start die App, bis du dich bestätigt hast. Ohne Sperre bleibt alles wie bisher.

Was die App-Sperre **nicht** ist:

* **Kein Schutz deines Kontos** — wer deinen EUDI-Hash hat, kommt über ein anderes Gerät trotzdem rein. Für den Identitäts-Schutz gibt es den Hardware-Schlüssel und EUDI.
* **Kein Server-Reset, aber ein eigener Weg zurück** — vergisst du die PIN und hast keine Biometrie, gibst du auf dem Sperr-Bildschirm über „Ich komme nicht mehr rein" deinen EUDI-Nachweis ein; gehört er zu deinem Konto, wird die Sperre auf diesem Gerät entfernt (deine Daten bleiben erhalten). Nur dein eigener Nachweis öffnet sie — niemand sonst, keine Hintertür. Verlierst du den Nachweis, kann dich auch niemand mehr reinlassen.
* **Wirkt nur auf diesem Gerät** — andere verknüpfte Geräte sind unberührt. Für jedes Gerät separat einschalten.

## Häufige Fragen

Kann Aregoland meine Chats mitlesen?
Bei 1:1-Chats: nein. Verschlüsselung passiert auf den Endgeräten. Bei Räumen: aktuell theoretisch ja (wir sehen verschlüsselten Verkehr und müssen ihn kurz im Speicher halten); echte Ende-zu-Ende-Verschlüsselung für Räume kommt mit Sender Keys. Bis dahin gilt: wir tun es nicht, aber kryptographisch garantiert ist es noch nicht.

Was ist Forward Secrecy?
Wenn ein Angreifer heute deinen verschlüsselten Datenstrom mitschneidet und in einem Jahr deinen Schlüssel klaut, könnte er trotzdem die alten Nachrichten nicht entschlüsseln, weil die Sitzungsschlüssel von damals längst gelöscht sind. Aregoland nutzt Forward Secrecy.

Was passiert beim Löschen eines Chats?
Auf deinem Gerät wird der Verlauf gelöscht. Beim Empfänger bleibt er, sofern du nicht „Für beide löschen" gewählt hast. Server hat keine Kopie zum Löschen — er hatte ja nie eine.

Was wenn mein Handy geklaut wird?
* Mit Backup + EUDI/Passwort: kein Problem, neues Gerät, einspielen, alles da.
* Ohne Backup: Daten weg.
* Der Dieb braucht deine Geräte-PIN/Biometrie, um an Aregoland zu kommen — Aregoland selbst hat aktuell keine zweite App-PIN. Wenn dein Geräte-Schutz schwach ist (kein Passcode), könnte der Dieb alle deine Inhalte lesen, sobald er das Gerät entsperrt hat. Aregoland nutzt für sensitive Schlüssel den **Sicherheits-Speicher** des Geräts, wo verfügbar.

Schützt Aregoland vor Pegasus oder anderer Staats-Spyware?
Ehrlich: nein, das kann keine App. Pegasus läuft auf der Geräte-Ebene und kann alles sehen, was auf deinem Bildschirm ist und was du tippst — egal welche App. Was Aregoland tun kann: Verschlüsselung beim Transport. Was Aregoland nicht kann: das Gerät selbst absichern. Dafür sind Apple und Google zuständig.

Was passiert mit Offline-Nachrichten?
Sie warten **als verschlüsseltes Paket auf deinem Sender-Gerät**, bis dein Empfänger online geht (eventuell durch eine stille Push-Wakeup-Nachricht aufgewachsen — die enthält keine Inhalte). Erst dann fließt die Nachricht direkt zwischen den Geräten. Aregoland-Server speichert sie nicht.

Wie stark ist die Verschlüsselung?
* AES-GCM-256 (für Inhalte): wird von der NSA für Top Secret zugelassen
* ECDSA P-256 (für Identität und Signaturen): NIST-Standard, weltweit verbreitet
* ECDH P-256 (für Schlüsselaustausch): mathematisch eng verbunden mit ECDSA
* PBKDF2 mit 310.000 Wiederholungen (für Backup-Passwörter): NIST-Empfehlung übertroffen
* Signal Protocol (X3DH + Double Ratchet): Industriestandard, Open Source, peer-reviewed

Knackbar: nur durch Quantencomputer in fernerer Zukunft, oder durch Schwachstellen in den Algorithmen, die noch nicht bekannt sind. Beides nicht akut.

Wer kontrolliert die Aregoland-Server?
Aktuell wir (das Aregoland-Team), Standort Hetzner Deutschland, DSGVO. Self-Hosted (eigene Server für Schulen, Firmen, Gemeinden) ist geplant — dann kontrollierst du selbst.

Ist Aregoland Open Source?
Ja, AGPL-3.0. Du kannst den Code auf forgejo.aregoland.de einsehen, prüfen, fork-en. Damit kann jeder unabhängig nachschauen, ob die Verschlüsselung tatsächlich so funktioniert wie beschrieben.

Werden Telefonnummern verarbeitet?
Nein — Aregoland nutzt Aregoland-IDs als Adresse, keine Telefonnummern. Du wirst nicht gezwungen, deine Nummer anzugeben.

Mein Anruf zeigt „TURN" als Verbindungsmodus — was heißt das?
Heißt: der direkte Weg zwischen euren Geräten ging nicht (z.B. wegen Firewall), und die Pakete laufen über einen Hilfs-Server. Auch dort ist alles verschlüsselt, niemand kann mithören. Im Anruf-Overlay erscheint dann eine gelbe Anzeige (statt grün/blau).

Was wenn ein bösartiger Aregoland-Mitarbeiter Daten abgreift?
Bei 1:1-Chats nicht möglich, weil Klartexte den Server nie sehen. Bei Räumen aktuell theoretisch möglich (siehe oben) — bis Sender Keys live sind. Operative Vorkehrung: Server-Logs, Code-Reviews, eingeschränkte Zugänge — aber kryptographisch sicher wird's erst mit Sender Keys.

Werden meine Daten an Werbenetzwerke verkauft?
Nein. Aregoland hat keine Werbung, keine Daten-Verkäufe, keine Tracker, keine Analytics. Werbung in Räumen ist nur erlaubt wenn der Nutzer sie aktiv für sich einschaltet — und auch dann nur Aregoland-eigene Werbung, nie externe Netzwerke wie Google.

Kann ich Aregoland trotz Verschlüsselung gerichtlich melden?
Ja, über das **Briefkasten-Prinzip**: Wenn jemand mit krimineller Absicht im Raum tätig ist, gibt Aregoland auf Anfrage von Behörden den **EUDI-Hash** des Gründers/Beteiligten heraus. Die Behörde fragt dann selbst die EUDI-Authority — Aregoland blockt nichts, urteilt nichts. Mehr in `Bedienung/EUDI.md` und `Bedienung/Privacy.md`.
