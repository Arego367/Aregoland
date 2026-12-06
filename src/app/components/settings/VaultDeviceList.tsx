import { useCallback, useEffect, useState } from "react";
import { Puzzle, Trash2 } from "lucide-react";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingsCard from "../SettingsCard";
import StatusCard from "../StatusCard";
import ActionRow from "../ActionRow";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import { ConfirmDialog } from "../ui/AppDialog";
import { showAppToast } from "@/app/lib/app-toast";
import { listVaultDevices, unlinkVaultDevice, VaultDeviceCallError, type VaultDeviceInfo } from "@/app/lib/passwords/vault-device-api";
import { getVaultFeed, VAULT_DEVICES_CHANGED_EVENT } from "@/app/lib/passwords/vault-feed";
import { formatDeviceLastSeen } from "./device-list-parts";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

/**
 * „Deine Geräte" — the account's browser extensions (597am, card 13.8): their
 * own rows under the person devices, glyph `Puzzle`, „Chrome-Erweiterung" etc.
 * They read the vault and nothing else; removing one takes it off the server,
 * so it gets into no room again. Nothing stands here while there is none.
 */
export default function VaultDeviceList({ t, language, refreshSignal = 0 }: { t: TFn; language: string; refreshSignal?: number }) {
  const [devices, setDevices] = useState<VaultDeviceInfo[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<VaultDeviceInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    void listVaultDevices().then((list) => { if (list) setDevices(list); });
  }, []);

  useEffect(() => {
    load();
    window.addEventListener(VAULT_DEVICES_CHANGED_EVENT, load);
    return () => window.removeEventListener(VAULT_DEVICES_CHANGED_EVENT, load);
  }, [load, refreshSignal]);

  const remove = async (device: VaultDeviceInfo) => {
    setError(null);
    try {
      await unlinkVaultDevice(device.deviceId);
      showAppToast({ type: "success", text: t("passwords.vaultDeviceRemoved", { name: device.deviceName || t("passwords.vaultDeviceNameGeneric") }) });
      load();
      void getVaultFeed().reseed();
    } catch (err) {
      setError(err instanceof VaultDeviceCallError && err.message === "device_not_verified"
        ? t("passwords.vaultPairNotVerified")
        : t("passwords.vaultDeviceRemoveFailed"));
    }
  };

  if (!devices.length) return null;
  return (
    <div className="space-y-2">
      <LiveRegion tone="assertive">
        {error && <NoticeBox tone="danger">{error}</NoticeBox>}
      </LiveRegion>
      {devices.map((device) => {
        const name = device.deviceName || t("passwords.vaultDeviceNameGeneric");
        const seen = formatDeviceLastSeen(device.lastSeenAt, t, language);
        return (
          <CollapsibleSection
            key={device.deviceId}
            variant="card"
            title={name}
            leading={<SectionTile icon={Puzzle} tone="indigo" />}
            isOpen={open === device.deviceId}
            onToggle={() => setOpen((cur) => (cur === device.deviceId ? null : device.deviceId))}
          >
            <div className="p-3 space-y-3">
              <StatusCard
                tone="neutral"
                icon={<Puzzle size={20} aria-hidden="true" />}
                title={t("passwords.vaultDeviceRole")}
                description={[seen ? t("settings.deviceLastSeen", { when: seen }) : null, t("passwords.vaultDeviceReadsOnly")].filter(Boolean).join(" · ")}
              />
              <SettingsCard padding="none">
                <ActionRow
                  icon={<Trash2 size={16} aria-hidden="true" />}
                  iconTone="danger"
                  title={t("passwords.vaultDeviceRemove")}
                  subtitle={t("passwords.vaultDeviceRemoveHint")}
                  actionLabel={t("passwords.vaultDeviceRemoveAction")}
                  actionVariant="danger"
                  onAction={() => setConfirm(device)}
                />
              </SettingsCard>
            </div>
          </CollapsibleSection>
        );
      })}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title={t("passwords.vaultDeviceRemoveTitle", { name: confirm?.deviceName || t("passwords.vaultDeviceNameGeneric") })}
        description={t("passwords.vaultDeviceRemoveBody")}
        confirmLabel={t("passwords.vaultDeviceRemoveAction")}
        variant="delete"
        onConfirm={() => { if (confirm) void remove(confirm); }}
      />
    </div>
  );
}
