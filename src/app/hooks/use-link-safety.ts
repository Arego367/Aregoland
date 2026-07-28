import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { isLinkSafetyEnabled, LINK_SAFETY_EVENT } from "@/app/lib/link-safety";
import {
  LINK_SAFETY_LISTS_EVENT,
  downloadLinkSafetyLists,
  ensureLinkSafetyIndexLoaded,
  isLinkListed,
  isLinkSafetyIndexReady,
  isLinkSafetyStale,
  linkSafetyAgeDays,
} from "@/app/lib/link-safety-lists";
import { showAppToast } from "@/app/lib/app-toast";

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
  return () => {
    window.removeEventListener(LINK_SAFETY_EVENT, onChange);
    window.removeEventListener(LINK_SAFETY_LISTS_EVENT, onChange);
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

  showAppToast({
    text: t("links.staleHint", { count: days }),
    type: "warning",
    durationMs: 12_000,
    actions: [
      { label: t("links.staleRefresh"), onAction: () => void refreshLists(t) },
      // „Später" schließt nur — mit dem vorhandenen Bestand wird weiter geprüft.
      { label: t("links.staleLater"), onAction: () => {} },
    ],
  });
}

/** Listen neu laden und das Ergebnis sagen. Auch bei Fehlschlag bleibt der alte Bestand. */
async function refreshLists(t: Translate): Promise<void> {
  showAppToast({ text: t("links.staleRefreshing"), type: "info" });
  try {
    const { failed } = await downloadLinkSafetyLists();
    showAppToast({
      text: failed.length > 0 ? t("links.staleRefreshFailed") : t("links.staleRefreshed"),
      type: failed.length > 0 ? "danger" : "success",
    });
  } catch {
    showAppToast({ text: t("links.staleRefreshFailed"), type: "danger" });
  }
}
