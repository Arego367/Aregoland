import { useCallback, useEffect, useSyncExternalStore } from "react";
import { isLinkSafetyEnabled, LINK_SAFETY_EVENT } from "@/app/lib/link-safety";
import {
  LINK_SAFETY_LISTS_EVENT,
  ensureLinkSafetyIndexLoaded,
  isLinkListed,
  isLinkSafetyIndexReady,
} from "@/app/lib/link-safety-lists";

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
  // EIN Zustand statt zweier Abos: auf einem Bildschirm hängen viele Links, und
  // jedes Abo kostet Zuhörer am Fenster.
  const state = useSyncExternalStore(subscribe, snapshot, offSnapshot);

  useEffect(() => {
    if (state === "no-list") void ensureLinkSafetyIndexLoaded();
  }, [state]);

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
