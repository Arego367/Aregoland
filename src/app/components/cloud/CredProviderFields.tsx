/**
 * Aregoland — Geteilte Eingabe-Felder für Zugangsdaten-Anbieter (Aufgabe 488a)
 *
 * custom-s3 und generisches WebDAV brauchen anbieter-spezifische Felder.
 * Damit der Ordner-Ketten-Editor (`ProviderChainSheet`) und die zentrale
 * „Verbundene Anbieter"-Verwaltung (`CloudProviderSettingsSheet`) exakt
 * dieselben Felder zeigen, liegen sie hier als ein Baustein. Validierung lebt
 * server-seitig (POST/PUT geben bei unvollständigen Configs 400 zurück).
 */
import { useId } from 'react';
import { useTranslation } from "@/i18n/react";
import SelectField from '@/app/components/SelectField';
import TextField from '@/app/components/TextField';
import NumberField from '@/app/components/NumberField';
import NoticeBox from '@/app/components/NoticeBox';
import InlineError from '@/app/components/InlineError';
import LiveRegion from '@/app/components/LiveRegion';
import Badge from '@/app/components/Badge';
import type { TFunction } from '@/i18n/lookup';
import { inspectS3Endpoint, s3EndpointProblem } from '@/app/lib/s3-endpoint';
import { WEBDAV_NATIVE_REQUIRED, needsInstalledApp } from '@/app/lib/cloud-storage-adapter';
import { isNativeHttpAvailable } from '@/app/lib/native/http';
import {
  ensureUrlScheme, normalizeNextcloudUrl, providerUrlProblem,
  URL_BAD_SCHEME, URL_INSECURE_HTTP, type ProviderUrlProblem,
} from '@/app/lib/cloud-provider-url';

// 2949h: the URL rules live in `cloud-provider-url.ts` (the create functions and
// the native HTTP door use the same ones); re-exported for the existing callers.
export { ensureUrlScheme, normalizeNextcloudUrl, providerUrlProblem };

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
    case 'aregoland-desktop':
      // Der Schlüssel bleibt `aregoland-desktop` (interne Kennung, gespeicherte
      // Daten hängen daran). Angezeigt wird, WAS der Speicher ist — der eigene
      // PC, wie beim Nachbar-Eintrag „Eigener S3-Server". Die App heißt überall
      // „Aregoland" ohne Zusatz (Deckblatt 1003), und „Desktop" sagt ohnehin
      // nicht, ob Windows, Linux oder macOS.
      return 'Eigener PC';
    default:
      return provider;
  }
}

// 3227b (Leitbild 27): a provider whose storage we know to be outside the EU
// says so openly wherever it is picked or listed. Only fixed providers belong
// here — where an own S3/WebDAV/NextCloud server stands, the person chose
// themselves, and we cannot know it.
const OUTSIDE_EU_PROVIDERS: ReadonlySet<string> = new Set(['google-drive']);

export function providerOutsideEu(provider: string): boolean {
  return OUTSIDE_EU_PROVIDERS.has(provider);
}

/** „Außerhalb der EU" next to a provider name (0.1.39); nothing for the rest. */
export function OutsideEuBadge({ provider, className }: { provider: string; className?: string }) {
  const { t } = useTranslation();
  if (!providerOutsideEu(provider)) return null;
  return <Badge tone="warning" className={className}>{t('cloud.providers.outsideEu')}</Badge>;
}

/** The one sentence behind the badge (0.1.12) — where a provider is chosen. */
export function OutsideEuNotice({ className }: { className?: string }) {
  const { t } = useTranslation();
  return <NoticeBox tone="warning" className={className}>{t('cloud.providers.outsideEuNote')}</NoticeBox>;
}

// Normalisiert die URL-Felder einer Cred-Provider-Config vor Test/Speichern:
// custom-s3 → endpoint, webdav → url. Alle anderen Felder bleiben unverändert.
// 5798: pasted names and keys often carry a space or line break at the end;
// they never belong to the value (a password may, so it stays untouched).
const TRIMMED_FIELDS: Record<string, readonly string[]> = {
  'custom-s3': ['endpoint', 'region', 'bucket', 'accessKey', 'secretKey'],
  webdav: ['url', 'username'],
  nextcloud: ['url', 'username'],
};

export function normalizeProviderConfig(provider: string, raw: Record<string, unknown>): Record<string, unknown> {
  let config = raw;
  for (const field of TRIMMED_FIELDS[provider] ?? []) {
    const v = config[field];
    if (typeof v === 'string' && v.trim() !== v) config = { ...config, [field]: v.trim() };
  }
  if (provider === 'custom-s3' && typeof config.endpoint === 'string') {
    // `endpointPrefixSeen`: the form showed the path prefix (S3EndpointNotice),
    // so from now on it is used in the request path (s3-endpoint.ts).
    return { ...config, endpoint: ensureUrlScheme(config.endpoint), endpointPrefixSeen: true };
  }
  if (provider === 'webdav' && typeof config.url === 'string') {
    return { ...config, url: ensureUrlScheme(config.url) };
  }
  if (provider === 'nextcloud' && typeof config.url === 'string') {
    return { ...config, url: normalizeNextcloudUrl(config.url) };
  }
  return config;
}

/** The sentence for a refused provider URL (2949h). */
export function providerUrlProblemText(t: TFunction, problem: ProviderUrlProblem): string {
  return problem === URL_INSECURE_HTTP
    ? t('cloud.providers.setup.urlInsecureHttp')
    : t('cloud.providers.setup.urlBadScheme');
}

/** i18n key of the refusal for a config that must not be saved/tested, or null. */
export function providerConfigProblem(provider: string, config: Record<string, unknown>): string | null {
  if (provider !== 'custom-s3') return null;
  return s3EndpointProblem(ensureUrlScheme(String(config.endpoint ?? '')), String(config.bucket ?? ''));
}

/** Shows what the endpoint's path becomes: refused http, detected prefix, or bucket-in-path. */
function S3EndpointNotice({ endpoint, bucket }: { endpoint: string; bucket: string }) {
  const { t } = useTranslation();
  if (!endpoint.trim()) return null;
  const url = ensureUrlScheme(endpoint);
  const problem = s3EndpointProblem(url, bucket);
  if (problem) return <InlineError>{t(problem)}</InlineError>;
  const info = inspectS3Endpoint(url, bucket);
  if (!info.valid) return null;
  // 2996o: a web page on https may not reach an http:// address (mixed content,
  // CSP connect-src) — only the installed app can. Saving still works: the
  // account travels to the person's app devices.
  const httpNotice = info.plainHttpAllowed && !isNativeHttpAvailable()
    ? <NoticeBox tone="warning">{t('cloud.providers.setup.s3.httpNeedsApp')}</NoticeBox>
    : null;
  if (!info.detectedPrefix) return httpNotice;
  const prefixNotice = info.prefixIsBucket
    ? <NoticeBox tone="warning">{t('cloud.providers.setup.s3.prefixIsBucket', { bucket })}</NoticeBox>
    : <NoticeBox tone="info">{t('cloud.providers.setup.s3.prefixDetected', { prefix: info.detectedPrefix })}</NoticeBox>;
  return <>{httpNotice}{prefixNotice}</>;
}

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

/**
 * Zahl-Feld + Einheiten-Auswahl für das Anbieter-Kontingent.
 *
 * Die Zahl ist das kanonische Zahlen-Feld (0.1.31) — die Abgrenzung des
 * Eingabefelds (0.1.37) schickt eine getippte Zahl genau dorthin. Beschriftung
 * und Hilfszeile stehen hier über der Zeile statt am einzelnen Feld: es sind
 * ZWEI Bedienelemente (Zahl + Einheit), und ein `<label>` beschriftet immer nur
 * eins. Darum eine Gruppe mit `aria-labelledby`, plus je einen eigenen Namen
 * am Feld und an der Auswahl. Die sichtbare Beschriftung hängt per `htmlFor`
 * an der Zahl (Klick fokussiert sie), und deren Name ist derselbe Text — der
 * Platzhalter allein ist kein Name.
 */
export function CapacityInput({ value, unit, onValue, onUnit, label, placeholder, help, error }: {
  value: string;
  unit: CapacityUnit;
  onValue: (v: string) => void;
  onUnit: (u: CapacityUnit) => void;
  /** 4225w: own texts for another use (the Nest's Speicher-Limit); default = the provider quota. */
  label?: string;
  placeholder?: string;
  help?: string;
  /** 4225w: a check result shown under the row (warning tone), announced. */
  error?: string | null;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  const inputId = useId();
  const helpId = useId();
  const errorId = useId();
  const num = Number(String(value).replace(',', '.').trim());
  const shownLabel = label ?? t('cloud.providers.setup.capacity');
  return (
    <div className="space-y-1">
      <label id={labelId} htmlFor={inputId} className="block text-xs text-fg-muted">
        {shownLabel}
      </label>
      <div role="group" aria-labelledby={labelId} aria-describedby={error ? `${errorId} ${helpId}` : helpId} className="flex gap-2">
        <NumberField
          value={value.trim() === '' || !Number.isFinite(num) ? null : num}
          onChange={(v) => onValue(v === null ? '' : String(v))}
          id={inputId}
          ariaLabel={shownLabel}
          placeholder={placeholder ?? t('cloud.providers.setup.capacityPlaceholder')}
          min={0}
          decimal
          className="flex-1"
        />
        <SelectField<CapacityUnit>
          value={unit}
          onChange={onUnit}
          options={[
            { value: 'GB', label: 'GB' },
            { value: 'TB', label: 'TB' },
          ]}
          ariaLabel={t('cloud.providers.setup.capacityUnit')}
          className="w-auto"
        />
      </div>
      <span id={helpId} className="block text-xs text-fg-muted">
        {help ?? t('cloud.providers.setup.capacityHelp')}
      </span>
      {/* Always in the tree, so the screen reader reads a new check result out (0.1.13). */}
      <span id={errorId} role="status" className="block text-xs text-warning">{error || ''}</span>
    </div>
  );
}

/**
 * Browser-only caveat for providers that need the installed app (WebDAV,
 * NextCloud). It stands above the form, before anyone fills it in — the
 * connection test would otherwise be the first place to learn it (P14).
 * Renders nothing where the provider works.
 */
export function InstalledAppNotice({ provider }: { provider: string }) {
  const { t } = useTranslation();
  if (!needsInstalledApp(provider)) return null;
  return <NoticeBox tone="warning">{t('cloud.providers.setup.needsInstalledApp')}</NoticeBox>;
}

/** The incomplete-config codes of the core storage part (`storage.rs`). */
export const S3_CONFIG_INCOMPLETE = 'storage_adapter_s3_config_incomplete';
export const WEBDAV_CONFIG_INCOMPLETE = 'storage_adapter_webdav_config_incomplete';

/**
 * 5798: the fields the core refuses to run without, per provider, with the
 * i18n key of their label — the same rule as `read_s3_config` / `webdav` in
 * core/src/cards/cloud/storage.rs (empty region defaults there, password may
 * be empty). Whitespace alone counts as empty: the core would take it and the
 * server answer with a puzzle instead.
 */
const REQUIRED_FIELDS: Record<string, ReadonlyArray<readonly [string, string]>> = {
  'custom-s3': [
    ['endpoint', 'cloud.providers.setup.s3.endpoint'],
    ['bucket', 'cloud.providers.setup.s3.bucket'],
    ['accessKey', 'cloud.providers.setup.s3.accessKey'],
    ['secretKey', 'cloud.providers.setup.s3.secretKey'],
  ],
  webdav: [
    ['url', 'cloud.providers.setup.webdav.url'],
    ['username', 'cloud.providers.setup.webdav.username'],
  ],
};

/** The label keys of the required fields still empty, in form order. */
export function providerConfigMissing(provider: string, config: Record<string, unknown>): string[] {
  return (REQUIRED_FIELDS[provider] ?? [])
    .filter(([field]) => String(config[field] ?? '').trim() === '')
    .map(([, label]) => label);
}

/** The code the test answers for a config that misses a required field, or null. */
export function providerIncompleteCode(provider: string, config: Record<string, unknown>): string | null {
  if (providerConfigMissing(provider, config).length === 0) return null;
  return provider === 'webdav' ? WEBDAV_CONFIG_INCOMPLETE : S3_CONFIG_INCOMPLETE;
}

// An internal code in a detail: snake_case words like `s3_put_403` or
// `storage_adapter_x`. 2996k / P9: never shown to a person.
const INTERNAL_CODE = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/;

/** Does this detail carry an internal code (and so must never be shown as is)? */
export function detailHasInternalCode(detail: string): boolean {
  return INTERNAL_CODE.test(detail);
}

/**
 * The sentence for a failed connection test. A known internal code becomes a
 * reason with a way out; a detail that is already a sentence keeps its place
 * next to the generic line; any other code falls back to the generic line —
 * never the code itself (5798). `config` names the missing fields for an
 * incomplete config.
 */
export function providerTestFailedText(t: TFunction, detail?: string, provider?: string, config?: Record<string, unknown>): string {
  if (detail === WEBDAV_NATIVE_REQUIRED) return t('cloud.providers.setup.testFailedNeedsApp');
  // The native HTTP door refuses cleartext Basic auth; the adapter wraps it.
  if (detail?.includes(URL_INSECURE_HTTP)) return providerUrlProblemText(t, URL_INSECURE_HTTP);
  if (detail?.includes(URL_BAD_SCHEME)) return providerUrlProblemText(t, URL_BAD_SCHEME);
  // 2996k: no answer at all — a sentence instead of the code and the browser's English.
  if (detail?.includes('storage_adapter_network')) {
    return t(isNativeHttpAvailable() ? 'cloud.providers.setup.testUnreachable' : 'cloud.providers.setup.testUnreachableBrowser');
  }
  // 5798: a required field is empty — say which, where the form is known.
  if (detail?.includes(S3_CONFIG_INCOMPLETE) || detail?.includes(WEBDAV_CONFIG_INCOMPLETE)) {
    const missing = provider && config ? providerConfigMissing(provider, config) : [];
    return missing.length > 0
      ? t('cloud.providers.setup.testIncompleteFields', { fields: missing.map((k) => t(k)).join(', ') })
      : t('cloud.providers.setup.testIncomplete');
  }
  // The server answered with a refusal: `s3_put_403: …`, `webdav_put_401`.
  const status = /^(?:s3|webdav)_[a-z_]+_(\d{3})\b/.exec(detail ?? '')?.[1];
  if (status === '401' || status === '403') return t('cloud.providers.setup.testDenied');
  if (status === '404') return t('cloud.providers.setup.testNotFound');
  if (status) return t('cloud.providers.setup.testServerRefused', { status });
  if (!detail || detailHasInternalCode(detail)) {
    if (detail) console.warn('[Cloud-5798] connection test failed:', detail);
    return t('cloud.providers.setup.testFailed');
  }
  return t('cloud.providers.setup.testFailedWithDetail', { detail });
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
 * Rendert die anbieter-spezifischen Eingabe-Felder für custom-s3 / webdav.
 * `local` ist die aktuelle Config, `set(key, value)` schreibt ein Feld.
 */
export function CredProviderFields({ provider, local, set, showLabel = true }: CredProviderFieldsProps) {
  const { t } = useTranslation();
  const urlError = (prov: string, value: unknown): string | undefined => {
    const problem = providerUrlProblem(prov, value);
    return problem ? providerUrlProblemText(t, problem) : undefined;
  };

  return (
    <>
      <InstalledAppNotice provider={provider} />

      {showLabel ? (
        <TextField
          label={t('cloud.providers.setup.label')}
          hint={t('cloud.providers.setup.labelHelp')}
          value={String(local.label || '')}
          onChange={(v) => set('label', v)}
          placeholder={t('cloud.providers.setup.labelPlaceholder')}
        />
      ) : null}

      {provider === 'custom-s3' ? (
        <>
          <TextField
            label={t('cloud.providers.setup.s3.endpoint')}
            hint={t('cloud.providers.setup.s3.endpointHelp')}
            value={String(local.endpoint || '')}
            onChange={(v) => set('endpoint', v)}
            onBlur={(e) => set('endpoint', ensureUrlScheme(e.target.value))}
            error={urlError('custom-s3', local.endpoint)}
            placeholder={t('cloud.providers.setup.s3.endpointPlaceholder')}
            inputMode="url"
            autoComplete="url"
            spellCheck={false}
          />
          <LiveRegion tone="polite">
            <S3EndpointNotice endpoint={String(local.endpoint || '')} bucket={String(local.bucket || '')} />
          </LiveRegion>
          <TextField
            label={t('cloud.providers.setup.s3.region')}
            value={String(local.region || '')}
            onChange={(v) => set('region', v)}
            placeholder={t('cloud.providers.setup.s3.regionPlaceholder')}
            spellCheck={false}
          />
          <TextField
            label={t('cloud.providers.setup.s3.bucket')}
            value={String(local.bucket || '')}
            onChange={(v) => set('bucket', v)}
            placeholder={t('cloud.providers.setup.s3.bucketPlaceholder')}
            spellCheck={false}
          />
          {/* Zugangsdaten: Schlüssel-Paar in der Passwort-Form (0.1.37) — der
              Augen-Schalter gehört dem Baustein, kein eigener Nachbau. */}
          <TextField
            form="password"
            label={t('cloud.providers.setup.s3.accessKey')}
            value={String(local.accessKey || '')}
            onChange={(v) => set('accessKey', v)}
            placeholder={t('cloud.providers.setup.s3.accessKeyPlaceholder')}
            autoComplete="off"
          />
          <TextField
            form="password"
            label={t('cloud.providers.setup.s3.secretKey')}
            value={String(local.secretKey || '')}
            onChange={(v) => set('secretKey', v)}
            placeholder={t('cloud.providers.setup.s3.secretKeyPlaceholder')}
            autoComplete="off"
          />
        </>
      ) : null}

      {provider === 'webdav' ? (
        <>
          <TextField
            label={t('cloud.providers.setup.webdav.url')}
            hint={t('cloud.providers.setup.webdav.urlHelp')}
            value={String(local.url || '')}
            onChange={(v) => set('url', v)}
            onBlur={(e) => set('url', ensureUrlScheme(e.target.value))}
            error={urlError('webdav', local.url)}
            placeholder={t('cloud.providers.setup.webdav.urlPlaceholder')}
            inputMode="url"
            autoComplete="url"
            spellCheck={false}
          />
          <TextField
            label={t('cloud.providers.setup.webdav.username')}
            value={String(local.username || '')}
            onChange={(v) => set('username', v)}
            placeholder={t('cloud.providers.setup.webdav.usernamePlaceholder')}
            autoComplete="username"
            spellCheck={false}
          />
          <TextField
            form="password"
            label={t('cloud.providers.setup.webdav.password')}
            value={String(local.password || '')}
            onChange={(v) => set('password', v)}
            placeholder={t('cloud.providers.setup.webdav.passwordPlaceholder')}
            autoComplete="current-password"
          />
        </>
      ) : null}
    </>
  );
}
