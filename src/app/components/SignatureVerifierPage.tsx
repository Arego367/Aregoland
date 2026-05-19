/**
 * Aregoland — Öffentliche Signatur-Verifier-Seite (Aufgabe 1248b, Card 10.8).
 *
 * Eigenständige Seite unter aregoland.eu/signatur-pruefen. Kein Login, kein
 * Aregoland-API-Zugriff, kein Service-Worker — alles client-seitig. Nutzer
 * lädt Original-Datei + .sig-Datei hoch, die Seite:
 *
 *  1) parst die .sig-Datei (Format-Marker `aregoland-detached-sig/v1`),
 *  2) bildet SHA-256 des Originals und vergleicht mit `file_hash`,
 *  3) verifiziert die ECDSA-P-256-Signatur mit dem in der .sig-Datei
 *     eingebetteten `signer_public_key_jwk` gegen den kanonischen
 *     Sign-String aus 1229a:
 *        file-sign|<owner_type>|<owner_id>|<file_id>|<signer>|<file_hash>|<signature_format>|<timestamp>
 *     (`timestamp` = `Date.parse(signed_at)`),
 *  4) zeigt das gleiche Ergebnis-Format wie der In-App-Dialog aus 1248a:
 *     Signierer (Aregoland-ID), Zeitpunkt, Hash-Status (`aregoland_stub`
 *     bzw. `qes`), Format (`PAdES` / `Detached`) — plus offline-Marker
 *     „Inhalt stimmt überein" und „Signatur gültig".
 */
import { useCallback, useState } from 'react';

// Lokale Mini-Locale (deutsch). Verifier-Seite ist nur deutsch — andere
// Sprachen kommen in der nächsten Lokalisierungs-Welle (CEO-getriggert).
const T = {
  pageTitle: 'Signatur prüfen',
  pageIntro:
    'Lade die Original-Datei und die zugehörige .sig-Datei hoch. Die Prüfung läuft komplett in deinem Browser — kein Upload zu Aregoland, kein Konto nötig.',
  originalLabel: 'Original-Datei',
  originalHint: 'Die Datei, die signiert wurde.',
  sigLabel: 'Signatur-Datei (.sig)',
  sigHint: 'JSON-Datei aus dem Aregoland-Signatur-Dialog („Detached").',
  verifyButton: 'Signatur prüfen',
  verifyBusy: 'Prüfe …',
  reset: 'Neu',
  back: 'Zurück zu aregoland.eu',
  resultTitle: 'Ergebnis',
  ok: 'Signatur gültig',
  hashMatch: 'Inhalt stimmt überein',
  signedAt: 'Signiert am',
  format: 'Format',
  formatPades: 'PAdES (in PDF eingebettet)',
  formatDetached: 'Detached (.sig-Datei neben dem Original)',
  statusStub:
    'Vorläufige Aregoland-Signatur — nicht rechtsgültig wie handschriftlich',
  statusQes:
    'Qualifizierte Signatur per EUDI-Wallet — rechtsgültig nach eIDAS',
  aregolandIdLabel: 'Aregoland-ID',
  errorMissingFiles: 'Bitte beide Dateien auswählen.',
  errorSigParse: 'Signatur-Datei ist kein gültiges JSON.',
  errorSigFormat:
    'Signatur-Datei hat nicht das erwartete Format (aregoland-detached-sig/v1).',
  errorSigFieldsMissing: 'Signatur-Datei ist unvollständig — Felder fehlen.',
  errorSigKeyMissing:
    'Signatur-Datei enthält keinen Public Key. Möglicherweise zu altes Format — bitte neu herunterladen.',
  errorHashMismatch:
    'Die Original-Datei passt nicht zur Signatur — entweder wurde der Inhalt verändert oder es ist die falsche Datei.',
  errorSignatureInvalid:
    'Die Signatur ist nicht gültig. Der Inhalt stimmt, aber die Signatur passt nicht zum Public Key.',
  errorWebAuthn:
    'Diese Signatur stammt aus einer WebAuthn-Identität — die öffentliche Verifier-Seite unterstützt derzeit nur Standard-Signaturen. Bitte in der Aregoland-App prüfen.',
  errorVerifyFailed:
    'Die Signatur konnte nicht überprüft werden. Bitte Dateien prüfen oder erneut versuchen.',
  errorCrypto:
    'Web Crypto API steht nicht zur Verfügung. Diese Seite braucht einen modernen Browser.',
};

type SigBlob = {
  format: string;
  signature_id: string;
  file_id: string;
  owner_type: 'user' | 'space';
  owner_id: string;
  signer_aregoland_id: string;
  signer_public_key_jwk: JsonWebKey | null;
  signature_format: 'pades' | 'detached';
  file_hash: string;
  signature_blob: string;
  eudi_hash: string;
  eudi_hash_status: 'aregoland_stub' | 'qes';
  signed_at: string;
};

type VerifyResult = {
  ok: true;
  blob: SigBlob;
};

async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  return await file.arrayBuffer();
}

async function readFileAsText(file: File): Promise<string> {
  return await file.text();
}

async function sha256Base64(bytes: ArrayBuffer): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  const bin = String.fromCharCode(...new Uint8Array(buf));
  return btoa(bin);
}

function parseSigBlob(text: string): SigBlob {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(T.errorSigParse);
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    (parsed as { format?: unknown }).format !== 'aregoland-detached-sig/v1'
  ) {
    throw new Error(T.errorSigFormat);
  }
  const b = parsed as Partial<SigBlob>;
  const requiredStringFields: (keyof SigBlob)[] = [
    'signature_id',
    'file_id',
    'owner_type',
    'owner_id',
    'signer_aregoland_id',
    'signature_format',
    'file_hash',
    'signature_blob',
    'signed_at',
  ];
  for (const k of requiredStringFields) {
    if (typeof b[k] !== 'string' || !b[k]) throw new Error(T.errorSigFieldsMissing);
  }
  if (!b.signer_public_key_jwk || typeof b.signer_public_key_jwk !== 'object') {
    throw new Error(T.errorSigKeyMissing);
  }
  return parsed as SigBlob;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function verifySignature(blob: SigBlob): Promise<boolean> {
  if (blob.signature_blob.startsWith('WA1:')) {
    throw new Error(T.errorWebAuthn);
  }
  const timestamp = Date.parse(blob.signed_at);
  if (!Number.isFinite(timestamp)) throw new Error(T.errorVerifyFailed);
  const canonical = `file-sign|${blob.owner_type}|${blob.owner_id}|${blob.file_id}|${blob.signer_aregoland_id}|${blob.file_hash}|${blob.signature_format}|${timestamp}`;
  const key = await crypto.subtle.importKey(
    'jwk',
    blob.signer_public_key_jwk as JsonWebKey,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  const sig = base64ToBytes(blob.signature_blob);
  const data = new TextEncoder().encode(canonical);
  return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, data);
}

function formatDateDe(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export default function SignatureVerifierPage() {
  const [originalFile, setOriginalFile] = useState<File | null>(null);
  const [sigFile, setSigFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerifyResult | null>(null);

  const reset = useCallback(() => {
    setOriginalFile(null);
    setSigFile(null);
    setError(null);
    setResult(null);
  }, []);

  const verify = useCallback(async () => {
    setError(null);
    setResult(null);
    if (!crypto?.subtle) {
      setError(T.errorCrypto);
      return;
    }
    if (!originalFile || !sigFile) {
      setError(T.errorMissingFiles);
      return;
    }
    setBusy(true);
    try {
      const [sigText, origBytes] = await Promise.all([
        readFileAsText(sigFile),
        readFileAsArrayBuffer(originalFile),
      ]);
      const blob = parseSigBlob(sigText);
      const fileHash = await sha256Base64(origBytes);
      if (fileHash !== blob.file_hash) {
        throw new Error(T.errorHashMismatch);
      }
      const ok = await verifySignature(blob);
      if (!ok) {
        throw new Error(T.errorSignatureInvalid);
      }
      setResult({ ok: true, blob });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : T.errorVerifyFailed);
    } finally {
      setBusy(false);
    }
  }, [originalFile, sigFile]);

  return (
    <div className="min-h-screen bg-gray-900 text-gray-100">
      <header className="px-4 py-4 border-b border-gray-800">
        <div className="max-w-2xl mx-auto flex items-center justify-between">
          <a
            href="/"
            className="text-sm text-blue-400 hover:text-blue-300 focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded px-2 py-1 min-h-[44px] inline-flex items-center"
            aria-label={T.back}
          >
            ← {T.back}
          </a>
        </div>
      </header>
      <main className="max-w-2xl mx-auto px-4 py-6">
        <h1 className="text-2xl font-bold mb-2">{T.pageTitle}</h1>
        <p className="text-gray-400 text-sm mb-6">{T.pageIntro}</p>

        <div className="space-y-5">
          <FilePicker
            label={T.originalLabel}
            hint={T.originalHint}
            file={originalFile}
            onPick={setOriginalFile}
            inputId="verifier-original"
          />
          <FilePicker
            label={T.sigLabel}
            hint={T.sigHint}
            file={sigFile}
            onPick={setSigFile}
            accept="application/json,.sig,.json"
            inputId="verifier-sig"
          />

          <div className="flex gap-3 flex-wrap">
            <button
              type="button"
              onClick={verify}
              disabled={busy || !originalFile || !sigFile}
              className="bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:cursor-not-allowed text-white px-5 py-3 rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-400 focus:outline-none min-h-[44px]"
              aria-busy={busy}
            >
              {busy ? T.verifyBusy : T.verifyButton}
            </button>
            {(originalFile || sigFile || result || error) && (
              <button
                type="button"
                onClick={reset}
                disabled={busy}
                className="bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-gray-200 px-5 py-3 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-400 focus:outline-none min-h-[44px]"
              >
                {T.reset}
              </button>
            )}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-6 border border-red-700 bg-red-900/30 text-red-200 rounded-lg p-4 text-sm"
          >
            {error}
          </div>
        )}

        {result && (
          <section
            aria-live="polite"
            className="mt-6 border border-teal-700 bg-teal-900/20 rounded-lg p-5"
          >
            <h2 className="text-lg font-bold text-teal-300 mb-3 flex items-center gap-2">
              <CheckIcon /> {T.ok}
            </h2>
            <p className="text-sm text-teal-200 mb-4">{T.hashMatch}</p>
            <dl className="space-y-2 text-sm">
              <Row label={T.aregolandIdLabel} value={result.blob.signer_aregoland_id} mono />
              <Row label={T.signedAt} value={formatDateDe(result.blob.signed_at)} />
              <Row
                label={T.format}
                value={
                  result.blob.signature_format === 'pades'
                    ? T.formatPades
                    : T.formatDetached
                }
              />
              <div className="pt-2">
                <span
                  className={`text-xs font-medium ${
                    result.blob.eudi_hash_status === 'qes'
                      ? 'text-teal-300'
                      : 'text-amber-300'
                  }`}
                >
                  {result.blob.eudi_hash_status === 'qes'
                    ? T.statusQes
                    : T.statusStub}
                </span>
              </div>
            </dl>
          </section>
        )}
      </main>
    </div>
  );
}

function FilePicker({
  label,
  hint,
  file,
  onPick,
  accept,
  inputId,
}: {
  label: string;
  hint: string;
  file: File | null;
  onPick: (f: File | null) => void;
  accept?: string;
  inputId: string;
}) {
  return (
    <div>
      <label htmlFor={inputId} className="block text-sm font-medium mb-1">
        {label}
      </label>
      <div className="text-xs text-gray-500 mb-2">{hint}</div>
      <input
        id={inputId}
        type="file"
        accept={accept}
        onChange={(e) => onPick(e.target.files?.[0] ?? null)}
        className="block w-full text-sm text-gray-300 file:mr-3 file:py-2 file:px-4 file:rounded file:border-0 file:text-sm file:bg-gray-700 file:text-gray-100 hover:file:bg-gray-600 focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
      />
      {file && (
        <div className="mt-1 text-xs text-gray-400 break-all">
          {file.name} · {(file.size / 1024).toFixed(1)} KB
        </div>
      )}
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-col sm:flex-row sm:gap-3">
      <dt className="text-gray-400 sm:w-40 shrink-0">{label}</dt>
      <dd className={`text-gray-100 break-all ${mono ? 'font-mono text-xs' : ''}`}>
        {value}
      </dd>
    </div>
  );
}

function CheckIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 12l2 2 4-4" />
      <path d="M12 21a9 9 0 100-18 9 9 0 000 18z" />
    </svg>
  );
}
