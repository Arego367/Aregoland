import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import type { UserIdentity } from "@/app/auth/identity";
import { deliverContactOutboxNow } from "@/app/lib/contact-pairing";
import { getContactOutboxForTarget } from "@/app/lib/contact-outbox";

interface PromptDetail {
  targetAregolandId: string;
  displayName: string | null;
}

/**
 * 371c — Hinweis-Karte „Kontakt jetzt zustellen?" für Passkey-/Keystore-Konten.
 *
 * Hintergrund: Bleibt eine Kontakt-Anfrage/ein Sym-Pairing offline (Ziel nicht
 * erreichbar), reiht der Sender den Auftrag in die Kontakt-Sender-Outbox ein.
 * Software-Schlüssel-Konten holen das beim Online-Gehen des Ziels still nach.
 * Konten mit Fingerabdruck-/Gesichts-Schlüssel können NICHT heimlich neu
 * signieren — stattdessen feuert `contact-pairing.ts` beim Presence-Weckruf das
 * `aregoland-contact-outbox-prompt`-Event, und diese Karte fragt um den einen
 * bewussten Touch (Weg A, 371b).
 *
 * Baustein aus `0 App.md`: `ConfirmDialog` (CenteredAlertDialog) — kein
 * Eigenbau-Dialog. Zeigt immer nur eine offene Karte; weitere Ziele kommen beim
 * nächsten Presence-Weckruf erneut.
 */
export function ContactDeliveryPromptDialog(props: {
  identity: UserIdentity | null;
  /** Rückmeldung nach dem Zustell-Versuch (für einen Toast auf App-Ebene). */
  onResult?: (name: string, delivered: boolean) => void;
}): JSX.Element {
  const { identity, onResult } = props;
  const { t } = useTranslation();
  const [prompt, setPrompt] = useState<PromptDetail | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      const detail = (e as CustomEvent<PromptDetail>).detail;
      if (!detail?.targetAregolandId) return;
      // Nur zeigen, wenn wirklich noch ein Auftrag offen ist (Race-Schutz).
      if (getContactOutboxForTarget(detail.targetAregolandId).length === 0) return;
      // Erste offene Karte gewinnt — nicht stapeln; weitere Ziele melden sich
      // beim nächsten Online-Weckruf erneut.
      setPrompt((cur) => cur ?? detail);
    };
    window.addEventListener("aregoland-contact-outbox-prompt", onPrompt);
    return () => window.removeEventListener("aregoland-contact-outbox-prompt", onPrompt);
  }, []);

  const targetName = prompt?.displayName?.trim() || t("contactOutbox.someone");

  const handleConfirm = useCallback(async () => {
    if (!prompt) return;
    setBusy(true);
    let delivered = false;
    try {
      delivered = await deliverContactOutboxNow(identity, prompt.targetAregolandId);
    } catch {
      delivered = false;
    }
    setBusy(false);
    setPrompt(null);
    onResult?.(targetName, delivered);
  }, [prompt, identity, onResult, targetName]);

  return (
    <ConfirmDialog
      open={prompt !== null}
      onOpenChange={(open) => {
        if (!open && !busy) setPrompt(null);
      }}
      title={t("contactOutbox.title")}
      description={t("contactOutbox.body", { name: targetName })}
      confirmLabel={t("contactOutbox.deliver")}
      cancelLabel={t("contactOutbox.later")}
      busy={busy}
      onConfirm={handleConfirm}
    />
  );
}
