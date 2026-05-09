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
* **funktionieren Erstkontakte auch wenn der Empfänger gerade offline ist** (asynchroner Schlüsselaustausch über vorab hinterlegte „Pre-Keys"),
* **rotiert der Schlüssel pro Nachricht weiter** (selbst wenn ein Schlüssel mal kompromittiert wird, sind nur einzelne Nachrichten betroffen, nicht der ganze Verlauf).

### Räume (Spaces)

Räume sind komplexer. Aktuell:

* **Verbindung zwischen Gerät und Server** ist verschlüsselt (TLS, wie bei Online-Banking)
* **Server hält die Nachrichten kurz** im Arbeitsspeicher, um sie an Mitglieder zu verteilen, die gerade offline sind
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
* **Pre-Keys** für asynchrone Erstkontakte (Einweg-Pakete, vom Server nach Verbrauch gelöscht)
* **Push-Tokens** für stille Wakeup-Pushes — keine Inhalte
* **Verwalter-Verknüpfung** für Kind-Konten — nur welche Eltern-Aregoland-ID welche Kind-Aregoland-ID verwaltet
* **Cloud-Backup-Datei** *(wenn du es nutzt)* — verschlüsselt, Server kann nichts lesen
* **Liste öffentlicher Räume** — nur Räume die der Gründer aktiv als „öffentlich auffindbar" markiert hat
* **Kurzlebiger Offline-Puffer** für Raum-Nachrichten und persönliche Inbox-Nachrichten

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
| **Server-Hack** | Server hat keine Klartexte. Hacker bekommt nur AregoIDs und öffentliche Schlüssel. |
| **Mitlesen im WLAN** | Verbindung zum Server ist TLS-verschlüsselt, Inhalte sind zusätzlich Ende-zu-Ende verschlüsselt. |
| **Behörden-Anfrage** | Aregoland kann nur Metadaten und EUDI-Hash herausgeben — keine Klartextinhalte. Behörden müssten die EUDI-Authority selbst anfragen, um die Person zu kennen. |
| **Phishing** | Aregoland nutzt kein Passwort — es gibt nichts zum Phishen. Anmeldung läuft über kryptografische Signatur, nicht über Eingabe. |
| **Geräteverlust** | Mit Backup (lokal oder Cloud): wiederherstellbar. Ohne: Daten weg, aber niemand außer dir kann sie öffnen. |
| **Man-in-the-Middle** | Pre-Keys sind ECDSA-signiert. Ein Angreifer könnte keine gefälschten Schlüssel einschleusen, ohne dass die Signatur kaputt geht. |
| **Replay (alte Nachricht erneut senden)** | Sitzungs-Schlüssel rotieren pro Nachricht (Double Ratchet). Eine alte Nachricht wäre mit dem aktuellen Schlüssel nicht mehr gültig. |

## Was Aregoland NICHT schützen kann

Sei dir dieser Grenzen bewusst:

* **Wenn dein Gerät selbst kompromittiert ist** (z.B. durch Pegasus-Spyware oder ein böses Browser-Plugin), kann der Angreifer alle Inhalte sehen, die auf deinem Gerät entstehen — Verschlüsselung passiert ja auf deinem Gerät, also auch dort lesbar.
* **Wenn du auf einen Phishing-Link** klickst oder eine bösartige Datei ausführst, kann das Gerät kompromittiert werden — gilt für jede App.
* **Wenn dein Gegenüber Inhalte abfotografiert** (Screenshot oder zweites Handy), kann Aregoland das nicht verhindern — Inhalt ist auf seinem Gerät, er macht damit was er will.
* **Wenn du dein Gerät verlierst**, ist die Person, die es findet, nur durch deine Geräte-PIN/Biometrie geschützt — Aregoland selbst hat keine zweite App-PIN (kommt vielleicht später als optionale Schicht).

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
Nein — Aregoland nutzt AregoIDs als Adresse, keine Telefonnummern. Du wirst nicht gezwungen, deine Nummer anzugeben.

Mein Anruf zeigt „TURN" als Verbindungsmodus — was heißt das?
Heißt: der direkte Weg zwischen euren Geräten ging nicht (z.B. wegen Firewall), und die Pakete laufen über einen Hilfs-Server. Auch dort ist alles verschlüsselt, niemand kann mithören. Im Anruf-Overlay erscheint dann eine gelbe Anzeige (statt grün/blau).

Was wenn ein bösartiger Aregoland-Mitarbeiter Daten abgreift?
Bei 1:1-Chats nicht möglich, weil Klartexte den Server nie sehen. Bei Räumen aktuell theoretisch möglich (siehe oben) — bis Sender Keys live sind. Operative Vorkehrung: Server-Logs, Code-Reviews, eingeschränkte Zugänge — aber kryptographisch sicher wird's erst mit Sender Keys.

Werden meine Daten an Werbenetzwerke verkauft?
Nein. Aregoland hat keine Werbung, keine Daten-Verkäufe, keine Tracker, keine Analytics. Werbung in Räumen ist nur erlaubt wenn der Nutzer sie aktiv für sich einschaltet — und auch dann nur Aregoland-eigene Werbung, nie externe Netzwerke wie Google.

Kann ich Aregoland trotz Verschlüsselung gerichtlich melden?
Ja, über das **Briefkasten-Prinzip**: Wenn jemand mit krimineller Absicht im Raum tätig ist, gibt Aregoland auf Anfrage von Behörden den **EUDI-Hash** des Gründers/Beteiligten heraus. Die Behörde fragt dann selbst die EUDI-Authority — Aregoland blockt nichts, urteilt nichts. Mehr in `Bedienung/EUDI.md` und `Bedienung/Privacy.md`.
