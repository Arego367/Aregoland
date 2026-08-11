# Dashboard


## Was ist das?

Das Dashboard ist dein Startbildschirm — das Erste, was du nach dem Einrichten siehst und der Ausgangspunkt für alles andere. Oben sitzt die Wetter-Anzeige und dein Konto-Zugang, darunter die Kacheln, über die du in die Module springst (Menschen, Alltag, Kreis, Haus, Welt, Entdecken, Geld, Wolke, Tagebuch).

Beim allerersten Start wählst du zuerst deine **Sprache**, dann läufst du durch den kurzen Willkommen-Schritt (Konto entsteht automatisch, danach dein Name) — auf den Startbildschirm kommst du, sobald deine Alters-Stufe geprüft ist.

---

## Erster Start — Willkommen

Der Willkommen-Bereich ist das Erste, was du siehst, wenn du Aregoland zum ersten Mal startest. Dein Konto wird dabei **automatisch** im Hintergrund angelegt — du musst kein Konto „erstellen". Bevor du loslegst, wählst du nur, wie es weitergeht: eigenes Konto (Name eingeben, danach prüfen wir deine Alters-Stufe) — oder du richtest das Gerät als **Kind-Gerät** ein.

### Davor: die Sprache

Ganz zuerst fragt Aregoland, in welcher Sprache du die App haben willst — vorausgewählt ist die Sprache deines Handys. Aregoland lädt genau diese eine Sprache (an jeder steht, wie groß sie ist), danach ist das Thema erledigt. Dieser eine Bildschirm ist auf Englisch, weil die App zu dem Zeitpunkt noch nicht weiß, welche Sprache du sprichst. Wechseln kannst du sie jederzeit: Einstellungen → APP → „App Einstellungen" → „Sprache". Ausführlich in `Bedienung/2 Mein Konto Bedienung.md` unter „Sprache".

### Das Konto entsteht von allein

Beim allerersten Start legt Aregoland dein Konto **automatisch** an: ein kryptografisches Schlüsselpaar auf deinem Gerät, daraus deine interne **Geräte-ID** und — sobald du online bist — deine öffentliche **AL-ID** (Format `AL-…`, die teilst du mit anderen). Es gibt keinen „Loslegen"-Knopf und keinen Einrichtungs-Assistenten — nach deinem Namen fragt erst die Karte „Eigenes Konto einrichten" im Schritt danach. Dein privater Schlüssel verlässt dabei nie das Gerät.

### Zuerst: Datenschutz bestätigen

Noch bevor die Alters-Auswahl erscheint, kommt ein **Pflicht-Schritt** mit der Überschrift „Bevor es losgeht": Du liest die Datenschutzerklärung (per Link im vollen Wortlaut aufklappbar) und setzt einen Haken bei „Ich habe die Datenschutzerklärung gelesen und stimme der Verarbeitung meiner Daten … zu". Erst dann wird der **„Weiter"**-Knopf aktiv — ohne Haken geht es nicht weiter, die Alters-Karten erscheinen erst danach. Deine Zustimmung wird nur lokal auf dem Gerät gemerkt, also fragt Aregoland sie beim nächsten Start nicht noch einmal.

### Alters-Gate — „Wähle, wie es losgeht"

Nach der Datenschutz-Bestätigung kommt der **Pflicht-Schritt** mit der Überschrift „Willkommen bei Aregoland — Wähle, wie es losgeht". Du hast vier Karten:

**Eigenes Konto einrichten** — du gibst nur deinen **Namen** ein, sonst nichts (ohne Namen geht es nicht weiter). Eine Alters-Stufe wählst du **nicht** — die kannst du dir nicht selbst geben. Danach steht dein Konto und wartet auf die Alters-Prüfung: der Bildschirm sagt dir das und zeigt deine **AL-ID**, die du uns für die Prüfung nennst. Wie die Prüfung läuft, steht in `Bedienung/2 Mein Konto Bedienung.md` unter „Alter bestätigen". Sobald wir dich freigeschaltet haben, kommst du beim nächsten Öffnen der App durch.

**Dieses Gerät gehört einem Kind** — für das Gerät eines Kindes. Der Blickwinkel ist gedreht: nicht die Eltern fügen das Kind hinzu, sondern das **Kind-Gerät fügt einen Verwalter hinzu**. Nach dem Antippen kommt der Hinweis „Bitte deinen Verwalter, auf seinem Gerät den Verknüpfungs-Code zu öffnen, und scanne ihn hier." plus ein Knopf **„Code scannen"**. Erst wenn du darauf tippst, öffnet sich die Kamera. Du scannst den **Verknüpfungs-Code** vom Gerät des Verwalters — damit wird das Kind-Konto mit ihm verbunden.

**Dieses Gerät einem Konto zuordnen** — für den Fall, dass du Aregoland schon auf einem anderen Gerät hast. Dieses Gerät zeigt dann einen QR-Code, den du mit dem bereits laufenden Gerät scannst; danach holt es sich dein Konto von selbst (mehr unten unter „Konto wiederherstellen / weiteres Gerät").

**Konto zurückholen** — für den Fall, dass dein einziges Gerät weg ist und du kein zweites zum Scannen hast. Du brauchst dafür deinen EUDI-Nachweis und die Adresse deines Nests (mehr unten unter „Konto wiederherstellen / weiteres Gerät").

Es gibt **keinen** Weg, das Alters-Gate zu überspringen. Solange dein Konto keine geprüfte Stufe hat, bleibt es stehen — ohne geprüfte Stufe (oder Einrichtung als Kind-Gerät) kommst du nicht auf den Startbildschirm.

### Konto wiederherstellen / weiteres Gerät

Das passiert **genau hier** im Willkommen-Screen: das neue Gerät zeigt beim Einrichten einen QR-Code, und du **scannst ihn mit einem Gerät, das schon läuft** (dort: Wolke → „Geräte & Sicherung", bzw. Einstellungen → „Geräte"). Danach holt sich das neue Gerät alles von selbst.

Ein **zweites Gerät ist dein einziger Rettungsweg** — der Schlüssel zu deinen Daten liegt nur auf deinen Geräten. Die EU-Wallet (EUDI-Hash) findet dein Konto zwar wieder, öffnet die alten Inhalte aber nicht. Details: `Bedienung/2 Mein Konto Bedienung.md`.

### Wichtig zu wissen (Start)

* **Schlüssel nur auf deinem Gerät:** dein privater Schlüssel verlässt nie das Gerät, auch Aregoland-Server sehen ihn nicht. Das ist die Basis für alle Verschlüsselung.
* **Start-Stufe ist FSK 0 (unbestätigt):** bis deine Stufe geprüft ist, sind soziale Funktionen (Menschen, Haus, Welt) zu. Das gilt für jedes neue Konto.
* **Du setzt deine Stufe nicht selbst:** es gibt keine Auswahl und kein Eingabefeld dafür. FSK 0 und 6 setzt ein Verwalter für sein Kind; alles darüber setzen **wir**, nachdem wir deinen Nachweis geprüft haben. Du **zeigst** ihn dabei nur — du gibst nichts ab.
* **Name ist Pflicht:** beim Einrichten fragt Aregoland deinen Namen, ohne ihn geht es nicht weiter. Ändern kannst du ihn später unter „Mein Konto → Profil".
* **Geräte-ID gehört dem Gerät, AL-ID dem Profil:** deine öffentliche AL-ID ist auf allen Geräten desselben Profils gleich; die interne Geräte-ID ist pro Gerät. Mehr unter `Bedienung/2 Mein Konto Bedienung.md`.

### Häufige Fragen (Start)

**Ich habe nichts „erstellt" — habe ich trotzdem ein Konto?**
Ja. Aregoland legt dein Konto beim ersten Start automatisch an. Du erkennst es an deiner AL-ID (`AL-…`) unter „Mein Konto".

**Muss mein Alter wirklich geprüft sein, bevor ich reinkomme?**
Ja. Ohne geprüfte Altersstufe (oder Einrichtung als Kind-Gerät) kommst du nicht auf den Startbildschirm. Das ist der Jugendschutz. Prüfen kannst du dich nicht selbst — wie es läuft, steht in „Mein Konto → Alter bestätigen".

**Muss ich einen Hash oder eine Prüfnummer eingeben?**
Nein, du gibst gar nichts ein — und du wählst deine Alters-Stufe auch nicht selbst. Du gibst nur deinen Namen ein; danach wartet dein Konto auf die Alters-Prüfung. Wie die läuft, steht in „Mein Konto → Alter bestätigen".

**Wie richte ich das Gerät meines Kindes ein?**
Auf dem Gerät des Kindes wählst du „Dieses Gerät gehört einem Kind", tippst auf „Code scannen" und scannst den Verknüpfungs-Code, den du als Verwalter auf deinem eigenen Gerät öffnest. Mehr: „Mein Konto → Familie & Kinderschutz".

**Wo stelle ich die Sprache ein?**
Unter „Mein Konto → Einstellungen → Sprache". Siehe `Bedienung/2 Mein Konto Bedienung.md`.

**Wie hole ich mein altes Konto auf ein neues Gerät?**
Das neue Gerät starten — es zeigt beim Einrichten einen QR-Code. Den scannst du mit einem Gerät, auf dem Aregoland schon läuft. Fertig, der Rest kommt von allein. **Hast du kein zweites Gerät mehr, kommst du an die alten Daten nicht zurück** — der Schlüssel lag nur auf dem verlorenen Gerät, und niemand sonst hat ihn, auch Aregoland nicht.

**Bin ich ein Eltern- oder ein Kind-Konto?**
Beim Start bekommt jeder zunächst ein normales Konto. Ein **Kind-Konto** entsteht dadurch, dass das Gerät über „Dieses Gerät gehört einem Kind" mit einem Verwalter verbunden wird. Ein normales Konto kann später Verwalter eines oder mehrerer Kinder werden.

---

## Das Dashboard — Kacheln und Kopfzeile

Nach dem Start landest du auf dem Dashboard.

**Kopfzeile:** Links die **Wetter-Mini** (siehe unten), rechts der **Avatar (AL)** — er öffnet das Mein-Konto-Menü (Profil, QR-Code, Einstellungen, Hilfe).

**Kacheln:** Standardmäßig ein 2-spaltiges Raster (auf 3 Spalten umstellbar unter **Einstellungen → Erscheinungsbild → „Kacheln pro Reihe"**) mit den Modul-Kacheln in dieser Standard-Reihenfolge: **Menschen, Alltag, Kreis, Haus, Welt, Entdecken, Geld, Wolke, Tagebuch** (Tagebuch steht bewusst ganz am Ende). Tipp auf eine Kachel öffnet das Modul.

* **Geld** ist eine aktive Kachel und öffnet den Geld-Bereich. Die Konto-Nummer (IBAN) und der Überweisungscode dort sind **echt** — wer möchte, kann wirklich etwas überweisen; abgebucht wird nichts, du überweist selbst in deiner Bank-App. Der Bereich wird zurzeit nicht weiterentwickelt. Einen „BALD"-Hinweis gibt es dort nicht.
* Die **Menschen**-Kachel trägt bei ungelesenen Chats ein rotes Zähler-Badge.

Reihenfolge und Sichtbarkeit der Kacheln stellst du unter **Einstellungen → Startseite → Dashboard-Kacheln** ein (Schalter pro Kachel + Ziehen zum Sortieren). Über den Personalisieren-Knopf pro Kachel kannst du außerdem **Name, Farbe, Symbol und ein eigenes Bild** der Kachel ändern — und pro Kachel wieder auf Standard zurücksetzen.

---

## Wetter

Aregoland hat eine eigene Wetter-Anzeige eingebaut. Du brauchst keine separate Wetter-App mehr. Der wichtigste Grund: viele Wetter-Apps verfolgen heimlich, wo du dich aufhältst, und verkaufen diese Bewegungsdaten weiter. Aregoland speichert keinen Schritt — wir zeigen dir nur das Wetter.

### Wo finde ich das Wetter?

Oben im Dashboard, gleich links neben dem Konto-Bild. Wenn du noch keinen Ort gewählt hast, steht dort „Wetter — Standort wählen". Sobald du einen Ort hinterlegt hast, siehst du dort das Wetter-Symbol, die aktuelle Temperatur und den Namen deines Orts — und daneben standardmäßig eine kleine Vorschau der nächsten 3 Stunden (je Uhrzeit, Symbol, Temperatur). Beispiel:

```
☁️ 16°  Mein Standort   │  20 Uhr ☁️ 16°  ·  21 Uhr ☁️ 15°  ·  22 Uhr ☁️ 15°
```

Wie viele Stunden im Kopf erscheinen, stellst du ein (Aus bis 6 Stunden, Standard 3) — siehe „Ansicht anpassen" weiter unten.

Tipp auf diesen Bereich — und der Wetter-Bildschirm geht auf.

### Der Wetter-Bildschirm

Oben sitzt ein Plus-Knopf. Der ist deine Schaltzentrale, um Orte hinzuzufügen. Du hast drei Möglichkeiten:

* **Heimat auswählen** — dein Stamm-Ort. Du gibst den Stadt- oder Ortsnamen ein, Aregoland zeigt dir die Treffer, du tippst auf den richtigen. Dieser Ort bleibt deine Heimat, bis du sie änderst.
* **Stadt eingeben** — weitere Orte, zum Beispiel der Urlaubsort, das Wochenend-Haus, der Wohnort deiner Eltern. Du kannst beliebig viele anlegen. Findet die Suche deinen Ort nicht, probier einen Ortsteil oder einen Nachbarort — die Wetter-Datenquelle kennt nicht jede kleine Gemeinde, aber meist einen Nachbarn ganz nah dran.
* **Aktueller Standort (GPS)** — Aregoland fragt dein Gerät einmal nach der aktuellen Position. Praktisch wenn du unterwegs bist. Aregoland speichert die Position danach **nicht** auf einem Server, sondern nur lokal auf deinem Gerät — und überschreibt sie beim nächsten GPS-Antippen. Es gibt keine Bewegungs-Spur.

Deine Orte erscheinen oben als Reiter. Tipp auf einen Reiter, um zwischen ihnen zu wechseln. Daneben ist ein kleines Mülleimer-Symbol, falls du einen Ort wieder entfernen willst.

### Was zeigt der Wetter-Bildschirm?

Im Auslieferungs-Zustand sind **alle** Werte sichtbar — du kannst sie einzeln ausblenden (siehe „Ansicht anpassen"). Von oben nach unten:

1. **Heute, jetzt** — großes Wetter-Symbol, die Temperatur als große Zahl, eine kurze Wetter-Beschreibung („Heiter", „Regen", „Gewitter"), die Windgeschwindigkeit, die Luftfeuchte, und ein kleiner Hinweis, wann das Wetter zuletzt aktualisiert wurde.
2. **Stunden-Verlauf** — eine Reihe von Stunden für heute und morgen, die du seitlich scrollen kannst. Pro Stunde siehst du Uhrzeit, Wetter-Symbol, Temperatur, und — wenn relevant — die Regenwahrscheinlichkeit in Prozent.
3. **Wochenvorschau** — eine Liste von 7 Tagen, jeweils mit Wochentag, Wetter-Symbol, kurzer Beschreibung, Regenwahrscheinlichkeit und Tiefst- und Höchsttemperatur. Der aktuelle Tag steht ganz oben mit „Heute".

Darunter folgen — ebenfalls standardmäßig an — die weiteren Werte: UV-Index, Sonnenauf- und -untergang, Mondphase, Bewölkung, gefühlte Temperatur, Luftdruck, Sichtweite, Windrichtung, Windböen, Taupunkt, Sonnenscheindauer, Wolken-Schichten, Luftqualität (mit „Details anzeigen"), Pollen — und ganz unten die Klima-Sektion. An Küstenorten kommt zusätzlich Wasser (Wellen + Gezeiten) dazu; im Binnenland fehlt diese Karte.

### Ansicht anpassen — Werte ein- und ausblenden, Reihenfolge ändern

Du musst nicht alle Werte sehen. Die Wetter-Anzeige stellst du in den Einstellungen ein: **Einstellungen → Startseite → Wetter-Anzeige**. Unter „Startseite" gibt es drei ausklappbare Boxen — Startseite, Dashboard-Kacheln und Wetter-Anzeige; in der letzten findest du eine Liste mit allen Wetter-Werten, die Aregoland anbietet. Hier stellst du auch die **Vorschau im Kopf** ein (Aus bis 6 Stunden, Standard 3) — die kleine Stunden-Vorschau neben der Wetter-Mini im Dashboard.

Die Werte-Liste:

* Aktuelles Wetter, UV-Index, Sonnenauf- und -untergang, Mondphase, Bewölkung
* Gefühlte Temperatur, Luftdruck, Sichtweite, Windrichtung, Windböen, Taupunkt, Sonnenscheindauer, Wolken-Schichten
* Luftqualität, Pollen, Wasser (Wellen + Gezeiten), Stunden-Verlauf, Wochenvorschau, Klima-Trends

Pro Eintrag siehst du:

* Einen **Griff** links — damit kannst du den Eintrag mit dem Finger packen und in der Liste nach oben oder unten ziehen.
* Den **Namen** des Werts in der Mitte.
* Einen **Schalter** rechts — tipp drauf, um den Wert ein- oder auszuschalten. Grün = sichtbar, grau = ausgeblendet.

Die Änderung greift sofort und bleibt auch nach einem Neustart der App erhalten. Wenn du wieder den Auslieferungs-Zustand willst: tipp auf „Auf Standard zurücksetzen". Der Knopf erscheint nur, wenn du die Reihenfolge tatsächlich verändert hast — im unveränderten Zustand ist er ausgeblendet.

Die Einstellung ist pro Aregoland-Konto auf diesem Gerät. Andere Konten und andere Geräte sehen die Werte weiterhin in ihrer eigenen Reihenfolge.

### Klima — so verändert es sich hier

Ganz unten auf dem Wetter-Bildschirm findest du eine Sektion „Klima — so verändert es sich hier". Sie ist standardmäßig zugeklappt, weil sie nicht zur Alltagsnutzung gehört — sondern zeigt, wie sich das Klima an deinem gewählten Ort über die letzten Jahrzehnte verändert hat und wie es sich bis 2050 voraussichtlich weiter verändert.

Tipp auf die Sektion zum Aufklappen. Beim ersten Aufklappen werden die Daten geholt — meist in wenigen Sekunden, weil ein langer Zeitraum (1950 bis 2050) auf einmal geladen wird. Die Daten bleiben danach 30 Tage zwischengespeichert; beim nächsten Aufklappen ist alles sofort da.

Die Sektion zeigt dir drei Diagramme:

1. **Durchschnittstemperatur pro Jahrzehnt** — eine Linie, die zeigt wie warm es bei dir im 10-Jahres-Schnitt war. Über dem Diagramm steht ein Satz wie „1980 lag der Schnitt bei 9.2 °C, 2010 schon bei 11.1 °C — das sind 1.9 °C mehr." So siehst du auf einen Blick, was sich vor deiner Tür verändert hat.
2. **Jahres-Niederschlag** — wieviel Regen und Schnee pro Jahr gefallen ist, ebenfalls als Jahrzehnt-Mittel.
3. **So warm könnte es hier in der Zukunft werden** — ein Ausblick bis 2050. Drei Knöpfe oben — „optimistisch / mittel / pessimistisch" — schalten zwischen Klima-Modellen mit unterschiedlicher Empfindlichkeit um. So siehst du die Spannweite: das Optimistischste, das die Forschung uns gerade rechnet, das Mittlere, und das Pessimistische. **Wichtig:** Alle drei Linien rechnen mit **demselben** (hohen) Zukunfts-Szenario der Wissenschaft (SSP5-8.5) — der Unterschied kommt nur daher, wie stark die einzelnen Klima-Modelle auf dieselbe Menge Treibhausgase reagieren, **nicht** aus verschieden viel Treibhausgas. „Optimistisch/pessimistisch" meint also die Bandbreite der Modelle, keine unterschiedlichen Klimaschutz-Wege.

Wichtig: Aregoland erfindet nichts. Die Zahlen kommen direkt vom Open-Meteo-Klima-Dienst und basieren auf den offiziellen Klima-Modellen des Weltklimarats (IPCC, das CMIP6-Programm). Wenn du dich tiefer einlesen möchtest, ist der „Wetter-Daten von Open-Meteo"-Link am Fuß der Seite ein guter Start.

### Aktualisierung

Aregoland holt frisches Wetter automatisch alle 15 Minuten, und immer wenn du die App nach einer Pause wieder aufmachst. Wenn die App im Hintergrund liegt, pausiert die Aktualisierung — das spart Akku und schont die Datenquelle. Sobald du wieder rein-tippst, ist die Anzeige sofort frisch.

### Woher kommen die Wetterdaten?

Aregoland nutzt **Open-Meteo** — ein offener, in der EU und der Schweiz betriebener Wetter-Dienst ohne Anmeldung, ohne Werbung. Die Wetter-Abfrage geht direkt von deinem Gerät zu Open-Meteo. Aregoland-Server stehen dabei nicht dazwischen. Das heißt: unsere Server wissen nicht, welches Wetter du dir ansiehst — wir können es gar nicht wissen.

### Wichtig zu wissen (Wetter)

* **Dein Ort bleibt bei dir.** Stadt-Name, Koordinaten — alles wird nur auf deinem Gerät gespeichert. Nichts davon liegt auf Aregoland-Servern, nichts wird auf andere Geräte gesynct.
* **Kein Bewegungs-Profil.** Wenn du GPS nutzt, wird die Position nur als ein einziger Punkt für die nächste Wetter-Anfrage verwendet. Bei der nächsten GPS-Abfrage wird dieser Punkt überschrieben. Aregoland kann keine Spur deiner Bewegungen erstellen.
* **Werbe-frei.** Open-Meteo zeigt keine Werbung und sammelt keine Profile.
* **Offline-Anzeige.** Die letzte abgerufene Wetter-Antwort wird kurz gespeichert, damit du auch ohne Internet noch sehen kannst, was zuletzt galt. Sobald wieder Verbindung da ist, frischt sich alles auf.

### Wetter-Widget auf dem Homescreen (Android)

Wenn du die Aregoland-App auf einem Android-Handy hast, kannst du dir das aktuelle Wetter direkt auf den Homescreen legen — keine zusätzliche Wetter-App nötig.

So legst du das Widget an:

1. Lege auf dem Homescreen den Finger länger auf eine freie Stelle.
2. Tippe auf „Widgets".
3. Such „Aregoland" in der Liste und tippe darauf.
4. Zieh „Aregoland-Wetter" auf eine freie Stelle.

Das Widget zeigt dann das Wetter-Symbol, die Temperatur, den Namen deines Heimat-Orts und wann es zuletzt aktualisiert wurde. Es nimmt automatisch den Ort, den du in der App als aktiven Standort gewählt hast (Heimat oder ein anderer angelegter Ort).

Tipp aufs Widget — und die Aregoland-App geht direkt auf den Wetter-Bildschirm auf.

Du kannst das Widget größer ziehen — von ganz klein (nur Symbol und Temperatur) bis zu einer großen Kachel mit 5x5 Feldern. Je größer du es machst, desto mehr zeigt es: erst noch den Ort, dann den Stunden-Verlauf und bei der großen Kachel auch die Wochen-Vorschau. Drück dazu lang auf das Widget und zieh an den Rändern.

Wenn auf dem Widget „Standort wählen" steht: öffne die App, leg im Wetter-Bildschirm einen Ort an (siehe oben). Das Widget aktualisiert sich automatisch, sobald du das gemacht hast.

**Privat:** das Widget fragt das Wetter genauso wie die App direkt bei Open-Meteo an — kein Aregoland-Server dazwischen, kein Tracking. Die Position liegt nur lokal auf deinem Gerät. Auch der Tipp aufs Widget übergibt keinen Standort — die App liest ihn dann selbst nach.

### Häufige Fragen (Wetter)

**Warum stehen meine Orte nicht auf meinem zweiten Gerät?**
Weil Aregoland sie absichtlich nur lokal speichert. Wenn du auf einem anderen Gerät Wetter sehen willst, leg den Ort dort einmal kurz an — geht in wenigen Sekunden. Diese Trennung schützt deine Privatsphäre.

**Kann ich Open-Meteo durch einen anderen Anbieter ersetzen?**
Heute nicht. Aregoland nutzt Open-Meteo als einzige Datenquelle. Wenn Open-Meteo einmal nicht erreichbar ist, zeigt die App weiter die zuletzt geladene Wetter-Antwort, bis Open-Meteo wieder antwortet — sie schaltet nicht auf einen anderen Dienst um.

**Mein GPS funktioniert nicht — warum?**
Dein Browser oder dein Handy hat den Zugriff auf Standort wahrscheinlich nicht erlaubt. Schau in den App-Einstellungen oder Browser-Einstellungen nach „Standort" und erlaube ihn für Aregoland. Oder nutz einfach die manuelle Stadt-Eingabe — geht genauso gut.

**Speichert Aregoland was über mich, sobald ich GPS nutze?**
Nein. Wir verlangen den Standort vom Browser, geben ihn an Open-Meteo weiter (damit du das Wetter dort bekommst, wo du bist), und speichern den Punkt nur lokal auf deinem Gerät — bis zur nächsten GPS-Abfrage. Auf Aregoland-Servern landet kein einziger Koordinaten-Wert.

---
