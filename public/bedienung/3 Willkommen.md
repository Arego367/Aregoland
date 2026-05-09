# Willkommen

## Was ist das?

Der Willkommen-Bereich ist das Erste was du siehst, wenn du Aregoland zum ersten Mal startest oder wenn du auf einem neuen Gerät startest. Hier entscheidest du: neues Konto anlegen, ein bestehendes Konto wiederherstellen, oder ein Kind-Konto einrichten.

## Was kann ich damit machen?

* **Ein neues Aregoland-Konto anlegen** — bekommst eine eigene Aregoland-ID und kannst direkt loslegen
* **Ein bestehendes Konto wiederherstellen** — wenn du dein Gerät gewechselt hast oder es kaputt ging
* **Ein Kind-Konto einrichten** — auf dem Gerät deines Kindes, mit deinem Eltern-QR-Code
* **Sprache wählen** — bevor du anfängst, die App auf deine Sprache stellen

## Wie funktioniert's?

### Sprache wählen

Oben rechts im Willkommen-Screen ist ein Sprach-Umschalter. Wähle deine Sprache aus, der ganze Screen wird sofort übersetzt. Aktuell verfügbar: Deutsch, Englisch, Litauisch — weitere Sprachen kommen.

### Neues Konto anlegen

Tippe auf **„Neu anfangen"**. Du gehst durch ein paar Schritte:

1. **Intro-Bildschirm** — kurze Erklärung was passiert.
2. **Name eingeben** *(optional)* — dein Anzeigename. Du kannst das überspringen, dann wird deine Aregoland-ID als Name verwendet. Du kannst den Namen später jederzeit ändern.
3. **Schlüssel werden erzeugt** — Aregoland erzeugt direkt auf deinem Gerät ein kryptografisches Schlüsselpaar. Daraus wird deine Aregoland-ID berechnet (Format: `AC-XXXX-XXXXXXXX`). Das passiert komplett auf dem Gerät, kein Server bekommt deinen Privat-Schlüssel zu sehen.
4. **Backup-Schritt** — du siehst deine Aregoland-ID, einen QR-Code und einen Wiederherstellungs-Schlüssel als Text. **Speichere den Schlüssel** — als Datei (Download-Button) oder kopiere ihn ins Clipboard. Setze den Haken: „Ich habe meinen Schlüssel gesichert". Erst dann ist der **Starten**-Button aktiv.
5. **Fertig** — du landest direkt auf dem Startbildschirm und kannst loslegen.

### Konto wiederherstellen (mit EUDI)

Tippe auf **„Wiederherstellen"**. Im Wiederherstellungs-Bildschirm:

1. **EUDI-Hash eingeben** — die Prüfnummer aus deiner EU Digital Identity Wallet. Aregoland fragt damit nach: gibt es ein Konto, das mit diesem EUDI-Hash registriert ist?
2. **Antwort vom Server** — wenn ja: deine Aregoland-ID, deine FSK-Stufe und dein Abo-Status werden zurückgegeben. Aregoland erzeugt einen neuen Schlüssel, behält aber die alte Aregoland-ID — deine Kontakte und Räume sind weiter da.
3. **Cloud-Backup einspielen** *(falls vorhanden, mit Abo)* — Aregoland prüft ob ein Cloud-Backup existiert und lädt es runter. Verschlüsselt von deinem EUDI-Hash, wird auf dem Gerät entschlüsselt. Du siehst danach eine Liste deiner wiederhergestellten Räume und welche Kontakte gerade online sind.
4. **Weiter zur App** — fertig, alles wieder da.

### Konto wiederherstellen (mit Recovery-Schlüssel)

Im selben Wiederherstellen-Bildschirm gibts unten auch das alte Format: **Recovery-Key einfügen** (der Base64-Text aus dem Backup-Schritt beim ersten Anlegen). Funktioniert auch ohne EUDI, aber ohne Cloud-Restore. Ist eine Notlösung für Konten die ohne EUDI angelegt wurden.

### Was wenn der EUDI-Hash zu zwei AregoIDs gehört?

Kann passieren, wenn jemand zwei Geräte parallel registriert hat. Du siehst einen Konflikt-Dialog mit beiden AregoIDs. Wähle das richtige aus, oder schreib uns an den Support — wir helfen weiter.

### Kind-Konto einrichten

Auf dem Gerät deines Kindes:

1. Tippe auf **„Kind-Konto einrichten"**.
2. Der **QR-Scanner** öffnet sich.
3. Auf deinem Eltern-Gerät: gehe in „Mein Konto" → „QR-Code" → **„Mein Code"** zeigt deinen QR. Halte ihn vor die Kamera des Kind-Geräts.
4. Das Kind-Gerät erkennt deinen Eltern-Code und legt ein **Kind-Konto** an: eigene Aregoland-ID, eigenes Schlüsselpaar, mit dir als **Verwalter** verknüpft.
5. **FSK-Stufe automatisch auf 6** — passende Stufe für jüngere Kinder, vorausgesetzt durch dich als Verwalter, nicht durch EUDI.
6. Das Kind kann direkt loslegen, du als Eltern siehst die Verknüpfung sofort in deinem Familien-Bereich.

Mehr zur Architektur und Eltern-Funktionen siehe `Bedienung/Kinderschutz.md`.

## Wichtig zu wissen

* **Schlüssel nur auf deinem Gerät:** beim Konto-Anlegen verlässt dein Privat-Schlüssel nie das Gerät. Nicht mal Aregoland-Server sehen ihn. Das ist die Basis für alle Verschlüsselung.
* **Aregoland-ID ist endgültig:** wenn du ein neues Konto anlegst, bekommst du eine Aregoland-ID die für immer deine ist. Keine Mehrfach-Konten gewünscht — die EUDI-Pflicht später wird Mehrfach-Konten verhindern.
* **Recovery-Schlüssel sichern:** wenn du **kein** EUDI hast, ist der Recovery-Schlüssel der einzige Weg zurück bei Geräteverlust. Kopiere ihn in einen Passwort-Manager oder drucke ihn aus.
* **EUDI ist der einfachere Weg zurück:** wer EUDI nutzt, braucht sich keinen Schlüssel zu merken — die EU-Wallet ersetzt das. Wir empfehlen EUDI sobald sie für dich verfügbar ist.
* **Kind-Konten ohne EUDI:** Kinder haben (noch) keine EUDI-Wallet. Schutz und Identität laufen über den Verwalter (Eltern). Beim Geräteverlust eines Kind-Kontos kann der Verwalter das Konto auf einem neuen Gerät wieder einrichten.
* **Du brauchst Internet beim Anlegen:** Konto-Erstellung selbst ist offline möglich (alles auf dem Gerät), aber für Verzeichnis, Verwalter-Verknüpfung und FSK-Server-Sync brauchst du eine Verbindung.

## Häufige Fragen

Was ist eine Aregoland-ID und warum ist die wichtig?
Deine Aregoland-ID ist deine Aregoland-Adresse — wie eine Telefonnummer, nur eindeutig und unveränderlich. Format: `AC-XXXX-XXXXXXXX`. Über die finden dich Kontakte, sie steht im QR-Code, und sie ist der Anker für Backup und Wiederherstellung.

Muss ich meinen echten Namen angeben?
Nein. Der Name beim Anlegen ist optional und kann ein Spitzname sein. Du kannst ihn auch leer lassen — dann ist deine Aregoland-ID der Anzeigename. Pseudonymität ist Teil des Aregoland-Konzepts.

Was ist EUDI?
Die EU Digital Identity Wallet ist die offizielle Identitäts-App der EU. Aregoland nutzt sie für **Altersverifikation** (FSK 12/16/18) und als **Wiederherstellungsschlüssel** — du brauchst dir keinen Recovery-Key zu merken. Mehr in `Bedienung/EUDI.md`.

Ich habe meinen Recovery-Schlüssel verloren — was nun?
Wenn du **kein** EUDI hinterlegt hattest: dein Konto ist nicht wiederherstellbar, du musst neu anfangen. Deshalb empfehlen wir: entweder EUDI nutzen (sobald verfügbar) oder Recovery-Schlüssel an einem sicheren Ort aufheben.

Mein Kind hat sein Handy verloren — kommt sein Konto zurück?
Ja. Du als Verwalter kannst auf dem neuen Kind-Gerät den Willkommen-Flow neu durchlaufen, das Kind-Konto wieder verknüpfen, und falls Cloud-Backup vorhanden, werden Daten zurückgespielt. Details siehe `Bedienung/Kinderschutz.md`.

Was passiert wenn ich „Neu anfangen" wähle, obwohl ich schon ein Konto hatte?
Du bekommst ein **frisches** Konto mit einer neuen Aregoland-ID. Dein altes Konto bleibt unberührt — niemand kann es ohne deinen Schlüssel öffnen, aber du kannst ohne Wiederherstellung auch nicht ran. Wenn du dein altes meintest, lieber „Wiederherstellen" wählen.

Warum ist der Sprachumschalter ganz oben?
Wir wollen, dass du Aregoland in deiner Sprache anlegst. Standard ist die Sprache deines Geräts, aber du kannst sie hier sofort umstellen, bevor du dich registrierst.

Werden meine Daten beim Neuanlegen schon irgendwo gespeichert?
Nur lokal auf deinem Gerät. Erst wenn du etwas an einen Server schickst (z.B. EUDI registrieren, ins Verzeichnis eintragen, Verwalter-Verknüpfung anlegen), geht überhaupt etwas raus. Beim reinen „Konto-Anlegen" passiert alles auf deinem Gerät.

Kann ich später noch zwischen Eltern-Konto und Kind-Konto wechseln?
Nein, der Konto-Typ ist fest. Wer ein Kind-Konto eingerichtet hat, ist Kind. Wer ein Eltern/Erwachsenen-Konto hat, kann Verwalter mehrerer Kinder werden — aber nicht selbst zum Kind werden.
