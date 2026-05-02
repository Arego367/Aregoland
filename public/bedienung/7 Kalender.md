# Kalender

## Was ist das?

Der Kalender ist dein persönlicher Terminplaner — Monats- oder Tage-Ansicht, farbige Termine, Geburtstage, frei einstellbarer Wochen-Rhythmus. Du kannst deinen Lebensrhythmus als „Zeitblöcke" einzeichnen (Arbeitszeiten, Sport, Schlaf), Termine an Kontakte einladen und Erinnerungen einrichten, die auch dann ankommen, wenn die App geschlossen ist.

## Was kann ich damit machen?

* **Termine sehen** — als Monatsblatt oder als Tage-Ansicht mit 1 bis 8 Tagen nebeneinander
* **Termine anlegen** — mit Datum, Uhrzeit, Erinnerung, Wiederholung, Farbe, Adresse, Notiz
* **Termine wiederholen lassen** — täglich, wöchentlich, monatlich, jährlich oder eigene Intervalle (z.B. „alle 36 Tage")
* **Kontakte einladen** — sie können zusagen, vielleicht oder ablehnen
* **Erinnerungen** — auch wenn die App zu ist
* **Geburtstage** sehen — aus deinen Kontakten oder selbst eingetragen
* **Zeitblöcke einzeichnen** — Arbeitszeit, Schule, Sport als farbige Hintergrund-Schichten
* **Termine aus Räumen sehen** — Familien-Termine, Schul-Stundenplan als zuschaltbare Layer
* **Suchen** im Kalender
* **Ganztags-Termine**
* **Eigene Farben** für Termine

## Wie funktioniert's?

### Kalender öffnen

Auf dem Startbildschirm tippe auf die **Kalender-Kachel**. Du kommst standardmäßig in die Monatsansicht.

### Zwischen Monat und Tage-Ansicht wechseln

Oben gibts zwei Tabs: **Monat** und **Tage**.

* **Monat**: 7 Spalten Mo–So, Termine als farbige Pillen pro Tag, heutiger Tag mit blauem Ring.
* **Tage**: Frei konfigurierbar, 1 bis 8 Tage gleichzeitig sichtbar. Tipp **zweimal** auf den Tage-Tab, um die Einstellungen zu öffnen — Anzahl Tage und welche Wochentage gezeigt werden (z.B. ohne Wochenende).

### Zwischen Monaten / Tagen blättern

Pfeile **Vor/Zurück** rechts neben dem Datum oben.

### Schnell zu einem Jahr springen

Tippe in der Monatsansicht auf die Jahreszahl → Jahres-Picker öffnet sich (1 bis 9999, ja, du kannst Termine fürs Jahr 9999 anlegen). Scroll-Auswahl, Tipp übernimmt das Jahr.

### Einen neuen Termin anlegen

In der Tages-Ansicht: tippe auf einen freien Slot. Der Termin-Dialog öffnet sich mit Startzeit auf volle Stunde gerundet.

Oder: oben das Plus-Symbol (oder im Drei-Punkte-Menü „Neuer Termin").

Im Dialog:
* **Titel** *(Pflicht)*
* **Datum + Startzeit + Endzeit** in einer Zeile. Tipp die Uhrzeit ohne Doppelpunkt ein („9" wird automatisch zu „09:00").
* **Endzeit-Schnelloptionen** — Dropdown mit +15 Min, +30 Min, +1 Std, +4 Std oder „Ganztag".
* **Ausklappbare Pillen** für: **Erinnerung**, **Wiederholung**, **Farbe & Label**. Immer nur eine offen, weniger Verwirrung.
* **Eingeladene** — wähle Kontakte aus deinem Adressbuch.
* **Adresse** — z.B. ein Treffpunkt.
* **Notiz** — Freitext, beliebig lang.

Mit **Speichern** unten ist der Termin angelegt.

### Termin wiederholen

Wiederholungs-Pille → **„Keine"** *(Default)*, **Täglich**, **Wöchentlich**, **Monatlich**, **Jährlich** oder **Eigene**. Bei „Eigene" gibst du Zahl und Einheit ein (z.B. 36 Tage). Aregoland erstellt die Serie automatisch.

### Erinnerungen

Erinnerungs-Pille → wähle eine oder mehrere aus: 10 Min, 30 Min, 1 Std, 1 Tag vorher — oder **eigene Eingabe** (Zahl + Einheit Minuten/Stunden/Tage/Wochen). Pro Termin beliebig viele Erinnerungen kombinierbar.

Erinnerungen feuern auch wenn die App geschlossen ist — der Browser-Service-Worker übernimmt das. Bei Offline-Zustand fällt der Mechanismus auf einen einfachen Timer zurück (nur wenn Tab offen ist) — die zuverlässigere Offline-Queue kommt später.

### Eigene Farbe wählen

Farb-Pille → wähle aus den Preset-Farben oder tippe das **Farbwähler-Symbol** für eine eigene Hex-Farbe. Bei Custom-Farbe erscheint oben rechts am Picker ein kleiner blauer Punkt als Markierung.

### Standard-Werte speichern

Hast du eine Lieblings-Konfiguration (z.B. immer 30 Min, immer rote Farbe, immer 10 Min Erinnerung)? Im Termin-Dialog → Button **„Als Standard speichern"** — beim nächsten Anlegen sind diese Werte vorausgefüllt. Bestätigung „Gespeichert ✓" für 4 Sekunden.

### Termin-Detail ansehen / bearbeiten / löschen

Tipp einen Termin im Kalender → Detail-Modal mit allen Infos. Buttons unten:
* **Bearbeiten** — öffnet den Termin-Dialog mit allen Daten
* **Löschen** — zweistufig (erst Button, dann Bestätigung)

### Auf eine Einladung antworten

Wenn dich jemand zu einem Termin eingeladen hat, erscheint der Termin im Kalender mit einem 📩-Symbol vor dem Titel und in lila Farbe. Tipp drauf → im Detail erscheinen drei Buttons: **Zusagen**, **Vielleicht**, **Ablehnen**. Deine Antwort geht zurück an den Einlader (Live: lokal gespeichert; Versand-Infrastruktur ist vorbereitet, wird in einem nächsten Schritt scharf geschaltet).

Abgesagte Einladungen verschwinden aus deinem Kalender. Wenn du einen Termin erstellst und Eingeladene hinzufügst, siehst du im Detail neben jedem Eingeladenen einen farbigen Punkt: grün (zugesagt), gelb (vielleicht), rot (abgesagt), grau (ausstehend).

### Geburtstage importieren oder eintragen

Drei-Punkte-Menü → Tortenstück-Symbol „Geburtstage". Im Modal zwei Tabs:

* **Aus Kontakten importieren** — alle Kontakte mit eingetragenem Geburtstag erscheinen in einer Liste, gefiltert nach Listen-Kategorie und Suchfeld. Du kannst alle markieren oder einzeln auswählen. Mit „Importieren" werden sie als jährlich wiederkehrender Eintrag im Kalender angelegt.
* **Manuell eintragen** — Name, Datum (Jahrgang optional, aber dann sieht man das Alter), optionale Notiz.

Geburtstage erscheinen als **dezenter pinker Banner** in der Tages-Ansicht (mit Alter, wenn Jahrgang bekannt) und als **pinke Pille** in der Monatsansicht. Sie blockieren keine Zeit — sie sind nur Hinweis.

**Hinweis:** Geburtstags-Erinnerungen werden gespeichert (Standard: 1 Woche und 1 Tag vorher), feuern aber aktuell **noch nicht** — das wird gerade angebunden.

### Zeitblöcke einrichten

Drei-Punkte-Menü → **Timer-Symbol** „Zeitblöcke". Zeitblöcke sind dein Lebensrhythmus als farbige Hintergrund-Schichten — z.B. „Arbeit Mo-Fr 8-17 Uhr" als blauer Block, „Schule 8-15" als grüner Block, „Sport Mi/Sa 19-21" als orangener Block.

Pro Block stellst du ein:
* **Name** und **Farbe**
* **Wochentage** (Mehrfachauswahl)
* **Von / Bis Uhrzeit**
* **Unterbrechbar?** — wenn aus, kannst du in dem Slot keinen Termin anlegen (kommt eine Warnung)
* **Puffer davor / danach** — z.B. 15 Min Wegzeit
* **Nicht stören** — keine Erinnerungen während des Blocks
* **Ausnahmen** — Datumsbereiche, an denen der Block nicht gilt (z.B. „Urlaub vom 01.07–15.07.")

Wenn du einen Termin anlegst, der einen **nicht unterbrechbaren** Block überschneidet, erscheint ein gelber Hinweis mit zwei Optionen:
* **„Block für diesen Tag pausieren"** — legt automatisch eine Eintags-Ausnahme an
* **„Ignorieren"** — Termin wird trotzdem angelegt, ohne Block zu ändern

Zeitblöcke sind **nur für dich sichtbar** — niemand sonst sieht sie.

### Termine aus Räumen einblenden

Wenn du in einem Raum (Space) bist, der Termine teilt (z.B. Familien-Raum mit Familienkalender, Schul-Raum mit Stundenplan), erscheinen die als zuschaltbare **Layer** in deinem Kalender — in der Farbe des Raums.

Oben rechts → **Layers-Symbol** öffnet das Layer-Panel. Pro Raum kannst du den Layer ein-/ausblenden. **Persönliche Termine** sind der Basis-Layer und nicht abschaltbar.

### Im Kalender suchen

Drei-Punkte-Menü → **Lupen-Symbol**. Eine Suchleiste schiebt sich auf, Ergebnisse erscheinen als Dropdown-Liste — Titel und Notiz werden durchsucht. Tipp ein Ergebnis → springt direkt in die Tages-Ansicht auf das Datum.

### Ganztags-Termin

Im Termin-Dialog → Endzeit-Dropdown → **„Ganztag"**. Uhrzeiten werden ausgegraut. Ganztags-Termine erscheinen in einem eigenen Bereich oben im Kalender, nicht im Zeitraster.

## Wichtig zu wissen

* **Lokal gespeichert:** Dein Kalender liegt auf deinem Gerät. Aregoland speichert keine Server-Kopie deines persönlichen Kalenders.
* **Geteilte Termine (Räume) gehen anders:** Termine, die du in einem Raum erstellst, leben dort und werden für alle Raum-Mitglieder sichtbar. Persönliche Termine bleiben rein lokal.
* **Im Backup enthalten:** Wenn du ein Backup machst (Mein Konto → Backup), sind alle Termine, Erinnerungen, Zeitblöcke und Geburtstage dabei. Bei Geräte-Wechsel einspielen, alles ist da.
* **Erinnerungen brauchen Browser-Berechtigung:** Beim ersten Mal fragt der Browser nach Benachrichtigungs-Erlaubnis. Wenn du das ablehnst, kommen keine Push-Erinnerungen.
* **Bei geschlossenem Tab:** Der Service Worker hält die Erinnerungen am Leben, auch wenn der Browser-Tab zu ist. Voraussetzung: Browser läuft im Hintergrund (auf dem Handy heißt das, der Browser ist als App noch nicht „weggewischt").
* **Zeitblöcke sind privat:** Niemand außer dir sieht deine Zeitblöcke — auch nicht in Räumen, auch nicht bei Einladungen. Sie sind reines Personal-Setup.

## Häufige Fragen

Kann ich einen Termin nach dem Anlegen verschieben?
Ja. Tipp drauf → Detail → „Bearbeiten" → Datum/Uhrzeit ändern → Speichern.

Was passiert mit einer Serie, wenn ich nur einen Termin der Serie verschieben will?
Aktuell ändert das die ganze Serie. UI für Serien-Ausnahmen („nur diesen Termin" / „alle zukünftigen") kommt später.

Wie viele Erinnerungen kann ich pro Termin haben?
Beliebig viele. Z.B. „1 Tag vorher" + „1 Stunde vorher" + „10 Minuten vorher".

Kommt die Erinnerung auch wenn ich offline bin?
Wenn der Browser läuft und der Service Worker aktiv ist, ja — er feuert lokal. Wenn dein Gerät ganz aus war, erscheint die Erinnerung beim nächsten Start des Browsers, sofern der Termin noch in der Zukunft liegt. Vollständige Offline-Queue mit Persistenz kommt noch.

Kann ich Eingeladene aus einem Raum einladen, oder nur aus meinen Kontakten?
Aktuell nur aus deinen Kontakten. Raum-Mitglieder als Eingeladene kommen später.

Wer sieht die Eingeladenen-Liste eines Termins?
Du als Einlader siehst die Liste mit Status. Eingeladene sehen die anderen Eingeladenen aktuell **nicht** standardmäßig. Privatsphäre-Optionen rund um Einladungen werden ausgebaut.

Kann ich einen Termin als „privat" oder „beschäftigt" markieren?
Du kannst Farbe, Label und Notiz setzen. Eine eigene „Frei/Beschäftigt"-Sicht für andere kommt später (Verfügbarkeits-Anfragen).

Ich habe einen Termin gelöscht — ist er weg?
Ja, lokal sofort. Im Backup (sofern älter) ist er aber drin. Wiederherstellen geht nur über das Einspielen eines älteren Backups.

Was bedeuten die Punkte neben den Eingeladenen?
Grün = zugesagt, Gelb = vielleicht, Rot = abgesagt, Grau = noch nicht geantwortet.

Mein Geburtstag wird nicht erinnert — warum?
Geburtstags-Erinnerungen sind angelegt aber noch nicht an den Erinnerungs-Mechanismus angeschlossen. Wird gerade gemacht.

Wie unterscheide ich persönliche Termine von Familien-Terminen?
Persönliche Termine haben deine selbst gewählten Farben. Termine aus Räumen kommen in der Raum-Farbe. Im Layer-Panel kannst du Raum-Layer aus-/anschalten.

Kann ich den Kalender mit einem externen Kalender (Google, iCal) synchronisieren?
Aktuell nicht. Bewusst — wir wollen die Hoheit auf Aregoland-Geräten halten. iCal-Export für persönliche Backups kommt später.

Was passiert, wenn ich „Im Verzeichnis auffindbar" ausschalte — verliere ich Einladungen?
Nein. Einladungen kommen über deine direkten Kontakte, nicht über das Verzeichnis. Verzeichnis ist nur für die Suche/das Finden.

Wie entferne ich einen Geburtstag wieder?
Drei-Punkte-Menü → Geburtstage → in der Liste auf den Eintrag tippen → Bearbeiten → Löschen.

Werden Geburtstage automatisch jedes Jahr angezeigt?
Ja. Geburtstag wird als MM-DD gespeichert und jährlich gezeigt. Wenn der Jahrgang dabei ist, kommt das Alter dazu.

Kann jemand sehen, wann ich frei bin?
Aktuell nicht — Verfügbarkeits-Anfragen kommen später (zusammen mit der KI-Sekretärin im Hilfe-Bereich, die Slots vorschlagen kann).
