/**
 * The notes „a device was removed" at the top of the device list (card 2,
 * 2.7.11; 1029, S6): one per removed device, on every remaining device, until
 * dismissed or 14 days old. 6931e: on a device that signs with a fingerprint a
 * missing lock is filed from here, by a button.
 */
import { useEffect, useRef, useState } from "react";
import { Loader2, ShieldOff } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { LockFiling } from "@/app/auth/device-revocation";
import { useDeviceTrust } from "@/app/auth/device-trust";
import {
  dismissRemovedDeviceNote,
  fileOpenLock,
  getRemovedDeviceNotes,
  lockWayOf,
  removedNoteLockKey,
  REMOVED_DEVICES_CHANGED_EVENT,
  type LockSigner,
  type RemovedDeviceNote,
} from "@/app/lib/removed-devices";
import Button from "../Button";
import InlineError from "../InlineError";
import LiveRegion from "../LiveRegion";
import StatusCard from "../StatusCard";

const ERROR_KEY: Partial<Record<LockFiling, string>> = {
  offline: "settings.deviceLockAddOffline",
  unsigned: "settings.deviceLockAddUnsigned",
  refused: "settings.deviceLockAddRefused",
};

interface Probe {
  /** Another signer and another door than this device's own — only for a test scenario. */
  signer?: LockSigner;
  file?: (deviceId: string) => Promise<LockFiling>;
}

function NoteCard({ note, signer, file }: { note: RemovedDeviceNote } & Probe) {
  const { t } = useTranslation();
  useDeviceTrust(); // drawn anew when this device is confirmed
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<LockFiling | null>(null);
  const busy = useRef(false); // one tap, one prompt: holds before the next render
  const way = lockWayOf(note, signer);
  const device = note.name || t("settings.deviceFallbackUnknown");
  // The error belongs to a lock that is still missing.
  const errorKey = note.lockSignalSent === false && result ? ERROR_KEY[result] : undefined;

  const add = async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setResult(null);
    try {
      setResult(await fileOpenLock(note.id, file));
    } finally {
      busy.current = false;
      setRunning(false);
    }
  };

  return (
    <StatusCard
      tone="warning"
      icon={<ShieldOff size={20} aria-hidden="true" />}
      title={t("settings.deviceRemovedNoteTitle", { device })}
      description={[
        // 1843r: nur, wo der Schlüssel-Wechsel wirklich lief.
        ...(note.keyRotated ? [t("settings.deviceRemovedNoteKeyRotated")] : []),
        t(removedNoteLockKey(note, way)),
      ].join(" ")}
      // 6931: not to be dismissed while the lock still comes by itself — the
      // note is what the lock is filed from.
      action={way === "self" ? undefined : (
        <Button
          size="sm"
          variant="secondary"
          disabled={running}
          onClick={() => dismissRemovedDeviceNote(note.id)}
          aria-label={t("settings.deviceRemovedNoteDismissAria", { device })}
        >
          {t("settings.deviceRemovedNoteDismiss")}
        </Button>
      )}
    >
      {way === "touch" && (
        <div className="mt-3">
          <Button
            variant="primary"
            size="sm"
            disabled={running}
            onClick={() => { void add(); }}
            aria-label={t("settings.deviceLockAddAria", { device })}
          >
            {running ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
            {t("settings.deviceLockAdd")}
          </Button>
        </div>
      )}
      <InlineError>{errorKey ? t(errorKey) : null}</InlineError>
    </StatusCard>
  );
}

/**
 * Reist P2P mit (`removed-devices.ts`), darum auch auf das Änderungs-Ereignis
 * hören. Der Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die
 * Meldung beim Erscheinen stumm. `only`: one note alone, for a test scenario.
 */
export default function RemovedDeviceNotes({ only, ...probe }: { only?: string } & Probe) {
  const [notes, setNotes] = useState(() => getRemovedDeviceNotes());
  useEffect(() => {
    const read = () => setNotes(getRemovedDeviceNotes());
    window.addEventListener(REMOVED_DEVICES_CHANGED_EVENT, read);
    return () => window.removeEventListener(REMOVED_DEVICES_CHANGED_EVENT, read);
  }, []);
  return (
    <LiveRegion tone="polite" className="space-y-6">
      {notes.filter((n) => !only || n.id === only).map((note) => (
        <div key={note.id}><NoteCard note={note} {...probe} /></div>
      ))}
    </LiveRegion>
  );
}
