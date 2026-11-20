/**
 * CloudStorageSetupDialogs — „Speicher-Pfad wählen" and „Verbundene Anbieter"
 * outside the Wolke screen (5121: Einstellungen › Wolke › Eigene Cloud; they
 * left the Wolke menu's top level). The same windows the Wolke opens:
 *   * CloudFirstSetupWizard — the path; „Eigener Server" lays a first top
 *     folder and opens its provider list (ProviderChainSheet), as the Wolke does;
 *   * CloudProviderSettingsSheet — the provider accounts.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import {
  createFolder, getFolderProviderChain, setFolderProviderChain, testCloudProviderConnection,
} from "@/app/lib/cloud-api";
import { listProviderAccounts, type CloudProviderAccount } from "@/app/lib/cloud-provider-api";
import { CloudFirstSetupWizard, markFirstSetupDone } from "../CloudFirstSetupWizard";
import { CloudProviderSettingsSheet } from "../CloudProviderSettingsSheet";
import { ProviderChainSheet, type ProviderChainEntry, type WalletAccountSummary } from "../ProviderChainSheet";

export interface CloudStorageSetupDialogsProps {
  wizardOpen: boolean;
  onWizardClose: () => void;
  walletOpen: boolean;
  onWalletOpen: () => void;
  onWalletClose: () => void;
}

export default function CloudStorageSetupDialogs({ wizardOpen, onWizardClose, walletOpen, onWalletOpen, onWalletClose }: CloudStorageSetupDialogsProps) {
  const { t } = useTranslation();
  const identity = useMemo(() => loadIdentity(), []);
  const signingKey = useMemo(() => (identity ? getSigningKey(identity) : null), [identity]);
  const owner = identity?.deviceId ?? "";

  const [walletAccounts, setWalletAccounts] = useState<CloudProviderAccount[]>([]);
  const reloadWalletAccounts = useCallback(async () => {
    if (!owner) return;
    try {
      setWalletAccounts((await listProviderAccounts(owner)).accounts);
    } catch {
      // Quiet — the picker then shows „no account" and the wallet is one tap away.
    }
  }, [owner]);
  useEffect(() => { void reloadWalletAccounts(); }, [reloadWalletAccounts]);

  // „Eigener Server" from the wizard: a first top folder and its provider list.
  const [chainTarget, setChainTarget] = useState<{ id: string; name: string } | null>(null);
  const [chain, setChain] = useState<ProviderChainEntry[] | null>(null);
  const [chainAccepted, setChainAccepted] = useState<string[]>([]);
  const [chainBusy, setChainBusy] = useState(false);
  const [chainError, setChainError] = useState<string | null>(null);

  const openOwnServer = useCallback(async () => {
    if (!signingKey || !owner) return;
    setChainBusy(true);
    setChainError(null);
    setChain(null);
    try {
      const folder = await createFolder(signingKey, owner, t("cloud.firstSetup.ownServerFolderName"), null);
      setChainTarget({ id: folder.id, name: folder.name });
      const resp = await getFolderProviderChain(owner, folder.id);
      setChain(resp.providers.map((p) => ({ ...p })));
      setChainAccepted(resp.accepted_providers);
    } catch (err) {
      setChainTarget((cur) => cur ?? { id: "", name: t("cloud.firstSetup.ownServerFolderName") });
      setChainError(err instanceof Error ? err.message : t("cloud.providers.loadFailed"));
    } finally {
      setChainBusy(false);
    }
  }, [signingKey, owner, t]);

  const saveChain = useCallback(async (next: ProviderChainEntry[]) => {
    if (!chainTarget?.id || !signingKey || !owner) return;
    setChainBusy(true);
    setChainError(null);
    try {
      await setFolderProviderChain(signingKey, owner, chainTarget.id, next.map((e) => ({ provider: e.provider, config: e.config })));
      setChainTarget(null);
    } catch (err) {
      setChainError(err instanceof Error ? err.message : t("cloud.providers.saveFailed"));
    } finally {
      setChainBusy(false);
    }
  }, [chainTarget, signingKey, owner, t]);

  if (!owner) return null;
  const testConnection = signingKey
    ? (provider: string, config: Record<string, unknown>) => testCloudProviderConnection(signingKey, owner, provider, config)
    : undefined;

  return (
    <>
      <CloudFirstSetupWizard
        open={wizardOpen}
        owner={owner}
        signingKey={signingKey}
        onClose={() => { markFirstSetupDone(owner); onWizardClose(); }}
        onOpenOwnServer={() => { onWizardClose(); void openOwnServer(); }}
      />
      <ProviderChainSheet
        open={chainTarget != null}
        folderName={chainTarget?.name ?? ""}
        chain={chain}
        acceptedProviders={chainAccepted}
        busy={chainBusy}
        errorMessage={chainError}
        onClose={() => setChainTarget(null)}
        onSave={(next) => void saveChain(next)}
        onTestConnection={testConnection}
        walletAccounts={walletAccounts.map<WalletAccountSummary>((a) => ({
          id: a.id, provider: a.provider, label: a.label, last_test_ok: a.last_test_ok,
        }))}
        onManageWallet={onWalletOpen}
      />
      <CloudProviderSettingsSheet
        open={walletOpen}
        owner={owner}
        signingKey={signingKey}
        onClose={onWalletClose}
        onAccountsChanged={() => void reloadWalletAccounts()}
        onTestConnection={testConnection}
      />
    </>
  );
}
