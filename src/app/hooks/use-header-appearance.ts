import { useState, useEffect } from "react";
import {
  loadHeaderAppearance,
  getHeaderImage,
  HEADER_UPDATED_EVENT,
  type HeaderAppearance,
} from "@/app/lib/header-appearance";

/**
 * 723a — Kopf-Personalisierung (0.1.1) reaktiv für den AppHeader. Liefert die
 * Symbol-/Größen-Wahl (synchron aus localStorage) plus das Kopf-Hintergrundbild
 * (async aus IndexedDB). Reagiert same-tab auf HEADER_UPDATED_EVENT (Live-
 * Vorschau beim Einstellen) und cross-tab auf `storage`.
 */
export function useHeaderAppearance(): HeaderAppearance & { image: string | null } {
  const [appearance, setAppearance] = useState<HeaderAppearance>(loadHeaderAppearance);
  const [image, setImage] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      setAppearance(loadHeaderAppearance());
      getHeaderImage().then((img) => { if (alive) setImage(img); });
    };
    refresh();
    window.addEventListener(HEADER_UPDATED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      alive = false;
      window.removeEventListener(HEADER_UPDATED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  return { ...appearance, image };
}
