# Kontakte

## Was ist das?

Die Kontakte-Kachel ist dein persönliches Adressbuch innerhalb von Aregoland. Hier siehst du alle Personen, die du zu deinen Kontakten hinzugefügt hast, kannst sie suchen, in Listen organisieren und neue Kontakte hinzufügen — entweder per QR-Code oder über die Suche im öffentlichen Verzeichnis.

## Was kann ich damit machen?

* **Deine Kontakte sehen** — alle, oder nach Listen sortiert
* **Neuen Kontakt per QR-Code hinzufügen** — Kamera-Scan
* **Neuen Kontakt per Kurzcode hinzufügen** — 11 Zeichen eintippen
* **Im öffentlichen Verzeichnis suchen** — Personen finden, die das aktiviert haben
* **Kontakte in Listen organisieren** — Familie, Schule, Arbeit, eigene
* **Kontakte blockieren** — siehe `Bedienung/4 Post.md`
* **Profil eines Kontakts ansehen** — Name, Aregoland-ID, freigegebene Felder

## Wie funktioniert's?

### Kontakte-Liste öffnen

Auf dem Startbildschirm tippe auf die **Kontakte-Kachel** (Personen-Symbol). Du siehst deine Kontaktliste, alphabetisch sortiert. Oben gibts Tabs für deine Listen — Standard ist „Freunde", weitere Listen kannst du anlegen.

### Einen neuen Kontakt per QR-Code hinzufügen

Tippe oben auf **„Hinzufügen"** → Tab „Hinzufügen" → **„QR-Code scannen"**. Die Kamera öffnet sich. Lass dir vom Gegenüber den QR-Code zeigen (er findet ihn unter „Mein Konto" → „QR-Code" → „Mein Code"). Halte ihn vor die Linse — der Kontakt wird sofort gespeichert. Im selben Moment bekommt **die Gegenseite deinen Kontakt automatisch** zurück, ohne dass sie scannen muss.

### Einen neuen Kontakt per Kurzcode hinzufügen

Wenn ihr nicht zusammen seid (z.B. am Telefon): Tippe „Hinzufügen" → Tab „Hinzufügen" → **Kurzcode-Feld**. Der Gegenüber sagt dir seine 11 Zeichen, du gibst sie ein, fertig. Code gilt 1 Stunde, ist nur einmal einlösbar.

### Deinen eigenen QR-Code / Kurzcode zeigen

Im Hinzufügen-Dialog → Tab **„Mein Code"**. Du siehst deinen QR-Code (10 Min gültig) und einen Kurzcode (1h gültig, einmal einlösbar). Beide kannst du teilen — den QR per Bildschirm zeigen, den Kurzcode am Telefon durchgeben.

### Im öffentlichen Verzeichnis suchen

Im Hinzufügen-Dialog → Tab „Hinzufügen" → **Suchfeld**. Tippe einen Namen oder Teil einer Aregoland-ID (mindestens 4 Zeichen). Aregoland zeigt Profile aus dem öffentlichen Verzeichnis. Eigene Kontakte und du selbst werden automatisch ausgeblendet.

**Wichtig:** Im Verzeichnis findest du nur Leute, die unter „Einstellungen → Privatsphäre → Im Verzeichnis auffindbar" das angeschaltet haben. Kind-Konten sind **nie** im Verzeichnis. Der Default ist eher zurückhaltend — wenn du gefunden werden willst, schalte es selbst an.

### Einen Kontakt in eine Liste packen

Tippe auf einen Kontakt → **Detail-Dialog** öffnet sich → Button **„Zu Liste hinzufügen"** → wähle eine Liste oder lege eine neue an. Ein Kontakt kann in mehreren Listen sein. In der Kontakte-Liste oben filterst du dann per Tab-Klick auf eine Liste.

### Profil eines Kontakts ansehen

Tippe auf einen Kontakt. Du siehst alles, was dieser Kontakt für dich freigegeben hat — Name, Aregoland-ID, ggf. Telefon, Adresse, soziale Links. Was du nicht siehst, hat der Kontakt für dich nicht freigegeben (siehe `Bedienung/Privacy.md`).

### Einen Kontakt löschen

Detail-Dialog → drei Punkte → „Kontakt löschen". Entfernt nur deine lokale Speicherung. Du tauchst aber weiter in seinem Adressbuch auf, solange er dich nicht ebenfalls löscht.

## Wichtig zu wissen

* **Adressbuch ist auf deinem Gerät:** Aregoland speichert keine zentrale Kontakt-Datenbank. Deine Kontakte liegen lokal auf deinem Handy/Laptop. Wer auch immer den Server hackt, findet deine Kontaktliste nicht — sie ist da nicht.
* **Beim Hinzufügen läuft der Austausch beidseitig automatisch:** Wenn du den Code von Bob scannst, hat Bob dich auch sofort als Kontakt — er muss nichts tun. Praktisch und schnell.
* **Codes haben ein Ablaufdatum:** QR-Code 10 Minuten, Kurzcode 1 Stunde. Damit ein Code, der in fremde Hände gerät (z.B. weil ein Foto vom Bildschirm hängenblieb), nicht ewig nutzbar ist.
* **Verzeichnis ist Opt-in:** Wer **nicht** „Im Verzeichnis auffindbar" angeschaltet hat, taucht nirgends in der Suche auf. Das ist der Default — Aregoland ist Privacy-First, du entscheidest aktiv ob du gefunden werden willst.
* **Kein automatischer Sync mit Geräte-Adressbuch:** Aregoland importiert **nicht** dein Telefon-Adressbuch und schickt keine Telefonnummern an einen Server. Bewusste Entscheidung — andere Apps tun das, Aregoland nicht.
* **Backup nimmt deine Kontakte mit:** Wenn du ein Backup machst (Mein Konto → Backup), ist die Kontaktliste inklusive Listen-Zuordnung dabei. Bei Geräte-Wechsel wieder einspielen, alles ist da.
* **Kind-Konten:** Eltern (Verwalter) müssen Kontakte für ein Kind hinzufügen. Das Kind selbst kann nicht eigenständig Kontakte hinzufügen.

## Häufige Fragen

Wie schnell ist QR-Code-Hinzufügen?
Sekunden. Halt die Kamera vor den Code, gespeichert. Beide Seiten haben sich gegenseitig danach.

Was ist sicherer — QR oder Kurzcode?
Beide sind sicher, aber unterschiedlich praktisch. QR ist physisch — wer den Code sieht, hat ihn nur 10 Minuten. Kurzcode ist digital teilbar — passt fürs Telefonieren, nur einmal einlösbar, 1 Stunde gültig. Such dir aus, was passt.

Kann jemand meinen QR-Code abfangen und sich als mich ausgeben?
Nein. Im Code stehen nur dein öffentlicher Schlüssel und deine Aregoland-ID — kein Geheimnis. Wer den Code scannt, kann dich nur als Kontakt hinzufügen. Er kann sich nicht für dich anmelden.

Was passiert wenn der gleiche Kurzcode zweimal versucht wird?
Der zweite Versuch wird abgelehnt. Kurzcodes sind „single-use" — sobald jemand sie eingelöst hat, sind sie weg.

Kann ich Kontakte importieren aus meinem Telefon-Adressbuch?
Nein, by Design. Aregoland importiert keine externen Adressbücher und schickt keine Telefonnummern an Server. Wer dich kennen soll, scannt deinen QR oder gibt deinen Kurzcode ein.

Kann mich jemand finden ohne dass ich es will?
Nur wenn du „Im Verzeichnis auffindbar" angeschaltet hast. Default aus. Wenn aus, ist deine Aregoland-ID per Suche nicht findbar — du bist nur über deinen QR-Code/Kurzcode erreichbar, den du aktiv teilst.

Sehen meine Kontakte automatisch alle meine Daten?
Nein. Sie sehen nur die Felder, die du in „Einstellungen → Privatsphäre → Profil-Sichtbarkeit" für sie freigegeben hast (alle Kontakte / bestimmte Listen / niemand). Mehr in `Bedienung/Privacy.md`.

Wie lege ich eine eigene Kontaktliste an (z.B. „Schule")?
Im Kontakt-Detail-Dialog → „Zu Liste hinzufügen" → Plus-Symbol bzw. „Neue Liste" → Name eingeben. Die Liste taucht oben als Tab auf, du kannst beliebig viele Kontakte rein packen.

Mein Kontakt zeigt keine Aregoland-ID, sondern nur einen Namen — was passiert da?
Aregoland zeigt den Anzeigenamen, den der Kontakt selbst gewählt hat. Die Aregoland-ID liegt im Hintergrund. Im Kontakt-Detail siehst du sie ausgeschrieben.

Was passiert wenn ein Kontakt seine Aregoland-ID aufgibt (Konto-Neustart)?
Sein Eintrag bei dir bleibt mit der alten Aregoland-ID — eine Nachricht an die alte Aregoland-ID kommt nicht mehr durch. Wenn er dich neu hinzufügen will, scannst du einfach seinen neuen QR-Code. Mit EUDI wird die Verknüpfung später Personen-genau, auch über Neustarts hinweg.

Wer kann mich blockieren / wie sehe ich, dass jemand mich blockiert hat?
Aktuell merkst du beim Senden nichts — die Nachricht geht raus, kommt aber nicht an. Geplant ist eine Anzeige „Diese Person hat dich blockiert" — bewusst gegen Ghosting. Mehr in `Bedienung/4 Post.md`.

Sehe ich, wann ein Kontakt mich hinzugefügt hat?
Aregoland speichert das Datum lokal („addedAt") — sichtbar im Detail. Das ist nur deine Sicht; der Kontakt sieht ein eigenes Datum.

Wo kommt der Name in meinem Adressbuch her?
Aus dem öffentlichen Profil des Kontakts (sein Vor-/Nachname oder Spitzname). Wenn er den ändert, aktualisiert sich der Name in deiner Liste beim nächsten Sync.
