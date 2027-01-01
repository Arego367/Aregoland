# Wolke

## Was ist das?

Die Wolke ist dein Daten-Zuhause. Hier liegen Fotos, Videos, Dokumente, Akten — alles was du in Aregoland speicherst. Du entscheidest selbst, wo deine Sachen physisch liegen: auf deinem PC zuhause, auf einem Heim-Server, in einer eigenen Cloud wie NextCloud, oder gemischt. **Aregoland verkauft und vermietet selbst keinen Speicher** — wir verbinden dich nur mit dem Speicher, den du schon hast oder selbst anbindest. Egal wo er liegt.

Dein **Backup** der Aregoland-Daten (Chats, Profile, Kontakte) liegt **nicht** bei deinen Dateien, sondern in der Wolke unter **„Geräte & Sicherung"**. Der Datei-Teil der Wolke ist für deine Dateien da.

## Was kann ich damit machen?

* **Ordner anlegen** und Dateien hochladen — wie auf einem normalen Computer
* **Wählen wo gespeichert wird** — pro Hauptordner einer oder mehrere Speicher gleichzeitig
* **Schlagwörter** an Dateien hängen und danach filtern
* **Anzeige-Modus pro Ordner** — Liste, Galerie oder Video-Galerie
* **Lösch-Datum** an Dateien setzen — als Erinnerung für Aufbewahrungsfristen
* **Automatisch ins Nest aufnehmen** — neue Fotos und Videos landen automatisch in deiner Wolke (standardmäßig an)
* **Papierkorb** verwalten — gelöschte Dateien zurückholen oder endgültig wegräumen
* **Versionen** einer Datei sehen — frühere Stände zurückholen
* **Haus-Wolke** nutzen — gemeinsamer Datei-Bereich in Schule, Verein, Firma

## Erste Schritte

Tipp im Dashboard auf die Wolke-Kachel (Wolken-Symbol, türkis). Beim ersten Mal fragt die App: „Wo soll deine Wolke leben?" Heute gibt es zwei Wege:

* **„Auf deinem PC"** — die App zeigt dir Knöpfe für **„Aregoland für Windows"** und **„Aregoland für Linux"**. Du lädst die Aregoland-App für den PC herunter, installierst sie, wählst beim ersten Start einen Ordner auf deiner Festplatte. Dein PC wird damit zum Wolke-Speicher. (Einen Mac-Download gibt es derzeit nicht.)
* **„Eigener Server (für Technik-affine)"** — NAS, Raspberry Pi, Heim-Server, ein Speicher-Dienst (S3, WebDAV) oder deine eigene **NextCloud**. NextCloud ist kein eigener Knopf im Setup, sondern läuft über diesen Weg. Aregoland legt dafür einen ersten Ordner „Meine Wolke" an, und du trägst dort deinen Server ein.

Ein dritter Weg, **„Mit deinem Google-Konto verbinden"** (Google Drive), erscheint erst, wenn Aregoland die Google-Anbindung freigeschaltet hat — derzeit ist er nicht da. In der PC-App gibt es ihn auch dann nicht. Aregoland würde deine Dateien auch dort vor dem Hochladen verschlüsseln; Google sähe nur unlesbaren Daten-Brei.

(Microsoft/OneDrive ist derzeit nicht dabei.)

Du musst nicht direkt wählen — du kannst den Dialog mit dem X schließen und später jederzeit unter **Einstellungen → Wolke → „Eigene Cloud"** (Zeilen „Speicher-Pfad wählen" und „Verbundene Anbieter", jeweils mit „Öffnen") einen Speicher zuweisen; beides steht auch im Menü eines Ordners.

**Kind-Konten:** Bindet ein Kind (unter Altersfreigabe 16) eine eigene externe Cloud an (z.B. Google Drive), bekommt sein Verwalter eine kurze Info-Nachricht darüber — welchen Speicher-Dienst das Kind angebunden hat. Der Verwalter greift nicht ein, sieht es aber.

## Ordner und mehrere Speicher

Im Hauptverzeichnis legst du Ordner an, zum Beispiel „Familienfotos", „Verträge", „Schule". Ordner kannst du bis zu **32 Ebenen tief** verschachteln — pro Ebene beliebig viele Ordner.

Pro Hauptordner kannst du **mehrere Speicher gleichzeitig** in einer Reihenfolge auflisten. Beispiel:

```
Ordner „Familienfotos"
  1. Mein NextCloud zuhause  (2 GB frei)
  2. Mein Google Drive       (15 GB frei)
  3. Mein PC zuhause         (Aregoland auf dem PC)
```

Neue Dateien landen erst beim ersten Speicher. Wenn der voll ist, automatisch beim zweiten. Wenn auch der voll ist, beim dritten. Du musst nichts manuell verteilen.

Unterordner erben den Speicher vom Hauptordner — keine extra Frage bei jedem Verschachteln.

## Dateien organisieren: Schlagwörter, Anzeige, Links, Lösch-Datum

* **Schlagwörter (Tags)** — häng an jede Datei beliebige Schlagwörter. Über die Suchleiste im Ordner filterst du danach; mehrere Begriffe wirken als UND-Filter.
* **Anzeige-Modus pro Ordner** — Liste, Galerie oder Video-Galerie. Bilder-Ordner erkennt Aregoland automatisch.
* **Lösch-Datum setzen** — pro Datei ein Datum als Erinnerung für Aufbewahrungsfristen. Der Filter „Nur reif zum Löschen anzeigen" (nur im Menü eines Ordners) zeigt fällige Dateien. Aregoland löscht nie von selbst — das Datum ist nur eine Aufräum-Hilfe.
* **Eingang** — erhaltene Akten von anderen (z.B. einer Arztpraxis) landen in einem Eingang; von dort kannst du beim Absender-Haus auch eine **Löschung anfragen**.

## Verschlüsselung

Standardmäßig verschlüsselt Aregoland deine Dateien **bevor** sie hochgeladen werden. Google Drive oder NextCloud sehen nur unlesbaren Daten-Brei. Den Inhalt kannst nur du lesen — und wem du ihn freigibst.

**Lesezeichen-Modus**: Wenn eine Datei schon woanders liegt (z.B. ein Share-Link aus einer anderen Cloud), kannst du sie nur in Aregoland sichtbar machen, ohne sie nochmal hochzuladen. Aregoland speichert nur den Link. Vorsicht: in diesem Modus sieht der Anbieter den Inhalt — die Aregoland-Verschlüsselung greift nicht.

## Pro Gerät entscheiden: behalten oder nur Vorschau

Wenn du Aregoland auf mehreren Geräten benutzt (Handy + PC + Tablet), sagst du für jedes Gerät **eine** Sache: soll es deine Sachen wirklich behalten, oder nur kleine Vorschauen zeigen?

* **Behalten** — die Dateien liegen verschlüsselt und dauerhaft auf dem Gerät. Du kannst sie sofort öffnen, auch offline. Praktisch für das Gerät, das du dauernd dabei hast, und für einen PC, der zuhause immer läuft.
* **Nur Vorschau** — das Gerät hält nur kleine Vorschau-Bilder; die vollen Dateien liegen auf deinen Behalten-Geräten und in deiner Cloud. Praktisch für ein altes Tablet, ein Notgerät oder das Tablet der Oma, das nicht jede Foto-Sammlung herunterziehen soll.

Die Wahl findest du auf dem Bildschirm **„Geräte & Sicherung"** (in der Wolke über **„Geräte"**, oder **Mein Konto → Geräte**), pro Geräte-Zeile. Standardmäßig behält dein Hauptgerät alles, alle anderen Geräte zeigen nur Vorschau.

Diese **eine** Wahl gilt für alles: Fotos und Videos aus dem Chat und dem Tagebuch, deine Wolke-Dateien und alles, was zwischen deinen Geräten abgeglichen wird. Du stellst nichts mehr für jede Art getrennt ein.

**So sieht „nur Vorschau" aus:** Große Fotos und Videos erscheinen als kleines **Spiegelbild** (verkleinerte Vorschau) mit **„Original laden"**. Tippst du drauf, holt Aregoland das volle Bild — aus deiner Cloud oder von einem Behalten-Gerät. Ist gerade keins davon erreichbar, sagt die App das ehrlich: „Datei liegt nur auf X, gerade nicht erreichbar." Es klappt dann, sobald das Gerät wieder da ist. Das ist bewusst so: dass deine Sicherung läuft, entscheidest du.

**Weggeworfen wird nie etwas:** Ein Gerät verkleinert eine Datei nur dann auf ihr Spiegelbild, wenn das Original nachweislich woanders sicher liegt — in deiner Cloud oder auf einem anderen deiner Geräte. Das letzte Exemplar bleibt immer ganz.

**Zusammen mit dem Speicher-Limit:** Hast du unter *Mein Konto → App Einstellungen → Speicher-Limit* eine Obergrenze eingetippt, gilt „behalten" bis zu dieser Grenze. Wird es eng, räumt Aregoland zuerst weg, was ohnehin nur eine Kopie war, und verkleinert erst danach die am längsten nicht angesehenen großen Sachen auf ihr Spiegelbild.

**Extra: „Bleibt nur auf diesem Gerät".** Soll etwas dein Gerät gar nicht verlassen, öffnest du in **Wolke → „Geräte"** die Seite **deines eigenen Geräts**. In der Karte „Einstellungen" sitzt unter der Wahl Behalten/Nur Vorschau der Schalter **„Bleibt nur auf diesem Gerät"** — was hier entsteht, geht dann nicht an deine anderen Geräte. Zwei Dinge dazu: Du kannst ihn **nur am Gerät selbst** setzen (kein anderes Gerät bestimmt das für dieses), und er erscheint nur, wenn das Gerät auf **Behalten** steht — bei „Nur Vorschau" hält es ja ohnehin nichts. Ist er einmal an, bleibt er sichtbar, damit du ihn auch wieder ausschalten kannst.

## Dein Nest — automatisch sichern und verteilen

Das Nest ist eine **Karte ganz oben in der Wolke** (Name, „Erreichbar", Version, „Update bereit"). Ein Tipp öffnet die Nest-Seite: oben die offene Karte **„Zustand"** (Erreichbar, Verbindung **Im Heimnetz** oder **Über das Internet**, Version, Letztes Update, Nach Updates gesucht, Platzanzeige, bei wartender Version mit **„Jetzt aktualisieren"**), darunter geschlossen **„Einstellungen"** (Updates **Sofort** / **Geplant** / **Nie**, Name, Speicher-Limit), dann **„Was im Nest liegt"** (Profil, Menschen, Alltag, Fotos, Videos, Dokumente, Konto-Rettung). Du musst nichts anlegen — deine Geräte gleichen sich von selbst ab. Fotos, Videos und Dokumente sind außerdem eigene Zeilen unter der Nest-Karte, jeweils eine Seite mit **„In mein Nest legen"** ganz oben. Die Geräte stehen unter **„Geräte"** (auch **Mein Konto → Geräte**).

**„Hinzufügen"** — ganz unten in der Wolke. Es öffnet eine eigene Seite: **Nest hinzufügen**, **Eigene Cloud verbinden**, **Gerät verbinden**, **Neuer Ordner** und **In mein Nest legen** (jede Datei landet von selbst in Fotos, Videos oder Dokumente). In einem Ordner zeigt die Seite nur Neuer Ordner und Datei hochladen.

**„Braucht deine Aufmerksamkeit"** — ein gelber Kasten oben in der Karte „Zustand" der Nest-Seite, wenn etwas zu tun ist (Update fehlgeschlagen, Version wartet bei „Nie", Nest voll …). Dieselbe Zeile steht auch auf der Nest-Karte. Mit **„Ausblenden"** verschwindet er, bis etwas Neues dazukommt.

Hast du ein Gerät aus deinem Konto entfernt und nutzt ein Nest, verbinde das Nest danach neu. Es kennt sonst den neuen Kontoschlüssel nicht und nimmt nichts mehr an.

**Automatisch ins Nest aufnehmen** — pro Bereich legst du auf der **Seite deines eigenen Geräts** (Wolke → Geräte → dieses Gerät → „Einstellungen") fest, ob neue Sachen von selbst ins Nest wandern: **Fotos** und **Videos** sind standardmäßig **an**, **Dokumente** aus. So landen neue Aufnahmen vom Handy automatisch verschlüsselt in deiner Wolke; Aregoland zeigt sie in der Galerie-Ansicht (Raster mit Vorschau, nach Datum sortiert). Gezählt wird ab dem Einschalten — ältere Aufnahmen nimmst du über die Stapel-Auswahl dazu.

**Im Browser** zeigt das Nest nur die Bereiche **Menschen** und **Alltag**. Fotos, Videos und Dokumente — samt den Schaltern zum automatischen Aufnehmen — gibt es nur in der Aregoland-App; im Browser steht dazu der Hinweis „Fotos, Videos und Dokumente stellst du in der Aregoland-App ein — im Browser geht das aus Sicherheitsgründen nicht."

**Wo was liegt**, regelt die eine Geräte-Wahl von oben („behalten / nur Vorschau") — das stellst du nicht mehr für jede Art einzeln ein.

Zusätzlich zu deinen Geräten kannst du eine Cloud als dauerhafte Sicherung einbinden; Fotos/Videos und Sprachnachrichten lassen sich dabei getrennt schalten. Warum ein zweites Gerät dein wichtigster Rettungsanker ist, steht in `Bedienung/2 Mein Konto Bedienung.md`.

## Meine Daten exportieren (DSGVO)

Du kannst jederzeit eine vollständige Kopie deiner Daten herunterladen — dein Recht auf Auskunft und Datenübertragbarkeit. In der **Wolke** unter **„Datenexport (DSGVO)"**, Knopf **„Meine Daten exportieren"**.

Bevor es losgeht, zeigt dir die App, **was rausgeht** — getrennt nach **Fotos & Videos** und **Sprachnachrichten**, jeweils mit Anzahl und Größe. Du hakst ab, was mitkommen soll (dieselbe Wahl wie bei der Sicherung). So entscheidest **du** über die Größe: nur die Texte, oder auch alle Bilder und Sprachnachrichten.

Du bekommst eine **ZIP-Datei**. Darin:

* **`daten.json`** — deine Profile, Kontakte, Termine, Chats und Einstellungen. Ein offenes Format, das jedes Programm lesen kann.
* Ein Ordner **`medien`** — deine Fotos, Videos und Sprachnachrichten als echte Dateien, die du direkt ansehen und anhören kannst.
* **`auskunft.txt`** — die Auskunft nach DSGVO (Zwecke, Empfänger, Speicherdauer, deine Rechte und mehr) als lesbarer Text. Sie steht auch in `daten.json`, hier findest du sie aber ohne tausende Zeilen drumherum.

Ist zu einer Nachricht ein Bild oder eine Sprachnachricht **nicht mehr da** (gelöscht, verdrängt), steht das schwarz auf weiß in einer Liste **`fehlende-medien.txt`** im Archiv — nichts wird still weggelassen. Konnte ein Teil deiner Daten beim Export nicht geholt werden (etwa vom Server), steht das ebenso in **`fehlende-daten.txt`**.

Ein paar Sachen bleiben mit Absicht draußen — deine Schlüssel etwa, die dein Gerät nie verlassen dürfen. Auch die stehen im Archiv, in **`nicht-im-export.txt`**, jede mit dem Grund dabei. Anders als bei fehlenden Medien hilft dort ein zweiter Versuch nicht: die Entscheidung fällt jedes Mal gleich aus.

Der ganze Export läuft **auf deinem Gerät**. Nichts davon geht über einen Server.

## Wo liegen deine Daten? (Übersicht)

Eine Übersicht **wo was liegt** findest du unter **Mein Konto → Einstellungen → Wolke** („Wo liegen deine Daten?") — nicht im Wolke-Hauptbereich. Heute zeigt nur **„Dieses Gerät"** echte Größen (mit Aufschlüsselung Chats / Profildaten / Kontakte). Die Zeilen **„Andere Geräte"**, **„Eigene Cloud"** und **„Externer Dienst"** stehen noch auf **„Demnächst"** — echte Anbieter-Größen kommen, sobald die Cloud-Anbindungen scharfgeschaltet sind.

## Wolke pro Haus

Räume haben ihre eigene Wolke — die Haus-Wolke. Wenn du Mitglied eines Hauses bist (Schule, Verein, Firma, Praxis), findest du die Haus-Wolke im Raum unter dem Tab „Dateien". Wer was sehen oder ändern darf, regelt die Verwaltung des Hauses.

**Beispiel Arztpraxis**: Die Praxis hat einen Aregoland-Knoten und eine Praxis-Wolke auf ihrem eigenen Server. Nach jeder Behandlung legt sie eine Kopie deiner Akte in deine private Patient-Wolke ab. Du hast volle Kontrolle: ansehen, kopieren, weiterleiten, an einen anderen Arzt schicken. Die Praxis-Kopie bleibt zur gesetzlichen Aufbewahrungspflicht bei der Praxis, deine Kopie gehört dir.

## Papierkorb

Wenn du eine Datei löschst, landet sie erst im Papierkorb — sie ist nicht sofort weg. Die App fragt vorher: „Soll die Datei „…" in den Papierkorb verschoben werden?" Du kannst sie später zurückholen oder endgültig wegräumen. Beim zweiten Nachfragen steht deshalb nicht „Das lässt sich nicht rückgängig machen.", sondern: „Die Datei kommt in den Papierkorb. Dort kannst du sie mit „Wiederherstellen" zurückholen." In der Wolke eines Hauses kommt sie in den Papierkorb des Hauses; zurückholen kann sie dort, wer die Lösch-Rolle hat. „Nicht rückgängig" sagt die App nur, wenn wirklich etwas für immer weg ist: bei „Endgültig löschen", „Alles endgültig löschen" und beim Löschen eines ganzen Ordners. Aregoland leert den Papierkorb nie automatisch — du entscheidest wann.

Den Papierkorb findest du auf der obersten Wolke-Ebene als eigenen Listen-Eintrag. Pro Datei gibt es einen Knopf **„Wiederherstellen"** und einen Knopf **„Endgültig löschen"**. Oben in der Liste **„Alles endgültig löschen"**. Gibt es den Ordner, aus dem die Datei kam, nicht mehr, lässt sie sich nicht wiederherstellen.

Ein ganzer Ordner, den du löschst, ist sofort weg (auch was schon im Papierkorb war). Wer einen Ordner löscht, will ihn weghaben.

## Versionen einer Datei

Jede Änderung an einer Datei legt automatisch eine alte Version weg. Du kannst frühere Stände jederzeit wiederherstellen.

Im Mehr-Menü einer Datei gibt es den Eintrag „Versionen". Du siehst die aktuelle Version oben, dann die archivierten Versionen — sortiert nach Datum, neueste zuerst. Pro Version: Datum, Größe, „Zurückholen"-Knopf, „Endgültig löschen"-Knopf.

Standardmäßig werden **alle Versionen behalten**. Wenn du Speicher sparen willst, kannst du pro Datei oder als Wolke-Standard einstellen:

* nur die letzten N Versionen behalten
* nur Versionen jünger als X Tage behalten

Aregoland entscheidet nichts automatisch — wer aufräumen will, schaltet das selbst ein.
