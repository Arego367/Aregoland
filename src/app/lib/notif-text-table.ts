/**
 * The texts a notification carries while the app is closed (2958).
 *
 * Two background paths build notifications without a living page: the web
 * service worker (src/sw.ts) and the Android shell (WakeupNotifier,
 * IncomingCallNotifier, MissedCallNotifier, CallForegroundService). Neither
 * sees the i18n bundle. The page therefore pushes the texts of its current
 * language to both (notif-texts.ts); both fall back to the German below when
 * nothing has been pushed yet or a key is missing.
 *
 * ONE table for both receivers. The key is the Android string resource name
 * (desktop/tauri-plugin-aregolandnative/android/src/main/res/values/*.xml) —
 * the shell looks a pushed text up by the name of the resource it would
 * otherwise read. Keys starting with `sw_` exist only in the service worker.
 *
 * A placeholder is written `%1$s` in what is pushed (Android's format), never
 * `{{name}}`: the page fills the i18n placeholder with `%1$s` before pushing.
 *
 * No imports: the service worker pulls this file in, and nothing of the page
 * may come with it.
 */

export interface NotifTextSource {
  /** i18n key the page reads the text from. */
  i18n: string;
  /** Name of the i18n placeholder that becomes `%1$s`. */
  arg?: string;
  /** German fallback — word for word what the receivers show without a push. */
  de: string;
}

export const NOTIF_TEXT_TABLE = {
  // 6785: what the Android shell says before it ends on a rooted device.
  rooted_browser_only: { i18n: "notifBackground.rootedBrowserOnly", de: "Aregoland läuft auf gerooteten Geräten nur im Browser." },
  // Generic, content-free text per wakeup kind (746 B4).
  wakeup_text_message: { i18n: "settings.notifTestKindMessage", de: "Neue Nachricht" },
  wakeup_text_file: { i18n: "settings.notifTestKindFile", de: "Neue Datei" },
  wakeup_text_contact: { i18n: "settings.notifTestKindContact", de: "Neue Kontakt-Anfrage" },
  wakeup_text_calendar: { i18n: "settings.notifTestKindCalendar", de: "Neuer Termin" },
  wakeup_text_task: { i18n: "settings.notifTestKindTask", de: "Neue Aufgabe" },
  wakeup_text_list: { i18n: "settings.notifTestKindList", de: "Neuer Listen-Eintrag" },
  // 3313: `moment` carries everything new in the circle (moments, the group
  // areas, pocket money, points) and the tap opens Kreis; `family`/`guardian`
  // is the child→guardian report alone and opens „Familie & Kinder".
  wakeup_text_moment: { i18n: "settings.notifTestKindCircle", de: "Neues im Kreis" },
  wakeup_text_space: { i18n: "settings.notifTestKindSpace", de: "Neues aus dem Haus" },
  wakeup_text_family: { i18n: "settings.notifTestKindChild", de: "Neue Meldung zu deinem Kind" },
  wakeup_text_guardian: { i18n: "settings.notifTestKindChild", de: "Neue Meldung zu deinem Kind" },
  wakeup_text_reminder: { i18n: "settings.notifTestKindReminder", de: "Erinnerung" },
  // 5562: the Nest woke its owner's device — the same line as the page's own notice.
  wakeup_text_nest: { i18n: "cloud.nestPage.noticeTitle", de: "Dein Nest braucht deine Aufmerksamkeit" },
  // 3407: the one neutral line of the Apple wake-up (the kind travels sealed).
  wakeup_text_generic: { i18n: "notifBackground.quietBody", de: "Es liegt etwas für dich an." },
  wakeup_test_title: { i18n: "notifBackground.testTitle", de: "Test-Benachrichtigung" },
  wakeup_test_body: { i18n: "notifBackground.testBody", arg: "type", de: "Nur ein Test · %1$s" },
  // Android notification channels (system settings, long press on a notification).
  wakeup_messages_channel_name: { i18n: "notifBackground.channelMessages", de: "Nachrichten" },
  wakeup_messages_channel_desc: { i18n: "notifBackground.channelMessagesDesc", de: "Zeigt neue Nachrichten und Dateien — auch bei geschlossener App." },
  wakeup_updates_channel_name: { i18n: "notifBackground.channelUpdates", de: "Aktualisierungen" },
  wakeup_updates_channel_desc: { i18n: "notifBackground.channelUpdatesDesc", de: "Neue Termine, Aufgaben, Listen und Kontakt-Anfragen." },
  wakeup_reminders_channel_name: { i18n: "notifBackground.channelReminders", de: "Erinnerungen" },
  wakeup_reminders_channel_desc: { i18n: "notifBackground.channelRemindersDesc", de: "Erinnert an Termine und Aufgaben zur gewählten Zeit." },
  wakeup_messages_silent_channel_name: { i18n: "notifBackground.channelMessagesSilent", de: "Nachrichten (leise)" },
  wakeup_updates_silent_channel_name: { i18n: "notifBackground.channelUpdatesSilent", de: "Aktualisierungen (leise)" },
  wakeup_reminders_silent_channel_name: { i18n: "notifBackground.channelRemindersSilent", de: "Erinnerungen (leise)" },
  // Calls.
  call_channel_name: { i18n: "notifBackground.channelCalls", de: "Anrufe" },
  call_channel_desc: { i18n: "notifBackground.channelCallsDesc", de: "Klingelt bei eingehenden Anrufen — auch auf dem Sperrbildschirm." },
  call_incoming_title: { i18n: "call.incomingAudio", de: "Eingehender Anruf" },
  call_incoming_title_video: { i18n: "call.incomingVideo", de: "Eingehender Videoanruf" },
  call_incoming_video_label: { i18n: "notifBackground.callVideoLabel", de: "Videoanruf" },
  call_incoming_audio_label: { i18n: "notifBackground.callAudioLabel", de: "Sprachanruf" },
  call_accept: { i18n: "call.accept", de: "Annehmen" },
  call_decline: { i18n: "call.reject", de: "Ablehnen" },
  call_decline_message: { i18n: "call.rejectWithMessage", de: "Mit Nachricht ablehnen" },
  call_locked_hint: { i18n: "notifBackground.callLockedHint", de: "Annehmen oder ablehnen — ohne das Gerät zu entsperren." },
  call_connecting: { i18n: "notifBackground.callConnecting", de: "Verbindung wird aufgebaut …" },
  missed_call_channel_name: { i18n: "notifBackground.channelMissedCalls", de: "Verpasste Anrufe" },
  missed_call_channel_desc: { i18n: "notifBackground.channelMissedCallsDesc", de: "Zeigt einen verpassten Anruf — ohne Klingeln, auch auf dem Sperrbildschirm." },
  missed_call_title: { i18n: "call.logMissed", de: "Verpasster Anruf" },
  missed_call_title_video: { i18n: "call.logMissedVideo", de: "Verpasster Videoanruf" },
  missed_call_from: { i18n: "notifBackground.missedCallFrom", arg: "name", de: "Verpasster Anruf von %1$s" },
  missed_call_from_video: { i18n: "notifBackground.missedCallFromVideo", arg: "name", de: "Verpasster Videoanruf von %1$s" },
  call_ongoing_channel_name: { i18n: "notifBackground.channelOngoingCall", de: "Laufender Anruf" },
  call_ongoing_channel_desc: { i18n: "notifBackground.channelOngoingCallDesc", de: "Hält den Anruf am Leben, solange er läuft — auch bei gesperrtem Gerät." },
  call_ongoing_title: { i18n: "notifBackground.callOngoing", de: "Anruf läuft" },
  // 5059: the screen share's foreground service in the Android app (ScreenShareService).
  screen_share_ongoing_title: { i18n: "call.screenShareActive", de: "Bildschirm wird geteilt" },
  // 5059b: the button of the Android app's picture-in-picture window while sharing.
  screen_share_stop: { i18n: "call.screenShareStop", de: "Teilen beenden" },
  // 5060bb (Aras Q954): the reason in the iPhone's own end note of the broadcast.
  screen_share_ended: { i18n: "call.screenShareEnded", de: "Teilen in Aregoland beendet." },
  // 4892s: the short foreground service of a wake-up (WakeFetchService).
  wake_fetch_channel_name: { i18n: "notifBackground.channelWakeFetch", de: "Abholen im Hintergrund" },
  wake_fetch_channel_desc: { i18n: "notifBackground.channelWakeFetchDesc", de: "Kurz sichtbar, während Aregoland Neues abholt. Du kannst sie ausschalten, Neues kommt trotzdem an." },
  wake_fetch_title: { i18n: "notifBackground.wakeFetch", de: "Neues wird geladen" },
  // 6145ap (Aras Q1537): the second line under the title.
  wake_fetch_body: { i18n: "notifBackground.wakeFetchBody", de: "Verschwindet gleich von selbst." },
  // 6785: windows and widgets Android draws for the app — vault, passkeys, weather.
  call_channel_silent_name: { i18n: "notifBackground.channelCallsSilent", de: "Anrufe (Ruhezeit)" },
  call_channel_silent_desc: { i18n: "notifBackground.channelCallsSilentDesc", de: "Zeigt eingehende Anrufe in deinen Ruhezeiten — ohne Klingelton und Vibration." },
  autofill_code_for: { i18n: "phoneSystem.codeFor", arg: "name", de: "2FA-Code für %1$s" },
  autofill_confirm_title: { i18n: "phoneSystem.confirmFill", de: "Aregoland: Ausfüllen bestätigen" },
  autofill_use_screen_lock: { i18n: "phoneSystem.useScreenLock", de: "Displaysperre verwenden" },
  passkey_account: { i18n: "dashboard.passwords", de: "Tresor" },
  passkey_create_description: { i18n: "phoneSystem.passkeySaved", de: "Der Passkey landet in deinem Aregoland-Tresor, auf allen deinen Geräten." },
  passkey_get_title: { i18n: "phoneSystem.confirmSignIn", de: "Aregoland: Anmelden bestätigen" },
  passkey_create_title: { i18n: "phoneSystem.createPasskey", de: "Aregoland: Passkey anlegen" },
  weather_widget_setup: { i18n: "dashboard.weatherTeaserHint", de: "Standort wählen" },
  weather_widget_loading: { i18n: "weather.loading", de: "Wird geladen …" },
  weather_widget_today: { i18n: "weather.today", de: "Heute" },
  weather_widget_updated: { i18n: "day.widget.updated", arg: "time", de: "aktualisiert %1$s" },
  // Service worker only.
  sw_call_body: { i18n: "notifBackground.callBody", de: "Jemand möchte mit dir sprechen." },
  sw_quiet_body: { i18n: "notifBackground.quietBody", de: "Es liegt etwas für dich an." },
  sw_deliver_body: { i18n: "notifBackground.deliverBody", de: "Eine Nachricht von dir wartet noch darauf, zugestellt zu werden." },
  sw_locked_title: { i18n: "notifBackground.lockedTitle", de: "Aregoland ist gesperrt" },
  sw_locked_body: { i18n: "notifBackground.lockedBody", de: "Dieses Gerät wurde aus dem Konto entfernt." },
  sw_test_fallback: { i18n: "notifBackground.testFallback", de: "Weckruf" },
} satisfies Record<string, NotifTextSource>;

export type NotifTextKey = keyof typeof NOTIF_TEXT_TABLE;
export type NotifTexts = Record<NotifTextKey, string>;

/** The German texts — what both receivers show until the page has pushed. */
export const NOTIF_TEXT_DEFAULTS = Object.fromEntries(
  Object.entries(NOTIF_TEXT_TABLE).map(([k, v]) => [k, v.de]),
) as NotifTexts;

/**
 * 4454bd (ceo 4454be): what the page pushes is already merged — the merge
 * (known keys, non-empty, within the limit, the placeholder kept) is the
 * core's (`mergeNotifTexts` in `notif-texts.ts`, card 0 part `delivery`).
 * The worker takes the pushed table as it is; per key it falls back to the
 * German only where nothing readable stands (before the first push, or a
 * store from an older page).
 */
export function withGermanFallback(stored: unknown): NotifTexts {
  const out = { ...NOTIF_TEXT_DEFAULTS };
  if (!stored || typeof stored !== "object") return out;
  for (const key of Object.keys(NOTIF_TEXT_TABLE) as NotifTextKey[]) {
    const v = (stored as Record<string, unknown>)[key];
    if (typeof v === "string") out[key] = v;
  }
  return out;
}

/** Fill the one placeholder of a pushed or default text. */
export function fillNotifText(text: string, value: string): string {
  return text.split("%1$s").join(value);
}
