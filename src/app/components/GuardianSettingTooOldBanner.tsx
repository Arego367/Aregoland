import { useCallback, useState, useSyncExternalStore } from "react";
import { Clock, Download, ExternalLink } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import { BannerEntry } from "./BannerRow";
import { useVersionSync } from "@/app/lib/version-sync";
import { openPlayStore } from "@/app/lib/native/bridge";
import { hasGuardianLockNotice } from "@/app/lib/guardian-locks";
import {
  GUARDIAN_SETTING_UNREADABLE_EVENT,
  unreadableCategoryKey,
} from "@/app/lib/guardian-setting-unreadable";

/**
 * Ein Verwalter-Paket, das diese Fassung nicht anwenden kann, für eine
 * Kategorie, für die es auf diesem Gerät GAR KEINEN Bildschirm gibt
 * (Deckblatt 1979, Card 0.1.89 — die Mechanik dahinter in
 * `guardian-setting-unreadable.ts`).
 *
 * WARUM HIER UND NICHT AM PLATZ. 0.1.89 stellt EINE Frage: gibt es einen
 * Bildschirm, an dem dieser Zustand etwas ändert? Gelesen wird sie an der
 * KATEGORIE, nie am Grund der Ablehnung — eine neuere Fassung einer Kategorie,
 * die diese App kennt, hat einen Bildschirm (dort steht der Satz im
 * Sperr-Kasten, `GuardianLockNotice`), eine unbekannte Kategorie hat keinen.
 * Der Satz steht NIE an beiden Stellen zugleich; welche es ist, entscheidet
 * allein {@link hasGuardianLockNotice}.
 *
 * BAND 2 UND NICHT BAND 3 (0.1.79). Falsch ist diese APP-FASSUNG, und das ist
 * der eigene Satz von Band 2 („dieses Gerät oder dieses Konto stimmt nicht").
 * Band 3 heißt „es gibt etwas Besseres" und handelt vom Update, nicht von einer
 * hängenden Einstellung. Und die Wegtipp-Regel sagt es ein zweites Mal: nur
 * Band 3 darf weggetippt werden, und dieser Zustand ist nicht vorbei (**P16**)
 * — also kein Kreuz. INNERHALB des Bandes zuletzt: `device-unlisted` und
 * `guardian-cert` heißen, dass von diesem Konto hier gar nichts geht, dieser
 * hier, dass EINE Einstellung hängt.
 *
 * EIN EINTRAG, EGAL WIE VIELE PAKETE WARTEN — keine Zahl: die Regel von 0.1.68
 * für eine Sendung gilt für ihr Spiegelbild. Und KEIN MENSCH in der Zeile: sie
 * steht auf jedem Bildschirm (0.1.79). „Dein Verwalter" ist eine ROLLE, und
 * eine Rolle ist das, was 0.1.80 dort einsetzt, wo eine Person nicht genannt
 * werden darf — ohne sie könnte das Kind den Zustand gar nicht einordnen.
 *
 * DER WEG HINAUS steht im Satz immer, der KNOPF nur, wo es ihn gibt: kennt
 * diese Hülle eine neuere Fassung, trägt der Eintrag die Aktion der
 * Update-Banner mit DEREN Wort (Play Store in der nativen Hülle, das
 * Aktualisieren in der Web-Hülle — nie ein zweites Wort für eine Handlung,
 * **A22**). Kennt sie keine, steht KEIN Knopf: ein Knopf auf eine Store-Seite,
 * die dieselbe Fassung zeigt, ist das wortlose „geht nicht" aus 0.1.69, und
 * dass es etwas zu holen gibt, wissen wir dort nicht (**A17**). Genau dieser
 * Fall tritt beim Ausrollen einer Format-Änderung wirklich ein.
 *
 * Nichts davon geht an den Verwalter zurück (**P18**) — seine Seite sagt
 * weiter „In Zustellung" (0.1.88).
 */

function subscribe(onChange: () => void): () => void {
  const events = [
    GUARDIAN_SETTING_UNREADABLE_EVENT,
    "aregoland-fsk-updated",
    "aregoland-child-settings-changed",
    "aregoland-family-refresh",
  ];
  for (const e of events) window.addEventListener(e, onChange);
  return () => { for (const e of events) window.removeEventListener(e, onChange); };
}

export default function GuardianSettingTooOldBanner() {
  const { t } = useTranslation();
  const { state, nativeState, apply } = useVersionSync();
  const [busy, setBusy] = useState(false);

  // Als Zeichenkette gelesen — `useSyncExternalStore` vergleicht per Identität,
  // eine bei jedem Lesen frisch gebaute Liste renderte endlos neu.
  const getSnapshot = useCallback(() => unreadableCategoryKey(), []);
  const key = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const ohneBildschirm = key
    ? key.split("\u0000").filter((k) => !hasGuardianLockNotice(k))
    : [];
  const shown = ohneBildschirm.length > 0;

  const handleNative = () => {
    if (busy) return;
    setBusy(true);
    openPlayStore();
    // Die Hülle öffnet eine fremde Fläche — der Eintrag bleibt stehen, falls
    // das Kind ohne Update zurückkommt.
    setTimeout(() => setBusy(false), 3000);
  };
  const handleWeb = () => {
    if (busy) return;
    setBusy(true);
    void apply();
  };

  // Kennt diese Hülle eine neuere Fassung? Nur dann steht ein Knopf (siehe Kopf).
  const aktion = nativeState !== "ok"
    ? (
      <Button variant="secondary" size="sm" onClick={handleNative} disabled={busy}
        aria-label={t("version.nativeUpdateOpenAria")}>
        <ExternalLink size={14} aria-hidden="true" />
        {busy ? t("version.nativeUpdateOpening") : t("version.nativeUpdateOpen")}
      </Button>
    )
    : state !== "ok"
      ? (
        <Button variant="secondary" size="sm" onClick={handleWeb} disabled={busy}
          aria-label={t("version.updateApplyAria")}>
          <Download size={14} aria-hidden="true" />
          {busy ? t("version.updateApplying") : t("version.updateRequiredCta")}
        </Button>
      )
      : null;

  // Der Ansage-Bereich steht IMMER (0.1.64): der Zustand entsteht im
  // Hintergrund, während das Kind schon hinsieht — mit `return null` davor käme
  // er samt Rolle herein und bliebe stumm. `polite`, kein `alert`: es hat
  // nichts gedrückt (0.1.89).
  return (
    <LiveRegion tone="polite">
      {shown && (
        <BannerEntry
          id="guardian-setting-too-old"
          tone="warning"
          icon={<Clock size={20} aria-hidden="true" />}
          title={t("settings.guardianLock.waitingForUpdateTitle")}
          description={t("settings.guardianLock.waitingForUpdate")}
          actions={aktion ?? undefined}
        />
      )}
    </LiveRegion>
  );
}
