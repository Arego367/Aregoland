
### Reiter-Leiste und Aufklapp-Bereiche
**Reiter.** Der offene Raum schaltet zwischen „Chats" und „Dateien" (Haus-Wolke) um. Diese Leiste war ein zweiter Eigenbau mit eigenem `role="tablist"`, 36 px hohen Pillen (unter dem Tap-Ziel von 44 px), zwei verschiedenen Palette-Tönen als Aktiv-Zustand und ohne Pfeiltasten-Bedienung. Jetzt der Baustein `Tabs` ([[0.1.35 Reiter-Leiste]]) — gleiche Optik wie überall, 44 px, Roving-Tabindex.

**Aufklapper.** Drei seiten-eigene Klapp-Mechaniken sind am Baustein ([[0.1.36 Aufklapp-Bereich]]):

* **Wartende Mitglieder** im Mitglieder-Tab ([[6.46 Mitglieder-Manager im Mitglieder-Tab]]) → Variante `inline` in der Warn-Karte. Der Kopf hatte kein `aria-expanded` und keine Verbindung zum Inhalt.
* **QR-Code** im Einstellungs-Tab ([[6.14 QR-Einladungssystem]]) → `SettingsSection` (= Variante `slim`), wie alle seine Nachbar-Sektionen; vorher eine Zeile für Zeile nachgebaute Kopie davon. Das Öffnen ruft weiterhin `handleOpenInvite()` (die Einladung wird erst beim Aufklappen erzeugt).
* **Vorlagen-Auswahl** beim Haus-Erstellen ([[6.13 Raum-Vorlagen]]) → Variante `card` (Icon-Kachel im `leading`-Slot, Titel + Unterzeile). „Leeres Haus" bleibt eine schlichte Zeile: es klappt nicht auf, sondern führt direkt weiter.
* **Aufgaben-Vorlagen** eines Raums ([[6.34g Aufgaben-Vorlagen pro Raum]], `RoomTaskTemplatesSection`) → Variante `inline`; vorher ohne Höhen-Animation, ohne `aria-expanded` und mit einem Kopf unter 44 px.

**Was bewusst NICHT umgestellt ist:** Panels, die aus einem Knopf heraus erscheinen und ihren eigenen Titel samt Schliess-Kreuz tragen — Suchleiste, „Beitrag erstellen", „Chat anlegen", Icon-/Banner-/Emoji-Auswahl, Kommentare eines Beitrags, Kanal-Rollen-Übersicht. Die haben keine eigene Titelzeile mit Pfeil und sind darum nicht der `inline`-Fall; sie an den Baustein zu ziehen wäre ein Umbau der Oberfläche, keine Vereinheitlichung. Ebenfalls offen: die Zeile im `EntityManagerSheet` — ihr Kopf trägt Ziehgriff und Löschen-Knopf, und der Kopf des Bausteins ist selbst ein `<button>` (Knopf im Knopf ist ungültiges HTML). Dem Baustein fehlt dafür ein Platz für eine Aktion rechts; die Definition steht in 0.1.36 als offener Punkt.
