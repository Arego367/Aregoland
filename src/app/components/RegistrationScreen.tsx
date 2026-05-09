import { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { ArrowRight, Shield, Key, CheckCircle2, Copy, Fingerprint } from "lucide-react";
import { createIdentity, shouldUseAndroidKeystore, UserIdentity } from "@/app/auth/identity";
import { isWebAuthnAvailable } from "@/app/auth/crypto";
import { useTranslation } from 'react-i18next';

interface RegistrationScreenProps {
  onComplete: (identity: UserIdentity) => void;
}

type Step = "intro" | "name" | "generating" | "backup";

export default function RegistrationScreen({ onComplete }: RegistrationScreenProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>("intro");
  const [displayName, setDisplayName] = useState("");
  const [identity, setIdentity] = useState<UserIdentity | null>(null);
  const [error, setError] = useState("");
  // Sub e Phase 2 (1074a): WebAuthn-Hardware-Schlüssel als Opt-in. Default off,
  // weil's eine UX-Hürde ist (Touch ID / Windows Hello bei jeder signierten Aktion).
  // Auf der Android-Hülle (Aufgabe 1074b) ist Hardware automatisch — kein Toggle.
  const androidKeystoreAuto = shouldUseAndroidKeystore();
  const webauthnAvailable = isWebAuthnAvailable() && !androidKeystoreAuto;
  const [useHardwareKey, setUseHardwareKey] = useState(false);

  const handleGenerateIdentity = async () => {
    if (!window.isSecureContext) {
      setError("__insecure__");
      return;
    }
    setStep("generating");
    setError("");
    try {
      const newIdentity = await createIdentity(displayName, { hardware: useHardwareKey });
      setIdentity(newIdentity);
      setStep("backup");
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (msg === 'webauthn_cancelled') {
        setError("Hardware-Schlüssel-Anlage abgebrochen.");
      } else if (msg === 'webauthn_unavailable' || msg === 'android_keystore_unavailable') {
        setError("Hardware-Schlüssel auf diesem Gerät nicht verfügbar.");
      } else if (msg.startsWith('native_hardware_key_')) {
        setError("Anlage des Android-Hardware-Schlüssels fehlgeschlagen — bitte später erneut versuchen.");
      } else {
        setError(t('registration.generateError'));
      }
      setStep("name");
    }
  };

  const handleFinish = () => {
    if (identity) onComplete(identity);
  };

  return (
    <div className="relative w-full h-screen bg-gray-900 text-white overflow-hidden flex flex-col items-center justify-center font-sans">
      <div className="absolute inset-0 bg-gradient-to-b from-gray-950 via-gray-900 to-gray-950" />

      <div className="z-10 w-full max-w-md px-6 flex flex-col items-center">
        <AnimatePresence mode="wait">

          {/* Schritt 1: Intro */}
          {step === "intro" && (
            <motion.div
              key="intro"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="w-full flex flex-col items-center text-center"
            >
              <motion.div
                initial={{ scale: 0.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: "spring", stiffness: 260, damping: 20 }}
                className="bg-blue-600 p-5 rounded-3xl mb-8 shadow-2xl shadow-blue-500/20"
              >
                <Shield size={52} className="text-white" />
              </motion.div>

              <h1 className="text-3xl font-extrabold mb-3 tracking-tight">
                {t('registration.createAccount')}
              </h1>
              <p className="text-gray-400 text-base mb-3 leading-relaxed" dangerouslySetInnerHTML={{ __html: t('registration.identityLocal') }} />
              <p className="text-gray-500 text-sm mb-3 leading-relaxed">
                {t('registration.noPassword')}
              </p>
              <p className="text-gray-400 text-sm mb-10 leading-relaxed">
                {t('registration.verificationHint')}
              </p>

              <div className="w-full space-y-3">
                <button
                  onClick={() => setStep("name")}
                  className="w-full group bg-blue-600 hover:bg-blue-500 text-white font-semibold py-4 px-6 rounded-2xl transition-all flex items-center justify-center gap-3 shadow-lg shadow-blue-600/25 active:scale-98"
                >
                  <span className="text-lg">{t('common.next')}</span>
                  <ArrowRight size={20} className="group-hover:translate-x-1 transition-transform" />
                </button>
              </div>
            </motion.div>
          )}

          {/* Schritt 2: Name eingeben */}
          {step === "name" && (
            <motion.div
              key="name"
              initial={{ opacity: 0, x: 30 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -30 }}
              className="w-full flex flex-col"
            >
              <div className="mb-8">
                <div className="flex items-center gap-3 mb-2">
                  <div className="bg-blue-600/20 p-2 rounded-xl">
                    <Key size={22} className="text-blue-400" />
                  </div>
                  <h2 className="text-2xl font-bold">{t('registration.whatIsYourName')}</h2>
                </div>
                <p className="text-gray-400 text-sm ml-1">
                  {t('registration.displayNameHint')}
                </p>
              </div>

              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleGenerateIdentity()}
                placeholder={t('registration.namePlaceholder')}
                maxLength={40}
                autoFocus
                className="w-full bg-gray-800 border border-gray-700 focus:border-blue-500 focus:outline-none rounded-xl px-4 py-3.5 text-lg text-white placeholder-gray-500 transition-colors mb-2"
              />
              <p className="text-xs text-gray-600 mb-4 ml-1">
                {t('registration.nameOptional')}
              </p>

              {androidKeystoreAuto && (
                <div className="w-full mb-6 px-4 py-3 rounded-xl border border-green-500/40 bg-green-500/10 flex items-start gap-3">
                  <Fingerprint size={18} className="shrink-0 mt-0.5 text-green-400" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-white">Hardware-Schlüssel aktiv</p>
                    <p className="text-xs text-gray-300 leading-relaxed mt-0.5">
                      Dein Schlüssel wird im Android-Keystore (StrongBox/TEE) angelegt — der private Teil verlässt das Sicherheitselement nie. Keine Touch-ID-Bestätigung pro Aktion nötig.
                    </p>
                  </div>
                </div>
              )}

              {webauthnAvailable && (
                <button
                  type="button"
                  onClick={() => setUseHardwareKey(v => !v)}
                  className={`w-full mb-6 px-4 py-3 rounded-xl border transition-colors flex items-start gap-3 text-left ${useHardwareKey ? 'border-green-500/50 bg-green-500/10' : 'border-gray-700 bg-gray-800/40 hover:bg-gray-800/70'}`}
                  aria-pressed={useHardwareKey}
                >
                  <Fingerprint size={18} className={`shrink-0 mt-0.5 ${useHardwareKey ? 'text-green-400' : 'text-gray-400'}`} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-white">Mit Hardware-Schlüssel sichern</p>
                    <p className="text-xs text-gray-400 leading-relaxed mt-0.5">
                      WebAuthn (Touch&nbsp;ID / Windows&nbsp;Hello / Sicherheits-Stick). Der private Schlüssel verlässt den Authenticator nie. Erfordert pro signierter Aktion eine Bestätigung am Gerät.
                    </p>
                  </div>
                  <span className={`shrink-0 h-5 w-5 rounded border ${useHardwareKey ? 'bg-green-500 border-green-500' : 'border-gray-600'} flex items-center justify-center`}>
                    {useHardwareKey && <CheckCircle2 size={14} className="text-white" />}
                  </span>
                </button>
              )}

              {error && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-xl px-4 py-3 mb-4 text-sm text-red-300">
                  {error === "__insecure__" ? (
                    <span>
                      Kryptographie nicht verfügbar — Browser sperrt WebCrypto in eingebetteten Seiten ohne HTTPS-Elternframe.{" "}
                      <button
                        onClick={() => window.open(window.location.href, "_blank")}
                        className="underline hover:text-white transition-colors"
                      >
                        In eigenem Tab öffnen →
                      </button>
                    </span>
                  ) : error}
                </div>
              )}

              <button
                onClick={handleGenerateIdentity}
                className="w-full group bg-blue-600 hover:bg-blue-500 text-white font-semibold py-4 px-6 rounded-2xl transition-all flex items-center justify-center gap-3 shadow-lg shadow-blue-600/25 active:scale-98"
              >
                <span>{t('registration.createIdentity')}</span>
                <ArrowRight size={20} className="group-hover:translate-x-1 transition-transform" />
              </button>
            </motion.div>
          )}

          {/* Schritt 3: Generieren */}
          {step === "generating" && (
            <motion.div
              key="generating"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="w-full flex flex-col items-center text-center py-8"
            >
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ repeat: Infinity, duration: 1.2, ease: "linear" }}
                className="w-16 h-16 border-4 border-blue-600/30 border-t-blue-500 rounded-full mb-8"
              />
              <h2 className="text-2xl font-bold mb-3">{t('registration.generatingKey')}</h2>
              <p className="text-gray-400 text-sm leading-relaxed max-w-xs">
                {t('registration.generatingKeyDesc')}
              </p>
            </motion.div>
          )}

          {/* Schritt 4: Konto bereit — Aregoland-ID + Backup-Hinweis */}
          {step === "backup" && identity && (
            <motion.div
              key="backup"
              initial={{ opacity: 0, x: 30 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -30 }}
              className="w-full flex flex-col"
            >
              <div className="mb-5">
                <h2 className="text-2xl font-bold mb-1">{t('registration.accountReadyTitle')}</h2>
                <p className="text-gray-400 text-sm">
                  {t('registration.accountReadyHint')}
                </p>
              </div>

              {/* Aregoland-ID */}
              <div className="bg-gray-800/60 border border-gray-700 rounded-2xl px-4 py-3 mb-4 flex items-center justify-between">
                <div>
                  <p className="text-xs text-gray-500 mb-0.5">{t('registration.yourAregolandId')}</p>
                  <p className="text-base font-mono font-bold text-blue-400 tracking-widest">
                    {identity.aregolandId}
                  </p>
                </div>
                <button
                  onClick={() => navigator.clipboard.writeText(identity.aregolandId)}
                  className="p-2 text-gray-500 hover:text-white hover:bg-gray-700 rounded-lg transition-all"
                >
                  <Copy size={16} />
                </button>
              </div>

              {/* Backup-Hinweis */}
              <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-4 mb-5 text-sm text-blue-100/80 leading-relaxed">
                {t('registration.backupHint')}
              </div>

              <button
                onClick={handleFinish}
                className="w-full group bg-blue-600 hover:bg-blue-500 text-white font-semibold py-4 px-6 rounded-2xl transition-all flex items-center justify-center gap-3 shadow-lg shadow-blue-600/25 active:scale-98"
              >
                <CheckCircle2 size={20} />
                <span>{t('welcome.getStarted')}</span>
              </button>
            </motion.div>
          )}

        </AnimatePresence>
      </div>
    </div>
  );
}
