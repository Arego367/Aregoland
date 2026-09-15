/**
 * Die Stelle einer Chat-Blase, deren Bytes auf diesem Gerät fehlen (1830,
 * Rückholweg ohne Nest). Ersetzt dort das endlose „Wird geladen …".
 *
 * Aussehen wie der bisherige Platzhalter der Blase (Symbol + eine Zeile), damit
 * nichts springt. Anklickbar ist sie NUR, wenn ein eigenes Gerät mit den Bytes
 * gerade erreichbar ist (P16) — dann ist die ganze Zeile der Knopf, wie bei der
 * Spiegelbild-Kachel („Original laden", 0.1: der Aufrufer umschließt, kein
 * zweiter Knopf in der Blase). Sonst steht dort, woran es liegt und welches
 * Gerät die Datei hätte (P14).
 */

import { useTranslation } from "@/i18n/react";
import { Image as ImageIcon, Download, Loader2 } from "lucide-react";
import { useMissingMedia } from "@/app/hooks/use-chat-media";
import type { ChatMediaOrigin } from "@/app/lib/chat-media";
import type { MediaHolderDevice } from "@/app/lib/media-retrieval";

export function MissingMediaNotice({
  msg,
  origin,
  className = "flex items-center gap-2 p-2 rounded-lg mb-1 bg-current/10 text-xs",
}: {
  msg: { mediaId?: string; type?: string };
  origin: ChatMediaOrigin;
  className?: string;
}) {
  const { t } = useTranslation();
  const { phase, state, busy, failed, fetch } = useMissingMedia(msg, origin);

  const label = (d: MediaHolderDevice): string =>
    d.name ? t("chat.mediaMissing.deviceNamed", { name: d.name }) : t("chat.mediaMissing.deviceUnnamed");
  const labels = (ds: MediaHolderDevice[]): string => ds.map(label).join(", ");

  // Noch nicht nachgesehen, oder die Bytes sind inzwischen da (die Blase liest
  // gleich neu): der bisherige Platzhalter.
  if (!msg.mediaId || phase !== "absent") {
    return (
      <div className={`${className} opacity-70`} role="img" aria-label={t("chat.mediaLoading")}>
        <ImageIcon size={16} aria-hidden="true" />
        <span>{t("chat.mediaLoading")}</span>
      </div>
    );
  }

  if (state.kind === "reachable") {
    const device = label(state.holder);
    return (
      <div>
        <button
          type="button"
          onClick={fetch}
          disabled={busy}
          aria-busy={busy}
          aria-label={t("chat.mediaMissing.loadAria", { device })}
          className={`${className} w-full text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
        >
          {busy
            ? <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" />
            : <Download size={16} aria-hidden="true" />}
          <span>
            {/* Beim Laden kein Gerätename: gefragt werden alle erreichbaren
                eigenen Geräte, geliefert hat vielleicht ein anderes (P16). */}
            {busy ? t("chat.mediaLoading") : t("chat.mediaMissing.reachable", { device })}
          </span>
        </button>
        {failed && !busy && (
          <p role="alert" className="text-xs opacity-80 px-2 pb-1">{t("chat.mediaMissing.failed")}</p>
        )}
      </div>
    );
  }

  const text =
    state.kind === "unreachable"
      ? t(state.holders.length > 1 ? "chat.mediaMissing.unreachableMany" : "chat.mediaMissing.unreachableOne", {
          devices: labels(state.holders),
        })
      : state.kind === "app-only"
        ? t("chat.mediaMissing.appOnly", { devices: labels(state.holders) })
        : t("chat.mediaMissing.none");

  return (
    <div className={`${className} opacity-80`}>
      <ImageIcon size={16} className="shrink-0" aria-hidden="true" />
      <span>
        {text}
        {failed && <> {t("chat.mediaMissing.failed")}</>}
      </span>
    </div>
  );
}
