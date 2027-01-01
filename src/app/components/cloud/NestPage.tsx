/**
 * NestPage + NestRootCard — the Nest in the Wolke (4225w, sheet
 * Designer/In-Bau/Nest-Wolke-4225.html, Fassung 7; card 10 Cloud 10.13/10.60).
 *
 * NestRootCard: on the Wolke root, one per entered Nest address — name, state
 * („Erreichbar · Version 1.4 · Update bereit"), storage bar. A tap opens:
 *
 * NestPage (5121, sheet Designer/In-Bau/Wolke-Nest-Fassung4-5121.html): AppHeader
 * with the Nest's name, then
 *   1. ONE open card „Zustand": on top „Braucht deine Aufmerksamkeit" when the
 *      page knows a reason (see {@link attentionReasons}), the state line, the
 *      rows Verbindung / Version / Letztes Update / Nach Updates gesucht, then
 *      the host's System / Sicherheitsupdates / Neustart (5352, sheet
 *      Designer/In-Bau/Nest-Umbau-Fassung3-5148.html, {@link hostRows}), the
 *      waiting version with „Jetzt aktualisieren", the storage bar, waiting files.
 *   2. Collapsible „Einstellungen" (closed): Updates with the version on the
 *      right and the three modes Sofort / Geplant / Nie (Geplant: Jeden Tag |
 *      Einmal pro Woche, Tag, Uhrzeit) · the switch „Sicherheitsupdates des
 *      Servers" (5353, {@link hostSwitch}) · Name and Speicher-Limit side by side
 *      (number + GB/TB, checked against the disk) · Speichern and Entfernen.
 *   2b. Collapsible „Anrufe über dein Nest" (closed, 5584, card 10.74, sheet
 *      Designer/In-Bau/Nest-Anrufe-Fassung2-5584.html): Ja / Nein / Wird
 *      eingerichtet …, the ports to copy for the router, Nutzen / Nicht nutzen /
 *      Andere Ports ({@link relayView}).
 *   3. Collapsible „Was im Nest liegt": what this Nest holds, as a list.
 *   4. Collapsible „Ordner auf diesem Gerät" (4237), where the device has folder hands.
 *   5. Collapsible „Gäste" (5354a/g, NestGuestsCard.tsx): the guest places,
 *      „Höchstens so viele Gäste" and „Gast einladen" with its form.
 *   6. Collapsible „Diagnose" (5355a, NestDiagCard.tsx): what the Nest writes
 *      down about itself (GET /nest/diag) and „Diagnose jetzt senden" — it
 *      leaves only on that tap, never with the daily send.
 *   7. Collapsible „Wartung" (6116br, NestMaintenanceCard.tsx): „Neu starten"
 *      and „Ausschalten" behind a confirm dialog; after a restart the Zustand
 *      card says „Startet neu …" until the Nest answers again.
 *
 * Every state the old Nest card knew stays: no answer, refused by the browser
 * (4225a), answers but lets this device not in (Schlüssel übergeben, 2949al),
 * full (2916d), blocked by the page (2098br). They stand in the Zustand card
 * where „Erreichbar" stands otherwise.
 *
 * „Ausblenden" (5121): the box and the card's line go away until the set of
 * reasons gains something new; the hidden set is shared by all own devices
 * (5560, lib/nest/nest-attention-sync.ts).
 *
 * A guest place (5740, designer 5740f, sheet
 * Designer/In-Bau/Nest-Gast-Ansicht-Fassung2-5740.html): an entry of the list
 * that is a place on someone else's Nest (5738) is called „Nest von {Name}",
 * shows no „Einstellungen" and no „Anrufe über dein Nest", measures its bar
 * against its share (`ceilingBytes`), hears nothing of the owner's machine
 * (only `full`), carries a fixed notice when the owner ended it („Wird am …
 * gelöscht" on the card) and leaves the list by itself once wiped
 * (`noteGuestPlace`). It never offers „Schlüssel übergeben".
 */
import { forwardRef, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { NEST_SEEN_EVENT, nestLastRoute, nestLastSeen, type NestAnswerRoute, type NestSeenState } from "@/app/lib/nest/nest-seen";
import {
  attentionReasons, attentionShown, boxReasons, guestLeavingText, guestNestName, guestPlaceOf, hostRows, hostSwitch, isHomeHost, leavingDate,
  leavingUntil, prunedHidden, relayPortLines, relayView, type GuestPlace,
} from "./nest-state";
import { noteGuestPlace } from "@/app/lib/nest/nest-attention-notice";
import {
  NEST_ATTENTION_HIDDEN_EVENT, nestAttentionKey, readNestHidden, readNestSeenReasons, writeNestHidden, writeNestSeenReasons,
} from "@/app/lib/nest/nest-attention-sync";
import { formatDeviceLastSeen } from "../settings/device-list-parts";
import { NEST_MAIL_STATE_EVENT, nestMailReasons, nestMailSinceText, nestMailView, readNestMail, type NestMailView } from "@/app/lib/nest/nest-mail-state";
import {
  Activity, CircleCheck, Cpu, Mail, PhoneCall, FolderOpen, Globe, HardDrive, History, House, Image as ImageIcon, KeyRound, Loader2, Package,
  Power, RefreshCw, Server, ShieldAlert, ShieldCheck, SlidersHorizontal,
  TriangleAlert, User, Users, CalendarDays, Video, FileText, ChevronRight, Folder, Monitor, Trash2,
  type LucideIcon, type LucideProps,
} from "lucide-react";
import AddEntryButton from "../AddEntryButton";
import ActionRow from "../ActionRow";
import SettingsCard from "../SettingsCard";
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import { useDeviceTrust, deviceLockedHint } from "@/app/auth/device-trust";
import { ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { showAppToast } from "@/app/lib/app-toast";
import { removeOwnNest } from "@/app/lib/nest/nest-remove";
import { knownNestName, nestNameFrom, rememberNestName } from "@/app/lib/nest/nest-name";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import ChoicePills from "../ChoicePills";
import CollapsibleSection from "../CollapsibleSection";
import NestGuestsCard from "./NestGuestsCard";
import NestDiagCard from "./NestDiagCard";
import NestMaintenanceCard from "./NestMaintenanceCard";
import InlineError from "../InlineError";
import LiveRegion from "../LiveRegion";
import NumberField from "../NumberField";
import NoticeBox from "../NoticeBox";
import ProgressBar from "../ProgressBar";
import ReadoutField from "../ReadoutField";
import SectionTile from "../SectionTile";
import SelectField from "../SelectField";
import StatusCard from "../StatusCard";
import TextField from "../TextField";
import Toggle from "../Toggle";
import { CapacityInput, bytesToCapacity, capacityToBytes, type CapacityUnit } from "./CredProviderFields";
import i18n from "@/i18n/i18n";

/** Sizes in the reader's language („16,4 GB"), decimal like the limit field. */
function formatStorage(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "kB", "MB", "GB", "TB", "PB"];
  let i = 0;
  let n = bytes;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
  const digits = i === 0 || n >= 100 ? 0 : 1;
  return `${new Intl.NumberFormat(i18n.language || "de", { maximumFractionDigits: digits }).format(n)} ${units[i]}`;
}
import { loadIdentity, requiresTouchToSign } from "@/app/auth/identity";
import { renameAccountDevice } from "@/app/lib/account-devices";
import {
  getNestByteTransport, nestUrlBlockedByPage, normalizeNestEndpointUrl,
  type NestDeviceEndpoint, type NestRelayPatch, type NestSettings, type NestUpdateEvery, type NestUpdateMode, type NestUpdatePatch,
} from "@/app/lib/nest/nest-byte-transport";
import { documentsWithFolders, nestFileBytes } from "@/app/lib/nest/nest-areas";
import { NEST_QUEUE_CHANGED_EVENT, nestFullReports, nestWaitingCount } from "@/app/lib/nest/nest-upload-queue";
import { loadFolders, type FolderSyncMode, type SyncedFolder } from "@/app/lib/nest/folder-sync";
import {
  FOLDER_SYNC_CHANGED_EVENT, addFolder, folderStatus, folderSyncAvailable, measureFolders, setFolderMode, setFolderOn,
} from "@/app/lib/nest/folder-sync-runner";
import { folderPlace } from "@/app/lib/nest/folder-place";
// 5356t: with a recovery key the rescue is the sealed copy at Aregoland, not a vault on this Nest.
import { recoveryCopyStands } from "@/app/auth/recovery-copy-deposit";
import { NEST_HOME_EVENT, nestShownAddress } from "@/app/lib/nest/nest-home-way";
import { handOverSecretToNest, handoverRefusalKey, type NestHandoverResult } from "@/app/lib/nest/nest-secret-handover";

type HeaderProps = {
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
};

/** What the card and the page know about one Nest. */
export type NestDeviceState =
  | { kind: "loading" }
  | { kind: "ok"; settings: NestSettings }
  | { kind: "unauthorized" }
  | { kind: "refused" }
  | { kind: "blocked" }
  | { kind: "notNest" }
  | { kind: "unreachable" };

/** How often the Nest page reads its numbers again while folder rounds announce (4239aj). */
const NEST_LIVE_MS = 15_000;
/** 6116br: how long „Startet neu …" stands at most, and how often the page reads the Nest meanwhile. */
const RESTART_SHOWN_MS = 5 * 60_000;
const RESTART_BEAT_MS = 5_000;
/** 5902: how often the open Nest page reads its state again on its own. */
const NEST_OPEN_BEAT_MS = 30_000;
/** 5585d: how often (every 5 s) the page looks for the relay's outside check after „Ja" — 2 min. */
const RELAY_CHECK_WAIT_TRIES = 24;

/** Reads one Nest's state (GET /nest/settings) — `force` when a person opened it. */
/**
 * 6114: one Nest's fresh state, told to every other reader of the same Nest.
 * The root card and the device row read once on mount; the open page reads
 * again every 30 s (5902) and after each change. Without this the card on the
 * left kept „Version 1.62" after the Nest updated itself to 1.66, while the
 * page beside it already said 1.66. detail = { url, state }; only the page tells.
 */
export const NEST_STATE_EVENT = "aregoland:nest-state";
export type NestStateNews = { url: string; state: NestDeviceState };
const NEST_LOADING: NestDeviceState = { kind: "loading" };

function nestUrlKey(url: string): string {
  return url.replace(/\/+$/, "");
}

export function useNestDevice(url: string, force: boolean, endpoint?: NestDeviceEndpoint) {
  const transport = useMemo(() => getNestByteTransport(), []);
  // 7245: what was learned belongs to the address it was asked at. When the
  // reader moves on to another Nest, the one before must not speak for it until
  // the new one answers (an unreachable one answers late): its name was stored
  // under the other Nest's id.
  const [known, setKnown] = useState<{ url: string; state: NestDeviceState }>({ url, state: NEST_LOADING });
  const state = known.url === url ? known.state : NEST_LOADING;
  const setOwnState = useCallback((next: NestDeviceState) => setKnown({ url, state: next }), [url]);
  // 6114: what the open page learns (a `force` reader: it asks even while the
  // Nest waits out its backoff), the other readers of the same Nest learn too.
  // A card's own read may be only the backoff's „does not answer" — it tells no one.
  const setState = useCallback((next: NestDeviceState) => {
    setOwnState(next);
    if (!force || next.kind === "loading") return;
    window.dispatchEvent(new CustomEvent<NestStateNews>(NEST_STATE_EVENT, { detail: { url: nestUrlKey(url), state: next } }));
  }, [url, force, setOwnState]);
  useEffect(() => {
    const onNews = (e: Event) => {
      const news = (e as CustomEvent<NestStateNews>).detail;
      if (news && news.url === nestUrlKey(url)) setOwnState(news.state);
    };
    window.addEventListener(NEST_STATE_EVENT, onNews);
    return () => window.removeEventListener(NEST_STATE_EVENT, onNews);
  }, [url, setOwnState]);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    let alive = true;
    transport.fetchNestSettingsState(url, { force }).then((r) => {
      // 5740: a guest place notes its end and leaves the list once wiped.
      if (endpoint?.guest) noteGuestPlace(endpoint, r);
      if (!alive) return;
      if (r.kind === "ok") setState({ kind: "ok", settings: r.settings });
      else if (r.kind === "unreachable" && nestUrlBlockedByPage(url)) setState({ kind: "blocked" });
      else setState({ kind: r.kind });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the entry is read at the answer; its identity changes every render
  }, [transport, url, force, tick, setState]);
  // 4307ak: while older files are being locked, the count is read again —
  // else it stood still until Wolke was opened anew.
  const resealing = resealLeft(state) > 0;
  useEffect(() => {
    if (!resealing) return;
    const timer = window.setInterval(refresh, NEST_LIVE_MS);
    return () => window.clearInterval(timer);
  }, [resealing, refresh]);
  return { state, setState, refresh, transport };
}

/** 4307i: how many older contents the devices still lock on this Nest (0 = none, or a Nest from before). */
function resealLeft(state: NestDeviceState): number {
  if (state.kind !== "ok" || state.settings.rest !== 1 || !state.settings.legacyLeft) return 0;
  const l = state.settings.legacyLeft;
  return Number(l.contents ?? l.objects ?? 0) || 0;
}

/**
 * „412 GB belegt von 2 TB" — the limit, else the disk, else only the used part.
 * 5740: a guest place against its share (`ceilingBytes`), never the owner's disk.
 */
function usage(settings: NestSettings, t: (k: string, o?: Record<string, unknown>) => string, guest = false) {
  const used = settings.usedBytes || 0;
  const cap = guest ? settings.ceilingBytes ?? null : settings.limitBytes ?? settings.diskTotalBytes ?? null;
  return {
    used,
    cap,
    label: cap
      ? t("cloud.nestPage.usedOf", { used: formatStorage(used), cap: formatStorage(cap) })
      : t("cloud.nestPage.usedOnly", { used: formatStorage(used) }),
  };
}

/**
 * The Nest's name (6592: one name source with the Geräte row, 5927n): what it
 * reports, else the one remembered at pairing, else „Nest“ — never its address;
 * a guest place „Nest von {Name}" (5740). What it reports is remembered, so the
 * name stands also while it does not answer.
 */
function useNestName(state: NestDeviceState, endpoint: NestDeviceEndpoint, t: TFn): string {
  const guest = guestPlaceOf(endpoint);
  const nestId = nestIdOf(endpoint, state);
  const reported = state.kind === "ok" ? state.settings.deviceName : null;
  const told = guest || !reported?.trim() ? null : nestNameFrom({ name: reported });
  useEffect(() => { if (!guest) rememberNestName(nestId, told); }, [guest, nestId, told]);
  if (guest) return guestNestName(guest, t);
  return told ?? knownNestName(nestId) ?? t("settings.deviceArtNest");
}

/** One state line for the card on the root. */
function stateLine(state: NestDeviceState, t: (k: string, o?: Record<string, unknown>) => string, guest = false): string {
  switch (state.kind) {
    case "loading": return t("settings.nestSettingsChecking");
    // 5740: a guest place has no key to hand over — it just does not answer.
    case "unauthorized": return guest ? t("settings.nestSettingsUnreachable") : t("settings.nestKeyMissingTitle");
    case "refused": return t("settings.nestSettingsRefused");
    case "blocked": return t("settings.nestSettingsBlocked");
    case "notNest": return t("settings.nestSettingsNotNest");
    case "unreachable": return t("settings.nestSettingsUnreachable");
    case "ok": {
      const s = state.settings;
      const parts = [t("settings.nestSettingsReachable")];
      if (s.version) parts.push(t("cloud.nestPage.version", { v: s.version }));
      if (s.update?.available && !guest) parts.push(t("cloud.nestPage.updateReady"));
      // 4307h: a Nest from before keeps no content sealed at rest — it gets no files.
      if (s.rest !== 1 && !guest) parts.push(t("cloud.nestPage.restOutdated"));
      return parts.join(" · ");
    }
  }
}

/**
 * 4225av (data from 4220bb, `nest-seen.ts`): „zuletzt gesehen" and the running
 * state of this Nest — read again when it starts answering (NEST_SEEN_EVENT)
 * and every 30 s (silence fires no event). `nestId` = the endpoint's device id,
 * else the one the Nest reports.
 */
export function useNestSeen(nestId: string | null | undefined): NestSeenState {
  const read = useCallback(() => (nestId ? nestLastSeen(nestId) : { lastSeen: null, running: false }), [nestId]);
  const [seen, setSeen] = useState<NestSeenState>(read);
  useEffect(() => {
    const update = () => setSeen(read());
    update();
    const onSeen = (e: Event) => {
      const id = (e as CustomEvent<{ nestId?: string }>).detail?.nestId;
      if (!id || id === nestId) update();
    };
    window.addEventListener(NEST_SEEN_EVENT, onSeen);
    const timer = window.setInterval(update, 30_000);
    return () => { window.removeEventListener(NEST_SEEN_EVENT, onSeen); window.clearInterval(timer); };
  }, [read, nestId]);
  return seen;
}

/** „zuletzt vor 2 h" — null when this device never saw the Nest answer. */
export function nestSeenText(seen: NestSeenState, t: (k: string, o?: Record<string, unknown>) => string): string | null {
  const when = formatDeviceLastSeen(seen.lastSeen, t, i18n.language);
  return when ? t("settings.deviceLastSeen", { when }) : null;
}

const nestIdOf = (endpoint: NestDeviceEndpoint, state: NestDeviceState) =>
  endpoint.deviceId || (state.kind === "ok" ? state.settings.deviceId : null);

type TFn = (k: string, o?: Record<string, unknown>) => string;

/** Full Nest + waiting files of this device (2916d), live — the page and the card read it. */
function useNestQueue(url: string) {
  const read = useCallback(() => ({
    full: nestFullReports().get(url) ?? null,
    waiting: nestWaitingCount(url),
  }), [url]);
  const [queue, setQueue] = useState(read);
  useEffect(() => {
    const update = () => setQueue(read());
    update();
    window.addEventListener(NEST_QUEUE_CHANGED_EVENT, update);
    return () => window.removeEventListener(NEST_QUEUE_CHANGED_EVENT, update);
  }, [read]);
  return queue;
}

// ── „Braucht deine Aufmerksamkeit" (5121) ─────────────────────────────────────

/**
 * The box's reasons, whether it shows, and „Ausblenden". Shown while one reason
 * is not among the hidden ones. The hidden set travels to the own devices
 * (5560, lib/nest/nest-attention-sync.ts, keyed by the Nest's device id); a
 * reason this device saw go away drops out of it, so when it comes back it
 * counts as new.
 */
function useNestAttention(nestId: string | null, url: string, settings: NestSettings | null, full: boolean, guest: GuestPlace | null = null) {
  const { t } = useTranslation();
  const nestKey = nestAttentionKey(nestId, url);
  const guestName = guest?.ownerName ?? null;
  // 6590: the own Nest's mail state is the first reason — also while the page cannot read the Nest's settings.
  const mail = useNestMail(guest ? null : nestId);
  const reasons = useMemo(
    () => [
      ...nestMailReasons(mail, t),
      ...(settings ? attentionReasons(settings, full, t, Date.now(), guestName === null ? null : { ownerName: guestName }) : []),
    ],
    [mail, settings, full, t, guestName],
  );
  const readHidden = useCallback(() => readNestHidden(nestKey, url), [nestKey, url]);
  const [hidden, setHidden] = useState<string[]>(readHidden);
  useEffect(() => {
    const update = () => setHidden(readHidden());
    update();
    window.addEventListener(NEST_ATTENTION_HIDDEN_EVENT, update);
    return () => window.removeEventListener(NEST_ATTENTION_HIDDEN_EVENT, update);
  }, [readHidden]);
  const reasonKeys = reasons.map((r) => r.key).join("\n");
  useEffect(() => {
    if (!settings) return;
    const current = reasonKeys ? reasonKeys.split("\n") : [];
    const now = readNestHidden(nestKey, url);
    const kept = prunedHidden(now, readNestSeenReasons(nestKey), current);
    writeNestSeenReasons(nestKey, current);
    if (kept.length !== now.length) writeNestHidden(nestKey, kept);
  }, [settings, reasonKeys, nestKey, url]);
  // 5740: a place's end stands as its own fixed notice — never in the box, never hidden with it.
  const box = useMemo(() => boxReasons(reasons), [reasons]);
  const shown = attentionShown(box, hidden);
  const hide = useCallback(() => { writeNestHidden(nestKey, reasons.map((r) => r.key)); }, [nestKey, reasons]);
  return { reasons: box, shown, hide };
}

/**
 * 6590 (Aras Q1811): does this Nest's box „Braucht deine Aufmerksamkeit" show a
 * reason not hidden on this device — any reason. The Geräte row reads it, as
 * the Wolke card does.
 */
export function useNestAttentionShown(endpoint: NestDeviceEndpoint, state: NestDeviceState): boolean {
  const queue = useNestQueue(endpoint.url);
  return useNestAttention(nestIdOf(endpoint, state), endpoint.url, state.kind === "ok" ? state.settings : null, !!queue.full, guestPlaceOf(endpoint)).shown;
}

/**
 * 6590: what this device knows of its own Nest's mail (`nest-mail-state.ts`) —
 * read again when a round notes something and every minute (the 30-minute
 * threshold passes without an event). null for a guest place or before the
 * first round of this device ended at the Nest.
 */
export function useNestMail(nestId: string | null | undefined): NestMailView | null {
  const read = useCallback(() => nestMailView(readNestMail(nestId)), [nestId]);
  const [view, setView] = useState<NestMailView | null>(read);
  useEffect(() => {
    const update = () => setView((prev) => {
      const next = read();
      return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
    });
    update();
    window.addEventListener(NEST_MAIL_STATE_EVENT, update);
    const timer = window.setInterval(update, 60_000);
    return () => { window.removeEventListener(NEST_MAIL_STATE_EVENT, update); window.clearInterval(timer); };
  }, [read]);
  return view;
}

/** 6590: the value of the row „Post" — warn on every disturbance. */
export function nestMailRowValue(view: NestMailView, t: TFn, now = Date.now()): { value: string; warn: boolean } {
  switch (view.kind) {
    case "taking": return { value: t("cloud.nestPage.mailTaking", { when: formatDeviceLastSeen(new Date(view.okAt).toISOString(), t, i18n.language) ?? "" }), warn: false };
    case "off": return { value: t("cloud.nestPage.mailOff", { since: nestMailSinceText(view.since, t, now) }), warn: true };
    case "refused": return { value: t("cloud.nestPage.mailRefused"), warn: true };
    case "nocard": return { value: t("cloud.nestPage.mailNoCard"), warn: true };
  }
}

/**
 * „Im Heimnetz" when the last answer came at the Nest's address and that
 * address is one at home; „Über das Internet" over the direct line or at a
 * public address (a rented Nest, 10.25). `null` before the first answer.
 */
function connectionText(route: NestAnswerRoute | null, url: string, t: TFn): { text: string; home: boolean } | null {
  if (!route) return null;
  const home = route === "address" && isHomeHost(url);
  return { text: home ? t("cloud.nestPage.connectionHome") : t("cloud.nestPage.connectionInternet"), home };
}

/** The way of this Nest's last answer, read again when it changes (NEST_SEEN_EVENT) and every 30 s. */
function useNestRoute(url: string): NestAnswerRoute | null {
  const [route, setRoute] = useState<NestAnswerRoute | null>(() => nestLastRoute(url));
  useEffect(() => {
    const update = () => setRoute(nestLastRoute(url));
    update();
    window.addEventListener(NEST_SEEN_EVENT, update);
    const timer = window.setInterval(update, 30_000);
    return () => { window.removeEventListener(NEST_SEEN_EVENT, update); window.clearInterval(timer); };
  }, [url]);
  return route;
}

/** 6775: the address a person reads — `http://al-nest.local:8765` while the Nest was found at home, else its entry's. */
function useNestShownAddress(url: string): string {
  const [shown, setShown] = useState(() => nestShownAddress(url));
  useEffect(() => {
    const update = () => setShown(nestShownAddress(url));
    update();
    window.addEventListener(NEST_HOME_EVENT, update);
    return () => window.removeEventListener(NEST_HOME_EVENT, update);
  }, [url]);
  return shown;
}

/** „Di., 17.11. um 03:04" — the reader's language. */
function formatUpdateAt(iso: string | null, t: TFn): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const lang = i18n.language || "de";
  return t("cloud.nestPage.lastUpdateAt", {
    day: new Intl.DateTimeFormat(lang, { weekday: "short" }).format(d),
    date: new Intl.DateTimeFormat(lang, { day: "2-digit", month: "2-digit" }).format(d),
    time: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
  });
}

// ── The card on the Wolke root ────────────────────────────────────────────────

export function NestRootCard({ endpoint, onOpen, current = false }: { endpoint: NestDeviceEndpoint; onOpen: () => void; current?: boolean }) {
  const { t } = useTranslation();
  const { state } = useNestDevice(endpoint.url, false, endpoint);
  const seen = useNestSeen(nestIdOf(endpoint, state));
  const guest = guestPlaceOf(endpoint);
  const id = useId();
  const name = useNestName(state, endpoint, t);
  const u = state.kind === "ok" ? usage(state.settings, t, !!guest) : null;
  // 5740: a guest place its owner ended — „Wird am 1. Januar gelöscht".
  const until = guest && state.kind === "ok" ? leavingUntil(state.settings) : null;
  // Not answering now: when it last did (4225av).
  const lastSeen = state.kind !== "ok" && state.kind !== "loading" ? nestSeenText(seen, t) : null;
  // 5121: the reasons of the page's box turn the line into „Braucht deine Aufmerksamkeit".
  const queue = useNestQueue(endpoint.url);
  const attention = useNestAttention(nestIdOf(endpoint, state), endpoint.url, state.kind === "ok" ? state.settings : null, !!queue.full, guest);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={current ? "true" : undefined}
      // The label replaces the card's content for a screen reader (7088).
      aria-label={t("cloud.nestPage.openAria", { name })}
      aria-describedby={`${id}-lines ${id}-usage`}
      className={`w-full text-start rounded-2xl border p-4 space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${current ? "bg-surface-2 border-accent" : "bg-surface border-line"}`}
    >
      <div className="flex items-center gap-3">
        <SectionTile icon={Server} tone="teal" />
        <div className="flex-1 min-w-0">
          <div className="font-medium text-fg truncate">{name}</div>
          <div id={`${id}-lines`}>
          {until != null ? (
            <div className="text-xs break-words text-warning font-medium" data-nest-guest-leaving="">
              {t("cloud.nestPage.guestDeleteOn", { date: leavingDate(until, i18n.language) })}
            </div>
          ) : attention.shown ? (
            <div className="text-xs break-words text-warning font-medium">{t("cloud.nestPage.attentionTitle")}</div>
          ) : (
            <div className={`text-xs break-words ${state.kind === "ok" || state.kind === "loading" ? "text-fg-muted" : "text-warning"}`}>
              {[stateLine(state, t, !!guest), lastSeen].filter(Boolean).join(" · ")}
            </div>
          )}
          {/* 4307ak: its own line, wrapped — in the state line it was cut off. */}
          {resealLeft(state) > 0 && (
            <div className="text-xs text-fg-muted">{t("cloud.nestPage.resealLeft", { count: resealLeft(state) })}</div>
          )}
          </div>
        </div>
        <span id={`${id}-usage`} hidden>{u && u.cap ? u.label : ""}</span>
        <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
      </div>
      {u && u.cap ? <ProgressBar value={u.used} max={u.cap} label={u.label} warnAt={90} /> : null}
    </button>
  );
}

// ── The page ──────────────────────────────────────────────────────────────────

const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** „500 GB" → { value: "500", unit: "GB" }; anything else from the bytes. */
function limitToCapacity(settings: NestSettings): { value: string; unit: CapacityUnit } {
  const m = settings.storageLimitRaw.trim().replace(",", ".").match(/^([0-9]*\.?[0-9]+)\s*(gb|tb)?$/i);
  if (m) return { value: m[1], unit: (m[2] ?? "GB").toUpperCase() as CapacityUnit };
  return bytesToCapacity(settings.limitBytes);
}

type NestPageProps = HeaderProps & {
  /** 4225y (designer 4225ae): the row „Konto-Rettung" opens its own page. */
  onOpenRescue?: () => void;
  endpoint: NestDeviceEndpoint;
  onBack: () => void;
  /** 4225x: Fotos / Videos / Dokumente open their page. */
  onOpenArea?: (area: "photos" | "videos" | "documents", nestName: string) => void;
  /** 6280d: the Nest was removed from the account — the page closes. */
  onRemoved: () => void;
};

/**
 * 7245: one page per Nest. In the wide layout a tap on another Nest's card
 * swaps the Nest under the open page; its drafts (name, limit, internet
 * address, ports), errors and open questions belong to the Nest before and
 * start anew here, whoever renders the page.
 */
export default function NestPage(props: NestPageProps) {
  return <NestPageOfOne key={props.endpoint.url} {...props} />;
}

function NestPageOfOne({ endpoint, onBack, onRemoved, onOpenArea, onOpenRescue, ...header }: NestPageProps) {
  const { t } = useTranslation();
  const { state, setState, refresh, transport } = useNestDevice(endpoint.url, true, endpoint);
  // 5740: a place on someone else's Nest — no owner controls, its share, its end.
  const guest = guestPlaceOf(endpoint);
  // 4239aj: a folder round fills the Nest — its numbers follow the round's
  // announcements, at most every NEST_LIVE_MS, instead of only at the next visit.
  useEffect(() => {
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChange = () => {
      if (timer) return;
      const wait = Math.max(0, last + NEST_LIVE_MS - Date.now());
      timer = setTimeout(() => { timer = undefined; last = Date.now(); refresh(); }, wait);
    };
    window.addEventListener(FOLDER_SYNC_CHANGED_EVENT, onChange);
    return () => { clearTimeout(timer); window.removeEventListener(FOLDER_SYNC_CHANGED_EVENT, onChange); };
  }, [refresh]);
  // 6116br (10.94): after a confirmed „Neu starten" the Zustand card says
  // „Startet neu …" until the Nest has been away and answers again (at most
  // RESTART_SHOWN_MS); meanwhile the page reads it every RESTART_BEAT_MS.
  const [restarting, setRestarting] = useState<{ since: number; away: boolean } | null>(null);
  useEffect(() => {
    if (!restarting) return;
    if (state.kind !== "ok" && state.kind !== "loading" && !restarting.away) { setRestarting({ ...restarting, away: true }); return; }
    if (state.kind === "ok" && restarting.away) { setRestarting(null); return; }
    const left = restarting.since + RESTART_SHOWN_MS - Date.now();
    if (left <= 0) { setRestarting(null); return; }
    const id = window.setInterval(refresh, RESTART_BEAT_MS);
    const end = window.setTimeout(() => setRestarting(null), left);
    return () => { window.clearInterval(id); window.clearTimeout(end); };
  }, [restarting, state.kind, refresh]);
  // 5902: the open page reads the Nest again on its own — a self-update by the
  // root timer, the relay's outside check or a version switch otherwise stood
  // still until the page was left (3764ah). Coming back into view reads at once.
  // 5585d: the beat runs while the page is open, NOT only while the document
  // says „visible" — the real Linux app (WebKitGTK) reports a page on screen
  // as hidden when its window is covered or unfocused, so the open page kept
  // „Ja" for minutes after the outside check said „Nein" (P241). One small
  // read every 30 s while the Nest page is open; a hidden browser tab
  // throttles it by itself.
  useEffect(() => {
    const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
    const timer = window.setInterval(refresh, NEST_OPEN_BEAT_MS);
    const onVisible = () => { if (visible()) refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [refresh]);
  const pageSeenText = nestSeenText(useNestSeen(nestIdOf(endpoint, state)), t);
  const settings = state.kind === "ok" ? state.settings : null;
  const name = useNestName(state, endpoint, t);
  const until = guest ? leavingUntil(settings) : null;

  // Name + limit: filled once from the first answer, then the person's input.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [limitDraft, setLimitDraft] = useState<{ value: string; unit: CapacityUnit } | null>(null);
  useEffect(() => {
    if (!settings) return;
    setNameDraft((cur) => cur ?? settings.deviceName);
    setLimitDraft((cur) => cur ?? limitToCapacity(settings));
  }, [settings]);

  // 6264p: „Adresse im Internet (freiwillig)“ — the saved one shown, empty without.
  const [netDraft, setNetDraft] = useState(endpoint.netUrl ?? "");
  const [netError, setNetError] = useState<string | null>(null);
  const netChanged = netDraft.trim() !== (endpoint.netUrl ?? "");

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  /** 5121: „Jetzt aktualisieren" stands in Zustand — its error stands there too. */
  const [updateNowError, setUpdateNowError] = useState<string | null>(null);
  const [contentOpen, setContentOpen] = useState(false);

  // Hand-over of the account secret (2949al) — the same as the old card.
  const [handing, setHanding] = useState(false);
  const [handResult, setHandResult] = useState<NestHandoverResult | null>(null);
  const handOver = async () => {
    setHanding(true);
    setHandResult(null);
    const r = await handOverSecretToNest(endpoint.url).catch((): NestHandoverResult => "unreachable");
    setHanding(false);
    if (r === "handed" || r === "current") { refresh(); return; }
    setHandResult(r);
  };

  // Full Nest + waiting files (2916d), live.
  const queue = useNestQueue(endpoint.url);
  // 5121: „Braucht deine Aufmerksamkeit", „Verbindung", Einstellungen closed.
  const attention = useNestAttention(nestIdOf(endpoint, state), endpoint.url, settings, !!queue.full, guest);
  const mailView = useNestMail(guest ? null : nestIdOf(endpoint, state));
  const mailRow = mailView ? nestMailRowValue(mailView, t) : null;
  const route = useNestRoute(endpoint.url);
  const shownAddress = useNestShownAddress(endpoint.url);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // While the Nest updates itself, look again every few seconds.
  const updating = settings?.update?.state === "updating" || settings?.update?.state === "requested";
  useEffect(() => {
    if (!updating) return;
    const id = window.setTimeout(refresh, 5000);
    return () => window.clearTimeout(id);
  }, [updating, refresh, state]);

  // 5353: the switch shows what the host really does; while the root updater
  // has not yet set it to a new wish, look again every few seconds.
  const hostSw = hostSwitch(settings);
  useEffect(() => {
    if (!hostSw?.pending) return;
    const id = window.setTimeout(refresh, 5000);
    return () => window.clearTimeout(id);
  }, [hostSw?.pending, refresh, state]);

  // 5584: „Anrufe über dein Nest" — the call relay (card 10.74). The choice
  // goes to the Nest, its root updater sets coturn up; while that has not
  // happened the card says „Wird eingerichtet …" and looks again (like 5353).
  const relay = relayView(settings);
  const [relayOpen, setRelayOpen] = useState(false);
  const [relayBusy, setRelayBusy] = useState(false);
  const [relayBad, setRelayBad] = useState(false);
  const [relayFailed, setRelayFailed] = useState(false);
  /** „Andere Ports" tapped but not yet applied — the fields stand open. */
  const [relayOtherOpen, setRelayOtherOpen] = useState(false);
  const [relayPorts, setRelayPorts] = useState<{ port: number | null; tlsPort: number | null; minPort: number | null; maxPort: number | null } | null>(null);
  useEffect(() => {
    if (!settings?.relay) return;
    const r = settings.relay;
    setRelayPorts((cur) => cur ?? { port: r.port, tlsPort: r.tlsPort, minPort: r.minPort, maxPort: r.maxPort });
  }, [settings]);
  useEffect(() => {
    if (relay?.state !== "pending") return;
    const id = window.setTimeout(refresh, 5000);
    return () => window.clearTimeout(id);
  }, [relay?.state, refresh, state]);
  // 5585d: „Ja" right after a change is the relay running before the outside
  // check (5679) answered — the Nest asks within about a minute. Until it did
  // (`reachable` still null) the page looks again every 5 s, for at most
  // RELAY_CHECK_WAIT_TRIES, so a closed port turns „Nein" within seconds; then
  // the 30 s beat takes over (the Nest retries a failed check after 10 min).
  const relayUnchecked = relay?.state === "yes" && settings?.relay?.reachable == null;
  const relayCheckTries = useRef(0);
  useEffect(() => {
    if (!relayUnchecked) { relayCheckTries.current = 0; return; }
    if (relayCheckTries.current >= RELAY_CHECK_WAIT_TRIES) return;
    const id = window.setTimeout(() => { relayCheckTries.current += 1; refresh(); }, 5000);
    return () => window.clearTimeout(id);
  }, [relayUnchecked, refresh, state]);
  const relayPill = relayOtherOpen ? "other" : relay?.pill ?? "use";
  const setRelay = async (patch: NestRelayPatch) => {
    setRelayBusy(true);
    setRelayBad(false);
    setRelayFailed(false);
    const r = await transport.pushNestRelay(endpoint.url, patch);
    setRelayBusy(false);
    if (r.kind === "bad") { setRelayBad(true); return; }
    if (r.kind !== "ok") { setRelayFailed(true); return; }
    setState({ kind: "ok", settings: r.settings });
    const nr = r.settings.relay;
    if (nr) setRelayPorts({ port: nr.port, tlsPort: nr.tlsPort, minPort: nr.minPort, maxPort: nr.maxPort });
    setRelayOtherOpen(false);
  };
  const applyOtherPorts = () => {
    const p = relayPorts;
    if (!p || p.port == null || p.tlsPort == null || p.minPort == null || p.maxPort == null) { setRelayBad(true); return; }
    // 5901: the Nest's coturn cannot bind below 1024 — same floor as RELAY_PORT_MIN in daemon/nest/nest-relay.js.
    if ([p.port, p.tlsPort, p.minPort, p.maxPort].some((n) => n < 1024)) { setRelayBad(true); return; }
    void setRelay({ choice: "use", port: p.port, tlsPort: p.tlsPort, minPort: p.minPort, maxPort: p.maxPort });
  };

  // ── The limit check (the sheet: number + GB/TB, against the disk) ──
  const limitBytes = limitDraft && limitDraft.value.trim() !== "" ? capacityToBytes(limitDraft.value, limitDraft.unit) : null;
  const disk = settings?.diskTotalBytes ?? null;
  const limitError = !limitDraft || limitDraft.value.trim() === ""
    ? null
    : limitBytes == null
      ? t("cloud.nestPage.limitZero")
      : disk != null && limitBytes > disk
        ? t("cloud.nestPage.limitTooBig", { size: formatStorage(disk) })
        : null;

  const save = async () => {
    if (limitError) return;
    setSaved(false);
    setSaveError(null);
    // 6264p: the internet address is this device's list (it travels to the
    // own devices), not the Nest's — saved even while the Nest is not
    // reached, which is when a Nest at a hoster needs it.
    if (!guest && netChanged) {
      const raw = netDraft.trim();
      const net = raw ? normalizeNestEndpointUrl(raw) : null;
      if (raw && !net) { setNetError(t("settings.nestStorageInvalid")); return; }
      if (!transport.setNetUrl(endpoint.url, net)) { setSaveError(t("settings.nestSettingsSaveFailed")); return; }
      setNetDraft(net ?? "");
      setNetError(null);
      if (!settings) { setSaved(true); return; }
    }
    if (!settings) return;
    setSaving(true);
    const cleanName = (nameDraft ?? "").trim().slice(0, 80);
    // The Nest reads „500 GB" / „1.5 TB" (parseStorageLimit); empty = no limit.
    const raw = limitDraft && limitDraft.value.trim() !== "" ? `${limitDraft.value.trim().replace(",", ".")} ${limitDraft.unit}` : "";
    const res = await transport.pushNestSettings(endpoint.url, { deviceName: cleanName, storageLimitRaw: raw });
    setSaving(false);
    if (!res) {
      setSaveError(state.kind === "refused"
        ? t("settings.nestSettingsRefusedHint", { url: shownAddress })
        : nestUrlBlockedByPage(endpoint.url)
          ? t("settings.nestSettingsBlockedHint", { url: shownAddress })
          : t("settings.nestSettingsSaveFailed"));
      return;
    }
    setState({ kind: "ok", settings: res });
    setNameDraft(res.deviceName);
    setLimitDraft(limitToCapacity(res));
    const targetId = res.deviceId || endpoint.deviceId;
    if (targetId) { try { renameAccountDevice(targetId, res.deviceName); } catch { /* best-effort */ } }
    setSaved(true);
  };

  const setUpdate = async (patch: NestUpdatePatch) => {
    setUpdateBusy(true);
    setUpdateError(null);
    const res = await transport.pushNestSettings(endpoint.url, { update: patch });
    setUpdateBusy(false);
    if (!res) { setUpdateError(t("cloud.nestPage.updateSaveFailed")); return; }
    setState({ kind: "ok", settings: res });
  };

  const updateNow = async () => {
    setUpdateBusy(true);
    setUpdateNowError(null);
    const r = await transport.requestNestUpdateNow(endpoint.url);
    setUpdateBusy(false);
    if (r === "no_updater") { setUpdateNowError(t("cloud.nestPage.noUpdater")); return; }
    if (r !== "ok") { setUpdateNowError(t("cloud.nestPage.updateNowFailed")); return; }
    refresh();
  };

  // 6280d (Aras Q1666 with his note „doppelte Bestätigung"): „Gerät entfernen"
  // takes the Nest out of the account like any other device (card 10.27) —
  // the first stage's confirm only turns the window, only the second removes.
  // The old „Entfernen" that dropped only this device's address is gone.
  const trusted = useDeviceTrust();
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const removeNest = async () => {
    const nestId = nestIdOf(endpoint, state);
    if (!nestId) { setRemoveError(t("settings.deviceRemoveFailed")); return; }
    setRemoving(true);
    setRemoveError(null);
    const out = await removeOwnNest(nestId, name);
    setRemoving(false);
    if (out.kind === "failed") { setRemoveError(t("settings.deviceRemoveFailed")); return; }
    if (out.kind === "houses") { setRemoveError(t("settings.deviceRemoveHouseMoveFailed", { houses: out.houses.join(", ") })); return; }
    setRemoveOpen(false);
    if (out.nestsOpen > 0) showAppToast({ text: t("settings.deviceRemoveNestPendingTitle"), type: "danger" });
    onRemoved();
    // 1843r: a touch account confirms the new account key in the flow it began;
    // the removal never waits on it (it happened above).
    if (out.keyRotated && requiresTouchToSign(loadIdentity())) {
      try { await ensureAccountKeyCert({ allowTouch: true }); } catch { /* the known notice stays */ }
    }
  };

  const u = settings ? usage(settings, t, !!guest) : null;
  const up = settings?.update ?? null;
  const dayName = (d: number) => t(`cloud.nestPage.day.${DAY_KEYS[Math.min(7, Math.max(1, d)) - 1]}`);

  // „Version 1.4 · aktuell" / „Version 1.4 · 1.5 bereit" / „… · heute aktualisiert" / „Wird aktualisiert …"
  const versionText = (() => {
    if (!settings?.version) return t("cloud.nestPage.versionUnknown");
    if (updating) return t("cloud.nestPage.updating");
    if (up?.available) return t("cloud.nestPage.versionPending", { v: settings.version, a: up.available });
    if (up?.lastUpdateAt && new Date(up.lastUpdateAt).toDateString() === new Date().toDateString()) {
      return t("cloud.nestPage.versionUpdatedToday", { v: settings.version });
    }
    return t("cloud.nestPage.versionCurrent", { v: settings.version });
  })();
  // 5121: the row „Version" — the same values without the leading word.
  const versionValue = (() => {
    if (!settings?.version) return t("cloud.nestPage.versionUnknownValue");
    if (updating) return t("cloud.nestPage.updating");
    if (up?.available) return t("cloud.nestPage.versionPendingValue", { v: settings.version, a: up.available });
    if (up?.lastUpdateAt && new Date(up.lastUpdateAt).toDateString() === new Date().toDateString()) {
      return t("cloud.nestPage.versionUpdatedTodayValue", { v: settings.version });
    }
    return t("cloud.nestPage.versionCurrentValue", { v: settings.version });
  })();
  const connection = settings ? connectionText(route, endpoint.url, t) : null;
  const lastUpdate = up?.state === "failed" ? null : formatUpdateAt(up?.lastUpdateAt ?? null, t);
  const checked = up && !updating ? formatDeviceLastSeen(up.checkedAt, t, i18n.language) : null;

  // „Version 1.5 kommt am Mittwoch um 03:00." / „… heute um 03:00." / „Version 1.5 ist bereit."
  const pendingText = (() => {
    if (!up?.available || updating) return null;
    if (up.mode === "geplant" && up.nextAt) {
      const at = new Date(up.nextAt);
      const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
      return at.toDateString() === new Date().toDateString()
        ? t("cloud.nestPage.comesToday", { v: up.available, time })
        : t("cloud.nestPage.comesOn", { v: up.available, day: dayName(((at.getDay() + 6) % 7) + 1), time });
    }
    if (up.mode === "sofort") return t("cloud.nestPage.comesSoon", { v: up.available });
    return t("cloud.nestPage.ready", { v: up.available });
  })();

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={name}
        titleIcon={<Server size={20} className="text-icon-teal" aria-hidden="true" />}
        onBack={onBack}
        {...header}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-4">
          {/* ── 1. Zustand — open, not collapsible (5121) ── */}
          <section aria-labelledby="nest-page-state" className="bg-surface rounded-2xl border border-line p-4 space-y-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg shrink-0 bg-icon-teal-soft text-icon-teal">
                <Activity size={20} aria-hidden="true" />
              </div>
              <h2 id="nest-page-state" className="text-sm font-medium text-fg">{t("cloud.nestPage.stateTitle")}</h2>
            </div>

            {/* 5740: the owner ended this guest place — fixed, not hideable, at the top. */}
            {guest && until != null && (
              <div data-nest-guest-leaving="">
                <NoticeBox tone="warning">
                  {guestLeavingText(guest.ownerName, until, t, i18n.language)}
                </NoticeBox>
              </div>
            )}

            {/* 5121/5352: „Braucht deine Aufmerksamkeit" — the reasons as full-width lines, „Ausblenden" in the
                title row, „Jetzt aktualisieren" below only while a version waits. */}
            {attention.shown && (
              <div className="rounded-2xl border p-4 bg-warning-soft border-warning/30 space-y-2" data-nest-attention="">
                <div className="flex items-center gap-2">
                  <TriangleAlert size={20} className="text-warning shrink-0" aria-hidden="true" />
                  <span className="text-sm font-semibold text-fg flex-1 min-w-0">{t("cloud.nestPage.attentionTitle")}</span>
                  <Button variant="secondary" size="sm" onClick={attention.hide}>
                    {t("cloud.nestPage.attentionHide")}
                  </Button>
                </div>
                <div className="space-y-1 text-xs text-fg-muted leading-relaxed">
                  {attention.reasons.map((r) => <p key={r.key}>{r.text}</p>)}
                </div>
                {up?.installed && up.available && !updating && (
                  <Button variant="primary" size="sm" onClick={updateNow} disabled={updateBusy}>
                    {updateBusy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
                    {t("cloud.nestPage.updateNow")}
                  </Button>
                )}
              </div>
            )}

            <LiveRegion tone="polite">
              {restarting ? (
                <div className="flex items-center gap-2 text-sm text-fg-muted py-1" data-nest-restarting="">
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  {t("cloud.nestPage.maintRestarting")}
                </div>
              ) : state.kind === "loading" ? (
                <div className="flex items-center gap-2 text-sm text-fg-muted py-1">
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  {t("settings.nestSettingsChecking")}
                </div>
              ) : state.kind === "ok" ? (
                <div className="flex items-center gap-2">
                  <CircleCheck size={16} className="text-accent shrink-0" aria-hidden="true" />
                  <span className="text-sm font-medium text-fg">{t("settings.nestSettingsReachable")}</span>
                  <span className="ms-auto text-xs text-fg-muted">{t("cloud.nestPage.lastSeenNow")}</span>
                </div>
              ) : state.kind === "unauthorized" && !guest ? (
                <StatusCard
                  tone="danger"
                  icon={<TriangleAlert size={20} aria-hidden="true" />}
                  title={t("settings.nestKeyMissingTitle")}
                  description={handResult === "not_own" ? t("settings.nestKeyNotOwn")
                    : requiresTouchToSign(loadIdentity()) ? t("settings.nestKeyMissingBody") : t("settings.nestKeyMissingBodySilent")}
                />
              ) : (
                <StatusCard
                  tone="warning"
                  icon={<TriangleAlert size={20} aria-hidden="true" />}
                  title={state.kind === "blocked" ? t("settings.nestSettingsBlocked")
                    : state.kind === "refused" ? t("settings.nestSettingsRefused")
                      : state.kind === "notNest" ? t("settings.nestSettingsNotNest") : t("settings.nestSettingsUnreachable")}
                  description={state.kind === "blocked" ? t("settings.nestSettingsBlockedHint", { url: shownAddress })
                    : state.kind === "refused" ? t("settings.nestSettingsRefusedHint", { url: shownAddress })
                      : state.kind === "notNest" ? undefined : t("settings.nestSettingsUnreachableHint")}
                />
              )}
              {/* 4225av: not answering now — when it last did (nest-seen.ts). */}
              {state.kind !== "ok" && state.kind !== "loading" && pageSeenText && (
                <p className="text-xs text-fg-muted px-1 mt-2">{pageSeenText}</p>
              )}
            </LiveRegion>

            {/* 6590: „Post" — does my Nest take mail for me, as this device's rounds know it (own Nest only, also when it does not answer now). */}
            {mailRow && <StateRow icon={Mail} label={t("cloud.nestPage.mailRow")} value={mailRow.value} warn={mailRow.warn} />}

            {state.kind === "unauthorized" && !guest && handResult !== "not_own" && (
              <div className="space-y-1">
                <Button variant="primary" size="sm" onClick={handOver} disabled={handing}>
                  {handing ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
                  {t("settings.nestKeyHandOver")}
                </Button>
                <InlineError>{handResult && handoverRefusalKey(handResult) ? t(handoverRefusalKey(handResult)!) : null}</InlineError>
              </div>
            )}

            {/* 5121: the rows — icon, name, value at the end. */}
            {settings && (
              <>
                {connection && (
                  <StateRow icon={connection.home ? House : Globe} label={t("cloud.nestPage.connection")} value={connection.text} />
                )}
                <StateRow icon={Package} label={t("cloud.nestPage.versionRow")} value={versionValue} />
                {(lastUpdate || up?.state === "failed") && (
                  <StateRow
                    icon={History}
                    label={t("cloud.nestPage.lastUpdate")}
                    value={up?.state === "failed" ? t("cloud.nestPage.lastUpdateFailed") : lastUpdate ?? ""}
                    warn={up?.state === "failed"}
                  />
                )}
                {checked && <StateRow icon={RefreshCw} label={t("cloud.nestPage.checkedRow")} value={checked} />}
                {/* 5352: the host under the Nest — from the root updater's status.json. */}
                {hostRows(settings.host, t).map((row) => (
                  <StateRow
                    key={row.key}
                    icon={row.key === "system" ? Cpu : row.key === "security" ? (row.warn ? ShieldAlert : ShieldCheck) : Power}
                    label={row.label}
                    value={row.value}
                    warn={row.warn}
                  />
                ))}
              </>
            )}

            {/* The waiting version — not repeated while the box offers „Jetzt aktualisieren". */}
            {up?.installed && pendingText && !attention.shown && (
              <div className="flex items-center gap-3">
                <p className="text-xs text-fg-muted flex-1 min-w-0">{pendingText}</p>
                <Button variant={up.mode === "nie" ? "primary" : "secondary"} size="sm" onClick={updateNow} disabled={updateBusy}>
                  {updateBusy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
                  {t("cloud.nestPage.updateNow")}
                </Button>
              </div>
            )}
            {up?.installed && updating && <p className="text-xs text-fg-muted px-1">{t("cloud.nestPage.updatingHint")}</p>}
            <InlineError>{updateNowError}</InlineError>

            {u ? (u.cap
              ? <ProgressBar title={t("cloud.nestPage.storage")} value={u.used} max={u.cap} label={u.label} warnAt={90} />
              : <p className="text-xs text-fg-muted">{u.label}</p>) : null}

            <LiveRegion tone="polite">
              {queue.full && !attention.shown ? (
                <StatusCard
                  tone="warning"
                  icon={<TriangleAlert size={20} aria-hidden="true" />}
                  title={t("settings.nestFullTitle")}
                  description={`${t("settings.nestWaiting", { count: queue.waiting })} ${t("settings.nestFullKept")}`}
                />
              ) : queue.waiting > 0 ? (
                <p className="text-sm text-fg-muted">{t("settings.nestWaiting", { count: queue.waiting })}</p>
              ) : null}
            </LiveRegion>
          </section>

          {/* ── 2. Einstellungen — collapsible, closed (5121); none on a guest place (5740) ── */}
          {!guest && (
          <CollapsibleSection
            variant="card"
            title={t("cloud.nestPage.settings")}
            leading={<SectionTile icon={SlidersHorizontal} tone="amber" />}
            isOpen={settingsOpen}
            onToggle={() => setSettingsOpen((o) => !o)}
          >
            <div className="p-3 space-y-3">
              {/* ── Updates ── */}
              {settings && (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-fg">{t("cloud.nestPage.updates")}</span>
                    <span className={`ms-auto text-xs ${up?.available && !updating ? "text-accent font-semibold" : "text-fg-muted"}`}>{versionText}</span>
                  </div>
                  {settings.rest !== 1 && <NoticeBox tone="accent">{t("cloud.nestPage.restOutdated")}</NoticeBox>}
                  {resealLeft(state) > 0 && <NoticeBox tone="info">{t("cloud.nestPage.resealLeft", { count: resealLeft(state) })}</NoticeBox>}
                  {up && up.installed ? (
                    <>
                      <div>
                        <ChoicePills<NestUpdateMode>
                          ariaLabel={t("cloud.nestPage.updates")}
                          value={up.mode}
                          onChange={(mode) => setUpdate({ mode })}
                          disabled={updateBusy}
                          options={[
                            { value: "sofort", label: t("cloud.nestPage.modeNow") },
                            { value: "geplant", label: t("cloud.nestPage.modePlanned") },
                            { value: "nie", label: t("cloud.nestPage.modeNever") },
                          ]}
                        />
                        <p className="text-xs text-fg-muted mt-1 px-1">
                          {up.mode === "sofort" ? t("cloud.nestPage.modeNowHint")
                            : up.mode === "geplant" ? t("cloud.nestPage.modePlannedHint") : t("cloud.nestPage.modeNeverHint")}
                        </p>
                      </div>
                      {up.mode === "geplant" && (
                        <>
                          <ChoicePills<NestUpdateEvery>
                            ariaLabel={t("cloud.nestPage.everyAria")}
                            value={up.every}
                            onChange={(every) => setUpdate({ every })}
                            disabled={updateBusy}
                            options={[
                              { value: "day", label: t("cloud.nestPage.everyDay") },
                              { value: "week", label: t("cloud.nestPage.everyWeek") },
                            ]}
                          />
                          <div className="grid grid-cols-2 gap-2">
                            {up.every === "week" && (
                              <SelectField<string>
                                label={t("cloud.nestPage.dayLabel")}
                                value={String(up.day)}
                                onChange={(d) => setUpdate({ day: Number(d) })}
                                options={DAY_KEYS.map((k, i) => ({ value: String(i + 1), label: t(`cloud.nestPage.day.${k}`) }))}
                                disabled={updateBusy}
                                size="sm"
                              />
                            )}
                            <NestTimeField value={up.time} disabled={updateBusy} onCommit={(time) => setUpdate({ time })} />
                          </div>
                        </>
                      )}
                      <LiveRegion tone="polite">
                        {up.state === "failed" && !attention.shown && (
                          <NoticeBox tone="warning">{t("cloud.nestPage.updateFailed", { v: settings.version ?? "" })}</NoticeBox>
                        )}
                      </LiveRegion>
                    </>
                  ) : (
                    <NoticeBox tone="accent">{t("cloud.nestPage.noUpdater")}</NoticeBox>
                  )}
                  <InlineError>{updateError}</InlineError>
                  <div className="border-t border-line" />
                  {/* ── 5353: Sicherheitsupdates des Servers — the host's real state ── */}
                  {hostSw && (
                    <>
                      <div className="space-y-1" data-nest-host-updates={hostSw.on ? "on" : "off"}>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-fg">{t("cloud.nestPage.hostUpdates")}</span>
                          <span className="ms-auto">
                            <Toggle
                              checked={hostSw.on}
                              onChange={(next) => setUpdate({ hostUpdates: next ? "on" : "off" })}
                              disabled={updateBusy || hostSw.pending}
                              aria-label={t("cloud.nestPage.hostUpdates")}
                            />
                          </span>
                        </div>
                        <p className="text-xs text-fg-muted px-1">
                          {hostSw.on ? t("cloud.nestPage.hostUpdatesOnHint") : t("cloud.nestPage.hostUpdatesOffHint")}
                        </p>
                      </div>
                      <div className="border-t border-line" />
                    </>
                  )}
                </>
              )}

              {/* ── Name + Speicher-Limit ── */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <TextField
                  id={`nest-page-name-${endpoint.url}`}
                  value={nameDraft ?? ""}
                  maxLength={80}
                  onChange={(v) => { setNameDraft(v); setSaved(false); }}
                  label={t("cloud.nestPage.nameLabel")}
                  placeholder={t("cloud.nestPage.namePlaceholder")}
                  size="sm"
                  disabled={!settings}
                />
                <CapacityInput
                  value={limitDraft?.value ?? ""}
                  unit={limitDraft?.unit ?? "GB"}
                  onValue={(value) => { setLimitDraft((cur) => ({ value, unit: cur?.unit ?? "GB" })); setSaved(false); }}
                  onUnit={(unit) => { setLimitDraft((cur) => ({ value: cur?.value ?? "", unit })); setSaved(false); }}
                  label={t("settings.nestSettingsLimitLabel")}
                  placeholder={t("cloud.nestPage.limitPlaceholder")}
                  help={settings && settings.diskFreeBytes == null ? t("settings.nestSettingsNoDiskMeasure") : t("settings.nestSettingsLimitHint")}
                  error={limitError}
                />
              </div>
              {/* 6264p (designer order 6264p, Aras Q1646/Q1647): a Nest at a hoster. */}
              {!guest && (
                <TextField
                  id={`nest-page-net-${endpoint.url}`}
                  inputMode="url"
                  spellCheck={false}
                  value={netDraft}
                  onChange={(v) => { setNetDraft(v); setSaved(false); if (netError) setNetError(null); }}
                  label={t("cloud.nestPage.netAddressLabel")}
                  placeholder={t("cloud.nestPage.netAddressPlaceholder")}
                  hint={t("cloud.nestPage.netAddressHint")}
                  error={netError ?? undefined}
                  size="sm"
                />
              )}
              <InlineError>{saveError}</InlineError>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={save} disabled={saving || (!settings && !(netChanged && !guest)) || !!limitError}>
                  {saving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
                  {saved ? t("settings.nestSettingsSaved") : t("common.save")}
                </Button>
              </div>
              {/* 6280d: the same row as on the other devices' pages. */}
              <SettingsCard padding="none" className="divide-y divide-line">
                <ActionRow
                  icon={<Trash2 size={16} aria-hidden="true" />}
                  iconTone="danger"
                  title={t("settings.deviceRemoveRow")}
                  subtitle={t("settings.deviceRemoveSubtitle")}
                  actionLabel={t("settings.deviceRemove")}
                  actionVariant="danger"
                  actionAriaLabel={t("settings.deviceRemoveAria", { device: name })}
                  onAction={() => { setRemoveError(null); setRemoveOpen(true); }}
                  disabled={removing || !trusted}
                  disabledHint={!trusted ? deviceLockedHint(t) : undefined}
                />
              </SettingsCard>
            </div>
          </CollapsibleSection>
          )}
          {/* 6280d: the canonical two-stage delete question (0.1.8) — stage 1 the
              existing „Gerät entfernen" texts, its red button only turns the
              window; stage 2 „Nest wirklich entfernen?" alone removes. */}
          {!guest && (
            <ConfirmDialog
              open={removeOpen}
              onOpenChange={(next) => { if (!next && !removing) setRemoveOpen(false); }}
              title={t("settings.deviceRemoveConfirmTitle")}
              description={t("settings.deviceRemoveConfirmNest", { device: name })}
              confirmLabel={t("settings.deviceRemove")}
              cancelLabel={t("common.cancel")}
              variant="delete"
              finalTitle={t("cloud.nestPage.removeFinalTitle")}
              finalDescription={t("cloud.nestPage.removeFinalBody", { device: name })}
              finalLabel={t("cloud.nestPage.removeFinalConfirm")}
              closeOnConfirm={false}
              busy={removing}
              error={removeError}
              onConfirm={() => { void removeNest(); }}
            />
          )}

          {/* ── 5584: Anrufe über dein Nest — collapsible, closed (card 10.74); none on a guest place (5740) ── */}
          {settings?.relay && relay && !guest && (
            <CollapsibleSection
              variant="card"
              title={t("cloud.nestPage.relayTitle")}
              leading={<SectionTile icon={PhoneCall} tone="green" />}
              isOpen={relayOpen}
              onToggle={() => setRelayOpen((o) => !o)}
            >
              <div className="p-3 space-y-3" data-nest-relay={relay.state}>
                <p className="text-sm font-medium text-fg px-1">{relay.state === "pending" ? t("cloud.nestPage.relayPending") : relay.state === "yes" ? t("cloud.nestPage.relayYes") : t("cloud.nestPage.relayNo")}</p>
                <LiveRegion tone="polite">
                  {relay.error && (
                    <NoticeBox tone="warning">
                      {t("cloud.nestPage.relayError", { reason: t(relay.error === "start" ? "cloud.nestPage.relayErrorStart" : "cloud.nestPage.relayErrorSetup") })}
                    </NoticeBox>
                  )}
                  {relay.closedPort !== null && (
                    <NoticeBox tone="accent">{t("cloud.nestPage.relayClosed", { port: relay.closedPort })}</NoticeBox>
                  )}
                </LiveRegion>
                {relay.notInstalled && <NoticeBox tone="accent">{t("cloud.nestPage.relayNoUpdater")}</NoticeBox>}
                <p className="text-xs text-fg-muted px-1">{t("cloud.nestPage.relayPortsIntro")}</p>
                <ReadoutField label={t("cloud.nestPage.relayPortsLabel")} rows={3} copy value={relayPortLines(settings.relay.needs, t)} />
                <div>
                  <ChoicePills<"use" | "off" | "other">
                    ariaLabel={t("cloud.nestPage.relayTitle")}
                    value={relayPill}
                    onChange={(v) => {
                      if (v === "other") { setRelayOtherOpen(true); setRelayBad(false); return; }
                      setRelayOtherOpen(false);
                      void setRelay(v === "use" ? { choice: "use", defaults: true } : { choice: "off" });
                    }}
                    disabled={relayBusy || relay.locked}
                    options={[
                      { value: "use", label: t("cloud.nestPage.relayUse") },
                      { value: "off", label: t("cloud.nestPage.relayOff") },
                      { value: "other", label: t("cloud.nestPage.relayOther") },
                    ]}
                  />
                  <p className="text-xs text-fg-muted mt-1 px-1">
                    {relayPill === "use" ? t("cloud.nestPage.relayUseHint")
                      : relayPill === "off" ? t("cloud.nestPage.relayOffHint") : t("cloud.nestPage.relayOtherHint")}
                  </p>
                </div>
                {relayPill === "other" && relayPorts && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      {([
                        ["port", "cloud.nestPage.relayPortLabel"],
                        ["tlsPort", "cloud.nestPage.relayTlsPortLabel"],
                        ["minPort", "cloud.nestPage.relayFromLabel"],
                        ["maxPort", "cloud.nestPage.relayToLabel"],
                      ] as const).map(([k, label]) => (
                        <div key={k} className="space-y-1">
                          <label htmlFor={`nest-relay-${k}-${endpoint.url}`} className="block text-xs text-fg-muted">{t(label)}</label>
                          <NumberField
                            id={`nest-relay-${k}-${endpoint.url}`}
                            ariaLabel={t(label)}
                            value={relayPorts[k]}
                            onChange={(v) => { setRelayPorts((cur) => (cur ? { ...cur, [k]: v } : cur)); setRelayBad(false); }}
                            min={1}
                            max={65535}
                            disabled={relayBusy || relay.locked}
                          />
                        </div>
                      ))}
                    </div>
                    <InlineError>{relayBad ? t("cloud.nestPage.relayBadPorts") : null}</InlineError>
                    <div className="flex items-center gap-2">
                      <Button variant="secondary" size="sm" onClick={applyOtherPorts} disabled={relayBusy || relay.locked}>
                        {relayBusy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
                        {t("cloud.nestPage.relayApply")}
                      </Button>
                      <Button variant="ghost" size="sm" className="ms-auto" onClick={() => void setRelay({ choice: "use", defaults: true })} disabled={relayBusy || relay.locked}>
                        {t("cloud.nestPage.relayDefaults")}
                      </Button>
                    </div>
                  </>
                )}
                <InlineError>{relayFailed ? t("cloud.nestPage.relaySaveFailed") : null}</InlineError>
                {relay.showAddress && (
                  <p className="text-xs text-fg-muted px-1">
                    {settings.relay.publicIp
                      ? t("cloud.nestPage.relayAddress", { ip: settings.relay.publicIp })
                      : t("cloud.nestPage.relayAddressNoIp")}
                  </p>
                )}
              </div>
            </CollapsibleSection>
          )}

          {/* ── 3. Was im Nest liegt ── */}
          {settings && (
            <CollapsibleSection
              variant="card"
              title={t("cloud.nestPage.contentTitle")}
              leading={<SectionTile icon={FolderOpen} tone="violet" />}
              isOpen={contentOpen}
              onToggle={() => setContentOpen((o) => !o)}
            >
              <div className="p-3 space-y-2">
                <p className="text-xs text-fg-muted px-1">{t("cloud.nestPage.contentIntro")}</p>
                <p className="text-xs text-fg-muted px-1">{t("cloud.nestPage.contentSubtitle", { size: formatStorage(nestFileBytes(settings)) })}</p>
                <ul className="divide-y divide-line">
                  <ContentRow icon={User} tone="violet" title={t("cloud.nestPage.rowProfile")} line={t("cloud.nestPage.rowProfileLine")} />
                  <ContentRow icon={Users} tone="teal" title={t("cloud.nestPage.rowPeople")} line={t("cloud.nestPage.rowPeopleLine")} />
                  <ContentRow icon={CalendarDays} tone="amber" title={t("cloud.nestPage.rowDay")} line={t("cloud.nestPage.rowDayLine")} />
                  <ContentRow icon={ImageIcon} tone="pink" title={t("cloud.nestPage.rowPhotos")} onOpen={onOpenArea ? () => onOpenArea("photos", name) : undefined}
                    line={t("cloud.nestPage.countPhotos", { count: settings.areas?.photos?.count ?? 0, size: formatStorage(settings.areas?.photos?.bytes ?? 0) })} />
                  <ContentRow icon={Video} tone="violet" title={t("cloud.nestPage.rowVideos")} onOpen={onOpenArea ? () => onOpenArea("videos", name) : undefined}
                    line={t("cloud.nestPage.countVideos", { count: settings.areas?.videos?.count ?? 0, size: formatStorage(settings.areas?.videos?.bytes ?? 0) })} />
                  <ContentRow icon={FileText} tone="blue" title={t("cloud.nestPage.rowDocuments")} onOpen={onOpenArea ? () => onOpenArea("documents", name) : undefined}
                    line={t("cloud.nestPage.countDocuments", { count: documentsWithFolders(settings).count, size: formatStorage(documentsWithFolders(settings).bytes) })} />
                  <ContentRow
                    icon={KeyRound}
                    tone="indigo"
                    title={t("cloud.nestPage.rowRescue")}
                    line={settings.hasRecoveryVault || recoveryCopyStands() ? t("cloud.nestPage.rowRescueLine") : t("settings.nestRecoverySubtitleNone")}
                    onOpen={onOpenRescue}
                  />
                </ul>
              </div>
            </CollapsibleSection>
          )}
          {/* ── 4. Ordner auf diesem Gerät (4237) — only where the device has folder hands ── */}
          <NestFolderCard nestUrl={endpoint.url} />
          {/* ── 5. Gäste (5354a, card 10 10.83) — the owner's own Nest only ── */}
          {settings && !endpoint.guest && <NestGuestsCard nestUrl={endpoint.url} formatStorage={formatStorage} />}
          {/* ── 6. Diagnose (5355a, card 10 10.85) — the owner's own Nest only, at the very bottom ── */}
          {settings && !endpoint.guest && <NestDiagCard nestUrl={endpoint.url} route={route} formatStorage={formatStorage} />}
          {/* ── 7. Wartung (6116br, card 10 10.94) — the owner's own Nest only, after Diagnose ── */}
          {settings && !endpoint.guest && (
            <NestMaintenanceCard
              nestUrl={endpoint.url}
              onPower={(action) => {
                if (action === "restart") setRestarting({ since: Date.now(), away: false });
                else refresh();
              }}
            />
          )}
          {!settings && state.kind !== "loading" && (
            <p className="text-xs text-fg-muted px-1 flex items-center gap-2">
              <HardDrive size={14} aria-hidden="true" />{shownAddress}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** 5121: one row of the Zustand card — icon 16, name, value at the end. */
function StateRow({ icon: Icon, label, value, warn = false }: { icon: LucideIcon; label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <Icon size={16} className={`${warn ? "text-warning" : "text-fg-muted"} shrink-0`} aria-hidden="true" />
      <span className="text-sm text-fg">{label}</span>
      <span className={`ms-auto text-xs text-end ${warn ? "text-warning" : "text-fg-muted"}`}>{value}</span>
    </div>
  );
}

/** Loader2 turning — for a building block that takes its symbol as a component (AddEntryButton). */
const SpinningLoader = forwardRef<SVGSVGElement, LucideProps>(function SpinningLoader({ className, ...props }, ref) {
  return <Loader2 ref={ref} {...props} className={`animate-spin ${className ?? ""}`} />;
}) as unknown as LucideIcon;

// ── Ordner auf diesem Gerät (4237; card 10 10.61) ─────────────────────────────

/** The folders of THIS device synced into this Nest: switch, Behalten / Nur im Nest, add, space. */
function NestFolderCard({ nestUrl }: { nestUrl: string }) {
  const { t } = useTranslation();
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [folders, setFolders] = useState<SyncedFolder[]>([]);
  const [, setTick] = useState(0);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const read = useCallback(() => {
    setFolders(loadFolders().filter((f) => f.nestUrl === nestUrl));
    setTick((n) => n + 1);
  }, [nestUrl]);
  useEffect(() => {
    let alive = true;
    void folderSyncAvailable().then((ok) => {
      if (!alive || !ok) return;
      setAvailable(true);
      read();
      void measureFolders(nestUrl);
    });
    window.addEventListener(FOLDER_SYNC_CHANGED_EVENT, read);
    return () => { alive = false; window.removeEventListener(FOLDER_SYNC_CHANGED_EVENT, read); };
  }, [nestUrl, read]);
  // 4237r: on Windows a pick once never answered, and the button stayed dead
  // until the page was left. The system dialog is modal: when the window has
  // the focus again and the answer still is not there, the button comes back
  // (a late answer still counts; a second dialog is then the person's choice).
  useEffect(() => {
    if (!adding) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onFocus = () => { clearTimeout(timer); timer = setTimeout(() => setAdding(false), 3000); };
    window.addEventListener("focus", onFocus);
    return () => { clearTimeout(timer); window.removeEventListener("focus", onFocus); };
  }, [adding]);
  if (!available) return null;

  const on = folders.filter((f) => f.on);
  const hereOf = (f: SyncedFolder) => folderStatus(f.id).hereBytes ?? 0;
  const here = on.reduce((n, f) => n + hereOf(f), 0);
  const free = on.map((f) => folderStatus(f.id).freeBytes).find((b): b is number => b != null)
    ?? folders.map((f) => folderStatus(f.id).freeBytes).find((b): b is number => b != null)
    ?? null;
  const add = async () => {
    setAdding(true);
    setAddError(null);
    const r = await addFolder(nestUrl);
    setAdding(false);
    if (r.kind === "already") setAddError(t("cloud.nestPage.folderAlready"));
    else if (r.kind === "nested") setAddError(t("cloud.nestPage.folderNested"));
    else if (r.kind === "failed") setAddError(t("cloud.nestPage.folderAddFailed"));
    else if (r.kind === "added") setOpen(true);
    read();
  };

  return (
    <CollapsibleSection
      variant="card"
      title={t("cloud.nestPage.foldersTitle")}
      leading={<SectionTile icon={Monitor} tone="cyan" />}
      isOpen={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <div className="p-3 space-y-3" data-testid="nest-folder-card">
        <p className="text-xs text-fg-muted px-1">{t("cloud.nestPage.foldersIntro")}</p>
        {folders.length > 0 && (
          <ul className="divide-y divide-line">
            {folders.map((f) => (
              <li key={f.id} className="py-2 space-y-2">
                <div className="flex items-center gap-3 min-h-[44px]">
                  <Folder size={22} className="text-icon-teal shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-fg truncate">{f.name}</div>
                    <div className="text-xs text-fg-muted truncate" dir="auto">{folderPlace(f.root)} · {formatStorage(hereOf(f))}</div>
                  </div>
                  <Toggle
                    checked={f.on}
                    onChange={(next) => { setFolderOn(f.id, next); read(); }}
                    aria-label={f.name}
                  />
                </div>
                {f.on && (
                  <>
                    <ChoicePills<FolderSyncMode>
                      ariaLabel={f.name}
                      value={f.mode}
                      onChange={(mode) => { setFolderMode(f.id, mode); read(); }}
                      options={[
                        { value: "keep", label: t("cloud.nestPage.folderKeep") },
                        { value: "nestOnly", label: t("cloud.nestPage.folderNestOnly") },
                      ]}
                    />
                    <p className="text-xs text-fg-muted px-1">
                      {f.mode === "keep" ? t("cloud.nestPage.folderKeepHint") : t("cloud.nestPage.folderNestOnlyHint")}
                    </p>
                  </>
                )}
                {/* 4238v (designer 4238s): switched off — what happens to a deletion meanwhile (10.61 „Switching on"). */}
                {!f.on && <p className="text-xs text-fg-muted px-1">{t("cloud.nestPage.folderOffHint")}</p>}
              </li>
            ))}
          </ul>
        )}
        {/* 4237y: the system dialog and its answer take seconds (tester 4237x: ~6 s) — the button says it works. */}
        <AddEntryButton label={t("cloud.nestPage.folderAdd")} onClick={add} disabled={adding} aria-busy={adding} icon={adding ? SpinningLoader : undefined} />
        <InlineError>{addError}</InlineError>
        {free != null && (
          <ProgressBar
            title={t("cloud.nestPage.folderSpace")}
            value={here}
            max={here + free}
            label={t("cloud.nestPage.folderSpaceLine", { here: formatStorage(here), free: formatStorage(free) })}
          />
        )}
      </div>
    </CollapsibleSection>
  );
}

/** Bytes of files (photos + videos + documents) on this Nest. */


/** Literal classes — Tailwind only sees what stands written in the source. */
const ROW_TONE = {
  violet: "bg-icon-violet-soft text-icon-violet",
  teal: "bg-icon-teal-soft text-icon-teal",
  amber: "bg-icon-amber-soft text-icon-amber",
  pink: "bg-icon-pink-soft text-icon-pink",
  blue: "bg-icon-blue-soft text-icon-blue",
  indigo: "bg-icon-indigo-soft text-icon-indigo",
} as const;

function ContentRow({ icon: Icon, tone, title, line, onOpen }: {
  icon: typeof User; tone: keyof typeof ROW_TONE; title: string; line: string;
  /** 4225x: the byte areas open their page. */
  onOpen?: () => void;
}) {
  const inner = (
    <>
      <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${ROW_TONE[tone]}`}>
        <Icon size={16} aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-fg truncate">{title}</div>
        <div className="text-xs text-fg-muted break-words">{line}</div>
      </div>
      {onOpen ? <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" /> : null}
    </>
  );
  return (
    <li className="flex items-center gap-3 py-2 min-h-[44px]">
      {onOpen ? (
        <button type="button" onClick={onOpen} className="flex items-center gap-3 flex-1 min-w-0 text-start rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none">
          {inner}
        </button>
      ) : (
        <div className="flex items-center gap-3 flex-1 min-w-0">{inner}</div>
      )}
    </li>
  );
}

/** Uhrzeit for „Geplant" — the time form of 0.1.37, sent when it is whole. */
function NestTimeField({ value, disabled, onCommit }: { value: string; disabled: boolean; onCommit: (v: string) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  return (
    <TextField
      form="time"
      label={t("cloud.nestPage.timeLabel")}
      value={draft}
      onChange={(v) => {
        setDraft(v);
        if (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) && v !== value) onCommit(v);
      }}
      disabled={disabled}
      size="sm"
    />
  );
}
