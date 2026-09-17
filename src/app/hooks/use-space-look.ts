/**
 * Haus-Look an die offene Haus-Ansicht hängen (`0 App Module.md` 0.1.54,
 * `6 Spaces Module.md` 6.86).
 *
 * `spaceId` = das Haus, das gerade AUF DEM SCHIRM ist, sonst `null`. Genau
 * daran hängt der Look — nicht an einem gespeicherten „ich bin in Haus X"-
 * Merker. Damit fällt beides von selbst richtig aus: ein Neustart landet ohne
 * Haus-Look (die App startet nicht in einem Haus), und ein per Link oder
 * QR-Code direkt geöffnetes Haus bekommt ihn, ohne dass dieser Weg extra
 * bedacht werden müsste. Verlassen, Modul-Wechsel und App-Ende räumen ihn ab,
 * weil die Haus-Ansicht dabei abgebaut wird.
 */

import { useEffect } from "react";
import { loadSpaceLook } from "@/app/lib/spaces-domain";
import { applySpaceLook, isSpaceLookOff } from "@/app/lib/space-look";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";

export function useSpaceLook(spaceId: string | null): void {
  useEffect(() => {
    if (!spaceId) {
      applySpaceLook(null);
      return;
    }
    // Zwei Wahlen, zwei Quellen: der Look gehört dem HAUS, das Abschalten dem
    // MITGLIED (Ebene 3). Das Abschalten gewinnt.
    const apply = () => {
      applySpaceLook(isSpaceLookOff(spaceId) ? null : loadSpaceLook(spaceId) ?? null);
    };
    apply();
    // Ändert der Gründer den Look oder bringt ein Sync einen neuen, greift er
    // sofort — beide Wege melden sich über dasselbe Ereignis.
    const stop = subscribeSpacesChanged(apply);
    return () => {
      stop();
      applySpaceLook(null);
    };
  }, [spaceId]);
}
