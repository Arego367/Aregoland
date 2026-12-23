/**
 * Aregoland — Provider-Chain-Sheet (Aufgabe 1224b, Card 10.2)
 *
 * Pro Top-Ebene-Ordner eine geordnete Provider-Liste — Beim Schreiben einer
 * Datei läuft Aregoland die Liste durch (erst Provider 1, bei Voll-Fehler →
 * Provider 2, …). Pattern wie Disk-Pooling.
 *
 * Dieses Sheet ist die UI-Schicht für Hinzufügen / Entfernen / Umsortieren
 * (Drag und Tastatur-Pfeile). Auswahl-Optionen kommen sukzessive frei:
 *
 *   - Sub b (jetzt): Aregoland-Hetzner. Drei verschiedene UI-Pfade —
 *     Sortieren, Entfernen, Aregoland-Hetzner doppelt eintragen (redundant,
 *     aber das ist die Chain-Foundation).
 *   - Sub c: OneDrive, Google Drive, NextCloud (OAuth-/WebDAV-Adapter).
 *   - Sub d (jetzt): custom-s3, generisches WebDAV — inkl. Provider-
 *     spezifischer Config-Editor und Verbindungs-Test-Knopf.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from "@/i18n/react";
import {
  CenteredDialog,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from '@/app/components/ui/AppDialog';
import { GripVertical, Plus, Settings2, Trash2, X } from 'lucide-react';
import Button from '@/app/components/Button';
import LiveRegion from '@/app/components/LiveRegion';
import AddEntryButton from '@/app/components/AddEntryButton';
import RadioCardGroup from '@/app/components/RadioCardGroup';
import AppMenu, { AppMenuDotsButton } from '@/app/components/AppMenu';
import { SortableList, useSortableItem } from '@/app/components/ui/DragDrop';
import {
  CredProviderFields, OutsideEuBadge, providerDisplayName, normalizeProviderConfig, providerConfigProblem, providerIncompleteCode, providerTestFailedText,
} from '@/app/components/cloud/CredProviderFields';
import { getRootFolder, pickRootFolder } from '@/app/lib/tauri-bridge';
import { isDesktopShell } from '@/app/lib/desktop-updater';
import { isDesktopSlotForDevice } from '@/app/lib/cloud-storage-adapter';
import { providerConfigUrlProblem } from '@/app/lib/cloud-provider-url';
import { loadIdentity } from '@/app/auth/identity';

export interface ProviderChainEntry {
  position: number;
  provider: string;
  config: Record<string, unknown>;
}

/**
 * Eine Zeile der Anbieter-Reihenfolge — Griff links, Inhalt rechts daneben,
 * darunter (`below`) der aufgeklappte Zugangs-Editor.
 *
 * Eigene Komponente, weil `useSortableItem` ein Haken ist und deshalb nicht in
 * der `map`-Rückruffunktion der Liste stehen darf. Der Griff trägt die
 * Tastatur-Bedienung des Bausteins (0.1.44): Leertaste greift, Pfeile
 * verschieben, Escape bricht ab — und sagt jeden Schritt an.
 */
function ChainRow({
  id, handleLabel, below, children,
}: {
  id: string;
  handleLabel: string;
  below?: ReactNode;
  children: ReactNode;
}) {
  const { setNodeRef, handleProps, transform, transition, isDragging } = useSortableItem(id);
  return (
    <li
      ref={setNodeRef}
      style={{ transform, transition, opacity: isDragging ? 0.5 : 1 }}
      className="bg-background border border-line rounded-lg"
    >
      <div className="flex items-center gap-2 p-2">
        <button
          type="button"
          {...handleProps}
          aria-label={handleLabel}
          className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded text-fg-muted hover:text-fg cursor-grab active:cursor-grabbing touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <GripVertical size={18} aria-hidden="true" />
        </button>
        {children}
      </div>
      {below}
    </li>
  );
}

export interface TestConnectionResult {
  ok: boolean;
  detail?: string;
}

export interface WalletAccountSummary {
  id: string;
  provider: string;
  label: string;
  last_test_ok?: boolean;
}

interface ProviderChainSheetProps {
  open: boolean;
  /** Top-Ordner-Name (für die Sheet-Überschrift). */
  folderName: string;
  /** Aktuelle Chain — wird beim Öffnen kopiert; Speichern triggert `onSave`. */
  chain: ProviderChainEntry[] | null;
  /** Vom Server für Auswahl angebotene Provider-Identifier. */
  acceptedProviders: string[];
  busy: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSave: (next: ProviderChainEntry[]) => void;
  /**
   * 1224d: Verbindungs-Test-Callback. Sheet ruft das mit (provider, config)
   * auf; der Caller spricht die Test-Connection-API an und gibt das Ergebnis
   * zurück. Wenn nicht gesetzt, ist der Test-Knopf ausgeblendet.
   */
  onTestConnection?: (provider: string, config: Record<string, unknown>) => Promise<TestConnectionResult>;
  /**
   * 1224c: Liste der eigenen Wallet-Accounts. Wird bei Account-basierten
   * Providern (onedrive/google-drive/nextcloud) als Picker eingeblendet.
   */
  walletAccounts?: WalletAccountSummary[];
  /**
   * 1224c: Callback wenn der Nutzer „Anbieter verwalten" anklickt — öffnet
   * den Wallet-Sheet (CloudProviderSettingsSheet). Wenn nicht gesetzt, wird
   * der Knopf ausgeblendet.
   */
  onManageWallet?: () => void;
}

const CRED_PROVIDERS = new Set(['custom-s3', 'webdav']);
const ACCOUNT_PROVIDERS = new Set(['onedrive', 'google-drive', 'nextcloud']);
/** Speicher auf der eigenen Platte — kein Zugang, kein Konto, kein Server. */
const DESKTOP_PROVIDER = 'aregoland-desktop';

// `providerDisplayName`, `ensureUrlScheme`, `normalizeProviderConfig` und die
// Eingabe-Felder kommen seit 488a aus dem geteilten Baustein
// `cloud/CredProviderFields` — derselbe Editor wie in der zentralen
// „Verbundene Anbieter"-Verwaltung.

// Hat ein Entry genug Config für die Adapter-Factory? Wird genutzt, um den
// Test-Knopf zu aktivieren bzw. die Pille „nicht konfiguriert" zu zeigen.
function isEntryConfigured(entry: ProviderChainEntry): boolean {
  if (ACCOUNT_PROVIDERS.has(entry.provider)) {
    return Boolean(entry.config && (entry.config as { account_id?: string }).account_id);
  }
  if (!CRED_PROVIDERS.has(entry.provider)) return true;
  const cfg = entry.config || {};
  if (entry.provider === 'custom-s3') {
    return Boolean(cfg.endpoint && cfg.bucket && cfg.accessKey && cfg.secretKey);
  }
  if (entry.provider === 'webdav') {
    return Boolean(cfg.url && cfg.username);
  }
  return false;
}

export function ProviderChainSheet({
  open,
  folderName,
  chain,
  acceptedProviders,
  busy,
  errorMessage,
  onClose,
  onSave,
  onTestConnection,
  walletAccounts,
  onManageWallet,
}: ProviderChainSheetProps) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<ProviderChainEntry[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  // Wolke-Ordner dieses PCs (nur in der Desktop-Hülle gesetzt) — zeigt beim
  // Anbieter „eigener PC", wohin die Dateien wirklich gehen.
  const [desktopRoot, setDesktopRoot] = useState<string | null>(null);
  const myDeviceId = useMemo(() => loadIdentity()?.deviceId ?? '', []);

  /**
   * Was steht neben „Aregoland-Desktop"? Auf dem PC, dem der Eintrag gehört, der
   * echte Ordner-Pfad; auf jedem anderen Gerät der Hinweis, dass die Dateien
   * woanders liegen — sonst behauptete ein zweiter PC, sie gingen in SEINEN Ordner.
   */
  const desktopEntryHint = useCallback((config: Record<string, unknown>): string => {
    if (!isDesktopSlotForDevice(config, myDeviceId)) return t('cloud.providers.desktopOtherPc');
    return desktopRoot ?? t('cloud.providers.desktopHint');
  }, [desktopRoot, myDeviceId, t]);

  // Beim Öffnen Chain kopieren — der Nutzer bearbeitet eine lokale Version.
  // 5392: while the chain is not loaded (or failed to load) the sheet shows
  // nothing — never the folder opened before, which a save would write here.
  useEffect(() => {
    if (!open) return;
    setEntries(chain ? chain.map((e) => ({ ...e, config: { ...(e.config || {}) } })) : []);
    setAddOpen(false);
    setEditingIdx(null);
  }, [open, chain]);

  useEffect(() => {
    if (!open || !isDesktopShell()) return;
    void getRootFolder().then(setDesktopRoot).catch(() => setDesktopRoot(null));
  }, [open]);

  const move = useCallback((from: number, to: number) => {
    setEntries((prev) => {
      if (to < 0 || to >= prev.length) return prev;
      const next = prev.slice();
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next.map((e, idx) => ({ ...e, position: idx }));
    });
  }, []);

  const removeAt = useCallback((idx: number) => {
    setEntries((prev) => prev
      .filter((_, i) => i !== idx)
      .map((e, i) => ({ ...e, position: i })),
    );
  }, []);

  const appendEntry = useCallback((provider: string) => {
    setEntries((prev) => prev.concat([{ position: prev.length, provider, config: {} }]));
    setAddOpen(false);
    // Wenn der neue Provider Credentials oder einen Account-Picker braucht,
    // direkt den Editor aufmachen.
    if (CRED_PROVIDERS.has(provider) || ACCOUNT_PROVIDERS.has(provider)) {
      setEditingIdx(entries.length);
    }
  }, [entries.length]);

  const addEntry = useCallback((provider: string) => {
    // „Eigener PC" braucht einen gewählten Wolke-Ordner — ohne ihn hätte der
    // Eintrag kein Ziel. Ist noch keiner gesetzt, kommt zuerst der Ordner-Dialog;
    // bricht der Nutzer ab, entsteht gar kein Eintrag (statt eines toten).
    if (provider === DESKTOP_PROVIDER) {
      void (async () => {
        let root = await getRootFolder().catch(() => null);
        if (!root) root = await pickRootFolder(t('cloud.desktopPickFolder')).catch(() => null);
        if (!root) return;
        setDesktopRoot(root);
        appendEntry(provider);
      })();
      return;
    }
    appendEntry(provider);
  }, [appendEntry]);

  // 488c: Einen bereits zentral verbundenen Wallet-Anbieter dem Ordner
  // zuweisen — als `account_id`-Referenz, kein Neu-Eintrag pro Ordner. Der
  // client-seitige Chain-Resolver (`buildFolderDirectAdapter`, 548g)
  // hydratisiert die Zugangsdaten aus dem lokalen Wallet-Konto (Index +
  // Geheimnis-Store), kein Server.
  const assignAccount = useCallback((account: WalletAccountSummary) => {
    setEntries((prev) => prev.concat([{
      position: prev.length,
      provider: account.provider,
      config: { account_id: account.id },
    }]));
    setAddOpen(false);
  }, []);

  const handleSave = useCallback(() => {
    if (entries.length === 0) return;
    onSave(entries);
  }, [entries, onSave]);

  const updateEntryConfig = useCallback((idx: number, config: Record<string, unknown>) => {
    setEntries((prev) => prev.map((e, i) => i === idx ? { ...e, config } : e));
  }, []);

  // Sortiert wird über den Baustein (0.1.44), nicht über HTML5-`draggable`.
  // Der frühere Eigenbau hier hatte gar keinen Tastatur-Weg — der Baustein
  // bringt Greifen mit Leertaste, Verschieben mit den Pfeiltasten und die
  // Ansage „Platz 3 von 9" für die Sprachausgabe selbst mit.

  const addOptions = useMemo(() => acceptedProviders, [acceptedProviders]);

  // Anbieter, die weder Zugangsdaten noch ein zentrales Konto brauchen — heute
  // genau „eigener PC". Sie stehen auch im Wallet-Modus zur Wahl: es gibt kein
  // Konto, das man ihnen zuweisen könnte, der Speicher ist die eigene Platte.
  const accountlessOptions = useMemo(
    () => addOptions.filter((p) => !CRED_PROVIDERS.has(p) && !ACCOUNT_PROVIDERS.has(p)),
    [addOptions],
  );

  // 488c: Wallet-Modus — die Nutzer-Wolke (`CloudScreen`) reicht die zentral
  // verbundenen Anbieter durch und kann das Verwalten-Sheet öffnen. Dann zeigt
  // der „Anbieter hinzufügen"-Pfad die bestehenden Anbieter zur ZUWEISUNG (statt
  // jeden Anbieter pro Ordner neu einzutippen). Die Haus-Wolke (`SpaceCloudTab`)
  // hat kein zentrales Wallet — dort bleibt der bisherige Inline-Editor-Pfad.
  const walletMode = Array.isArray(walletAccounts) && typeof onManageWallet === 'function';

  // Welche Wallet-Anbieter stecken schon in dieser Kette? (Dedupe — denselben
  // Anbieter zweimal in einer Kette zu führen ergibt keinen Sinn.)
  const assignedAccountIds = useMemo(
    () => new Set(
      entries
        .map((e) => (e.config as { account_id?: string }).account_id)
        .filter((id): id is string => Boolean(id)),
    ),
    [entries],
  );

  return (
    <CenteredDialog open={open} onClose={onClose}>
      <div className="flex items-start justify-between gap-3 mb-2">
        <DialogTitle className="text-lg font-bold text-fg">
          {t('cloud.providers.title')}
        </DialogTitle>
        <DialogClose asChild>
          <button
            aria-label={t('common.close')}
            className="p-2 text-fg-muted hover:text-fg hover:bg-fg/10 rounded-full focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </DialogClose>
      </div>
      <DialogDescription className="text-sm text-fg-muted mb-4">
        {t('cloud.providers.descriptionFor', { folder: folderName })}
      </DialogDescription>

          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="assertive">
            {errorMessage ? (
              <div className="text-sm text-danger bg-danger-soft border border-danger/30 rounded-lg px-3 py-2 mb-3">
                {errorMessage}
              </div>
            ) : null}
          </LiveRegion>

          <SortableList
            items={entries.map((e, i) => `${e.provider}-${i}`)}
            onReorder={move}
            activation={{ distance: 5 }}
          >
          <ul aria-label={t('cloud.providers.listAria')} className="space-y-2 mb-4">
            {entries.length === 0 ? (
              <li className="text-sm text-fg-muted text-center py-4">
                {t('cloud.providers.empty')}
              </li>
            ) : null}
            {entries.map((entry, idx) => {
              const needsCreds = CRED_PROVIDERS.has(entry.provider);
              const needsAccount = ACCOUNT_PROVIDERS.has(entry.provider);
              const needsEditor = needsCreds || needsAccount;
              const configured = isEntryConfigured(entry);
              const isEditing = editingIdx === idx;
              return (
                <ChainRow
                  key={`${entry.provider}-${idx}`}
                  id={`${entry.provider}-${idx}`}
                  handleLabel={t('cloud.providers.dragHandle', { position: idx + 1 })}
                  below={
                    <>
                      {!walletMode && isEditing && needsCreds ? (
                        <ProviderConfigEditor
                          provider={entry.provider}
                          config={entry.config}
                          onChange={(cfg) => updateEntryConfig(idx, cfg)}
                          onClose={() => setEditingIdx(null)}
                          onTestConnection={onTestConnection}
                        />
                      ) : null}
                      {!walletMode && isEditing && needsAccount ? (
                        <AccountPicker
                          provider={entry.provider}
                          currentAccountId={(entry.config as { account_id?: string }).account_id ?? null}
                          accounts={(walletAccounts || []).filter((a) => a.provider === entry.provider)}
                          onPick={(accountId) => {
                            updateEntryConfig(idx, { account_id: accountId });
                            setEditingIdx(null);
                          }}
                          onClose={() => setEditingIdx(null)}
                          onManageWallet={onManageWallet}
                        />
                      ) : null}
                    </>
                  }
                >
                    <span aria-hidden="true" className="text-fg-muted text-sm tabular-nums px-1">{idx + 1}.</span>
                    {/* Kein `truncate`: der Name trägt oft noch einen kurzen
                        Zusatz („Konto wählen", „Zugang ändern"). Auf eine Zeile
                        gezwungen wurde daraus „Konto w…" — umbrechen zeigt
                        beides ganz und kostet nur etwas Höhe. */}
                    <span className="flex-1 min-w-0 text-fg break-words">
                      {walletMode ? (() => {
                        // „Eigener PC" hat kein Konto — statt dessen steht dort,
                        // wohin es geht: der Wolke-Ordner dieses PCs, oder der
                        // Hinweis, dass die Dateien auf dem PC liegen.
                        if (entry.provider === DESKTOP_PROVIDER) {
                          return (
                            <>
                              {providerDisplayName(entry.provider)}
                              <span className="ms-2 text-xs text-fg-muted align-middle break-all">
                                {desktopEntryHint(entry.config)}
                              </span>
                            </>
                          );
                        }
                        // 488c: Eintrag zeigt den zugewiesenen Wallet-Anbieter.
                        const accId = (entry.config as { account_id?: string }).account_id;
                        if (accId) {
                          const acc = walletAccounts?.find((a) => a.id === accId);
                          if (acc) {
                            return (
                              <>
                                {acc.label || providerDisplayName(entry.provider)}
                                <span className="ms-2 text-xs text-fg-muted align-middle">
                                  {providerDisplayName(entry.provider)}
                                </span>
                                <OutsideEuBadge provider={entry.provider} className="ms-2 align-middle" />
                              </>
                            );
                          }
                          // account_id zeigt ins Leere — Anbieter wurde zentral gelöscht.
                          return (
                            <>
                              {providerDisplayName(entry.provider)}
                              <span className="ms-2 text-xs text-warning align-middle">
                                {t('cloud.providers.accountRemoved')}
                              </span>
                            </>
                          );
                        }
                        // Bestand: Inline-Cred-Eintrag ohne account_id (488a-kompatibel).
                        const inlineLabel = (entry.config as { label?: string }).label;
                        return (
                          <>
                            {providerDisplayName(entry.provider)}
                            {inlineLabel ? (
                              <span className="ms-2 text-xs text-icon-teal align-middle">
                                {String(inlineLabel)}
                              </span>
                            ) : null}
                          </>
                        );
                      })() : (
                        <>
                          {providerDisplayName(entry.provider)}
                          {needsEditor && !configured ? (
                            <span className="ms-2 text-xs text-warning align-middle">
                              {needsAccount
                                ? t('cloud.providers.account.pickHint')
                                : t('cloud.providers.setup.edit')}
                            </span>
                          ) : null}
                          {needsAccount && configured ? (() => {
                            const accId = (entry.config as { account_id?: string }).account_id;
                            const acc = walletAccounts?.find((a) => a.id === accId);
                            return acc ? (
                              <span className="ms-2 text-xs text-icon-teal align-middle">
                                {acc.label || ''}
                              </span>
                            ) : null;
                          })() : null}
                          {needsCreds && (entry.config as { label?: string }).label ? (
                            <span className="ms-2 text-xs text-icon-teal align-middle">
                              {String((entry.config as { label?: string }).label)}
                            </span>
                          ) : null}
                          {entry.provider === DESKTOP_PROVIDER ? (
                            <span className="ms-2 text-xs text-fg-muted align-middle break-all">
                              {desktopEntryHint(entry.config)}
                            </span>
                          ) : null}
                        </>
                      )}
                    </span>
                    {/* Eine dichte Zeile trägt höchstens EINEN offenen Knopf
                        (0.1.33) — vorher standen hier bis zu vier unbeschriftete
                        Symbol-Knöpfe à 44 px und ließen dem Anbieter-Namen 53 px
                        von 172: aus „NextCloud · Konto wählen" wurde „Next…".
                        Einstellen und Löschen liegen jetzt beschriftet im
                        Punkt-Menü, sortiert wird am Griff links. */}
                    <AppMenu
                      label={providerDisplayName(entry.provider)}
                      trigger={
                        <AppMenuDotsButton
                          label={t('cloud.providers.rowMenu', { provider: providerDisplayName(entry.provider) })}
                          disabled={busy}
                        />
                      }
                      actions={[
                        ...(!walletMode && needsEditor
                          ? [{
                              id: 'setup',
                              label: t('cloud.providers.setup.edit'),
                              icon: Settings2,
                              onClick: () => setEditingIdx(isEditing ? null : idx),
                            }]
                          : []),
                        {
                          id: 'remove',
                          label: t('cloud.providers.deleteAccountAction'),
                          icon: Trash2,
                          danger: true,
                          disabled: entries.length <= 1,
                          onClick: () => removeAt(idx),
                        },
                      ]}
                    />
                </ChainRow>
              );
            })}
          </ul>
          </SortableList>

          {addOpen && walletMode ? (
            // 488c: Zuweisung aus dem Bestand — die zentral verbundenen Anbieter
            // (gleiche Liste wie im „Verbundene Anbieter"-Sheet) werden hier dem
            // Ordner zugewiesen. Ein neuer Anbieter wird zentral angelegt.
            <div className="bg-background border border-line rounded-lg p-3 mb-4">
              <div className="text-sm text-fg-muted mb-1">{t('cloud.providers.assignFromWallet')}</div>
              <p className="text-xs text-fg-muted mb-2">{t('cloud.providers.assignHint')}</p>
              <div className="flex flex-col gap-2">
                {(walletAccounts || []).length === 0 ? (
                  <p className="text-sm text-fg-muted py-2">{t('cloud.providers.assignNoAccounts')}</p>
                ) : null}
                {(walletAccounts || []).map((acc) => {
                  const already = assignedAccountIds.has(acc.id);
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => assignAccount(acc)}
                      disabled={already || busy}
                      className="text-start px-3 py-2 bg-surface hover:bg-surface-2 text-fg rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px] disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <span className="text-sm font-medium">{acc.label || providerDisplayName(acc.provider)}</span>
                      <span className="ms-2 text-xs text-fg-muted">{providerDisplayName(acc.provider)}</span>
                      {already ? (
                        <span className="ms-2 text-xs text-fg-muted">{t('cloud.providers.assignAlready')}</span>
                      ) : null}
                    </button>
                  );
                })}
                {accountlessOptions.map((prov) => (
                  <button
                    key={prov}
                    type="button"
                    onClick={() => addEntry(prov)}
                    disabled={busy}
                    className="text-start px-3 py-2 bg-surface hover:bg-surface-2 text-fg rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px] disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <span className="text-sm font-medium">{providerDisplayName(prov)}</span>
                    {prov === DESKTOP_PROVIDER ? (
                      <span className="ms-2 text-xs text-fg-muted">{t('cloud.providers.desktopHint')}</span>
                    ) : null}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 mt-3">
                {/* Neben-Aktion → grauer Standard-Knopf (0.1.7). Vorher: farbige
                    Schrift, die erst beim Überfahren eine Palette-Fläche bekam —
                    auf dem Handy gibt es kein Überfahren, dort war nie eine
                    Fläche zu sehen. */}
                <Button variant="secondary" size="sm" onClick={onManageWallet}>
                  <Plus size={14} aria-hidden="true" />
                  <span>{t('cloud.providers.addNewCentral')}</span>
                </Button>
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="text-sm text-fg-muted hover:text-fg focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded px-2 py-1"
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          ) : addOpen ? (
            <div className="bg-background border border-line rounded-lg p-3 mb-4">
              <div className="text-sm text-fg-muted mb-2">{t('cloud.providers.pickProvider')}</div>
              <div className="flex flex-col gap-2">
                {addOptions.map((prov) => (
                  <button
                    key={prov}
                    type="button"
                    onClick={() => addEntry(prov)}
                    className="text-start px-3 py-2 bg-surface hover:bg-surface-2 text-fg rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px]"
                  >
                    {providerDisplayName(prov)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="mt-3 text-sm text-fg-muted hover:text-fg focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded"
              >
                {t('common.cancel')}
              </button>
            </div>
          ) : (
            <AddEntryButton
              className="mb-4"
              label={t('cloud.providers.add')}
              disabled={busy}
              onClick={() => setAddOpen(true)}
            />
          )}

          {!walletMode ? (
            <p className="text-xs text-fg-muted mb-4">{t('cloud.providers.comingSoonHint')}</p>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button
              onClick={handleSave}
              disabled={entries.length === 0 || busy}
            >
          {busy ? t('cloud.providers.saving') : t('common.save')}
        </Button>
      </div>
    </CenteredDialog>
  );
}

// ── Provider-spezifische Config-Editoren (Aufgabe 1224d) ─────────────────
//
// custom-s3 und webdav brauchen Anbieter-spezifische Felder. Statt
// pro Provider eine eigene Komponente bauen wir hier eine kleine Switch-
// Komponente, die die richtigen Felder einblendet. Felder bleiben generic
// (Text-Inputs); Validierung lebt auf der Save-Seite (Server schickt 400
// bei unvollständigen Configs zurück).

interface ProviderConfigEditorProps {
  provider: string;
  config: Record<string, unknown>;
  onChange: (cfg: Record<string, unknown>) => void;
  onClose: () => void;
  onTestConnection?: (provider: string, config: Record<string, unknown>) => Promise<TestConnectionResult>;
}

function ProviderConfigEditor({ provider, config, onChange, onClose, onTestConnection }: ProviderConfigEditorProps) {
  const { t } = useTranslation();
  const [local, setLocal] = useState<Record<string, unknown>>(config || {});
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);

  useEffect(() => { setLocal(config || {}); }, [config]);

  const set = (key: string, value: unknown) => {
    setLocal((prev) => ({ ...prev, [key]: value }));
    setTestResult(null);
  };

  const handleTest = useCallback(async () => {
    if (!onTestConnection) return;
    const problem = providerConfigProblem(provider, local);
    if (problem) { setTestResult({ ok: false, detail: t(problem) }); return; }
    // 5798: an empty required field is named here, before any request.
    const incomplete = providerIncompleteCode(provider, local);
    if (incomplete) { setTestResult({ ok: false, detail: incomplete }); return; }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await onTestConnection(provider, normalizeProviderConfig(provider, local));
      setTestResult(res);
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      setTestResult({ ok: false, detail });
    } finally {
      setTesting(false);
    }
  }, [onTestConnection, provider, local, t]);

  // 2949h: a refused URL (other scheme, password over plain http to the
  // internet) is not taken over; the field itself says why.
  const urlProblem = providerConfigUrlProblem(provider, local);

  const handleApply = () => {
    if (urlProblem) return;
    const problem = providerConfigProblem(provider, local);
    if (problem) { setTestResult({ ok: false, detail: t(problem) }); return; }
    onChange(normalizeProviderConfig(provider, local));
    onClose();
  };

  return (
    <div className="px-3 pb-3 border-t border-line space-y-3">
      <h3 className="text-sm font-medium text-fg pt-3">
        {t('cloud.providers.setup.title', { provider: providerDisplayName(provider) })}
      </h3>

      <CredProviderFields provider={provider} local={local} set={set} />

      <p className="text-xs text-fg-muted">{t('cloud.providers.setup.encryptedHint')}</p>

      {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
      <LiveRegion tone="polite">
        {testResult ? (
          <div
            className={`text-sm rounded-lg px-3 py-2 ${testResult.ok ? 'text-accent bg-accent-soft border border-accent/30' : 'text-danger bg-danger-soft border border-danger/30'}`}>
            {testResult.ok
              ? t('cloud.providers.setup.testOk')
              : providerTestFailedText(t, testResult.detail, provider, local)}
          </div>
        ) : null}
      </LiveRegion>

      <div className="flex flex-wrap gap-2 justify-end">
        {onTestConnection ? (
          <Button variant="secondary" size="sm" onClick={handleTest} disabled={testing || Boolean(urlProblem)}>
            {testing ? t('cloud.providers.setup.testing') : t('cloud.providers.setup.test')}
          </Button>
        ) : null}
        <Button size="sm" onClick={handleApply} disabled={Boolean(urlProblem)}>
          {t('cloud.providers.setup.save')}
        </Button>
      </div>
    </div>
  );
}

// ── Account-Picker für OAuth-/NextCloud-Provider (Aufgabe 1224c) ────────────
//
// Inline-Picker, der die eigenen Wallet-Accounts pro Provider zeigt. Wenn der
// Nutzer keinen passenden Account hat, gibt's einen Knopf „Anbieter
// verwalten" der das Wallet-Sheet öffnet — kein nahtloser Setup-Flow innerhalb
// der Chain-Bearbeitung (NextCloud-Setup würde die Chain-Bearbeitung
// unterbrechen, OAuth würde die ganze Seite reloaden).
interface AccountPickerProps {
  provider: string;
  currentAccountId: string | null;
  accounts: WalletAccountSummary[];
  onPick: (accountId: string) => void;
  onClose: () => void;
  onManageWallet?: () => void;
}

function AccountPicker({ provider, currentAccountId, accounts, onPick, onClose, onManageWallet }: AccountPickerProps) {
  const { t } = useTranslation();
  return (
    <div className="bg-background border-t border-line px-3 py-3 space-y-2">
      <div className="text-sm text-fg-muted">
        {t('cloud.providers.account.pick', { provider: providerDisplayName(provider) })}
      </div>
      {accounts.length === 0 ? (
        <p className="text-xs text-fg-muted">
          {t('cloud.providers.account.empty', { provider: providerDisplayName(provider) })}
        </p>
      ) : null}
      {/* Genau EIN Konto aus wenigen, jedes mit Erklärzeile → Auswahl-Karten aus
          dem Baustein (0.1.16). Das gewählte Konto trägt die Akzent-Rolle des
          Bausteins, keinen Palette-Ton (0.1.7); zugleich stimmt damit die
          Sprachausgabe (echte Auswahl-Gruppe statt `aria-pressed`). */}
      {accounts.length > 0 && (
        <RadioCardGroup
          ariaLabel={t('cloud.providers.account.pick', { provider: providerDisplayName(provider) })}
          value={currentAccountId ?? ''}
          onChange={onPick}
          options={accounts.map((a) => ({
            value: a.id,
            label: a.label || providerDisplayName(provider),
            description:
              a.last_test_ok === undefined
                ? t('cloud.providers.statusUnknown')
                : a.last_test_ok
                  ? t('cloud.providers.statusOk')
                  : t('cloud.providers.statusFailed'),
          }))}
        />
      )}
      <div className="flex flex-wrap gap-2 justify-end pt-1">
        {onManageWallet ? (
          /* Neben-Aktion → grauer Standard-Knopf (0.1.7). Vorher: farbige
             Schrift, die erst beim Überfahren eine Palette-Fläche bekam — auf
             dem Handy gibt es kein Überfahren, dort war nie eine Fläche zu
             sehen. */
          <Button variant="secondary" size="sm" onClick={onManageWallet}>
            {t('cloud.providers.account.manage')}
          </Button>
        ) : null}
        {/* Kein Dialog-Fuß, sondern der Zuklapper des eingebetteten Auswahl-Feldes
            — das Feld hat kein eigenes X, also bleibt dieser Weg (0.1.8). */}
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-2 text-sm text-fg-muted hover:text-fg hover:bg-fg/10 rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px]"
        >
          {t('common.close')}
        </button>
      </div>
    </div>
  );
}

