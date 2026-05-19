/**
 * Foto-Backup-Onboarding-Prompt (Aufgabe 1228b, Card 10.14).
 *
 * Wird einmalig pro Aregoland-Identity gezeigt, wenn alle drei Bedingungen
 * stimmen:
 *  - native Hülle (Android-WebView; iOS folgt) ist aktiv und die Bridge ist
 *    verfügbar (`isPhotoBackupAvailable`),
 *  - die Nutzer-Pref wurde noch nicht gesetzt (`hasBeenPrompted` ist false),
 *  - der Nutzer ist eingeloggt.
 *
 * Wahl → markiert mit `markAsPrompted` und (bei „Ja") setzt den Toggle und
 * triggert die Permission-Anfrage. Modal lässt sich vom Listener-Pfad nicht
 * erneut öffnen — das Pref-Flag entscheidet.
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Camera, Cloud, X } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import type { UserIdentity } from "@/app/auth/identity";
import {
  isPhotoBackupAvailable,
  requestMediaPermissions,
  hasMediaPermissions,
  addPermissionResultListener,
} from "@/app/lib/native/photo-backup-bridge";
import {
  hasBeenPrompted,
  markAsPrompted,
  setPhotoBackupEnabled,
  setPhotoBackupEnabledPref,
} from "@/app/lib/photo-backup-manager";

interface Props {
  identity: UserIdentity | null;
}

export default function PhotoBackupOnboardingPrompt({ identity }: Props) {
  const { t } = useTranslation();
  const [show, setShow] = useState<boolean>(false);

  useEffect(() => {
    if (!identity) { setShow(false); return; }
    if (!isPhotoBackupAvailable()) { setShow(false); return; }
    if (hasBeenPrompted(identity.aregolandId)) { setShow(false); return; }
    // Kleine Verzögerung, damit der Prompt nicht direkt mit dem Login-Toast
    // kollidiert. Beta-Welcome lebt schon im selben Bereich — der Photo-
    // Backup-Prompt wartet, bis der Login sich gesetzt hat.
    const timer = setTimeout(() => setShow(true), 1200);
    return () => clearTimeout(timer);
  }, [identity?.aregolandId]);

  useEffect(() => {
    // Wenn der Nutzer zwischendurch im Settings-Toggle interagiert hat,
    // soll der Onboarding-Prompt nicht mehr aufpoppen.
    const unlisten = addPermissionResultListener(() => {
      if (identity && hasBeenPrompted(identity.aregolandId)) setShow(false);
    });
    return unlisten;
  }, [identity?.aregolandId]);

  const handleDecline = () => {
    if (!identity) return;
    markAsPrompted(identity.aregolandId);
    setShow(false);
  };

  const handleEnable = async () => {
    if (!identity) return;
    markAsPrompted(identity.aregolandId);
    // Falls die Permission schon erteilt ist, setzen wir den Toggle direkt
    // scharf. Andernfalls Pref + Permission-Request — der CloudSettingsTab-
    // Listener-Pfad zieht den eigentlichen Observer-Start nach.
    if (hasMediaPermissions()) {
      await setPhotoBackupEnabled(identity, true);
    } else {
      setPhotoBackupEnabledPref(identity.aregolandId, true);
      requestMediaPermissions();
    }
    setShow(false);
  };

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/55"
          role="dialog"
          aria-modal="true"
          aria-labelledby="photo-backup-prompt-title"
        >
          <div className="bg-gray-800 border border-gray-700 rounded-2xl p-6 max-w-sm w-full shadow-xl">
            <div className="flex items-start gap-3 mb-3">
              <div className="bg-teal-500/15 text-teal-300 p-2.5 rounded-xl">
                <Camera size={24} aria-hidden="true" />
              </div>
              <div className="flex-1">
                <h3 id="photo-backup-prompt-title" className="text-base font-bold text-white mb-1">
                  {t("cloud.photoBackup.promptTitle")}
                </h3>
                <p className="text-xs text-teal-300/90 flex items-center gap-1.5">
                  <Cloud size={12} aria-hidden="true" />
                  {t("dashboard.cloud")}
                </p>
              </div>
              <button
                type="button"
                onClick={handleDecline}
                className="p-1.5 text-gray-400 hover:text-white hover:bg-white/10 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                aria-label={t("common.close", "Schließen")}
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-sm text-gray-300 leading-relaxed mb-4">
              {t("cloud.photoBackup.promptBody")}
            </p>
            <p className="text-xs text-gray-400 mb-5">
              {t("cloud.photoBackup.promptLaterHint")}
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={handleEnable}
                className="w-full py-3 bg-teal-500 hover:bg-teal-400 text-gray-900 font-semibold rounded-xl text-sm transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {t("cloud.photoBackup.promptEnable")}
              </button>
              <button
                type="button"
                onClick={handleDecline}
                className="w-full py-3 bg-gray-700 hover:bg-gray-600 text-gray-200 rounded-xl text-sm transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {t("cloud.photoBackup.promptDecline")}
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
