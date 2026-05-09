# EUDI

## Was ist das?

**EUDI** steht für **EU Digital Identity Wallet** — die offizielle digitale Identitäts-App der Europäischen Union. Ab 2026/2027 wird sie für alle EU-Bürger:innen verfügbar sein und ist staatlich beaufsichtigt.

Aregoland nutzt EUDI für drei Dinge:

1. **Altersverifikation** — du beweist „ich bin über 12/16/18", ohne deinen Klarnamen preiszugeben
2. **Wiederherstellung deines Aregoland-Kontos** — bei Geräteverlust ohne Recovery-Schlüssel
3. **Zahlung deines Aregoland-Abos** — sobald produktiv (statt Stripe oder Kreditkarte)

EUDI ersetzt **nicht** deine Aregoland-ID. Du behältst deinen pseudonymen Aregoland-Account — EUDI ist nur die staatliche Bestätigung, dass dahinter eine echte Person steht.

## Was kann ich damit machen?

* **Mein Alter beweisen** — für FSK-Stufen 12/16/18 in Aregoland
* **Mein Konto wiederherstellen** — auf einem neuen Gerät, ohne Recovery-Schlüssel
* **Mein Aregoland-Abo bezahlen** *(geplant)* — direkt aus der EU-Wallet
* **Eindeutigkeit sicherstellen** — Aregoland erkennt, wenn dieselbe Person mehrere Konten anlegt
* **Behörden-Zusammenarbeit ermöglichen** *(im Ernstfall)* — Briefkasten-Prinzip

## Wie funktioniert's in Aregoland?

### Schritt 1 — EUDI-Wallet auf deinem Gerät

Du hast die offizielle EUDI-Wallet auf deinem Handy oder PC installiert. Die Wallet enthält deine staatlich bestätigten Identitätsdaten (Name, Geburtsdatum, Staatsangehörigkeit). Diese Daten verlassen die Wallet nicht — sie werden nur lokal genutzt, um **Beweise** zu erzeugen.

### Schritt 2 — EUDI-Hash an Aregoland geben

In den Einstellungen → **Sicherheit & FSK** wählst du **„EUDI verifizieren"**. Aregoland startet einen Prozess mit deiner EUDI-Wallet. Was passiert:

1. **Die Wallet erzeugt** einen kryptografischen **Hash** deiner Identität — eine Einweg-Prüfnummer. Aus dem Hash kann niemand zurückrechnen, wer du bist; aber zwei Hashes derselben Person ergeben **denselben** Wert.
2. **Aregoland speichert** diesen Hash in deinem Konto-Datensatz. Mehr nicht. Kein Name, kein Geburtsdatum, keine Adresse.
3. **Die Wallet bestätigt** zusätzlich deine **Altersstufe** (FSK 12/16/18), ebenfalls als kryptografischer Beweis ohne Klarname.
4. **Aregoland markiert** deine FSK-Stufe als **verifiziert**. Funktionen, die deine Stufe brauchen, schalten sich frei.

Ergebnis: Aregoland weiß „diese Aregoland-ID gehört zu einer Person, die mindestens 16 Jahre alt ist und einen bestimmten EUDI-Hash hat" — ohne den Namen zu kennen.

### Schritt 3 — Pseudonymität bleibt

Wichtig: dein **Klarname** liegt **niemals** bei Aregoland. Wer mit dir chattet, sieht den Anzeigenamen, den du selbst gewählt hast (Vor-/Nachname, Spitzname oder Aregoland-ID). EUDI ist nur die Bestätigung „eine echte Person ist dahinter, in der und der Altersgruppe".

## EUDI bei Konto-Wiederherstellung

Wenn du dein Gerät verlierst:

1. **Auf dem neuen Gerät** öffnest du Aregoland → **„Wiederherstellen"**
2. **EUDI-Wallet** wird befragt → liefert deinen EUDI-Hash
3. **Aregoland-Server schaut** in der Datenbank: gibt es eine Aregoland-ID mit diesem Hash?
4. **Ja** → Aregoland-ID, FSK-Stufe und Abo-Status werden zurückgegeben. Aregoland erzeugt einen neuen kryptografischen Schlüssel — die alte Aregoland-ID bleibt erhalten.
5. **Mit Cloud-Backup** *(falls aktiviert)* werden zusätzlich deine lokalen Daten zurückgespielt — der Hash ist gleichzeitig Teil des Backup-Schlüssels.

Mehr siehe `Bedienung/3 Willkommen.md`.

## EUDI bei FSK (Altersfreigabe)

| Stufe | Wer darf? | Was schaltet frei? |
|---|---|---|
| **FSK 6** | Kind-Konten (Verwalter setzt) | Standard für junge Kinder |
| **FSK 11** *(unverifiziert)* | Default ohne EUDI | Basis-Funktionen |
| **FSK 12** | Verifiziert ab 12 Jahren | Erweiterte Räume |
| **FSK 16** | Verifiziert ab 16 Jahren | Soziale Profil-Felder, Bildschirm teilen |
| **FSK 18** | Verifiziert ab 18 Jahren | Volle Funktion, Politik-Räume *(geplant)* |

Ohne EUDI bleibt deine Stufe **FSK 11** (unbestätigt) — du kannst Aregoland nutzen, hast aber keine Altersnachweis und einige Funktionen sind eingeschränkt.

## EUDI bei Mehrfach-Konten

Aregoland erkennt durch den Hash, wenn dieselbe Person zwei Konten anlegt. **Wir blockieren das nicht generell** — du darfst z.B. ein berufliches und ein privates Konto haben, und beide können denselben EUDI-Hash haben.

Aber: bei missbräuchlichem Verhalten (z.B. „Brand New Start" um einen Block zu umgehen) wirkt der Block später **EUDI-basiert** — also auf alle Konten derselben Person. Wenn dich jemand blockiert hat, hilft kein neues Konto, um wieder durchzukommen.

## EUDI bei Behörden-Anfragen (Briefkasten-Prinzip)

Wenn jemand Aregoland für eine Straftat missbraucht:

1. **Behörde stellt rechtlich gültige Anfrage** an Aregoland zu einem konkreten Vorfall
2. **Aregoland gibt** den **EUDI-Hash** der beteiligten Aregoland-ID heraus
3. **Behörde fragt** dann die **EUDI-Authority** (das offizielle Behörden-Backend) nach der **realen Identität** zu diesem Hash
4. **Aregoland selbst kennt den Klarnamen nicht** — wir sind „Briefkasten", kein Ermittler
5. **Aregoland blockiert das Konto nicht eigenmächtig** — der Rechtsstaat führt das Verfahren

So bleibt Privatsphäre für alle ehrlichen Nutzer intakt, und im Ernstfall ist trotzdem rechtsstaatliche Aufklärung möglich.

## EUDI bei Bezahlung *(geplant ~2027)*

Sobald die EUDI-Zahlungsfunktion produktionsreif ist:

1. **Du wählst dein Aregoland-Abo** in den Einstellungen
2. **Wallet bestätigt** die Zahlung — direkt aus deinem Bankkonto, autorisiert mit deiner EUDI
3. **Aregoland sieht** „Zahlung X € autorisiert vom EUDI-Hash Y" — keine Kreditkarten-Daten, keine IBAN, kein Klarname
4. **Abo aktiv**, Cloud-Backup an, Speicher gebucht

Bis dahin: **Mock-Modus** (Klick aktiviert Abo lokal ohne Zahlung) und später **App-Store-Bezahlung** beim Store-Launch — siehe `Bedienung/11 Geld.md`.

## Wichtig zu wissen

* **EUDI ist freiwillig — bis zum Closed-Beta-Ende.** Aktuell kannst du Aregoland ohne EUDI nutzen. Sobald EUDI produktiv ist, wird es bei voller Plattform-Verfügbarkeit (öffentlicher Launch) Pflicht — vor allem als Alters- und Eindeutigkeits-Schutz.
* **EUDI ist keine Aregoland-Erfindung** — sie ist ein offizielles EU-Projekt. Aregoland nutzt sie nur. Authentisch beaufsichtigt durch nationale Stellen (z.B. Bundesdruckerei in Deutschland).
* **Hash ist Einweg.** Aus dem Hash kann niemand deinen Klarnamen herleiten — auch Aregoland nicht. Selbst bei vollem Server-Hack bleibt die Identität der Hash-Inhaber:innen geheim.
* **Wallet bleibt bei dir.** Die EUDI-Wallet selbst läuft auf deinem Gerät. Sie spricht mit Diensten (Aregoland) über kryptografische Beweise. Daten verlassen die Wallet niemals.
* **Du kannst EUDI in Aregoland deaktivieren.** Hash wird gelöscht, FSK fällt auf 11 zurück, manche Funktionen sind dann eingeschränkt. Konto bleibt erhalten.
* **Kinder haben (noch) keine EUDI.** Daher kommt der Schutz für Kind-Konten über den Verwalter (Eltern), nicht über EUDI. Sobald Kinder EUDI bekommen (sehr jugendliche Versionen sind in EU-Diskussion), passt sich Aregoland an.
* **EUDI ist nicht Login.** Du loggst dich nicht „mit EUDI bei Aregoland ein" — Aregoland nutzt seine eigenen kryptografischen Schlüssel. EUDI ist nur die Identitäts-Bestätigung daneben.

## Häufige Fragen

Wann kommt EUDI?
Ausgerollt durch die EU schrittweise ab 2024, breite Verfügbarkeit ab 2026/27. Deutschland: Bundesdruckerei und das BMI arbeiten an der nationalen Wallet. Aktueller Stand: Pilotphase. Sobald produktive Wallets verfügbar sind, schaltet Aregoland die Funktion live.

Was wenn ich keine EUDI habe / will?
Aregoland funktioniert auch ohne EUDI. Nachteile: FSK bleibt auf 11, Cloud-Restore ist schwieriger (du brauchst dann den Recovery-Schlüssel als Datei). Du kannst trotzdem chatten, telefonieren, Räume nutzen.

Brauche ich für jeden Dienst eine eigene EUDI?
Nein. Eine EUDI-Wallet pro Person, sie funktioniert für viele Dienste — Steuerbehörde, Banken, Aregoland und alles andere, was sich an EUDI anschließt.

Was wenn meine EUDI gestohlen wird?
Wie bei jedem digitalen Ausweis: sperren über die EUDI-Authority. Aregoland erfährt davon, wenn es deinen Hash nochmal prüft („gültig" / „widerrufen"). Ein gestohlener EUDI-Zugang ist begrenzt nutzbar — die Wallet selbst hat Geräte-Bindung und meist Biometrie-Schutz.

Was wenn die EU-Authority mein EUDI-Konto sperrt — bin ich aus Aregoland raus?
Wenn dein EUDI widerrufen wird, fällt deine FSK-Verifikation. Du kannst weiterchatten, aber gewisse Funktionen sind eingeschränkt. Konto-Sperrung in Aregoland passiert dadurch nicht automatisch — siehe Briefkasten-Prinzip.

Sieht Aregoland meine echte Identität wenn ich EUDI nutze?
Nein. Aregoland sieht nur den **Hash** und die **Altersstufe**. Den Klarnamen nicht. Garantiert durch das EUDI-Protokoll selbst.

Kann ich denselben EUDI-Hash für mehrere Aregoland-Konten nutzen?
Ja. Aregoland erlaubt mehrere AregoIDs pro Person (z.B. privat und beruflich). Aber Blocks wirken EUDI-basiert über alle Konten — siehe oben.

Was kostet EUDI?
Die EU-Wallet selbst ist kostenlos für Bürger:innen. Aregoland zahlt nichts dafür, dich zu verifizieren — keine Gebühr.

Kann ich EUDI auch aus dem Ausland nutzen?
Wenn du EU-Bürger bist und im EU-Ausland lebst, ja. Drittstaatler ohne EU-Identität haben keine EUDI — Aregoland baut für sie alternative Verifikations-Wege (kommt später). Aktuell ist Aregoland EU-fokussiert.

Was wenn ich nach Australien ziehe — verliere ich mein Aregoland-Konto?
Nein. Die EUDI-Verifikation bleibt gültig (du behältst deine EU-Identität). Manche länderspezifische Funktionen kann es geben (FSK-Stufen unterscheiden sich pro Land), aber das Konto selbst bleibt.

Werden meine EUDI-Daten an US-Konzerne weitergegeben?
Nein. EUDI ist ein EU-Protokoll, läuft nicht über Apple/Google/Microsoft-Server. Die Wallet auf deinem Handy/PC bleibt unter EU-Hoheit.

Kann mein Kind eine eigene EUDI bekommen?
Aktuell zielt EUDI auf Erwachsene. Eine „Junior-Version" für Jugendliche wird auf EU-Ebene diskutiert, ist aber nicht ausgerollt. Bis dahin: Kind-Konten in Aregoland werden über den Verwalter (Eltern) geschützt.

Aras hat gesagt EUDI ist Pflicht — ab wann?
Ab dem öffentlichen Aregoland-Launch (Closed-Beta-Ende). So lange EUDI in der breiten EU-Bevölkerung nicht verfügbar ist, bleibt Aregoland in Closed Beta — kein Massen-Launch ohne Altersnachweis. Sobald EUDI da ist, kommt der öffentliche Launch.

Schützt EUDI mich vor dem Aregoland-Server?
Indirekt ja. Der Server kann den Hash sehen, aber den Klarnamen nicht. Würde der Server gehackt, hätten Angreifer nur Hashes, keine Identitäten — die liegen bei der EUDI-Authority.

Was ist die EUDI-Authority?
Die staatliche Stelle, die EUDI-Wallets ausgibt und Hashes prüft. In Deutschland voraussichtlich Bundesdruckerei + BMI; in anderen EU-Ländern entsprechende Behörden. Sie ist die einzige, die einen Hash zu einer konkreten Person auflösen kann — und das nur auf richterliche Anordnung.

Sind EUDI-Daten DSGVO-konform?
Ja, vollständig. EUDI ist ein offizielles EU-Projekt unter strikter DSGVO. Datenminimierung ist ein Kern-Prinzip — du gibst nur weiter, was zwingend nötig ist (z.B. „über 18" statt Geburtsdatum).
