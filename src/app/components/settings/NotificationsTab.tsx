import { useEffect, useState } from "react";
import { Bell, BellRing, ListChecks, Moon, MessageSquare, ShieldAlert, PhoneCall, Send, CheckCircle2, BatteryWarning, AlertTriangle, Hourglass } from "lucide-react";
import { isChildAccount } from "@/app/lib/child-lock";
import {
  hasTauriAndroidShell,
  nativeCallReadiness,
  nativeOpenFullScreenIntentSettings,
  nativeBatteryUnrestricted,
  nativeRequestBatteryUnrestricted,
  nativeOpenNotificationSettings,
} from "@/app/lib/native/bridge";
import { notifCapability, refreshShellNotifPermission } from "@/app/lib/notif-capability";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import ActionRow from "../ActionRow";
import StatusCard from "../StatusCard";
import NoticeBox from "../NoticeBox";
import GuardianLockNotice from "../GuardianLockNotice";
import RadioCardGroup, { type RadioCardOption } from "../RadioCardGroup";
import { useGuardianLock } from "@/app/hooks/use-guardian-lock";
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import {
  CHILD_ALLOWED_TRIGGERS,
  loadPushTriggerSettings,
  savePushTriggerSettings,
  type PushTriggerKey,
  type PushTriggerSettings,
} from "@/app/lib/push-triggers";
import {
  loadNotifContentSettings,
  saveNotifContentSettings,
  chatPreviewOptInAllowed,
  CHAT_PREVIEW_ORDER,
  type ChatPreviewLevel,
  type NotifContentSettings,
} from "@/app/lib/notif-content";
import {
  loadNotifSettings,
  saveNotifSettings,
  type NotifSettings,
} from "@/app/lib/notif-settings";
import { rescheduleAllTaskNudges } from "@/app/lib/reminder-scheduler";
import { loadTasks } from "@/app/lib/tasks";
import {
  loadQuietHours,
  saveQuietHours,
  loadGuardianQuietHours,
  isQuietHoursActive,
  type QuietHoursSettings,
} from "@/app/lib/quiet-hours";
import {
  sendTestNotification,
  onTestNotificationArrived,
  testKindLabel,
  enabledTestKinds,
  TEST_NOTIFICATION_DELAY_MS,
} from "@/app/lib/test-notification";
import QuietHoursEditor from "./QuietHoursEditor";
import StorageFailureNotice from "../StorageFailureNotice";
import { NOTIFICATIONS_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import { isNativeShell } from "@/app/lib/native/bridge";
import { askNotificationPermissionOnUse, askSystemNotificationPermission } from "@/app/lib/notif-permission-ask";

/**
 * Zustand des Selbst-Tests (Knopf „Test-Benachrichtigung senden").
 *  idle → sending (Server fragen) → armed (Countdown, jetzt Handy sperren) →
 *  sent (raus, schau aufs Handy). `arrived` meldet der Rückweg, wenn der Test
 *  bei OFFENER App ankommt — dann zeigt das Handy bewusst keine System-Meldung.
 */
type TestState =
  | { phase: "idle" }
  | { phase: "sending" }
  | { phase: "armed"; kind: string; secondsLeft: number }
  | { phase: "sent"; kind: string }
  | { phase: "arrived"; kind: string; appVisible: boolean }
  | { phase: "error"; reason: string };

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
  const [content, setContent] = useState<NotifContentSettings>(loadNotifContentSettings);
  // 446f: Eigene Ruhezeiten + (nur Kind) die vom Verwalter gesetzten, schreibgeschützt.
  const [quiet, setQuiet] = useState<QuietHoursSettings>(loadQuietHours);
  const guardianQuiet = isChildAccount() ? loadGuardianQuietHours() : null;
  // 446e/448aq: Beim HOCHstellen (Anruf-Name an, oder Chat-Vorschau auf eine
  // mehr verratende Stufe) erst den Forensik-Hinweis bestätigen lassen. Diese
  // Stelle merkt sich, was ansteht.
  const [pendingConfirm, setPendingConfirm] = useState<
    { kind: "caller" } | { kind: "preview"; level: ChatPreviewLevel } | null
  >(null);
  const child = isChildAccount();
  // 989: Hat der Verwalter die Benachrichtigungen fürs Kind gesetzt, sind die
  // vier Grund-Schalter sichtbar, aber gesperrt (Hinweis darunter).
  const { locked: notifLocked } = useGuardianLock("notifications");
  // 650a: Auf der nativen Android-Hülle klingelt der eingehende Anruf am
  // GESPERRTEN Bildschirm nur, wenn die Full-Screen-Intent-Sonderberechtigung
  // (Android 14+) erteilt ist — sonst degradiert Android ihn zu einer stummen
  // Kopfzeilen-Meldung und der Sperrbildschirm bleibt dunkel. Beim Aktivieren der
  // Anruf-Benachrichtigung prüfen und, falls sie fehlt, das Nachholen anbieten.
  const [fsiMissing, setFsiMissing] = useState(false);
  useEffect(() => {
    if (!hasTauriAndroidShell()) return;
    let alive = true;
    const check = () => {
      void nativeCallReadiness().then((r) => {
        if (alive && r) setFsiMissing(!r.fullScreenIntent);
      });
    };
    check();
    // Kehrt der Nutzer von der System-Sonderseite zurück (App wieder sichtbar),
    // erneut prüfen — hat er die Berechtigung erteilt, verschwindet der Hinweis
    // von selbst, ohne die Seite neu öffnen zu müssen.
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
    // Auch nach dem Umschalten der Anruf-Benachrichtigung neu prüfen.
  }, [notif.calls]);

  // 956: Legt Android die App schlafen, geht eine wartende Nachricht nicht raus —
  // die Nachricht liegt beim Absender und fließt nur P2P. Wer die App vom
  // Akku-Sparen ausnimmt, wird seltener und weniger hart eingefroren. Die App
  // fragt beim Start EINMAL von selbst (battery-exemption.ts); hier steht der
  // Weg zum Nachholen, solange die Ausnahme fehlt. `null` = keine native Hülle
  // (Browser/PC kennen kein Akku-Sparen) → gar nichts zeigen.
  const [batteryUnrestricted, setBatteryUnrestricted] = useState<boolean | null>(null);
  useEffect(() => {
    if (!hasTauriAndroidShell()) return;
    let alive = true;
    const check = () => {
      void nativeBatteryUnrestricted().then((r) => { if (alive) setBatteryUnrestricted(r); });
    };
    check();
    // Kehrt der Nutzer aus den System-Einstellungen zurück, erneut prüfen — hat
    // er die Ausnahme erteilt, wird aus dem Hinweis von selbst die Bestätigung.
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  // 510l: Struktur A — aufklappbare Karten, nur eine gleichzeitig offen.
  const [openSection, setOpenSection] = useState<
    "basics" | "test" | "types" | "triggers" | "content" | "quiet" | null
  >(null);
  const toggleSection = (key: "basics" | "test" | "types" | "triggers" | "content" | "quiet") =>
    setOpenSection((cur) => (cur === key ? null : key));

  // ── Test-Benachrichtigung ─────────────────────────────────────────────────
  // Schickt eine ECHTE Meldung an das eigene Gerät (Weckruf über den Server und
  // zurück). Der Server wartet ein paar Sekunden, damit der Nutzer die App
  // zumachen/das Handy sperren kann — genau der Fall, den sonst niemand allein
  // prüfen kann.
  const [test, setTest] = useState<TestState>({ phase: "idle" });
  // Countdown nur zur Anzeige — gewartet wird beim Server. Läuft er ab, ist die
  // Meldung raus; ein hier verschluckter Tick verzögert also höchstens den Text.
  useEffect(() => {
    if (test.phase !== "armed") return;
    if (test.secondsLeft <= 0) {
      setTest({ phase: "sent", kind: test.kind });
      return;
    }
    const id = setTimeout(
      () => setTest({ phase: "armed", kind: test.kind, secondsLeft: test.secondsLeft - 1 }),
      1000,
    );
    return () => clearTimeout(id);
  }, [test]);
  // Rückweg: kommt der Test an, während die App offen ist, gibt es (richtiger-
  // weise) keine System-Meldung — dann sagt es die Seite.
  useEffect(
    () => onTestNotificationArrived((kind, appVisible) => setTest({ phase: "arrived", kind, appVisible })),
    [],
  );
  // Solange ein Test unterwegs ist, bleibt der Knopf gesperrt (kein Doppel-Test,
  // und der Server lässt ohnehin nur 3 pro Minute durch).
  const testRunning = test.phase === "sending" || test.phase === "armed";
  const testableKinds = enabledTestKinds(notif);
  const quietNow = isQuietHoursActive();
  const runTest = async () => {
    // 3412: der Test ist eine Nutzung — ohne Erlaubnis käme er nie an.
    askNotificationPermissionOnUse();
    setTest({ phase: "sending" });
    const result = await sendTestNotification();
    if (!result.ok || !result.kind) {
      setTest({ phase: "error", reason: result.reason ?? "unknown" });
      return;
    }
    setTest({
      phase: "armed",
      kind: result.kind,
      secondsLeft: Math.round((result.delayMs ?? TEST_NOTIFICATION_DELAY_MS) / 1000),
    });
  };
  const testErrorText = (reason: string) =>
    reason === "no_tokens"
      ? t("settings.notifTestErrorNoTokens")
      : reason === "rate_limit"
        ? t("settings.notifTestErrorRateLimit")
        : t("settings.notifTestErrorGeneric", { reason });
  // 459h (Aras): Das Hochstellen der Chat-Vorschau (Absender/Inhalt zeigen, läuft
  // über Google) ist ein Opt-in NUR für FSK-18-verifizierte Konten. Alle anderen
  // sehen die Auswahl gar nicht — sie bleiben auf der zuverlässig-anonymen
  // „Neue Nachricht". Die Datenschicht (effectiveChatPreviewLevel) erzwingt das
  // zusätzlich, falls lokal je eine höhere Stufe gespeichert wurde.
  const canRevealChat = chatPreviewOptInAllowed();

  const toggleNotif = (key: keyof NotifSettings) => {
    // 905w: Der Browser-Riegel gilt NUR im Browser/PWA. In der nativen Hülle
    // zeigt die Hülle die Meldungen selbst (POST_NOTIFICATIONS) — die
    // WebView bekommt die Web-Notification-Erlaubnis dort nie, meldet also
    // dauerhaft „denied". Ohne diese Ausnahme brach das Umschalten unten
    // still ab (`return`): Der Nutzer tippte auf „an", nichts wurde
    // gespeichert, nichts sagte ihm warum.
    // 3412: Dort fragt die Hülle die System-Erlaubnis beim Einschalten selbst.
    if (key === "push" && !notif.push && isNativeShell()) askSystemNotificationPermission();
    if (key === "push" && !notif.push && !isNativeShell() && "Notification" in window) {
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

  /**
   * Täglicher Anstupser — der Schalter muss den Plan SOFORT nachziehen.
   *
   * Ohne das bliebe beim Ausschalten alles liegen, was schon eingeplant ist:
   * Der Android-Wecker klingelt aus dem gespiegelten Plan heraus, nicht aus der
   * Einstellung. Der Nutzer hätte also abgeschaltet und trotzdem weiter jeden
   * Mittag den Schwall bekommen. `rescheduleAllTaskNudges` räumt bei „aus" alles
   * unter der Vorsilbe `task:` und plant bei „an" neu.
   */
  const toggleTaskNudges = () => {
    const next = { ...notif, taskNudges: !notif.taskNudges };
    setNotif(next);
    saveNotifSettings(next);
    rescheduleAllTaskNudges(loadTasks()).catch(() => {});
    window.dispatchEvent(new CustomEvent("aregoland:notifications-changed"));
  };

  const toggleTrigger = (key: PushTriggerKey) => {
    const next = { ...triggers, [key]: !triggers[key] };
    setTriggers(next);
    savePushTriggerSettings(next);
  };

  // 446e/448aq: Inhalts-Auswahl persistieren.
  const persistContent = (next: NotifContentSettings) => {
    setContent(next);
    saveNotifContentSettings(next);
  };
  // Anruf-Name: AUSschalten sofort; EINschalten über den Forensik-Hinweis.
  const toggleCallerName = () => {
    if (!content.caller_name) setPendingConfirm({ kind: "caller" });
    else persistContent({ ...content, caller_name: false });
  };
  // Chat-Vorschau: auf eine MEHR verratende Stufe geht über den Forensik-Hinweis;
  // gleich bleiben oder runterstufen (weniger verraten) ist sofort.
  const chooseChatPreview = (level: ChatPreviewLevel) => {
    const raising =
      CHAT_PREVIEW_ORDER.indexOf(level) > CHAT_PREVIEW_ORDER.indexOf(content.chat_preview);
    if (raising) setPendingConfirm({ kind: "preview", level });
    else persistContent({ ...content, chat_preview: level });
  };
  const applyConfirm = () => {
    if (!pendingConfirm) return;
    if (pendingConfirm.kind === "caller") persistContent({ ...content, caller_name: true });
    else persistContent({ ...content, chat_preview: pendingConfirm.level });
    setPendingConfirm(null);
  };

  const toggleItems: { key: keyof NotifSettings; label: string; desc: string }[] = [
    { key: "push", label: t("settings.notifPush"), desc: t("settings.notifPushDesc") },
    { key: "messages", label: t("settings.notifMessages"), desc: t("settings.notifMessagesDesc") },
    { key: "calls", label: t("settings.notifCalls"), desc: t("settings.notifCallsDesc") },
    { key: "sounds", label: t("settings.notifSounds"), desc: t("settings.notifSoundsDesc") },
  ];

  // 746 (B5): Per-Typ-Schalter für die Hintergrund-Anzeige der neuen Weck-Typen.
  const typeItems: { key: keyof NotifSettings; label: string; desc: string }[] = [
    { key: "contact", label: t("settings.notifTypeContact"), desc: t("settings.notifTypeContactDesc") },
    { key: "calendar", label: t("settings.notifTypeCalendar"), desc: t("settings.notifTypeCalendarDesc") },
    { key: "task", label: t("settings.notifTypeTask"), desc: t("settings.notifTypeTaskDesc") },
    { key: "list", label: t("settings.notifTypeList"), desc: t("settings.notifTypeListDesc") },
    // 873f: neue Kategorien — Datei, Kreis-Moment, Familie, Haus/Raum, Erinnerung.
    { key: "files", label: t("settings.notifTypeFiles"), desc: t("settings.notifTypeFilesDesc") },
    // 3313: the `moments` switch covers everything new in the circle, the
    // `family` switch the reports of a child one manages (same keys as before).
    { key: "moments", label: t("settings.notifTypeCircle"), desc: t("settings.notifTypeCircleDesc") },
    { key: "family", label: t("settings.notifTypeChild"), desc: t("settings.notifTypeChildDesc") },
    { key: "spaces", label: t("settings.notifTypeSpaces"), desc: t("settings.notifTypeSpacesDesc") },
    { key: "reminders", label: t("settings.notifTypeReminders"), desc: t("settings.notifTypeRemindersDesc") },
  ];

  const triggerItems: { key: PushTriggerKey; label: string; desc: string }[] = [
    { key: "task_member_done", label: t("settings.notifTaskMemberDone"), desc: t("settings.notifTaskMemberDoneDesc") },
    { key: "task_member_snoozed", label: t("settings.notifTaskMemberSnoozed"), desc: t("settings.notifTaskMemberSnoozedDesc") },
    { key: "list_item_member_done", label: t("settings.notifListItemMemberDone"), desc: t("settings.notifListItemMemberDoneDesc") },
    { key: "task_threshold_reached", label: t("settings.notifTaskThresholdReached"), desc: t("settings.notifTaskThresholdReachedDesc") },
    { key: "task_parent_auto_done", label: t("settings.notifTaskParentAutoDone"), desc: t("settings.notifTaskParentAutoDoneDesc") },
    { key: "task_member_reported", label: t("settings.notifTaskMemberReported"), desc: t("settings.notifTaskMemberReportedDesc") },
    { key: "task_approval_decided", label: t("settings.notifTaskApprovalDecided"), desc: t("settings.notifTaskApprovalDecidedDesc") },
  ];

  const chatPreviewOptions: RadioCardOption<ChatPreviewLevel>[] = [
    { value: "none", label: t("settings.notifChatPreviewNone"), description: t("settings.notifChatPreviewNoneDesc") },
    { value: "sender", label: t("settings.notifChatPreviewSender"), description: t("settings.notifChatPreviewSenderDesc") },
    { value: "full", label: t("settings.notifChatPreviewFull"), description: t("settings.notifChatPreviewFullDesc") },
  ];

  const visibleTriggerItems = child
    ? triggerItems.filter((it) => CHILD_ALLOWED_TRIGGERS.includes(it.key))
    : triggerItems;

  // Aufgabe 316d: Push gilt nur als „an“, wenn auch die Browser-Erlaubnis vorliegt.
  // So zeigt der Schalter bei verweigerter Erlaubnis ehrlich „aus“ statt „an“.
  // 905w: In der nativen Hülle ist die Web-Erlaubnis bedeutungslos (die Hülle
  // zeigt selbst an) — sonst stünde der Schalter dort dauerhaft auf „aus",
  // egal was gespeichert ist.
  const pushBlocked = !isNativeShell() && ("Notification" in window)
    && Notification.permission === "denied";

  // 1336 (**P14**): Kann dieses Gerät überhaupt etwas anzeigen? Aras hatte auf
  // dem PC sechs Schalter auf „an" und bekam nie eine Meldung. Den roten Hinweis
  // dazu gab es schon — aber er steckte in der Karte „Grundeinstellungen", und
  // die ist beim Öffnen ZU (`openSection` startet auf `null`). Er stand also
  // hinter einem Klick, den niemand macht, der glaubt, es sei alles an.
  //
  // Darum steht der Grund jetzt GANZ OBEN, offen, noch vor den Karten — dort,
  // wo der Nutzer hinsieht. Er nennt, was los ist, und wer es auflösen kann:
  // der Mensch (Browser-Erlaubnis) oder wir (fehlender Weck-Weg).
  // Der Stand wird bei jedem Rendern frisch gelesen — er kann sich aber ändern,
  // ohne dass React davon erfährt: Der Nutzer erlaubt Meldungen im Browser-Dialog
  // oder in den Browser-Einstellungen, und `Notification.permission` springt um.
  // Ohne einen Anstoß bliebe der Hinweis dann stehen, obwohl er erledigt ist —
  // und der Nutzer, der gerade getan hat, worum wir ihn gebeten haben, sähe
  // weiter „geht nicht". Zwei Anstöße: unser eigenes Melde-Ereignis (nach der
  // Erlaubnis-Abfrage) und die Rückkehr zur App (Erlaubnis in den Browser-
  // Einstellungen umgestellt) — dasselbe Muster wie beim Vollbild-Hinweis oben.
  const [capTick, setCapTick] = useState(0);
  useEffect(() => {
    // 3547: In der Handy-Hülle sagt die Hülle selbst, ob sie melden darf —
    // erst messen, dann neu zeichnen.
    let alive = true;
    const refresh = () => {
      void refreshShellNotifPermission().then(() => { if (alive) setCapTick((n) => n + 1); });
    };
    refresh();
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    window.addEventListener("aregoland:notifications-changed", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.removeEventListener("aregoland:notifications-changed", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  void capTick; // nur der Anstoß zum Neu-Rendern; gelesen wird direkt unten.
  const cap = notifCapability();
  const deadReason = cap.reason;
  // 3547: In der Handy-Hülle hilft nach einer Ablehnung nur die Einstellungs-
  // Seite des Handys — eigener Satz, eigener Knopf.
  const shell = isNativeShell();
  const deadText =
    deadReason === "permission-denied" ? t(shell ? "settings.notifDeadDeniedPhone" : "settings.notifDeadDenied")
    : deadReason === "permission-default" ? t("settings.notifDeadDefault")
    : deadReason === "no-wake-channel" ? t("settings.notifDeadNoWake")
    : deadReason === "unsupported" ? t("settings.notifDeadUnsupported")
    : null;
  const masterOn = notif.push && !pushBlocked;
  const effectiveChecked = (key: keyof NotifSettings) => (key === "push" ? masterOn : notif[key]);

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("settings.notifications")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">

          {/* 3642bt (card 0.134.4): a change the full store refused still takes
              effect (it lies on the catch shelf) — this says it is not stored. */}
          <StorageFailureNotice
            keys={NOTIFICATIONS_STORAGE_KEYS}
            title={t("settings.notifStorageFullTitle")}
            fullBody={t("settings.notifStorageFullBody")}
          />

          {/* 1336 (**P14**): Der Grund steht dort, wo es nicht geht — offen,
              über allem, und er bleibt stehen, bis er behoben ist. Bei
              „no-wake-channel" ist es kein Fehler des Nutzers, sondern eine
              Lücke bei uns: dann warnend statt rot, und ohne Handlungs-Knopf,
              denn er kann nichts tun. Bei „noch nicht gefragt" steht der Knopf
              dabei, der genau das nachholt. */}
          {deadText && (
            <NoticeBox
              tone={deadReason === "no-wake-channel" ? "warning" : "danger"}
              icon={<BellRing size={16} aria-hidden="true" />}
            >
              <div className="space-y-2">
                <p className="font-semibold">
                  {deadReason === "no-wake-channel"
                    ? t("settings.notifDeadTitleNoWake")
                    : t("settings.notifDeadTitle")}
                </p>
                <p>{deadText}</p>
                {deadReason === "permission-default" && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      if (shell) {
                        askSystemNotificationPermission();
                        return;
                      }
                      Notification.requestPermission().then(() => {
                        window.dispatchEvent(new CustomEvent("aregoland:notifications-changed"));
                      });
                    }}
                  >
                    {t("settings.notifDeadDefaultAction")}
                  </Button>
                )}
                {deadReason === "permission-denied" && shell && (
                  <Button variant="primary" size="sm" onClick={nativeOpenNotificationSettings}>
                    {t("settings.notifDeadDeniedPhoneAction")}
                  </Button>
                )}
              </div>
            </NoticeBox>
          )}

          {/* 510l: Grundeinstellungen — Master-Schalter + die drei Kanäle. */}
          <CollapsibleSection
            variant="card"
            title={t("settings.notifBasicsTitle")}
            leading={<SectionTile icon={Bell} tone="violet" />}
            isOpen={openSection === "basics"}
            onToggle={() => toggleSection("basics")}
          >
            <div className="p-3 space-y-3">
              {/* 989: Genau diese vier Schalter setzt der Verwalter beim Kind
                  (guardian-settings 'notifications'). Hat er sie gesetzt, stehen
                  sie sichtbar da, sind aber gesperrt — mit Hinweis darunter. */}
              {toggleItems.map(({ key, label, desc }) => (
                <SettingRow
                  key={key}
                  title={label}
                  description={desc}
                  checked={effectiveChecked(key)}
                  onChange={() => toggleNotif(key)}
                  disabled={notifLocked}
                />
              ))}
              <GuardianLockNotice kategorie="notifications" />
              {/* 1336: Der frühere rote Hinweis „im Browser blockiert" stand
                  genau hier — in einer Karte, die beim Öffnen zu ist. Er sagt
                  jetzt dasselbe ganz oben auf der Seite und offen; ihn hier
                  stehen zu lassen hieße, dieselbe Ansage zweimal zu machen. */}
              {/* 650a: Anruf am gesperrten Bildschirm braucht die Vollbild-
                  Sonderberechtigung (Android 14+). Fehlt sie, erklären und den
                  Nutzer direkt auf die System-Sonderseite schicken. */}
              {masterOn && notif.calls && fsiMissing && (
                <NoticeBox tone="warning" icon={<PhoneCall size={16} aria-hidden="true" />}>
                  <div className="space-y-2">
                    <p>{t("settings.notifCallFullScreenHint")}</p>
                    <Button
                      variant="warn"
                      size="sm"
                      onClick={() => nativeOpenFullScreenIntentSettings()}
                    >
                      {t("settings.notifCallFullScreenAction")}
                    </Button>
                  </div>
                </NoticeBox>
              )}
              {/* 956: Akku-Ausnahme. Ohne sie legt Android die App schlafen und
                  eine wartende Nachricht geht erst beim nächsten Öffnen raus.
                  Hängt bewusst NICHT am Benachrichtigungs-Schalter: Es geht um
                  die Zustellung selbst, nicht um Meldungen. */}
              {batteryUnrestricted === false && (
                <NoticeBox tone="warning" icon={<BatteryWarning size={16} aria-hidden="true" />}>
                  <div className="space-y-2">
                    <p>{t("settings.notifBatteryHint")}</p>
                    <Button
                      variant="warn"
                      size="sm"
                      onClick={() => nativeRequestBatteryUnrestricted()}
                    >
                      {t("settings.notifBatteryAction")}
                    </Button>
                  </div>
                </NoticeBox>
              )}
              {/* Bewusst der neutrale Ton: „ist erledigt" ist eine Information,
                  keine Warnung — und NoticeBox kennt (0 App Module.md 0.1) nur
                  info/accent/warning/danger. Keine neue Variante im Screen. */}
              {batteryUnrestricted === true && (
                <NoticeBox tone="info" icon={<CheckCircle2 size={16} aria-hidden="true" />}>
                  {t("settings.notifBatteryDone")}
                </NoticeBox>
              )}
            </div>
          </CollapsibleSection>

          {/* Test-Benachrichtigung: schickt eine ECHTE Meldung an das eigene
                Gerät — denselben Weg wie eine normale (Weckruf über den Server
                und zurück). Mit Vorlauf, damit der Nutzer das Handy sperren und
                den Sperrbildschirm prüfen kann. */}
          <CollapsibleSection
            variant="card"
            title={t("settings.notifTestTitle")}
            leading={<SectionTile icon={Send} tone="green" />}
            isOpen={openSection === "test"}
            onToggle={() => toggleSection("test")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">
                {t("settings.notifTestDesc", { seconds: Math.round(TEST_NOTIFICATION_DELAY_MS / 1000) })}
              </p>

              <ActionRow
                icon={<Send size={18} aria-hidden="true" />}
                iconTone="accent"
                title={t("settings.notifTestRowTitle")}
                subtitle={t("settings.notifTestRowSubtitle", {
                  seconds: Math.round(TEST_NOTIFICATION_DELAY_MS / 1000),
                })}
                actionLabel={testRunning ? t("settings.notifTestActionRunning") : t("settings.notifTestAction")}
                actionAriaLabel={t("settings.notifTestActionAria")}
                actionVariant="primary"
                onAction={() => { void runTest(); }}
                disabled={!masterOn || testableKinds.length === 0 || testRunning}
                disabledHint={
                  !masterOn
                    ? t("settings.notifTestPushOff")
                    : testableKinds.length === 0
                      ? t("settings.notifTestAllOff")
                      : undefined
                }
              />

              {/* Stand des Tests. `aria-live`, damit Screenreader den Wechsel
                  (Countdown → raus → angekommen) vorlesen, ohne dass der Nutzer
                  suchen muss. */}
              <div aria-live="polite">
                {test.phase === "armed" && (
                  <StatusCard
                    tone="accent"
                    icon={<Hourglass size={18} aria-hidden="true" />}
                    title={t("settings.notifTestArmedTitle")}
                    description={t("settings.notifTestArmedDesc", {
                      seconds: test.secondsLeft,
                      type: testKindLabel(test.kind),
                    })}
                  />
                )}
                {test.phase === "sent" && (
                  <StatusCard
                    tone="accent"
                    icon={<BellRing size={18} aria-hidden="true" />}
                    title={t("settings.notifTestSentTitle")}
                    description={t("settings.notifTestSentDesc", { type: testKindLabel(test.kind) })}
                  />
                )}
                {test.phase === "arrived" && (
                  <StatusCard
                    tone="accent"
                    icon={<CheckCircle2 size={18} aria-hidden="true" />}
                    title={t("settings.notifTestArrivedTitle")}
                    description={
                      test.appVisible
                        ? t("settings.notifTestArrivedDesc", { type: testKindLabel(test.kind) })
                        : t("settings.notifTestArrivedClosedDesc", { type: testKindLabel(test.kind) })
                    }
                  />
                )}
                {test.phase === "error" && (
                  <StatusCard
                    tone="danger"
                    icon={<AlertTriangle size={18} aria-hidden="true" />}
                    title={t("settings.notifTestErrorTitle")}
                    description={testErrorText(test.reason)}
                  />
                )}
              </div>

              {/* Die drei Fälle, in denen ein Test NICHTS zeigen würde — vorher
                  sagen, statt den Nutzer raten zu lassen, ob etwas kaputt ist. */}
              {!masterOn && (
                <NoticeBox tone="warning">{t("settings.notifTestPushOff")}</NoticeBox>
              )}
              {masterOn && testableKinds.length === 0 && (
                <NoticeBox tone="warning">{t("settings.notifTestAllOff")}</NoticeBox>
              )}
              {masterOn && quietNow && (
                <NoticeBox tone="info" icon={<Moon size={16} aria-hidden="true" />}>
                  {t("settings.notifTestQuietHint")}
                </NoticeBox>
              )}
            </div>
          </CollapsibleSection>

          {/* 746 (B5): Per-Typ-Schalter — steuert, ob bei geschlossener App eine
                Benachrichtigung für Kontakt-Anfragen / Termine / Aufgaben / Listen
                erscheint. Gesperrt, wenn der Master-Schalter aus ist. */}
          <CollapsibleSection
            variant="card"
            title={t("settings.notifTypesTitle")}
            leading={<SectionTile icon={BellRing} tone="teal" />}
            isOpen={openSection === "types"}
            onToggle={() => toggleSection("types")}
          >
            <div className={`p-3 space-y-3 ${masterOn ? "" : "opacity-60"}`}>
              <p className="text-xs text-fg-muted">{t("settings.notifTypesDesc")}</p>
              {typeItems.map(({ key, label, desc }) => (
                <SettingRow
                  key={key}
                  title={label}
                  description={desc}
                  checked={notif[key]}
                  onChange={() => toggleNotif(key)}
                  disabled={!masterOn}
                />
              ))}
              {/* 3328k: answer a contact request in its notice — default off (Aras 3328j). */}
              <SettingRow
                title={t("settings.notifRequestActions")}
                description={t("settings.notifRequestActionsDesc")}
                checked={notif.requestActions}
                onChange={() => toggleNotif("requestActions")}
                disabled={!masterOn || !notif.contact}
              />
            </div>
          </CollapsibleSection>

          {/* 510l: Aufgaben-Benachrichtigungen — die Auslöser, gesperrt wenn der
                Master-Schalter aus ist. */}
          <CollapsibleSection
            variant="card"
            title={t("settings.notifTaskTriggersTitle")}
            leading={<SectionTile icon={ListChecks} tone="blue" />}
            isOpen={openSection === "triggers"}
            onToggle={() => toggleSection("triggers")}
          >
            <div className={`p-3 space-y-3 ${masterOn ? "" : "opacity-60"}`}>
              <p className="text-xs text-fg-muted">{t("settings.notifTaskTriggersDesc")}</p>
              {visibleTriggerItems.map(({ key, label, desc }) => (
                <SettingRow
                  key={key}
                  title={label}
                  description={desc}
                  checked={triggers[key]}
                  onChange={() => toggleTrigger(key)}
                  disabled={!masterOn}
                />
              ))}
              {/* Support #101: Der tägliche Anstupser (11 Uhr, einer je offener
                  Aufgabe) wurde ungefragt geplant — es gab keinen Schalter, mit
                  dem man ihn hätte einschalten ODER abstellen können. Jetzt
                  liegt er hier, Default aus. */}
              <SettingRow
                title={t("settings.notifTaskNudges")}
                description={t("settings.notifTaskNudgesDesc")}
                checked={notif.taskNudges}
                onChange={toggleTaskNudges}
                disabled={!masterOn}
              />
              {child && (
                <p className="text-xs text-fg-muted">{t("settings.notifTaskTriggersChildHint")}</p>
              )}
            </div>
          </CollapsibleSection>

          {/* 510l: Inhalts-Einstellungen — Anruf-Name + (nur FSK-18) Chat-Vorschau. */}
          <CollapsibleSection
            variant="card"
            title={t("settings.notifContentTitle")}
            leading={<SectionTile icon={MessageSquare} tone="amber" />}
            isOpen={openSection === "content"}
            onToggle={() => toggleSection("content")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t("settings.notifContentDesc")}</p>

              {/* Anruf-Name bleibt EIN Schalter (an/aus). */}
              <SettingRow
                title={t("settings.notifContentCallerName")}
                description={t("settings.notifContentCallerNameDesc")}
                checked={content.caller_name}
                onChange={toggleCallerName}
              />

              {/* Termin-Name in der Erinnerung. Eigener Schalter, NICHT an die
                  Chat-Vorschau gekoppelt: Der Termin ist eigener Inhalt und
                  liegt schon auf dem Gerät — es läuft nichts über Google, darum
                  auch keine FSK-Schranke. Default aus (Aras-Entscheidung). */}
              <SettingRow
                title={t("settings.notifContentReminderTitle")}
                description={t("settings.notifContentReminderTitleDesc")}
                checked={notif.reminderTitle}
                onChange={() => toggleNotif("reminderTitle")}
              />

              {/* 2944d #13: Namen im Alltag-Widget (nur Android-Hülle, nur dort
                  gibt es das Widget). Default aus (Aras-Entscheidung). Beim Kind
                  mit vom Verwalter festgelegten Benachrichtigungen gesperrt. */}
              {hasTauriAndroidShell() && (
                <SettingRow
                  title={t("settings.notifContentWidgetTitles")}
                  description={t("settings.notifContentWidgetTitlesDesc")}
                  checked={notif.widgetTitles && !(child && notifLocked)}
                  onChange={() => toggleNotif("widgetTitles")}
                  disabled={child && notifLocked}
                />
              )}

              {/* 459h: Chat-Vorschau-Auswahl (sender/full → über Google) NUR für
                  FSK-18-Konten. Alle anderen sehen sie gar nicht und bleiben auf
                  der zuverlässig-anonymen „Neue Nachricht". */}
              {canRevealChat && (
                <div className="space-y-2 pt-1 border-t border-line">
                  <div>
                    <div className="text-sm font-medium text-fg">{t("settings.notifChatPreviewTitle")}</div>
                    <p className="text-xs text-fg-muted mt-0.5">{t("settings.notifChatPreviewDesc")}</p>
                  </div>
                  <RadioCardGroup
                    options={chatPreviewOptions}
                    value={content.chat_preview}
                    onChange={chooseChatPreview}
                    ariaLabel={t("settings.notifChatPreviewTitle")}
                  />
                  <NoticeBox tone="warning" icon={<ShieldAlert size={16} aria-hidden="true" />}>
                    {t("settings.notifContentForensicHint")}
                  </NoticeBox>
                </div>
              )}
            </div>
          </CollapsibleSection>

          {/* 510l: Ruhezeiten — der bestehende Editor sitzt im Karten-Inhalt
                (kein kanonischer Ersatz für den Zeitfenster-Editor). */}
          <CollapsibleSection
            variant="card"
            title={t("settings.quietHoursTitle")}
            leading={<SectionTile icon={Moon} tone="indigo" />}
            isOpen={openSection === "quiet"}
            onToggle={() => toggleSection("quiet")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t("settings.quietHoursDesc")}</p>
              <QuietHoursEditor
                value={quiet}
                onChange={(next) => { setQuiet(next); saveQuietHours(next); }}
                t={t}
              />
              {/* 989: Hinweis kommt aus dem gemeinsamen Baustein (mit Namen des
                  Verwalters); die Fenster darunter bleiben schreibgeschützt. */}
              <GuardianLockNotice kategorie="quiet_hours" />
              {guardianQuiet && guardianQuiet.enabled && guardianQuiet.windows.length > 0 && (
                <>
                  <SettingsCard padding="md">
                    <ul className="space-y-1.5">
                      {guardianQuiet.windows.map((w) => (
                        <li key={w.id} className="text-sm text-fg">
                          <span className="font-medium">{w.label || t("settings.quietHoursUnnamed")}</span>
                          <span className="text-fg-muted"> · {w.start}–{w.end} · {w.days.map((d) => t("settings.quietDaysShort").split(",")[d]).join(" ")}</span>
                        </li>
                      ))}
                    </ul>
                  </SettingsCard>
                </>
              )}
            </div>
          </CollapsibleSection>

        </div>
      </div>

      <ConfirmDialog
        open={pendingConfirm !== null}
        onOpenChange={(o) => { if (!o) setPendingConfirm(null); }}
        title={t("settings.notifContentConfirmTitle")}
        description={t("settings.notifContentConfirmBody")}
        confirmLabel={t("settings.notifContentConfirmOk")}
        onConfirm={applyConfirm}
      />
    </div>
  );
}
