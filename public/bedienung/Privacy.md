# Privatsphäre

## Was ist das?

Privatsphäre ist eine der **fünf Säulen** von Aregoland. Hier erklären wir konkret, **welche deiner Daten wo gespeichert sind, wer was sehen kann, und wie du das selbst steuerst**. Aregoland ist Privacy-First — DSGVO ist für uns Mindestmaß, nicht Ziel.

## Wo liegt was?

### Auf deinem Gerät (lokal)

* Dein **Privat-Schlüssel** — der mathematische Schlüssel deiner Aregoland-ID
* Dein **Profil** — Name, Foto, Adressen, Kontaktdaten, soziale Links
* Dein **Adressbuch** — alle deine Kontakte mit Aregoland-ID, Public Key, Anzeigename
* Deine **Listen** (Kategorien für Kontakte)
* Deine **Anrufhistorie**
* Dein **Kalender** mit Terminen, Erinnerungen, Zeitblöcken, Geburtstagen
* Deine **Chat-Verläufe** (1:1 und Gruppen)
* Deine **Blockierten-Liste**
* Deine **Einstellungen** (Sprache, Dark Mode, Benachrichtigungen, Privatsphäre-Toggles)
* Deine **Verzeichnis-Sichtbarkeit** und Profil-Sichtbarkeits-Regeln
* Deine **Räume-Mitgliedschaften** und Raum-Inhalte (Kanäle, News, Termine, Stundenplan)

Aregoland-Server haben **keinen** dieser Inhalte als Klartext. Bei Räumen liegt eine kurzlebige Server-Kopie für Offline-Zustellung im Speicher (nicht in der Datenbank), die nach Zustellung gelöscht wird.

### Bei Aregoland-Servern (zentral)

Bewusst minimal:

* **Aregoland-ID** + **öffentlicher Schlüssel** — als Anker, damit andere dich erreichen können
* **EUDI-Hash** *(wenn hinterlegt)* — als Anker für Wiederherstellung und FSK-Stufe
* **Verzeichnis-Eintrag** *(nur wenn aktiv)* — Anzeigename, Aregoland-ID, Public Key (TTL 7 Tage)
* **Pre-Keys** für asynchrone Erstkontakte (Einweg-Pakete, nach Verbrauch gelöscht)
* **Push-Tokens** für stille Wakeup-Pushes (keine Inhalte)
* **Verwalter-Verknüpfung** für Kind-Konten (Verwalter-Aregoland-ID ↔ Kind-Aregoland-ID)
* **Cloud-Backup-Datei** *(wenn aktiv, nur mit Abo)* — verschlüsselt
* **Liste öffentlicher Räume** — nur wo der Gründer aktiv „öffentlich auffindbar" gemacht hat
* **Kurzlebiger Offline-Puffer** für Raum-Nachrichten und persönliche Inbox-Pakete (verschlüsselt, im Speicher)

### Bei Hetzner Object Storage (Cloud-Speicher)

* **Dein verschlüsseltes Backup** *(wenn du Cloud-Backup nutzt)* — wir können den Inhalt nicht lesen
* **Avatare** *(wenn hochgeladen)* — über Presigned URLs

Standort: Deutschland (Nürnberg), DSGVO.

## Wer sieht was?

### Deine eigenen Daten

Standard-Verhalten:

| Daten | Sichtbar für |
|---|---|
| Name (Vor-/Nach-) | Wer dich als Kontakt hat |
| Aregoland-ID | Wer dich als Kontakt hat |
| Profilfoto | Wer dich als Kontakt hat |
| Status-Text | Wer dich als Kontakt hat |
| Adressen | Niemand *(Default)* — du wählst pro Kategorie |
| Telefonnummern, E-Mails | Wer du es freigibst |
| Soziale Links | Wer du es freigibst |
| Online-Status | Wer dich als Kontakt hat **und** wer eigenen Status auch zeigt |

### Profil-Sichtbarkeit — feiner einstellen

In den Einstellungen → **Privatsphäre → Profil-Sichtbarkeit** stellst du pro Kategorie ein:

* **Persönliches** (Vor-/Nachname, Spitzname): alle Kontakte / bestimmte Listen / niemand
* **Adresse**: alle Kontakte / bestimmte Listen / niemand
* **Kontaktdaten** (Telefon, Mail): alle Kontakte / bestimmte Listen / niemand
* **Soziale Links**: alle Kontakte / bestimmte Listen / niemand

„Bestimmte Listen" heißt: nur Kontakte aus den Listen, die du auswählst (z.B. nur „Familie", nicht „Arbeit"). Mehr zu Listen siehe `Bedienung/6 Kontakte.md`.

### Verzeichnis — gefunden werden

Einstellungen → Privatsphäre → **„Im Verzeichnis auffindbar"**:

* **Aus** *(Default)*: Du tauchst in keiner Suche auf. Andere finden dich nur, wenn du ihnen aktiv deinen QR-Code/Kurzcode gibst.
* **An**: Anzeigename, Aregoland-ID und Public Key landen im Verzeichnis. Andere können dich per Suche finden (Mindestens 4 Zeichen Eingabe).

Einträge im Verzeichnis haben eine **TTL von 7 Tagen** — wenn deine App in der Zeit nicht den Eintrag erneuert (was sie tut, sobald du online bist), verfällt er. So sammeln sich keine toten Einträge.

**Kind-Konten sind immer nicht-auffindbar** — egal was der Toggle sagt. Server erzwingt das.

## Wer kann mit dir kommunizieren?

Aregoland hat aktuell **keinen** „nur Freunde dürfen schreiben"-Modus. Wer deine Aregoland-ID hat (z.B. via QR oder Verzeichnis), kann dir schreiben. Wenn du das nicht willst:

* **Block** — die Person kommt nicht durch (siehe `Bedienung/4 Post.md`).
* **Verzeichnis aus** — niemand findet dich neu.
* **QR/Kurzcode nur an Vertraute** — du steuerst, wer deine Aregoland-ID kennt.

Geplant ist eine feinere Anrufe-Filterung („Anrufe nur von Kontakten") — kommt mit Sender Keys und der Vertrauens-Strukturen.

## Was sieht Aregoland?

Bei 1:1-Chats:
* Wer mit wem **verbinden will** (für den initialen Verbindungsaufbau)
* Wer **online** ist (für Online-Status, sofern du das nicht versteckst)
* Wer **wann zuletzt aktiv** war (für Push-Wakeup)
* **Nichts vom Inhalt** — keine Klartextnachrichten, keine Anruf-Inhalte

Bei Räumen:
* Wer Mitglied **welches öffentlich gelisteten** Raumes ist (für Suche)
* Bei privaten Räumen: nichts — Mitgliederlisten und Inhalte sind clientseitig
* **Aktuell auch Raum-Nachrichten als kurzfristige Server-Pakete im Speicher** — verschlüsselt im Transport, aber Server-Betreiber könnte theoretisch Inhalte sehen. Wird mit Sender Keys behoben.

Generell:
* **Push-Tokens** und welche Nutzer Push aktiviert haben
* **EUDI-Hashes** der Nutzer, die EUDI registriert haben (als Anker, nicht als Klarname)

Aregoland sieht nicht:
* Was du chattest oder telefonierst
* Was in deinem Kalender steht
* Was in deinem Adressbuch steht
* Was in deinem Profil steht (außer du hast es ins Verzeichnis gegeben)
* Wer welche Aregoland-AregoIDs derselben Person gehört (außer mit EUDI-Hash, der nur der EUDI-Authority bekannt ist)

## Was sehen andere Dienste?

* **Hetzner** (Server-Anbieter, Deutschland): bekommt verschlüsselten Datenstrom, kann nichts lesen
* **TURN-Server** (Verbindungsaufbau-Helfer): leiten verschlüsselte Pakete weiter, kein Inhalt
* **LiveKit-Mix-Server** (für große Gruppen-Calls): bekommt nur verschlüsselte Frames, kein Inhalt
* **Push-Anbieter** (FCM/APNs): bekommen ein leeres Wakeup-Signal, keinen Inhalt
* **Werbenetzwerke**: nichts — Aregoland nutzt keine Werbenetzwerke
* **Tracker/Analytics**: keine

Drittanbieter-Dienste, die kontaktiert werden (Internationalisierung, Push, Storage), kennen nur was sie minimal brauchen — und alles ist DSGVO-konform.

## Deine Rechte (DSGVO)

Du hast jederzeit das Recht:

* **Auskunft** — wir sagen dir, was wir über dich gespeichert haben
* **Berichtigung** — falsche Daten korrigieren
* **Löschung** — Konto-Löschen über Support-Chat (siehe `Bedienung/2.3 Hilfe.md`); Self-Service per EUDI kommt
* **Datenübertragbarkeit** — Export deiner Daten
* **Widerspruch** — Verzeichnis aus, Profil leeren, Block von Verarbeitungen wo nicht zwingend nötig
* **Beschwerde** — bei Aufsichtsbehörden, in DE z.B. die Datenschutzbeauftragte deines Bundeslandes

### Datenexport (DSGVO Art. 20)

In der App: Einstellungen → Privatsphäre → **„Daten exportieren"** — liefert eine ZIP/JSON mit allem was wir über dich haben (lokal + Server-Anteil). Format ist standardisiert, kannst du auch maschinell verarbeiten.

### Konto löschen

Aktuell über den **Support-Chat** (siehe `Bedienung/2.3 Hilfe.md`). Wir entfernen alle deine Server-Spuren (Aregoland-ID, EUDI-Hash, Verzeichnis-Eintrag, Push-Token, Pre-Keys, Verwalter-Verknüpfungen). Lokale Daten löschst du selbst durch Deinstallation der App. Mit EUDI (sobald produktiv) wird Self-Service-Löschung möglich.

## Privatsphäre-Defaults — was ist Standard?

Aregoland setzt **konservative Defaults**:

| Einstellung | Default |
|---|---|
| Im Verzeichnis auffindbar | Aus |
| Profil-Sichtbarkeit Persönliches | Alle Kontakte |
| Profil-Sichtbarkeit Adresse | Niemand |
| Profil-Sichtbarkeit Kontaktdaten | Niemand |
| Profil-Sichtbarkeit Soziale Links | Niemand |
| Online-Status anzeigen | An (gegenseitig) |
| Push-Benachrichtigungen | Aus, bis du sie anschaltest |
| Cloud-Backup | Aus, bis du es anschaltest |
| Chat-Verläufe im Backup | Aus |
| Anrufaufnahme | Bei jeder Aufnahme alle zustimmen |

Du musst aktiv mehr freigeben, um sichtbarer zu werden — nicht aktiv weniger, um privat zu sein.

## Häufige Fragen

Was passiert mit meinen Daten wenn Aregoland mal eingestellt wird?
Server-Daten werden gelöscht. Du verlierst Cloud-Backup und Verzeichnis-Eintrag — lokale Daten auf deinem Gerät bleiben. Open Source: andere können den Code übernehmen, Self-Hosted ist geplant. Komplette Abschaltung im klassischen Sinn ist daher unwahrscheinlich.

Kann ich Aregoland nutzen ohne dass irgendwer meine Aregoland-ID irgendwo sieht?
Nicht ganz: Aregoland-Server muss deine Aregoland-ID kennen (sonst kann niemand dich erreichen). Du kannst aber das **Verzeichnis aus** lassen — dann sieht nur, wem du selbst die Aregoland-ID gegeben hast.

Wer sieht meine Online-Anwesenheit?
Wer dich als Kontakt hat **und** wer selbst seinen Online-Status nicht versteckt (Gegenseitigkeit). Versteckst du deinen Status, siehst auch du keine fremden Status.

Werden meine Standortdaten verarbeitet?
Standardmäßig nein. Wenn du Aregoland Standortzugriff erlaubt hast (z.B. für Adress-Eingabe in Termine), liegt der Standort lokal — Server bekommt nichts. Standort wird nicht für Tracking verwendet.

Was passiert wenn ich „Profil löschen" tippe?
Dein lokales Profil-Objekt (Foto, Name, Adressen, Kontaktdaten, soziale Links) wird gelöscht. Deine Aregoland-ID und dein Konto bleiben — du tauchst nur mit Aregoland-ID auf, ohne Inhalte.

Werden meine Daten ins EU-Ausland transferiert?
Aregoland-Server stehen in Deutschland (Hetzner). EUDI ist EU-weit. Push-Anbieter (Apple, Google) sind US-Konzerne — Push-Tokens gehen daher in die USA, ohne Inhalte. Andere Drittanbieter sind alle EU.

Kann jemand meine Aregoland-ID erraten?
Sehr unwahrscheinlich. AregoIDs werden aus deinem Public Key gehasht — der Hash hat einen sehr großen Wertebereich, zufälliges Erraten praktisch unmöglich. Aber: AregoIDs werden in Lists gepostet (z.B. wenn du sie in eine Email schreibst). Behandle sie wie eine Telefonnummer.

Was wenn ich gestalkt werde?
* Verzeichnis aus (Stalker findet dich nicht über Suche)
* Aregoland-ID nur an Vertraute weitergeben
* Person blockieren (geplant: Block sieht der andere als „blockiert" — gegen Eskalations-Spiral)
* Bei Bedrohung: Polizei. Aregoland kooperiert über Briefkasten-Prinzip mit Behörden, EUDI-Hash wird weitergegeben.

Sehen meine Eltern (wenn ich Kind bin) was ich schreibe?
Nein — Verschlüsselung gilt auch hier. Eltern können entscheiden, was du tun darfst (Anrufe ja/nein, Spitzname selbst ja/nein), aber sie sehen Inhalte nicht. Ausnahme: wenn sie dein entsperrtes Gerät benutzen — dann sehen sie was du auch siehst. Aregoland-Server zeigen keine Inhalte zu Eltern.

Wer hat Zugriff auf den Aregoland-Code?
Code ist Open Source unter AGPL — alle. Forgejo (forgejo.aregoland.de) hostet den Code öffentlich einsehbar. Jeder kann prüfen, dass Verschlüsselung und Privatsphäre tatsächlich so umgesetzt sind wie wir sagen.

Werden meine Daten zur Werbe-Optimierung genutzt?
Nein. Aregoland hat keine Werbung, keine Werbe-Verträge, keine Datennutzungs-Lizenz an irgendwen. Werbung in Räumen ist nur dann erlaubt, wenn der Nutzer sie aktiv für sich anschaltet — und auch dann nur Aregoland-eigene Werbung, nie externe Netzwerke wie Google.

Kann ich Aregoland anonym nutzen?
Pseudonym ja: deine Aregoland-ID identifiziert dich, aber dein Klarname ist nicht zwingend angegeben. Mit EUDI später kommt eine Altersbestätigung dazu, ohne den Klarnamen preiszugeben. Vollständig anonym (gar keine Bindung an eine Person) ist mit EUDI später nicht mehr möglich — wir nutzen EUDI für Alters-Schutz, nicht für Klarname-Pflicht.

Was passiert mit Daten in Räumen wenn ich austrete?
Lokale Inhalte des Raums werden auf deinem Gerät gelöscht. Server-Verzeichnis-Einträge, die deinen Beitritt vermerkt hatten, werden bereinigt. Was andere Mitglieder noch sehen (z.B. „Du bist beigetreten am 04.05.2026"), bleibt in deren lokalen Logs.

Kann ich nur teilweise sichtbar sein — z.B. Name ja, aber Profilfoto nein?
Aktuell auf Kategorie-Ebene (Persönliches / Adresse / Kontaktdaten / Soziale Links). Profilfoto separat ein-/ausblenden ist eine feinere Einstellung, die noch kommen kann — aktuell ist das Foto an Persönliches gekoppelt.

Mein Profil hat ein Foto, aber jemand sieht nur ein Initial — warum?
Entweder hast du für die Person/Liste „Persönliches" auf „niemand" gestellt, oder die andere Seite hat noch keine Verbindung zu deinem Profil-Update gehabt. Refresh hilft normalerweise.
