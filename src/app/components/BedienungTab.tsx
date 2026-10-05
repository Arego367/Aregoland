import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { BookOpen, ChevronRight } from "lucide-react";
import bedienungIndexAlle, { loadBedienungBody } from "../data/bedienung-index.generated";
import { mayReadBedienung, FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";
import { HELP_TARGET_EVENT, type HelpTarget } from "@/app/lib/help-target";
import { sectionAnchor } from "@/app/lib/text-format";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import FormattedText from "./FormattedText";
import SettingsCard from "./SettingsCard";
import TextField from "./TextField";

interface BedienungTabProps {
  onBack: () => void;
  initialFile?: string | null;
  /** Überschrift des Kapitels, zu dem gesprungen werden soll (0 App Module.md 0.1.34). */
  initialSection?: string | null;
  onInitialFileConsumed?: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function BedienungTab({ onBack, initialFile, initialSection, onInitialFileConsumed, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: BedienungTabProps) {
  const { t } = useTranslation();
  const [activeFile, setActiveFile] = useState<string | null>(initialFile ?? null);
  const [query, setQuery] = useState("");
  // Kapitel, das nach dem Aufbau angesprungen werden soll. Steht schon beim
  // ersten Zeichnen fest, wenn der Verweis eines mitgebracht hat.
  const [jumpTo, setJumpTo] = useState<string | null>(initialSection ?? null);

  // 1057k: Die Anleitung ist selbst Oberfläche und folgt Katalog-Regel 1 — ein
  // Kapitel eines gestuften Moduls ist unter der Stufe GAR NICHT erreichbar.
  // Gefiltert wird EINMAL an der Quelle, nicht an jeder Lesestelle: darunter
  // hängen die Liste, die Suche, der Deep-Link, der Sprung-Verweis (0.1.34) und
  // das Auflösen der offenen Datei. Käme ein sechster Leser dazu, wäre er von
  // selbst mit gegated — an fünf einzelnen Filtern hätte man ihn vergessen.
  const [fskTick, setFskTick] = useState(0);
  useEffect(() => {
    const apply = () => setFskTick((n) => n + 1);
    window.addEventListener(FSK_UPDATED_EVENT, apply);
    window.addEventListener("storage", apply);
    return () => {
      window.removeEventListener(FSK_UPDATED_EVENT, apply);
      window.removeEventListener("storage", apply);
    };
  }, []);
  const bedienungIndex = useMemo(
    () => bedienungIndexAlle.filter((e) => mayReadBedienung(e.file)),
    [fskTick],
  );

  // Deep-Link: Sub f 1137f. Externer Aufruf (Hilfe-Verweis 0.1.34, „Mehr Infos"
  // in der Gefahrenzone) setzt eine Datei vor — wir springen direkt in den
  // Reader. Window-Event als zusätzlicher Pfad, falls der Tab schon gemountet
  // ist und nur die Datei wechseln soll.
  //
  // 2941i: Abgeräumt wird das Ziel auch dann, wenn es (unter der Stufe, oder
  // umbenannt) nicht im Index steht — sonst blieb es in der Hilfe-Seite liegen
  // und sprang später los, sobald eine höhere Stufe das Kapitel freigab.
  useEffect(() => {
    if (!initialFile) return;
    if (bedienungIndex.some((e) => e.file === initialFile)) {
      setActiveFile(initialFile);
      if (initialSection) setJumpTo(initialSection);
    }
    onInitialFileConsumed?.();
  }, [initialFile, initialSection, onInitialFileConsumed, bedienungIndex]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<HelpTarget>).detail;
      const file = detail?.file;
      if (file && bedienungIndex.some((e) => e.file === file)) {
        setJumpTo(detail?.section ?? null);
        setActiveFile(file);
      }
    };
    window.addEventListener(HELP_TARGET_EVENT, handler as EventListener);
    return () => window.removeEventListener(HELP_TARGET_EVENT, handler as EventListener);
  }, [bedienungIndex]);

  // Auch das Auflösen läuft über den gefilterten Index: ein Kapitel, das die
  // Stufe nicht mehr hergibt, schließt sich damit von selbst — etwa wenn ein
  // Konto herabgestuft wird, während es offen liegt.
  const active = activeFile ? bedienungIndex.find((e) => e.file === activeFile) ?? null : null;

  // 2941ab: Der Text eines Kapitels liegt nicht im Index, sondern wird erst
  // geholt, wenn er gebraucht wird — beim Öffnen, und für die Suche die Texte
  // aller freigegebenen Kapitel. Geholt wird nur aus `bedienungIndex`, also nur
  // was die Stufe hergibt; `loadBedienungBody` prüft die Stufe ein zweites Mal.
  // Ein Kapitel über der Stufe kommt damit gar nicht erst aufs Gerät.
  const [bodies, setBodies] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Record<string, true>>({});
  const searching = query.trim() !== "";
  useEffect(() => {
    const wanted = searching ? bedienungIndex.map((e) => e.file) : active ? [active.file] : [];
    let alive = true;
    for (const file of wanted) {
      if (file in bodies || failed[file]) continue;
      loadBedienungBody(file).then(
        (body) => { if (alive) setBodies((b) => ({ ...b, [file]: body })); },
        () => { if (alive) setFailed((f) => ({ ...f, [file]: true })); },
      );
    }
    return () => { alive = false; };
  }, [searching, active, bedienungIndex, bodies, failed]);
  // Ein gescheitertes Laden darf beim nächsten Öffnen neu versuchen.
  useEffect(() => {
    if (!activeFile) setFailed({});
  }, [activeFile]);
  const activeBody = active ? bodies[active.file] : undefined;

  // Sprung ins Kapitel. Läuft nach dem Aufbau der Anzeige, darum steht die
  // Überschrift hier sicher im Dokument. Findet sich die Überschrift nicht
  // (umbenannt), bleibt es beim Dateianfang — der Verweis führt nie ins Leere.
  // EAA: der Fokus wandert mit, sonst säße er nach dem Sprung weiter am
  // Seitenanfang und Tastatur/Screenreader läsen wieder von vorn.
  //
  // `setJumpTo(null)` sorgt fürs Einmal-Springen. Der Bild-Takt wird bewusst
  // NICHT wieder abbestellt: dieser Effekt läuft direkt danach ein zweites Mal
  // (der Auftrag ist ja abgeräumt), und ein Aufräumer würde genau den Sprung
  // abbrechen, auf den wir warten. Ein Takt, der ins Leere läuft, tut nichts —
  // dann findet er die Überschrift schlicht nicht mehr.
  useEffect(() => {
    if (!active || activeBody === undefined || !jumpTo) return;
    const id = sectionAnchor(jumpTo);
    setJumpTo(null);
    if (!id) return;
    requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (!el) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "start" });
    });
  }, [active, activeBody, jumpTo]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return bedienungIndex;
    return bedienungIndex.filter(
      (e) => e.title.toLowerCase().includes(q) || (bodies[e.file] ?? "").toLowerCase().includes(q),
    );
  }, [query, bedienungIndex, bodies]);

  if (active) {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        <AppHeader
          title={active.title}
          onBack={() => setActiveFile(null)}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
        />

        <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
          <article className="max-w-2xl mx-auto">
            {/* `anchors`: Überschriften bekommen Sprungmarken, damit der
                Hilfe-Verweis (0.1.34) ein Kapitel ansteuern kann. */}
            {/* live-region-ok: the status line stands from the moment the
                chapter opens („Lädt …"); the failure replaces the text inside
                the same mounted role="status", which announces it. */}
            {activeBody !== undefined ? (
              <FormattedText text={activeBody} variant="reader" anchors />
            ) : (
              <p className="text-sm text-fg-muted text-center py-8" role="status">
                {failed[active.file] ? t("help.bedienung.loadFailed") : t("common.loading")}
              </p>
            )}
          </article>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.usage")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto">
        <div className="p-4 max-w-lg mx-auto space-y-4">
          {/* Such-Form des Bausteins (0.1.37): Lupe links, Leeren-Kreuz rechts. */}
          <TextField
            form="search"
            value={query}
            onChange={setQuery}
            ariaLabel={t("help.bedienung.searchPlaceholder")}
            placeholder={t("help.bedienung.searchPlaceholder")}
          />

          {filtered.length === 0 ? (
            <p className="text-sm text-fg-muted text-center py-8">{t("help.bedienung.noResults")}</p>
          ) : (
            <SettingsCard padding="none">
              {filtered.map((entry) => (
                <button
                  key={entry.file}
                  onClick={() => setActiveFile(entry.file)}
                  className="w-full flex items-center justify-between gap-3 p-4 hover:bg-surface transition-colors border-b border-line last:border-0 text-start"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="bg-accent-soft p-2 rounded-lg text-accent shrink-0">
                      <BookOpen size={18} aria-hidden="true" />
                    </div>
                    <span className="font-medium truncate">{entry.title}</span>
                  </div>
                  <ChevronRight size={20} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
                </button>
              ))}
            </SettingsCard>
          )}
        </div>
      </div>
    </div>
  );
}
