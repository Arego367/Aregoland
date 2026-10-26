import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useTranslation } from "@/i18n/react";
import { isLinkSafetyEnabled, LINK_SAFETY_EVENT } from "@/app/lib/link-safety";
import {
  LINK_SAFETY_LISTS_EVENT,
  ensureLinkSafetyIndexLoaded,
  isLinkListed,
  isLinkSafetyIndexReady,
  isLinkSafetyStale,
  linkSafetyAgeDays,
} from "@/app/lib/link-safety-lists";
import { showAppToast } from "@/app/lib/app-toast";
import { CARDS_CORE_READY_EVENT } from "@/app/lib/core/app-core";

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/**
 * Zentraler React-Hook für die Link-Sicherheitsprüfung (866b). Gegenstück zu
 * {@link useLinksAllowed}: DER fragt, ob eine Adresse klickbar sein darf, DIESER
 * fragt, ob sie auf einer geladenen Gefahren-Liste steht.
 *
 * Gefragt wird ausschließlich über {@link ContentLink} — die eine Fläche, die
 * Adressen klickbar macht. Eine neue link-anzeigende Stelle kann die Prüfung
 * damit nicht „vergessen".
 *
 * Rein lokal: kein Netz, keine Anfrage pro Link. Die Listen liegen als
 * Streuwert-Feld auf dem Gerät; hier wird nur nachgeschlagen.
 */
function subscribe(onChange: () => void): () => void {
  window.addEventListener(LINK_SAFETY_EVENT, onChange);
  window.addEventListener(LINK_SAFETY_LISTS_EVENT, onChange);
  // 3642t: Schalter und Felder liegen im Karten-Modul — bis es steht, gilt
  // „aus"; danach einmal neu lesen.
  window.addEventListener(CARDS_CORE_READY_EVENT, onChange);
  return () => {
    window.removeEventListener(LINK_SAFETY_EVENT, onChange);
    window.removeEventListener(LINK_SAFETY_LISTS_EVENT, onChange);
    window.removeEventListener(CARDS_CORE_READY_EVENT, onChange);
  };
}

/**
 * Liefert die Prüf-Frage „steht diese Adresse auf einer Liste?".
 *
 * Liefert IMMER `false`, solange der Schalter aus ist oder auf diesem Gerät
 * keine Liste liegt — dann passiert nichts, kein Transfer, keine Warnung.
 * Ist der Schalter an, werden die abgelegten Felder einmal in den
 * Arbeitsspeicher geholt; sobald das durch ist, feuert das Listen-Event und die
 * Anzeige rechnet neu (ein Link, der vor dem Laden gezeichnet wurde, bekommt
 * seine Warnung also nachträglich).
 */
export function useLinkSafetyCheck(): (url: string) => boolean {
  const { t } = useTranslation();
  // EIN Zustand statt zweier Abos: auf einem Bildschirm hängen viele Links, und
  // jedes Abo kostet Zuhörer am Fenster.
  const state = useSyncExternalStore(subscribe, snapshot, offSnapshot);

  useEffect(() => {
    if (state === "no-list") void ensureLinkSafetyIndexLoaded();
    // „Beim nächsten Prüf-Vorgang" (866c): sobald wirklich geprüft wird, fragt
    // ein alter Bestand einmal nach — nicht beim App-Start ins Leere.
    if (state === "ready") maybeAskToRefresh(t);
  }, [state, t]);

  return useCallback(
    (url: string) => (state === "ready" ? isLinkListed(url) : false),
    [state],
  );
}

type CheckState = "off" | "no-list" | "ready";

function snapshot(): CheckState {
  if (!isLinkSafetyEnabled()) return "off";
  return isLinkSafetyIndexReady() ? "ready" : "no-list";
}

/** Beim Rendern ohne Browser (Test/SSR) wird nie geprüft. */
const offSnapshot = (): CheckState => "off";

// ── Auffrisch-Frage bei altem Bestand (866c) ─────────────────────────────────

/**
 * Einmal je App-Sitzung. Wer „Später" wählt (oder den Hinweis wegwischt), soll
 * nicht bei jedem Bildschirm erneut gefragt werden — der alte Bestand prüft ja
 * weiter. Beim nächsten App-Start kommt die Frage wieder, solange er alt bleibt.
 */
let refreshAsked = false;

/** Nur für Tests: die Sitzungs-Merke zurücksetzen. */
export function resetLinkSafetyRefreshAsk(): void {
  refreshAsked = false;
}

function maybeAskToRefresh(t: Translate): void {
  if (refreshAsked || !isLinkSafetyStale()) return;
  const days = linkSafetyAgeDays();
  if (days === null) return;
  refreshAsked = true;

  // Ein Ereignis von woanders: der Bestand ist alt geworden, ohne dass jemand
  // etwas gedrückt hat. Als Toast ist das erlaubt — aber nur, wenn er AN SEINE
  // STELLE führt (`0 App Module.md` 0.1.20). Er führt darum in die
  // Sicherheits-Einstellung, wo das Auffrischen mit Fortschritt, Alter und
  // Fehler-Zeile längst steht (`SecuritySettingsTab`, `loadLists`).
  //
  // Vorher lud der Toast die Listen SELBST und meldete Lauf, Erfolg und
  // Fehlschlag in drei weiteren Einblendungen — Rückmeldung auf eine eigene
  // Handlung, und zwar an einem Ort, an dem danach nichts davon stehen blieb.
  showAppToast({
    text: t("links.staleHint", { count: days }),
    type: "warning",
    durationMs: 12_000,
    onClick: () => window.dispatchEvent(new Event("aregoland-open-security")),
    actions: [
      {
        label: t("links.staleRefresh"),
        onAction: () => window.dispatchEvent(new Event("aregoland-open-security")),
      },
      // „Später" schließt nur — mit dem vorhandenen Bestand wird weiter geprüft.
      { label: t("links.staleLater"), onAction: () => {} },
    ],
  });
}
