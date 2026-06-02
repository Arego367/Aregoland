import { useState } from "react";
import { Bell, MessageCircle, Phone, Volume2, BellRing, ListChecks, UserCheck, Moon, MessageSquare, ListPlus, Sparkles, ArrowUpCircle } from "lucide-react";
import { isChildAccount } from "@/app/lib/child-lock";
import AppHeader from "../AppHeader";
import Toggle from "../Toggle";
import SettingsCard from "../SettingsCard";
import {
  CHILD_ALLOWED_TRIGGERS,
  loadPushTriggerSettings,
  savePushTriggerSettings,
  type PushTriggerKey,
  type PushTriggerSettings,
} from "@/app/lib/push-triggers";

const NOTIF_KEY = "aregoland_notifications";

interface NotifSettings {
  push: boolean;
  messages: boolean;
  calls: boolean;
  sounds: boolean;
}

function loadNotifSettings(): NotifSettings {
  try { return { push: true, messages: true, calls: true, sounds: true, ...JSON.parse(localStorage.getItem(NOTIF_KEY) ?? "{}") }; }
  catch { return { push: true, messages: true, calls: true, sounds: true }; }
}

function saveNotifSettings(s: NotifSettings) { localStorage.setItem(NOTIF_KEY, JSON.stringify(s)); }

interface NotificationsTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function NotificationsTab({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: NotificationsTabProps) {
  const [notif, setNotif] = useState<NotifSettings>(loadNotifSettings);
  const [triggers, setTriggers] = useState<PushTriggerSettings>(loadPushTriggerSettings);
  const child = isChildAccount();

  const toggleNotif = (key: keyof NotifSettings) => {
    if (key === "push" && !notif.push && "Notification" in window) {
      // Aufgabe 316d: Ohne Browser-Erlaubnis kann nichts feuern — den Schalter
      // dann NICHT auf „an“ setzen, sonst täuscht er Bereitschaft vor. Der rote
      // Hinweis weiter unten erklärt, dass die Erlaubnis im Browser fehlt.
      if (Notification.permission === "denied") return;
      // Aufgabe 350a: nach erteilter Erlaubnis das Web-Push-Abo nachziehen.
      if (Notification.permission === "default") {
        Notification.requestPermission().then(() => {
          window.dispatchEvent(new CustomEvent("aregoland:notifications-changed"));
        });
      }
    }
    const next = { ...notif, [key]: !notif[key] };
    setNotif(next);
    saveNotifSettings(next);
    // Aufgabe 350a: usePushRouting hört darauf und legt das Web-Push-Abo an bzw.
    // meldet es ab (nur beim Master-Schalter relevant, schadet sonst nicht).
    window.dispatchEvent(new CustomEvent("aregoland:notifications-changed"));
  };

  const toggleTrigger = (key: PushTriggerKey) => {
    const next = { ...triggers, [key]: !triggers[key] };
    setTriggers(next);
    savePushTriggerSettings(next);
  };

  const toggleItems: { key: keyof NotifSettings; icon: typeof Bell; label: string; desc: string }[] = [
    { key: "push", icon: BellRing, label: t("settings.notifPush"), desc: t("settings.notifPushDesc") },
    { key: "messages", icon: MessageCircle, label: t("settings.notifMessages"), desc: t("settings.notifMessagesDesc") },
    { key: "calls", icon: Phone, label: t("settings.notifCalls"), desc: t("settings.notifCallsDesc") },
    { key: "sounds", icon: Volume2, label: t("settings.notifSounds"), desc: t("settings.notifSoundsDesc") },
  ];

  const triggerItems: { key: PushTriggerKey; icon: typeof Bell; label: string; desc: string }[] = [
    { key: "task_member_done", icon: UserCheck, label: t("settings.notifTaskMemberDone"), desc: t("settings.notifTaskMemberDoneDesc") },
    { key: "task_member_snoozed", icon: Moon, label: t("settings.notifTaskMemberSnoozed"), desc: t("settings.notifTaskMemberSnoozedDesc") },
    { key: "list_item_member_done", icon: ListChecks, label: t("settings.notifListItemMemberDone"), desc: t("settings.notifListItemMemberDoneDesc") },
    { key: "list_item_member_added", icon: ListPlus, label: t("settings.notifListItemMemberAdded"), desc: t("settings.notifListItemMemberAddedDesc") },
    { key: "task_comment", icon: MessageSquare, label: t("settings.notifTaskComment"), desc: t("settings.notifTaskCommentDesc") },
    { key: "task_threshold_reached", icon: Sparkles, label: t("settings.notifTaskThresholdReached"), desc: t("settings.notifTaskThresholdReachedDesc") },
    { key: "task_parent_auto_done", icon: ArrowUpCircle, label: t("settings.notifTaskParentAutoDone"), desc: t("settings.notifTaskParentAutoDoneDesc") },
  ];

  const visibleTriggerItems = child
    ? triggerItems.filter((it) => CHILD_ALLOWED_TRIGGERS.includes(it.key))
    : triggerItems;

  // Aufgabe 316d: Push gilt nur als „an“, wenn auch die Browser-Erlaubnis vorliegt.
  // So zeigt der Schalter bei verweigerter Erlaubnis ehrlich „aus“ statt „an“.
  const pushBlocked = ("Notification" in window) && Notification.permission === "denied";
  const masterOn = notif.push && !pushBlocked;
  const effectiveChecked = (key: keyof NotifSettings) => (key === "push" ? masterOn : notif[key]);

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t("settings.notifications")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-6 max-w-lg mx-auto">
          <SettingsCard padding="none">
            {toggleItems.map(({ key, icon: Icon, label, desc }) => (
              <div key={key} className="flex items-center justify-between p-4 border-b border-gray-700/50 last:border-0">
                <div className="flex items-center gap-3">
                  <div className={`p-2 rounded-lg ${effectiveChecked(key) ? "bg-purple-500/20 text-purple-400" : "bg-gray-700/50 text-gray-500"}`}>
                    <Icon size={18} aria-hidden="true" />
                  </div>
                  <div>
                    <div className="font-medium text-sm">{label}</div>
                    <div className="text-xs text-gray-500">{desc}</div>
                  </div>
                </div>
                <Toggle
                  tone="blue"
                  checked={effectiveChecked(key)}
                  onChange={() => toggleNotif(key)}
                  aria-label={label}
                />
              </div>
            ))}
          </SettingsCard>

          <div>
            <h2 className="text-sm font-semibold text-gray-300 px-1 mb-2">{t("settings.notifTaskTriggersTitle")}</h2>
            <p className="text-xs text-gray-500 px-1 mb-3">{t("settings.notifTaskTriggersDesc")}</p>
            <SettingsCard padding="none" className={masterOn ? "" : "opacity-50"}>
              {visibleTriggerItems.map(({ key, icon: Icon, label, desc }) => (
                <div key={key} className="flex items-center justify-between p-4 border-b border-gray-700/50 last:border-0">
                  <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-lg ${triggers[key] && masterOn ? "bg-purple-500/20 text-purple-400" : "bg-gray-700/50 text-gray-500"}`}>
                      <Icon size={18} aria-hidden="true" />
                    </div>
                    <div>
                      <div className="font-medium text-sm">{label}</div>
                      <div className="text-xs text-gray-500">{desc}</div>
                    </div>
                  </div>
                  <Toggle
                    tone="blue"
                    checked={triggers[key]}
                    onChange={() => toggleTrigger(key)}
                    disabled={!masterOn}
                    aria-label={label}
                  />
                </div>
              ))}
            </SettingsCard>
            {child && (
              <p className="text-xs text-gray-500 px-1 mt-2">{t("settings.notifTaskTriggersChildHint")}</p>
            )}
          </div>

          {("Notification" in window && Notification.permission === "denied") && (
            <div className="bg-red-500/10 border border-red-500/20 p-3 rounded-xl text-xs text-red-300">
              {t("settings.notifBlocked")}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
