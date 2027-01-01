# Aregoland Bedienungsanleitung

Dieser Ordner erklärt **wie Aregoland funktioniert** — in einfacher Sprache, für alle: Familien, Kinder, Senioren, Pädagogen, Behörden. Jeder soll verstehen können was die App tut und warum.

Die Bedienungsanleitung ist gleichzeitig die **Wissensbasis für die zukünftige In-App-KI** (vorgesehen als „KI-Sekretärin" / Support-Assistent). Die KI nutzt diese Texte um Fragen zu beantworten, Funktionen zu erklären und bei Feedback/Bug-Reports zu helfen.

## Aufbau pro Datei

Jede Bedienungs-Datei folgt der gleichen Struktur:

1. **Was ist das?** — Kurzbeschreibung
2. **Was kann ich damit machen?** — Liste der Hauptaktionen
3. **Wie funktioniert's?** — Schritt-für-Schritt für Kernaktionen
4. **Wichtig zu wissen** — Privacy, Limits, Kind-/Eltern-Hinweise
5. **Häufige Fragen** — Q&A-Format

Sprache: alltagsdeutsch, ohne Fachjargon. Gepflegt werden aktuell Deutsch und Englisch; weitere Sprachen kommen später.

## Themen — eine Datei pro Modul

Die Bedienung ist 1:1 nach den Modulen aufgebaut (Nummerierung wie `1 Contents Module.md`). Querschnitts-Themen (Sicherheit, Datenschutz, EUDI, Kinderschutz) sind nicht mehr eigene Dateien — sie leben dort, wo man sie bedient: Alters-Verifizierung und Familie/Kinderschutz in `2 Mein Konto Bedienung.md`, das Sicherheits-/Datenschutz-Gesamtbild hier in dieser Übersicht.

| Datei | Thema |
|---|---|
| `2 Mein Konto Bedienung.md` | Profil, QR-Code, Einstellungen, **Alters-Verifizierung (EUDI/FSK)**, **Familie & Kinderschutz**, Backup, Mehrgeräte-Sync, App-Sperre, Hilfe/Notfall, Lösch-Aktionen |
| `3 Dashboard Bedienung.md` | Modul 3 — erster App-Start (AL-ID, Konto-Wiederherstellung, Kind-Konto) und Dashboard mit Kachel-Raster + Wetter |
| `4 Menschen Bedienung.md` | Liste pro Mensch — Chats, Anrufe, Kontakte, Gruppen *(wird mit dem Menschen-Umbau neu geschrieben)* |
| `5 Alltag Bedienung.md` | Termine, Aufgaben, Listen, Geburtstage, Stundenplan, Zeitblöcke |
| `6 Haus Bedienung.md` | Haus mit Räumen und Kanälen — Schule, Verein, Gemeinde, Firma (Familie und Freunde: Kreis) |
| `10 Wolke Bedienung.md` | Eigene Wolke + Backup + Datenspeicher-Übersicht + Foto-Backup + Papierkorb + Versionierung — Aregoland verkauft keinen Speicher |
| `11 Kreis Bedienung.md` | Selbst angelegte Gruppen — Gruppen-Chat/Anruf, Bereiche an/aus, gemeinsame Termine/Aufgaben/Listen, Momente, Pinnwand, Abstimmungen, Kosten teilen, Wer bringt was, Frei-Betrag; Kinder-Bereich + Taschengeld |
| `12 Tagebuch Bedienung.md` | Privates Tagebuch — schreiben, Stimmung, Anhänge, Rückblick „An diesem Tag", eigene tägliche Fragen |
| `14 Kochen Bedienung.md` | Kochen — Rezepte nach Mahlzeit, gespeicherte Filter, Rezeptseite, „Jetzt kochen", Einstellungen |

Das Modul **Welt** (7) ist als eigener Bildschirm gebaut und über die Dashboard-Kachel erreichbar — kein bloßer Platzhalter. Inhaltlich zeigt es bisher Beispiel-Inhalte. Seine eigene Bedienung bekommt es noch.

**Nicht jeder sieht dieselben Kacheln.** Welche Bereiche bei dir stehen, hängt von deinem Konto ab und davon, was du unter **Einstellungen → Startseite** eingestellt hast. Diese Anleitung beschreibt die Bereiche, die zu deinem Konto gehören.

---

# Sicherheit & Datenschutz auf einen Blick

Das Querschnitts-Bild: was verschlüsselt ist, was der Server sieht und was nicht, und wie der Kontakt mit Behörden geregelt ist. Bedient wird das meiste in `2 Mein Konto Bedienung.md` (Alters-Verifizierung, App-Sperre, Backup, Löschen) und in den jeweiligen Modulen.

## Was verschlüsselt ist

* **1:1-Chats und 1:1-Anrufe** sind Ende-zu-Ende verschlüsselt (Signal-Protokoll: X3DH + Double Ratchet, AES-256). Der Schlüssel entsteht direkt zwischen den beiden Geräten — **der Server hält keinen Schlüssel-Vorrat** und kann die Inhalte nicht entschlüsseln, auch nicht auf Anfrage. Jede Nachricht bekommt einen frischen Schlüssel (Forward Secrecy). Ist die Gegenseite gerade aus, wartet die Nachricht beim Absender, bis die Gegenseite wieder da ist — der Server hebt sie nicht auf.
* **Räume im Haus** sind ebenfalls Ende-zu-Ende verschlüsselt (Sender Keys, AES-256): den Raum-Schlüssel kennen nur die Raum-Mitglieder und der Haupt-Knoten des Hauses, verteilt wird er über die 1:1-Signal-Verbindungen zwischen den Geräten, und beim Austritt eines Mitglieds wird er neu gewürfelt. Die Nachrichten laufen über den Knoten des Hauses, nicht über Aregoland. Einzige Ausnahme: ein ganz kurzes Fenster, solange beim allerersten Mal noch nicht alle Mitglieder ihren Schlüssel ausgetauscht haben (und ein Kanal mit nur einem Mitglied — kein Empfänger). Für sehr große Räume schaltet die App auf ein stärkeres Verfahren (MLS) mit „kein-Klartext"-Garantie um.
* **Gruppen-Anrufe** (bis 8 Teilnehmer, direkt vernetzt) sind zusätzlich Frame-für-Frame verschlüsselt; sogar die Verbindungs-Aufbau-Daten (mit IP-Adressen) sind versiegelt, der Server kann sie nicht lesen. Beim 1:1-Anruf greift die eingebaute WebRTC-Verschlüsselung; die zusätzliche Frame-Schicht kommt dort noch nach.
* **Dateien in der Wolke** werden auf dem Gerät verschlüsselt, bevor sie zum Speicher-Anbieter gehen — der Anbieter sieht nur Daten-Brei (Ausnahme: der bewusst gekennzeichnete Lesezeichen-Modus). Details in `10 Wolke Bedienung.md`.

## Was der Server speichert — und was nicht

Aregoland ist als **Vermittler** gebaut, nicht als Speicher. Der Server kennt bewusst nur ein Minimum:

* **Gespeichert:** AL-ID + öffentlicher Schlüssel, der EUDI-Alters-Hash, Push-Tokens (Wecksignal), die Verwalter↔Kind-Verknüpfung und die Liste öffentlicher Häuser.
* **NICHT gespeichert:** Nachrichten-Inhalte, Anruf-Historie, Kalender, Kontakte, Profildaten. Es gibt **kein** allgemeines Zwischenspeichern von Nachrichten auf dem Server. Eng begrenzte Ausnahmen mit Sofort-Löschung bei Zustellung: der Kind-Profil-Abgleich und die Kinderschutz-Anruf-Genehmigungen.
* **Push-Benachrichtigungen** tragen nur ein inhaltsfreies Wecksignal, nie den Inhalt.

## Identität, Sperre, Wiederherstellung

* **Identität:** Dein Konto-Schlüssel (ECDSA P-256) verlässt das Gerät nie; die Geräte-Kennung ist der Fingerabdruck des öffentlichen Schlüssels, und du meldest dich per Signatur an statt per Passwort.
* **App-Sperre** (`2 Mein Konto Bedienung.md`): zusätzliche PIN (mind. 4 Ziffern, nicht rückrechenbar gespeichert — die PIN selbst verlässt nie das Gerät) oder Biometrie. Zusätzlich kann sich die App von selbst sperren: nach einer einstellbaren Ruhezeit (1 Minute bis 30 Tage) oder sobald sie in den Hintergrund wechselt — beides ist standardmäßig aus und greift erst, wenn PIN oder Biometrie eingerichtet sind. PIN vergessen? Über „Ich komme nicht mehr rein" auf dem Sperr-Bildschirm das eigene Entsperr-Geheimnis eingeben (solange keins angelegt ist: noch den EUDI-Hash) — stimmt es, fällt die Sperre, die Daten bleiben. Geprüft wird auf dem Gerät, der eingetippte Wert geht an keinen Server. Keine Hintertür, kein Dritter.
* **Sicherung** (`2 Mein Konto Bedienung.md`): keine Backup-Datei, kein Backup-Passwort — deine Geräte gleichen sich von selbst ab, zusätzlich kannst du ein eigenes Gerät oder eine Cloud als dauerhafte Sicherung wählen. Der Schlüssel dazu liegt **nur auf deinen Geräten** (nie auf einem Server, auch nicht verschlüsselt) und reist ausschließlich über die Geräte-Kopplung. Darum: **ein zweites Gerät ist der Rettungsanker** — der EUDI-Hash findet das Konto wieder, öffnet die Daten aber nicht.
* **Daten löschen** (`2 Mein Konto Bedienung.md`): „Profildaten löschen", „Konto löschen" (zweistufig) und „Lokal löschen". Hardware-Schlüssel-Schutz (Android-Keystore / WebAuthn / Software) ist in den Geräte-Einstellungen sichtbar.

## Auffindbarkeit & wer dich erreichen darf

* Es gibt **kein öffentliches Personen-Verzeichnis**: niemand kann dich suchen und finden. Kontakte entstehen nur über das, was du selbst teilst — deinen QR-Code, deinen Kurzcode oder deinen Kontakt-Link.
* **Kontakt-Anfragen** (Einstellungen → Menschen → „Kontakte"): Aus einer gemeinsamen Gruppe kommt eine Anfrage immer an. **„Kontakt-Anfragen aus Häusern"** ist am Anfang aus und lässt sich für jedes Haus anders wählen. **„Kontakt-Anfragen über Empfehlung und Link"** ist am Anfang an, von 12 bis 17 Jahren am Anfang aus. Beide Schalter gibt es ab Altersfreigabe 12. Ist ein Schalter aus, erfährt der Absender das offen. Kontakte über QR-Code oder Kurzcode gehen ohne Anfrage.
* Es gibt einen **„Unbekannte"-Filter**: Nachrichten und Anrufe von Personen, die nicht in deinen Kontakten sind, lassen sich komplett blockieren (kein Eintrag, kein Ton, kein Klingeln). Bedient wird das im Modul Menschen.

## Behörden — das Briefkasten-Prinzip

Aregoland kann Inhalte technisch nicht herausgeben (die Schlüssel liegen nur auf den Geräten). Bei einer rechtlich gültigen Behörden-Anfrage zu einem konkreten Vorfall gibt Aregoland nur **Metadaten und den EUDI-Hash** heraus — den Klarnamen kennt Aregoland selbst **nicht**. Die Behörde fragt damit die **EUDI-Authority** (die staatliche Stelle), und nur die kann den Hash zu einer Person auflösen — auf richterliche Anordnung. Aregoland ist „Briefkasten", nicht Ermittler: blockt nichts, urteilt nichts.

EUDI dient dabei zwei Zwecken: dem **Alters-Schutz** (du beweist dein Alter, ohne den Namen preiszugeben) und der **Eindeutigkeit** (Aregoland erkennt, wenn dieselbe Person viele Konten anlegt). EUDI ersetzt **nicht** deine pseudonyme AL-ID — du bleibst pseudonym, EUDI ist nur die staatliche Bestätigung, dass dahinter eine echte Person steht. Eine Wallet pro Person funktioniert für viele Dienste (Behörden, Banken, Aregoland …).

---
