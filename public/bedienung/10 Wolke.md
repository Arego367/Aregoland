# Wolke

Stand: 14.06.2026

## Was ist das?

Die Wolke ist dein Daten-Zuhause. Hier liegen Fotos, Videos, Dokumente, Akten — alles was du in Aregoland speicherst. Du entscheidest selbst, wo deine Sachen physisch liegen: auf deinem PC zuhause, auf einem Heim-Server, in einer eigenen Cloud wie NextCloud, oder gemischt. **Aregoland verkauft und vermietet selbst keinen Speicher** — wir verbinden dich nur mit dem Speicher, den du schon hast oder selbst anbindest. Egal wo er liegt.

Dein **Backup** der Aregoland-Daten (Chats, Profile, Kontakte) liegt **nicht** hier in der Wolke, sondern unter Mein Konto → Einstellungen → Privatsphäre & Sicherheit → „Backup & Wiederherstellung". Die Wolke ist für deine Dateien da.

## Was kann ich damit machen?

* **Ordner anlegen** und Dateien hochladen — wie auf einem normalen Computer
* **Wählen wo gespeichert wird** — pro Hauptordner einer oder mehrere Speicher gleichzeitig
* **Schlagwörter** an Dateien hängen und danach filtern
* **Anzeige-Modus pro Ordner** — Liste, Galerie oder Video-Galerie
* **Direkt-Download-Link** erstellen — jemand ohne Aregoland-Konto lädt eine Datei herunter
* **Lösch-Datum** an Dateien setzen — als Erinnerung für Aufbewahrungsfristen
* **Foto-Backup vom Handy** einschalten — neue Aufnahmen landen automatisch in der Wolke
* **Papierkorb** verwalten — gelöschte Dateien zurückholen oder endgültig wegräumen
* **Versionen** einer Datei sehen — frühere Stände zurückholen
* **Haus-Wolke** nutzen — gemeinsamer Datei-Bereich in Familie, Schule, Verein

## Erste Schritte

Tipp im Dashboard auf die Wolke-Kachel (Wolken-Symbol, türkis). Beim ersten Mal fragt die App: „Wo soll deine Wolke leben?" Die Wege:

* **Eigener PC** — die App zeigt dir Knöpfe für **Windows** und **Linux**. Du lädst die Aregoland-Desktop-App herunter, installierst sie, wählst beim ersten Start einen Ordner auf deiner Festplatte. Dein PC wird damit zum Wolke-Speicher. (Einen Mac-Download gibt es derzeit nicht.)
* **Eigene Cloud (NextCloud)** — du verbindest dein NextCloud. Aregoland verschlüsselt deine Dateien, bevor sie hochgeladen werden; NextCloud sieht nur unlesbaren Daten-Brei.
* **Eigener Server** — für Technik-Affine: NAS, Raspberry Pi, Heim-Server oder ein Speicher-Dienst (S3, WebDAV, SFTP).
* **Microsoft (OneDrive)** und **Google Drive** — stehen im Setup mit dem Schild **„Demnächst verfügbar"** und sind noch nicht wählbar.

Du musst nicht direkt wählen — du kannst den Dialog mit dem X schließen und später jederzeit über das Mehr-Menü einen Speicher zuweisen.

## Ordner und mehrere Speicher

Im Hauptverzeichnis legst du Ordner an, zum Beispiel „Familienfotos", „Verträge", „Schule". Ordner können beliebig viele Unterordner haben.

Pro Hauptordner kannst du **mehrere Speicher gleichzeitig** in einer Reihenfolge auflisten. Beispiel:

```
Ordner „Familienfotos"
  1. Mein NextCloud zuhause  (2 GB frei)
  2. Mein Google Drive       (15 GB frei)
  3. Mein PC zuhause         (Aregoland-Desktop)
```

Neue Dateien landen erst beim ersten Speicher. Wenn der voll ist, automatisch beim zweiten. Wenn auch der voll ist, beim dritten. Du musst nichts manuell verteilen.

Unterordner erben den Speicher vom Hauptordner — keine extra Frage bei jedem Verschachteln.

## Dateien organisieren: Schlagwörter, Anzeige, Links, Lösch-Datum

* **Schlagwörter (Tags)** — häng an jede Datei beliebige Schlagwörter. Über die Suchleiste im Ordner filterst du danach; mehrere Begriffe wirken als UND-Filter.
* **Anzeige-Modus pro Ordner** — Liste, Galerie oder Video-Galerie. Bilder-Ordner erkennt Aregoland automatisch.
* **Direkt-Download-Link** — pro Datei. Jemand **ohne** Aregoland-Konto lädt die Datei direkt von deinem Gerät; der Entschlüsselungs-Schlüssel steckt nur im Link und geht nie an den Server. Laufzeit 1, 7 oder 30 Tage (oder eigener Wert), jederzeit widerrufbar.
* **Lösch-Datum setzen** — pro Datei ein Datum als Erinnerung für Aufbewahrungsfristen. Der Filter „Nur reif zum Löschen anzeigen" zeigt fällige Dateien. Aregoland löscht nie von selbst — das Datum ist nur eine Aufräum-Hilfe.
* **Eingang** — erhaltene Akten von anderen (z.B. einer Arztpraxis) landen in einem Eingang; von dort kannst du beim Absender-Haus auch eine **Löschung anfragen**.

## Verschlüsselung

Standardmäßig verschlüsselt Aregoland deine Dateien **bevor** sie hochgeladen werden. OneDrive, Google Drive oder NextCloud sehen nur unlesbaren Daten-Brei. Den Inhalt kannst nur du lesen — und wem du ihn freigibst.

**Lesezeichen-Modus**: Wenn eine Datei schon woanders liegt (z.B. ein Share-Link aus deinem OneDrive), kannst du sie nur in Aregoland sichtbar machen, ohne sie nochmal hochzuladen. Aregoland speichert nur den Link. Vorsicht: in diesem Modus sieht der Anbieter den Inhalt — die Aregoland-Verschlüsselung greift nicht.

## Pro Gerät entscheiden: speichern oder nur ansehen

Wenn du Aregoland auf mehreren Geräten benutzt (Handy + PC + Tablet), kannst du für jedes Gerät einzeln entscheiden: soll die Wolke ihre Inhalte da wirklich speichern, oder nur die Liste mit Vorschau-Bildern zeigen?

* **Wolke speichern** — alle Dateien liegen verschlüsselt auf dem Gerät. Du kannst sie sofort öffnen, auch offline. Praktisch für das Gerät, das du dauernd dabei hast.
* **Nur Abbild** — das Gerät zeigt nur die Liste und Vorschau-Bilder, die Datei selbst liegt woanders. Praktisch für ein altes Tablet, ein Notgerät oder das Tablet der Oma, das nicht jede Foto-Sammlung herunterziehen soll.

Den Schalter findest du in **Mein Konto → Geräte**, pro Geräte-Zeile. Standardmäßig speichert dein Hauptgerät, alle anderen Geräte zeigen nur Abbild.

Klick auf eine Datei macht das Richtige automatisch: ist sie lokal da, öffnet sie sofort. Ist sie es nicht, holt Aregoland sie aus deinem Speicher (PC, OneDrive, Google Drive, NextCloud, oder wo auch immer). Ist sie nur auf einem anderen Gerät und das ist offline, kommt eine ehrliche Meldung: „Datei liegt nur auf X, gerade nicht erreichbar."

## Foto-Backup vom Handy

In den Wolke-Einstellungen kannst du automatisches Backup einschalten: alle neuen Fotos und Videos vom Handy landen verschlüsselt in einem Ordner „Aufnahmen". Aregoland zeigt sie in der Galerie-Ansicht — Raster mit Vorschau, sortiert nach Datum, Personen-Gruppen, Karten-Ansicht.

Standardmäßig ist das aus. Beim ersten Anschalten wird ein Anfangs-Stempel gesetzt — nur neue Aufnahmen werden automatisch hochgeladen. Wenn du alte Fotos auch sichern willst, machst du das manuell über Stapel-Auswahl.

## Backup deiner Aregoland-Daten — liegt in Mein Konto

Das Backup deiner Aregoland-Daten (Chats, Profile, Kontakte, Einstellungen) machst du **nicht** in der Wolke, sondern unter **Mein Konto → Einstellungen → Privatsphäre & Sicherheit → „Backup & Wiederherstellung"**. Dort: Backup erstellen, Backup importieren (`.aregoland`-Datei), Wiederherstellung über den EUDI-Hash und der DSGVO-Daten-Export (Artikel 20).

In der Wolke selbst gibt es nur das **Foto-Backup** vom Handy (siehe oben) — das ist eine andere Sache.

## Wo liegen deine Daten? (Übersicht)

Eine Übersicht **wo was liegt** findest du unter **Mein Konto → Einstellungen → Wolke** („Wo liegen deine Daten?") — nicht im Wolke-Hauptbereich. Heute zeigt nur **„Dieses Gerät"** echte Größen (mit Aufschlüsselung Chats / Profildaten / Kontakte). Die Zeilen **„Andere Geräte"**, **„Eigene Cloud"** und **„Externer Dienst"** stehen noch auf **„Demnächst"** — echte Anbieter-Größen kommen, sobald die Cloud-Anbindungen scharfgeschaltet sind.

## Wolke pro Haus

Räume haben ihre eigene Wolke — die Haus-Wolke. Wenn du Mitglied eines Hauses bist (Familie, Schule, Verein, Praxis), findest du die Haus-Wolke im Raum unter dem Tab „Dateien". Wer was sehen oder ändern darf, regelt die Verwaltung des Hauses.

**Beispiel Arztpraxis**: Die Praxis hat einen Aregoland-Knoten und eine Praxis-Wolke auf ihrem eigenen Server. Nach jeder Behandlung legt sie eine Kopie deiner Akte in deine private Patient-Wolke ab. Du hast volle Kontrolle: ansehen, kopieren, weiterleiten, an einen anderen Arzt schicken. Die Praxis-Kopie bleibt zur gesetzlichen Aufbewahrungspflicht bei der Praxis, deine Kopie gehört dir.

## Papierkorb

Wenn du eine Datei löschst, landet sie erst im Papierkorb — sie ist nicht sofort weg. Du kannst sie zurückholen oder endgültig wegräumen. Aregoland leert den Papierkorb nie automatisch — du entscheidest wann.

Den Papierkorb findest du auf der obersten Wolke-Ebene als eigenen Listen-Eintrag. Pro Datei gibt es einen „Zurückholen"-Knopf und einen „Endgültig löschen"-Knopf. Oben in der Liste „Alles endgültig löschen".

Ein ganzer Ordner, den du löschst, ist sofort weg (auch was schon im Papierkorb war). Wer einen Ordner löscht, will ihn weghaben.

## Versionen einer Datei

Jede Änderung an einer Datei legt automatisch eine alte Version weg. Du kannst frühere Stände jederzeit wiederherstellen.

Im Mehr-Menü einer Datei gibt es den Eintrag „Versionen". Du siehst die aktuelle Version oben, dann die archivierten Versionen — sortiert nach Datum, neueste zuerst. Pro Version: Datum, Größe, „Zurückholen"-Knopf, „Endgültig löschen"-Knopf.

Standardmäßig werden **alle Versionen behalten**. Wenn du Speicher sparen willst, kannst du pro Datei oder als Wolke-Standard einstellen:

* nur die letzten N Versionen behalten
* nur Versionen jünger als X Tage behalten

Aregoland entscheidet nichts automatisch — wer aufräumen will, schaltet das selbst ein.
