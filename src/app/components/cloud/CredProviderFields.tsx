/**
 * Aregoland — Geteilte Eingabe-Felder für Zugangsdaten-Anbieter (Aufgabe 488a)
 *
 * custom-s3, generisches WebDAV und SFTP brauchen anbieter-spezifische Felder.
 * Damit der Ordner-Ketten-Editor (`ProviderChainSheet`) und die zentrale
 * „Verbundene Anbieter"-Verwaltung (`CloudProviderSettingsSheet`) exakt
 * dieselben Felder zeigen, liegen sie hier als ein Baustein. Validierung lebt
 * server-seitig (POST/PUT geben bei unvollständigen Configs 400 zurück).
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

// Übersetzung Provider-Identifier → Anzeigename. Deckt alle Speicher-Anbieter
// ab (auch die nicht-Cred-Varianten), damit beide Sheets denselben Namen zeigen.
export function providerDisplayName(provider: string): string {
  switch (provider) {
    case 'aregoland-hetzner':
      return 'Aregoland-Hetzner';
    case 'custom-s3':
      return 'Eigener S3-Server';
    case 'onedrive':
      return 'OneDrive';
    case 'google-drive':
      return 'Google Drive';
    case 'nextcloud':
      return 'NextCloud';
    case 'webdav':
      return 'WebDAV';
    case 'sftp':
      return 'SFTP';
    case 'aregoland-desktop':
      return 'Aregoland-Desktop';
    default:
      return provider;
  }
}

// Ergänzt ein fehlendes Protokoll in einer Endpoint-/WebDAV-URL:
// `nbg1.your-objectstorage.com` → `https://nbg1.your-objectstorage.com`.
// Ein bereits gesetztes Schema (http://, https://, …) bleibt unangetastet,
// damit z.B. lokale http-Server weiter funktionieren.
export function ensureUrlScheme(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

// Normalisiert die URL-Felder einer Cred-Provider-Config vor Test/Speichern:
// custom-s3 → endpoint, webdav → url. Alle anderen Felder bleiben unverändert.
export function normalizeProviderConfig(provider: string, config: Record<string, unknown>): Record<string, unknown> {
  if (provider === 'custom-s3' && typeof config.endpoint === 'string') {
    return { ...config, endpoint: ensureUrlScheme(config.endpoint) };
  }
  if (provider === 'webdav' && typeof config.url === 'string') {
    return { ...config, url: ensureUrlScheme(config.url) };
  }
  return config;
}

export const INPUT_CLASS = 'w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded text-white placeholder-gray-500 focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none';

// ── 488d: Speicherplatz (Kontingent) ───────────────────────────────────────
// Anbieter werben in Dezimal-Einheiten (1 TB = 1000 GB = 10^12 Byte), darum
// rechnen wir hier dezimal — so bleibt „1 TB" auch in der Anzeige „1 TB".
export type CapacityUnit = 'GB' | 'TB';
const CAPACITY_FACTOR: Record<CapacityUnit, number> = { GB: 1_000_000_000, TB: 1_000_000_000_000 };

/** Eingabe (Zahl + Einheit) → Bytes. Leer/ungültig/0 → null. */
export function capacityToBytes(value: string, unit: CapacityUnit): number | null {
  const n = Number(String(value).replace(',', '.').trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * CAPACITY_FACTOR[unit]);
}

/** Bytes → Eingabe-Form (Zahl-String + Einheit) zum Vorbefüllen des Feldes. */
export function bytesToCapacity(bytes: number | null | undefined): { value: string; unit: CapacityUnit } {
  if (!bytes || bytes <= 0) return { value: '', unit: 'TB' };
  if (bytes >= CAPACITY_FACTOR.TB) return { value: String(+(bytes / CAPACITY_FACTOR.TB).toFixed(2)), unit: 'TB' };
  return { value: String(+(bytes / CAPACITY_FACTOR.GB).toFixed(2)), unit: 'GB' };
}

/** Bytes → menschenlesbar (dezimal, passend zu den Eingabe-Einheiten). */
export function formatStorage(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  let n = bytes;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
  const rounded = (i === 0 || n >= 100) ? Math.round(n) : +n.toFixed(1);
  return `${rounded} ${units[i]}`;
}

/** Zahl-Feld + Einheiten-Auswahl für das Anbieter-Kontingent. */
export function CapacityInput({ value, unit, onValue, onUnit }: {
  value: string;
  unit: CapacityUnit;
  onValue: (v: string) => void;
  onUnit: (u: CapacityUnit) => void;
}) {
  const { t } = useTranslation();
  return (
    <Field label={t('cloud.providers.setup.capacity')} help={t('cloud.providers.setup.capacityHelp')}>
      <div className="flex gap-2">
        <input aria-label={t('cloud.providers.setup.capacityPlaceholder')}
          type="number" min={0} step="any" inputMode="decimal"
          value={value} onChange={(e) => onValue(e.target.value)}
          placeholder={t('cloud.providers.setup.capacityPlaceholder')}
          className={`${INPUT_CLASS} flex-1`}
        />
        <select
          value={unit} onChange={(e) => onUnit(e.target.value as CapacityUnit)}
          aria-label={t('cloud.providers.setup.capacityUnit')}
          className="px-3 py-2 bg-gray-800 border border-gray-700 rounded text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
        >
          <option value="GB">GB</option>
          <option value="TB">TB</option>
        </select>
      </div>
    </Field>
  );
}

export function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-gray-300">{label}</span>
      {children}
      {help ? <span className="block text-xs text-gray-500">{help}</span> : null}
    </label>
  );
}

interface CredProviderFieldsProps {
  provider: string;
  local: Record<string, unknown>;
  set: (key: string, value: unknown) => void;
  /** Bezeichnungs-Feld mit anzeigen (zentrale Verwaltung). Im Ketten-Editor
   *  ohnehin Teil der Felder. Default true. */
  showLabel?: boolean;
}

/**
 * Rendert die anbieter-spezifischen Eingabe-Felder für custom-s3 / webdav /
 * sftp. `local` ist die aktuelle Config, `set(key, value)` schreibt ein Feld.
 */
export function CredProviderFields({ provider, local, set, showLabel = true }: CredProviderFieldsProps) {
  const { t } = useTranslation();
  // SFTP: Mode-Toggle (Password vs. Public-Key)
  const sftpMode = (local.privateKey && !local.password) ? 'key' : 'password';

  return (
    <>
      {showLabel ? (
        <Field label={t('cloud.providers.setup.label')} help={t('cloud.providers.setup.labelHelp')}>
          <input aria-label={t('cloud.providers.setup.labelPlaceholder')} type="text" value={String(local.label || '')} onChange={(e) => set('label', e.target.value)}
            placeholder={t('cloud.providers.setup.labelPlaceholder')} className={INPUT_CLASS} />
        </Field>
      ) : null}

      {provider === 'custom-s3' ? (
        <>
          <Field label={t('cloud.providers.setup.s3.endpoint')} help={t('cloud.providers.setup.s3.endpointHelp')}>
            <input aria-label={t('cloud.providers.setup.s3.endpointPlaceholder')} type="url" value={String(local.endpoint || '')} onChange={(e) => set('endpoint', e.target.value)}
              onBlur={(e) => set('endpoint', ensureUrlScheme(e.target.value))}
              placeholder={t('cloud.providers.setup.s3.endpointPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.s3.region')}>
            <input aria-label={t('cloud.providers.setup.s3.regionPlaceholder')} type="text" value={String(local.region || '')} onChange={(e) => set('region', e.target.value)}
              placeholder={t('cloud.providers.setup.s3.regionPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.s3.bucket')}>
            <input aria-label={t('cloud.providers.setup.s3.bucketPlaceholder')} type="text" value={String(local.bucket || '')} onChange={(e) => set('bucket', e.target.value)}
              placeholder={t('cloud.providers.setup.s3.bucketPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.s3.accessKey')}>
            <input aria-label={t('cloud.providers.setup.s3.accessKeyPlaceholder')} type="text" value={String(local.accessKey || '')} onChange={(e) => set('accessKey', e.target.value)}
              placeholder={t('cloud.providers.setup.s3.accessKeyPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.s3.secretKey')}>
            <input aria-label={t('cloud.providers.setup.s3.secretKeyPlaceholder')} type="password" value={String(local.secretKey || '')} onChange={(e) => set('secretKey', e.target.value)}
              placeholder={t('cloud.providers.setup.s3.secretKeyPlaceholder')} className={INPUT_CLASS} />
          </Field>
        </>
      ) : null}

      {provider === 'webdav' ? (
        <>
          <Field label={t('cloud.providers.setup.webdav.url')} help={t('cloud.providers.setup.webdav.urlHelp')}>
            <input aria-label={t('cloud.providers.setup.webdav.urlPlaceholder')} type="url" value={String(local.url || '')} onChange={(e) => set('url', e.target.value)}
              onBlur={(e) => set('url', ensureUrlScheme(e.target.value))}
              placeholder={t('cloud.providers.setup.webdav.urlPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.webdav.username')}>
            <input aria-label={t('cloud.providers.setup.webdav.usernamePlaceholder')} type="text" value={String(local.username || '')} onChange={(e) => set('username', e.target.value)}
              placeholder={t('cloud.providers.setup.webdav.usernamePlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.webdav.password')}>
            <input aria-label={t('cloud.providers.setup.webdav.passwordPlaceholder')} type="password" value={String(local.password || '')} onChange={(e) => set('password', e.target.value)}
              placeholder={t('cloud.providers.setup.webdav.passwordPlaceholder')} className={INPUT_CLASS} />
          </Field>
        </>
      ) : null}

      {provider === 'sftp' ? (
        <>
          <Field label={t('cloud.providers.setup.sftp.host')}>
            <input aria-label={t('cloud.providers.setup.sftp.hostPlaceholder')} type="text" value={String(local.host || '')} onChange={(e) => set('host', e.target.value)}
              placeholder={t('cloud.providers.setup.sftp.hostPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.sftp.port')}>
            <input aria-label={t('cloud.providers.setup.sftp.portPlaceholder')} type="number" min={1} max={65535} value={String(local.port || '')} onChange={(e) => set('port', e.target.value ? Number(e.target.value) : '')}
              placeholder={t('cloud.providers.setup.sftp.portPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.sftp.username')}>
            <input aria-label={t('cloud.providers.setup.sftp.usernamePlaceholder')} type="text" value={String(local.username || '')} onChange={(e) => set('username', e.target.value)}
              placeholder={t('cloud.providers.setup.sftp.usernamePlaceholder')} className={INPUT_CLASS} />
          </Field>
          <fieldset className="space-y-2">
            <legend className="text-xs text-gray-400">{t('cloud.providers.setup.sftp.authMode')}</legend>
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="radio" name="sftp-auth" checked={sftpMode === 'password'}
                onChange={() => { set('privateKey', ''); set('passphrase', ''); }} />
              {t('cloud.providers.setup.sftp.authModePassword')}
            </label>
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="radio" name="sftp-auth" checked={sftpMode === 'key'}
                onChange={() => { set('password', ''); }} />
              {t('cloud.providers.setup.sftp.authModeKey')}
            </label>
          </fieldset>
          {sftpMode === 'password' ? (
            <Field label={t('cloud.providers.setup.sftp.password')}>
              <input aria-label={t('cloud.providers.setup.sftp.passwordPlaceholder')} type="password" value={String(local.password || '')} onChange={(e) => set('password', e.target.value)}
                placeholder={t('cloud.providers.setup.sftp.passwordPlaceholder')} className={INPUT_CLASS} />
            </Field>
          ) : (
            <>
              <Field label={t('cloud.providers.setup.sftp.privateKey')} help={t('cloud.providers.setup.sftp.privateKeyHelp')}>
                <textarea aria-label={t('cloud.providers.setup.sftp.privateKeyPlaceholder')} value={String(local.privateKey || '')} onChange={(e) => set('privateKey', e.target.value)}
                  placeholder={t('cloud.providers.setup.sftp.privateKeyPlaceholder')}
                  rows={5} className={`${INPUT_CLASS} font-mono text-xs`} />
              </Field>
              <Field label={t('cloud.providers.setup.sftp.passphrase')}>
                <input aria-label={t('cloud.providers.setup.sftp.passphrasePlaceholder')} type="password" value={String(local.passphrase || '')} onChange={(e) => set('passphrase', e.target.value)}
                  placeholder={t('cloud.providers.setup.sftp.passphrasePlaceholder')} className={INPUT_CLASS} />
              </Field>
            </>
          )}
          <Field label={t('cloud.providers.setup.sftp.basePath')} help={t('cloud.providers.setup.sftp.basePathHelp')}>
            <input aria-label={t('cloud.providers.setup.sftp.basePathPlaceholder')} type="text" value={String(local.basePath || '')} onChange={(e) => set('basePath', e.target.value)}
              placeholder={t('cloud.providers.setup.sftp.basePathPlaceholder')} className={INPUT_CLASS} />
          </Field>
        </>
      ) : null}
    </>
  );
}
