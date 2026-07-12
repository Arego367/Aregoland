import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { ArrowLeft, Phone, Video, MoreVertical, Mic, Send, Smile, Check, Image as ImageIcon, Camera, FileText, X, Trash2, Reply, Pencil, Download, Play, Pause, Square, Search, Palette, FolderOpen, Ban, Plus, PhoneIncoming, PhoneOutgoing, PhoneMissed, Bell, BellOff, Flag, Copy } from "lucide-react";
import { useTranslation } from 'react-i18next';
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import { motion, AnimatePresence } from "motion/react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as ContextMenu from "@radix-ui/react-context-menu";
import {
  CenteredAlertDialog,
  CenteredDialog,
  DialogTitle,
  DialogDescription,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import { loadHistory, saveHistory, clearChatLocal, type StoredMessage } from "@/app/lib/chats";
import { logDiag } from "@/app/lib/diagnostics";
import { mirrorChatMessage } from "@/app/lib/chat-mirror-sync";
import { resolveCanonicalRoomId, getPeerIdFromRoomId } from "@/app/lib/app-helpers";
import { notifyCallHandledElsewhere, CALL_HANDLED_ELSEWHERE_EVENT, type CallHandledElsewhereDetail } from "@/app/lib/call-ring-sync";
import Button from "./Button";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import type { P2PStatus, CallSignal } from "@/app/lib/p2p-manager";
import CallOverlay from './CallOverlay';
import { type CallState, type CallType, RING_ACCEPT_MAX_TOTAL_MS } from '@/app/lib/call-manager';
import { CallOrchestrator } from '@/app/lib/call-orchestrator';
import { resolveCallTargets } from '@/app/lib/call-targets';
import { resolveGuardianTargets } from '@/app/lib/signal/guardian-targets';
import { getEffectiveDndForSender } from '@/app/lib/block-dnd';
import { isChatMuted, setChatMuted } from '@/app/lib/chat-mute';
import { useCallRecording } from '@/app/hooks/useCallRecording';
import { ContactDetailModal } from './ContactDetailModal';
import { blockContact, isBlocked, loadContacts } from "@/app/auth/contacts";
import { getContactNote, saveContactNote } from "@/app/lib/contact-notes";
import type { Contact } from "@/app/types";
import { loadIdentity, loadAlId, getSigningKey } from "@/app/auth/identity";
import { sendCallPush, sendCallCancelPush, sendCallRejectPush } from "@/app/lib/signal/push-wakeup";
import { buildCallChatMessage, saveCallLogEntry, type CallDirection } from "@/app/lib/calls";
import { logCallDiag, shortId } from "@/app/lib/call-diagnostics";
import { nativeNotifyCallScreenVisible, nativeNotifyCallEnded } from "@/app/lib/native/bridge";
import { type CallTransport } from "@/app/lib/call-security";
import { getSharedContactProfile, isDeletedAccountContact } from "@/app/lib/shared-contact-profiles";
import { isDeviceId } from "@/app/auth/crypto";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import data from '@emoji-mart/data';
import Picker from '@emoji-mart/react';
type Message = StoredMessage;

interface ChatScreenProps {
  /**
   * Gruppen-Anruf (11.12): die Anruf-Knöpfe einer Gruppe starten den
   * Mesh-Gruppen-Call der App-Ebene statt des 1:1-Orchestrators.
   */
  onStartGroupCall?: (type: CallType) => void;
  chatId: string;
  chatName: string;
  chatAvatar: string;
  isGroup: boolean;
  roomId: string;
  onBack: () => void;
  /** Forgejo #24: Konto restlos löschen (inkl. alter Geräte-IDs) — aus dem Chat-Menü. */
  onDeleteContact?: (contactId: string) => void;
  onLastMessage?: (text: string) => void;
  /** null = voll zugriff, string = Sperrgrund (wird angezeigt) */
  chatLockReason?: string | null;
  /** P2P Status + Send kommen jetzt von App.tsx (P2PManager) */
  p2pStatus: P2PStatus;
  p2pError: string | null;
  sendP2PMessage: (text: string, msgId: string) => Promise<'delivered' | 'pending' | false>;
  sendP2PFile: (fileData: string, fileName: string, fileMime: string, msgId: string) => Promise<boolean>;
  sendP2PEdit: (msgId: string, newText: string) => Promise<boolean>;
  sendP2PDelete: (msgId: string) => Promise<boolean>;
  /** „Für beide löschen": sendet ein chat_clear-Signal oder queued bei Offline */
  sendP2PChatClear: () => Promise<'delivered' | 'pending' | false>;
  /** Toast-Anzeige (wird in App.tsx zentral gerendert) */
  showToast?: (text: string, type: 'info' | 'warning') => void;
  /** App.tsx ruft handler(msg) auf wenn eine P2P-Nachricht für diesen Room ankommt */
  registerMessageHandler: (handler: (msg: StoredMessage) => void) => void;
  unregisterMessageHandler: () => void;
  /** App.tsx ruft handler(msgId, status) auf wenn eine pending Nachricht zugestellt wurde */
  registerStatusHandler: (handler: (msgId: string, status: StoredMessage['status']) => void) => void;
  unregisterStatusHandler: () => void;
  /** App.tsx ruft handler(msgId, newText) auf wenn der Peer eine Nachricht bearbeitet */
  registerEditHandler: (handler: (msgId: string, newText: string) => void) => void;
  unregisterEditHandler: () => void;
  /** App.tsx ruft handler(msgId) auf wenn der Peer eine Nachricht löscht */
  registerDeleteHandler: (handler: (msgId: string) => void) => void;
  unregisterDeleteHandler: () => void;
  /** App.tsx ruft handler() auf wenn der Peer den ganzen Verlauf löscht */
  registerClearHandler: (handler: () => void) => void;
  unregisterClearHandler: () => void;
  /**
   * Anruf-Signaling — Multi-Device-tauglich (506): pro Pair-Room (Gerät) statt fix
   * an die eine Chat-Room. Der Anruf-Orchestrator fächert über mehrere Geräte aus.
   */
  sendCallSignal: (roomId: string, signal: CallSignal) => Promise<boolean>;
  /** Warmt die Signaling-/P2P-Verbindung zu einer Ziel-Room (Fan-out, lazy mesh). */
  connectCallRoom: (roomId: string) => void;
  registerCallSignalHandler: (handler: (roomId: string, signal: CallSignal) => void) => void;
  unregisterCallSignalHandler: () => void;
  /** Meldet App.tsx die Pair-Rooms des laufenden Anrufs (Signal-Routing). */
  setActiveCallRooms: (rooms: string[]) => void;
  /**
   * 454g — Transport-Sicherheit der Anruf-Leitung (geprüfte Signal-Sitzung vs.
   * ungeprüfter ECDH-Schlüssel). Quelle für den sichtbaren Sicherheits-Status im
   * Anruf-Bildschirm und die Kind-fail-closed-Sperre beim Starten.
   *
   * 635 (Schicht 3): Optionaler `roomId` — ohne Argument die aktive Chat-Room
   * (heutiges Verhalten), mit Argument die Transport-Sicherheit einer BELIEBIGEN
   * Fan-out-Ziel-Room. Nötig, um den Anruf zu starten, sobald IRGENDEIN
   * aufgelöstes Geräte-Ziel der Person eine geprüfte Linie hat — nicht nur das
   * eine eingefrorene Haupt-Gerät (633i: der eigentliche Tor-Posten).
   */
  getCallChannelSecurity?: (roomId?: string) => CallTransport;
  /**
   * 635 (Schicht 3): P2P-Status einer BELIEBIGEN Pair-Room (nicht nur der aktiven
   * Chat-Room). App.tsx liest ihn aus der `p2pStatuses`-Map. Zusammen mit
   * `getCallChannelSecurity(roomId)` erlaubt das, den Anruf-Start an die ZUERST
   * verbindende Ziel-Room zu hängen statt an das eine eingefrorene Haupt-Gerät.
   */
  getRoomP2PStatus?: (roomId: string) => P2PStatus;
  /**
   * Anruf-Schnellstart: true, sobald Anruf-Signale zu dieser Room JETZT
   * zustellbar sind — geprüfte Signal-Session plus offener Pair-Room-WS
   * (call_relay-Notweg) ODER offener DataChannel. Der Anruf startet damit
   * sofort, ohne den vollen DataChannel-Aufbau der Gegenseite abzuwarten
   * (P2PManager.isCallPathReady).
   */
  isCallPathReady?: (roomId: string) => boolean;
  onChatCleared?: () => void;
  /** 1021s: Wenn gesetzt, springt der Chat beim Öffnen zur Nachricht und hebt sie kurz hervor. */
  deepLinkMessageId?: string | null;
  /** 1021s: Wird aufgerufen sobald die DeepLink-Anzeige verbraucht ist. */
  onDeepLinkConsumed?: () => void;
  /**
   * 1155d: Klick auf eine task_discussion_marker-Pille springt zur passenden
   * Container-Bubble im Alltag. App.tsx setzt den Deep-Link-State und
   * navigiert zum Kalender-Screen.
   */
  onOpenTaskDiscussion?: (containerId: string, messageId: string) => void;
  /** 1188: Bei Gruppen-Chat — Tap auf Header öffnet das Gruppen-Profil. */
  onOpenGroupProfile?: (groupId: string) => void;
}

// 440ae: Gesprächsdauer als m:ss (z.B. „1:05"); ab einer Stunde h:mm:ss.
function formatCallDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return h > 0
    ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
    : `${m}:${s.toString().padStart(2, '0')}`;
}

// ── Audio-Player für Sprachnachrichten ───────────────────────────────────────

function AudioMessage({ src, isMine, timestamp }: { src: string; isMine: boolean; timestamp?: string }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const rafRef = useRef<number | null>(null);

  // data: URL → Blob URL konvertieren (Edge kann data:audio/webm nicht abspielen)
  useEffect(() => {
    if (!src) return;
    try {
      let binary: string;
      let mime: string;
      if (src.startsWith('data:')) {
        const [header, b64] = src.split(',');
        mime = header.split(':')[1]?.split(';')[0] ?? 'audio/webm';
        binary = atob(b64);
      } else {
        // Reines Base64
        mime = 'audio/webm';
        binary = atob(src);
      }
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: mime });
      const url = URL.createObjectURL(blob);
      setBlobUrl(url);
      return () => URL.revokeObjectURL(url);
    } catch {
      // Fallback: direkt verwenden
      setBlobUrl(src);
    }
  }, [src]);

  const tick = useCallback(() => {
    const a = audioRef.current;
    if (a && a.duration) {
      setProgress(a.currentTime / a.duration);
      setDuration(a.duration);
    }
    if (playing) rafRef.current = requestAnimationFrame(tick);
  }, [playing]);

  useEffect(() => {
    if (playing) rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [playing, tick]);

  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) { a.pause(); setPlaying(false); }
    else { a.play().catch(() => {}); setPlaying(true); }
  };

  const fmt = (s: number) => {
    if (!s || !isFinite(s)) return '0:00';
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };

  const applyTime = (newTime: number) => {
    const a = audioRef.current;
    if (!a || !a.duration) return;
    const clamped = Math.max(0, Math.min(a.duration, newTime));
    a.currentTime = clamped;
    setProgress(clamped / a.duration);
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audioRef.current;
    if (!a || !a.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    applyTime(((e.clientX - rect.left) / rect.width) * a.duration);
  };

  const onSliderKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const a = audioRef.current;
    if (!a || !a.duration) return;
    switch (e.key) {
      case 'ArrowRight': case 'ArrowUp': e.preventDefault(); applyTime(a.currentTime + 5); break;
      case 'ArrowLeft': case 'ArrowDown': e.preventDefault(); applyTime(a.currentTime - 5); break;
      case 'PageUp': e.preventDefault(); applyTime(a.currentTime + 10); break;
      case 'PageDown': e.preventDefault(); applyTime(a.currentTime - 10); break;
      case 'Home': e.preventDefault(); applyTime(0); break;
      case 'End': e.preventDefault(); applyTime(a.duration); break;
    }
  };

  if (!blobUrl) return null;

  // Eine schlanke Zeile: Knopf, Regler und Zeiten nebeneinander — die Blase ist
  // damit nur so hoch wie der Abspiel-Knopf. Der Regler streckt sich unsichtbar
  // auf die volle Zeilen-Höhe (Touch-Ziel), sichtbar bleibt nur die dünne Spur.
  return (
    <div className="flex items-center gap-2.5 min-w-[200px]">
      <audio
        ref={audioRef}
        src={blobUrl}
        preload="metadata"
        onLoadedMetadata={() => setDuration(audioRef.current?.duration ?? 0)}
        onEnded={() => { setPlaying(false); setProgress(0); }}
      />
      <button onClick={toggle} aria-label={playing ? 'Pause' : 'Abspielen'} className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${isMine ? 'bg-blue-500/30 text-white' : 'bg-gray-600/50 text-gray-200'}`}>
        {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} className="ms-0.5" aria-hidden="true" />}
      </button>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Wiedergabeposition"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(progress * duration)}
        aria-valuetext={`${fmt(progress * duration)} von ${fmt(duration)}`}
        onClick={seek}
        onKeyDown={onSliderKeyDown}
        className="relative flex-1 self-stretch flex items-center cursor-pointer outline-none rounded-full focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <div className="relative h-1.5 w-full rounded-full bg-white/15">
          <div className="absolute inset-y-0 start-0 rounded-full bg-white/60 transition-[width]" style={{ width: `${progress * 100}%` }} />
        </div>
      </div>
      <span className={`text-[10px] shrink-0 tabular-nums ${isMine ? 'text-blue-200' : 'text-gray-400'}`}>
        {playing ? fmt(audioRef.current?.currentTime ?? 0) : fmt(duration)}
        {timestamp ? ` · ${timestamp}` : ''}
      </span>
    </div>
  );
}

/** Erkennt ob eine Nachricht eine Sprachnachricht ist (auch wenn type='file') */
function isVoiceMessage(msg: { type: string; fileName?: string; fileMime?: string }) {
  if (msg.type === 'audio') return true;
  if (msg.fileName?.match(/^voice\./i)) return true;
  if (msg.fileMime?.startsWith('audio/')) return true;
  return false;
}

const URL_REGEX = /(https?:\/\/[^\s<>"']+)/g;

function truncateUrl(url: string, max = 50): string {
  try {
    const u = new URL(url);
    const display = u.hostname + u.pathname;
    return display.length > max ? display.slice(0, max) + '…' : display;
  } catch {
    return url.length > max ? url.slice(0, max) + '…' : url;
  }
}

function linkifyText(text: string): (string | JSX.Element)[] {
  const parts = text.split(URL_REGEX);
  return parts.map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline break-all hover:opacity-80">{truncateUrl(part)}</a>
    ) : part
  );
}

const isRealP2PRoom = (roomId: string) => roomId.includes(':');


export default function ChatScreen({
  chatId, chatName, chatAvatar, isGroup, roomId, onBack, onDeleteContact, onLastMessage, onStartGroupCall,
  chatLockReason, p2pStatus, p2pError, sendP2PMessage, sendP2PFile,
  sendP2PEdit, sendP2PDelete, sendP2PChatClear, showToast,
  registerMessageHandler, unregisterMessageHandler,
  registerStatusHandler, unregisterStatusHandler,
  registerEditHandler, unregisterEditHandler,
  registerDeleteHandler, unregisterDeleteHandler,
  registerClearHandler, unregisterClearHandler,
  sendCallSignal, connectCallRoom, registerCallSignalHandler, unregisterCallSignalHandler,
  setActiveCallRooms,
  getCallChannelSecurity,
  getRoomP2PStatus,
  isCallPathReady,
  onChatCleared,
  deepLinkMessageId,
  onDeepLinkConsumed,
  onOpenTaskDiscussion,
  onOpenGroupProfile,
}: ChatScreenProps) {
  const { t, i18n } = useTranslation();
  // Nachrichtenverlauf: aus localStorage laden (enthält auch Hintergrund-Nachrichten)
  const [messages, setMessages] = useState<Message[]>(() =>
    loadHistory(roomId)
  );
  const [inputText, setInputText] = useState("");
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [isClearDialogOpen, setIsClearDialogOpen] = useState(false);
  // Forgejo #24: Bestätigung für „Konto löschen" (Eintrag samt alter Geräte-IDs tilgen).
  const [isDeleteContactDialogOpen, setIsDeleteContactDialogOpen] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const emojiPickerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── Menü-Features ───────────────────────────────────────────────────────────
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [showMediaGallery, setShowMediaGallery] = useState(false);
  const [chatBg, setChatBg] = useState<string>(() => localStorage.getItem(`aregoland_chatbg_${roomId}`) ?? '');
  const [showBgPicker, setShowBgPicker] = useState(false);
  // 446f: Pro-Chat stummschalten — kein Ton/Banner für diesen Chat.
  const [muted, setMuted] = useState(() => isChatMuted(chatId));
  const [showContactDetail, setShowContactDetail] = useState(false);
  // 63b: editierbarer Detail-Kontakt mit eigenen lokalen Notiz-Feldern.
  const [contactDetailData, setContactDetailData] = useState<Contact | null>(null);
  // 555b: Melde-Funktion im direkten Chat. Im Haus gibt es ein rollen-internes
  // Melde-System (an Gründer/Admin) — im P2P-Chat gibt es keinen Moderator, also
  // geht die Meldung an den Aregoland-Support (gleicher /support-Kanal wie die
  // Support-Kachel im Haus, der ein Forgejo-Issue anlegt). DSA Art. 28: überall
  // ein einfach erreichbarer Meldeweg, gerade für Kinder mit nur P2P-Kontakten.
  const [reportTarget, setReportTarget] = useState<
    | { kind: 'contact' }
    | { kind: 'message'; messageId: string; preview: string }
    | null
  >(null);
  const [reportNote, setReportNote] = useState("");
  const [reportSending, setReportSending] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  // 1188: Mitglieder-Zähler für Gruppen-Header.
  const [groupMemberCount, setGroupMemberCount] = useState<number>(() => isGroup ? loadGroupMembers(chatId).length : 0);
  useEffect(() => {
    if (!isGroup) return;
    const refresh = () => setGroupMemberCount(loadGroupMembers(chatId).length);
    refresh();
    window.addEventListener('aregoland-group-members-changed', refresh);
    return () => window.removeEventListener('aregoland-group-members-changed', refresh);
  }, [isGroup, chatId]);

  // 68: Chat-Kopf nutzt dieselbe geteilte Profil-Quelle wie das Kontakt-Detail
  // (63a/63c) — Name, Bild und Status-Text aus getSharedContactProfile, Fallback
  // auf den lokalen Snapshot (chatName/chatAvatar). Nur für Einzelkontakte.
  const sharedProfile = useMemo(
    () => (isGroup ? null : getSharedContactProfile(chatId)),
    [isGroup, chatId],
  );
  // 74: Hat der Kontakt sein Konto gelöscht, erscheint er als „Gelöschtes Konto"
  // ohne Bild — überschreibt jeden Namens-/Bild-Schnappschuss. Der Chatverlauf
  // bleibt lesbar.
  const accountDeleted = useMemo(
    () => (isGroup ? false : isDeletedAccountContact(chatId)),
    [isGroup, chatId],
  );
  // Lokaler Kontakt-Eintrag — liefert einen echten Anzeigenamen, falls der
  // Chat-Snapshot (chatName) nur die rohe Geräte-ID trägt (z.B. Chat wurde aus
  // einer eingehenden Nachricht angelegt, bevor ein Profil-Name bekannt war).
  const storedContact = useMemo(
    () => (isGroup ? null : loadContacts().find((c) => c.deviceId === chatId) ?? null),
    [isGroup, chatId],
  );
  // Verknüpftes Kind: der vom Verwalter im FamilyTab vergebene Name landet NUR im
  // `linked_children`-Cache, nicht im Kontakt-Eintrag oder im geteilten Profil.
  // Dieselbe Überlagerung wie die Menschen-Liste (4.1, `menschen.ts`) — sonst zeigt
  // der Chat-Kopf bei einem Kind ohne geteiltes Profil die nackte Geräte-ID.
  const childOverlay = useMemo(() => {
    if (isGroup) return null;
    const c = loadLinkedChildren().find((x) => x.childId === chatId);
    if (!c) return null;
    const name = c.displayName?.trim();
    const alId = c.alId?.trim() || null;
    if (!name || name === c.childId) return { realName: null, alId };
    // Echter Name (nicht der AL-ID-Fallback) gewinnt überall; nur AL-ID ersetzt
    // ausschließlich die blanke Geräte-ID.
    return { realName: name !== (c.alId ?? '').trim() ? name : null, alId };
  }, [isGroup, chatId]);
  // Niemals die blanke Geräte-ID als Name zeigen. Reihenfolge wie in der Liste:
  // echter Kind-Name › geteiltes Profil › lokaler Kontakt-Name (sofern nicht selbst
  // die ID) › Snapshot (sofern nicht selbst die ID) › AL-ID als lesbarere Notlösung
  // › „Unbekannt".
  // 478: Der lokale Kontakt-Name UND der finale Fallback durften vorher die rohe
  // Geräte-ID durchreichen. Bei einem vom Verwalter freigegebenen Kontakt, dessen
  // verschlüsselter Anzeigename beim Kind nicht ankam (Entschlüsselung scheiterte →
  // displayName fiel auf die Kontakt-ID), war `storedContact.displayName` selbst die
  // rohe ID und stand ungeprüft an Stelle 3 — der Chat-Kopf zeigte „AC-DRD…" statt
  // AL-ID/„Unbekannt" (Aras 478). Jetzt wird die ID an JEDER Stufe per isDeviceId
  // ausgesiebt; der letzte Fallback ist „Unbekannt" (Gruppen behalten ihren echten Namen).
  // 711 (Forgejo #59): Auch der GETEILTE Profil-Name kann selbst die rohe Geräte-ID
  // sein (namenloser Kontakt, `identity.displayName` = deviceId). Darum den geteilten
  // displayName ebenfalls aussieben und — wie in der Menschen-Liste — auf den vom
  // Kontakt gesetzten Spitznamen (nickname) zurückfallen, bevor die AL-ID greift.
  const displayName = accountDeleted
    ? t('menschen.deletedAccount')
    : (childOverlay?.realName ||
       (sharedProfile?.displayName && !isDeviceId(sharedProfile.displayName) ? sharedProfile.displayName : null) ||
       (sharedProfile?.nickname && !isDeviceId(sharedProfile.nickname) ? sharedProfile.nickname : null) ||
       (storedContact?.displayName && !isDeviceId(storedContact.displayName) ? storedContact.displayName : null) ||
       (chatName && !isDeviceId(chatName) ? chatName : null) ||
       childOverlay?.alId ||
       storedContact?.alId ||
       (isGroup ? chatName : t('menschen.unknownLabel')));
  // 429 (Forgejo #20): Bleibt nach der ganzen Auflösungs-Kette nur die nackte
  // Geräte-ID übrig (kein Name, keine AL-ID), darf der Anruf-Screen sie NICHT als
  // Anrufer-Name zeigen — gleiche Notlösung wie der eingehende-Anruf-Banner: „Unbekannt".
  // Nur für das Anruf-Overlay; der Chat-Kopf behält seine eigene Anzeige.
  const callContactName =
    !isGroup && displayName === chatId ? t('call.unknownCaller') : displayName;
  const displayAvatar = accountDeleted ? '' : (sharedProfile?.avatarBase64 || chatAvatar);
  // 469: Online-Status (grüner Punkt + online/offline-Text) ist entfernt. Im
  // Chat-Kopf steht nur noch der vom Kontakt geteilte Status-Text, falls vorhanden.
  const presenceOrStatus = sharedProfile?.status?.trim() || '';

  // ── Sprachnachricht ─────────────────────────────────────────────────────────
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);

  // ── Kamera-Capture ──────────────────────────────────────────────────────────
  const [showCamera, setShowCamera] = useState(false);
  const cameraVideoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  const openCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      cameraStreamRef.current = stream;
      setShowCamera(true);
      // 571 sensors-Sonde: Kamera an (Foto im Chat).
      logDiag('sensors', 'camera on (photo)');
    } catch {
      alert('Kamera konnte nicht geöffnet werden.');
    }
  }, []);

  const closeCamera = useCallback(() => {
    const had = !!cameraStreamRef.current;
    cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
    cameraStreamRef.current = null;
    setShowCamera(false);
    if (had) logDiag('sensors', 'camera off (photo)');
  }, []);

  const capturePhoto = useCallback(async () => {
    const video = cameraVideoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    closeCamera();

    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    const base64 = dataUrl.split(',')[1];
    const msgId = Date.now().toString();
    const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const newMsg: Message = {
      id: msgId,
      text: 'Foto',
      sender: 'me',
      timestamp: ts,
      status: 'sent',
      type: 'image',
      fileData: dataUrl,
      fileName: `foto_${msgId}.jpg`,
      fileMime: 'image/jpeg',
    };
    setMessages((prev) => [...prev, newMsg]);
    onLastMessageRef.current?.('Bild');

    const sent = await sendP2PFile(base64, `foto_${msgId}.jpg`, 'image/jpeg', msgId);
    setMessages((prev) => prev.map((m) => m.id === msgId ? { ...m, status: sent ? 'delivered' : 'pending' } : m));
  }, [closeCamera, sendP2PFile]);

  // Kamera-Stream an Video-Element binden
  useEffect(() => {
    if (showCamera && cameraVideoRef.current && cameraStreamRef.current) {
      cameraVideoRef.current.srcObject = cameraStreamRef.current;
    }
  }, [showCamera]);

  // Kamera-Cleanup beim Unmount
  useEffect(() => {
    return () => {
      cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // ── Anruf-State (via CallManager) ──────────────────────────────────────────
  const [callState, setCallState] = useState<CallState>('idle');
  const [callType, setCallType] = useState<CallType>('audio');
  // 435b: true ab dem Tippen auf „Anrufen" bis der echte Anruf startet
  // (callState verlässt 'idle') oder es abgebrochen wird / scheitert. Trägt den
  // sofortigen ausgehenden Anruf-Bildschirm, solange die P2P-Verbindung noch steht.
  const [outgoingDialing, setOutgoingDialing] = useState(false);
  // Synchroner Spiegel von outgoingDialing für den Doppelklick-/Re-Entry-Schutz in
  // initiateCall — ein State-Read im useCallback wäre veraltet (nicht in den Deps).
  const outgoingDialingRef = useRef(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [cameraUnavailable, setCameraUnavailable] = useState(false);

  // Stable refs für die Anruf-Anbindung — der Orchestrator wird EINMAL gebaut und
  // liest die jeweils aktuelle Prop über diese Refs (Props können je Render eine
  // neue Identität haben).
  const sendCallSignalRef = useRef(sendCallSignal);
  useEffect(() => { sendCallSignalRef.current = sendCallSignal; }, [sendCallSignal]);
  const connectCallRoomRef = useRef(connectCallRoom);
  useEffect(() => { connectCallRoomRef.current = connectCallRoom; }, [connectCallRoom]);
  const setActiveCallRoomsRef = useRef(setActiveCallRooms);
  useEffect(() => { setActiveCallRoomsRef.current = setActiveCallRooms; }, [setActiveCallRooms]);

  // Anruf-Orchestrator: kapselt den Multi-Device-Fan-out, bietet aber die gleiche
  // Oberfläche wie der frühere einzelne CallManager (FAST-PATH = ein Gerät).
  const callManagerRef = useRef<CallOrchestrator | null>(null);
  if (!callManagerRef.current) {
    callManagerRef.current = new CallOrchestrator({
      sendForRoom: (roomId, signal) => sendCallSignalRef.current(roomId, signal),
      connect: (roomId) => connectCallRoomRef.current(roomId),
      onRoomsChange: (rooms) => setActiveCallRoomsRef.current(rooms),
    });
  }
  const cm = callManagerRef.current;

  // 424n: true zwischen „ausgehenden Anruf-Push abgeschickt" und „Anruf
  // verbunden/beendet". Ist er beim Ende noch true, hat der Empfänger nie
  // angenommen → wir räumen dessen klingelnde Benachrichtigung per Push weg.
  const outgoingWakeRef = useRef(false);
  // 538o: Die beim Ausgangs-Anruf geweckten Ziel-Geräte (Multi-Device-Fan-out). Pro
  // Gerät der Person ging ein Weck-Push raus; legt der Anrufer vor dem Annehmen auf,
  // müssen ALLE diese klingelnden Geräte wieder weggeräumt werden, nicht nur das eine
  // bekannte. Fällt auf das bekannte Gerät zurück, wenn (noch) keine Ziele bekannt sind.
  const outgoingWokenTargetsRef = useRef<Array<{ deviceId: string; room: string }>>([]);

  // 440ae: Meta-Daten des laufenden Anrufs, um beim Ende einen Anruf-Verlaufs-
  // Eintrag zu protokollieren (Richtung, Start, ob jemals verbunden, Dauer).
  // Richtung wird beim Starten (ausgehend) bzw. beim Eintreffen des Offers
  // (eingehend) gesetzt; `wasActive`/`activeAt` beim Übergang nach 'active'.
  const callMetaRef = useRef<{
    direction: 'incoming' | 'outgoing';
    startedAt: number;
    activeAt: number;
    wasActive: boolean;
  } | null>(null);

  // Arego-IDs fuer Glare-Resolution setzen
  useEffect(() => {
    const identity = loadIdentity();
    if (identity) cm.setDeviceIds(identity.deviceId, chatId);
  }, [cm, chatId]);

  // Stable ref für showToast — so bleibt der CallManager-Effekt an [cm]
  // gebunden und ruft nicht bei jedem showToast-Wechsel cm.destroy() im Cleanup.
  const showToastRef = useRef(showToast);
  useEffect(() => { showToastRef.current = showToast; }, [showToast]);

  // CallManager Callbacks registrieren
  useEffect(() => {
    cm.onStateChange((state, type) => {
      setCallState(state === 'ended' ? 'idle' : state);
      setCallType(type);
      // 666k: „Angenommen — verbindet"-Hinweis nur während Wählen/Klingeln;
      // sobald der Anruf echt verbindet (oder endet), zurücksetzen.
      if (state !== 'ringing') setRemoteAcceptPending(false);
    });
    cm.onStreamsChange((local, remote, camUnavail) => {
      setLocalStream(local);
      setRemoteStream(remote);
      setCameraUnavailable(camUnavail);
    });
    // Anruf-Aufbau gescheitert: statt still zu verschwinden eine klare
    // Meldung zeigen. Fehlername in Klammern hilft bei der Diagnose.
    cm.onError((err, phase) => {
      const name = (err as { name?: string } | null)?.name ?? '';
      const reason =
        name === 'NotAllowedError'
          ? 'Mikrofon oder Kamera wurde nicht freigegeben.'
          : name === 'NotReadableError'
            ? 'Mikrofon oder Kamera ist gerade von einer anderen App belegt.'
            : name === 'NotFoundError'
              ? 'Kein Mikrofon oder keine Kamera gefunden.'
              : phase === 'accept'
                ? 'Anruf konnte nicht angenommen werden.'
                : 'Anruf konnte nicht aufgebaut werden.';
      showToastRef.current?.(name ? `${reason} (${name})` : reason, 'warning');
    });
    return () => { cm.destroy(); };
  }, [cm]);

  // 635 (Schicht 3): P2P-Status einer beliebigen Pair-Room. Für die aktive
  // Chat-Room kommt er aus der `p2pStatus`-Prop (heutiger Pfad), für die übrigen
  // Fan-out-Ziel-Rooms aus `getRoomP2PStatus`.
  const roomStatus = useCallback((rid: string): P2PStatus => {
    if (rid === roomId) return p2pStatus;
    return getRoomP2PStatus?.(rid) ?? 'disconnected';
  }, [roomId, p2pStatus, getRoomP2PStatus]);

  // 635 (Schicht 3): Wählt die Pair-Room, über die der Anruf JETZT starten kann —
  // verbunden UND geprüfte Signal-Linie. Das eingefrorene Haupt-Gerät (isKnown)
  // hat Vorrang (heutiges Verhalten, FAST-PATH), aber JEDES aufgelöste Geräte-Ziel
  // der Person zählt: ist das Haupt-Gerät tot, aber ein Geschwister-Gerät online,
  // startet der Anruf über dessen Room statt still hängenzubleiben (633i). Der
  // Orchestrator fächert ab Start ohnehin über alle Ziele auf (first-answer-wins).
  const pickReadyTargetRoom = useCallback((): string | null => {
    if (isGroup) return roomStatus(roomId) === 'connected' ? roomId : null;
    const identity = loadIdentity();
    if (!identity) return null;
    const targets = resolveCallTargets(identity.deviceId, chatId);
    let fallback: string | null = null;
    for (const tgt of targets) {
      // Anruf-Schnellstart: bereit, sobald Anruf-Signale ZUSTELLBAR sind —
      // geprüfte Signal-Session + call_relay-Notweg (WS) oder DataChannel.
      // Der Anrufer wartet damit NICHT mehr auf den vollen DataChannel-Aufbau
      // des (evtl. kalt startenden) Gegenüber-Geräts; das Offer wiederholt sich
      // alle 2 s über den Relay, bis die Gegenseite den Signaling-Room joint.
      // Ohne die Prop (ältere Einbettung) gilt das bisherige Kriterium.
      const ready = isCallPathReady
        ? isCallPathReady(tgt.roomId)
        : (roomStatus(tgt.roomId) === 'connected' && getCallChannelSecurity?.(tgt.roomId) === 'signal');
      if (ready) {
        if (tgt.isKnown) return tgt.roomId; // bekanntes/Haupt-Gerät bevorzugt
        if (!fallback) fallback = tgt.roomId;
      }
    }
    return fallback;
  }, [isGroup, chatId, roomId, roomStatus, getCallChannelSecurity, isCallPathReady]);

  const startCall = useCallback(async (type: CallType) => {
    if (chatLockReason) {
      showToast?.('Anruf nicht möglich — Chat ist gesperrt.', 'warning');
      return;
    }
    // 635 (Schicht 3): Start sobald IRGENDEIN Ziel-Gerät der Person eine geprüfte
    // Linie hat — nicht nur das eine bekannte Haupt-Gerät. pickReadyTargetRoom
    // deckt den FAST-PATH (Haupt-Gerät online) wie den Geschwister-Fall ab.
    const readyRoom = pickReadyTargetRoom();
    if (!readyRoom) {
      // Kein Ziel verbunden → klares Feedback (am bekannten Haupt-Gerät orientiert).
      if (p2pStatus !== 'connected') {
        // 1337: Klares Feedback statt stummem Schlucken des Klicks.
        const msg =
          p2pStatus === 'error'
            ? (p2pError ?? 'Verbindung zum Empfänger nicht möglich.')
            : p2pStatus === 'disconnected'
              ? 'Empfänger ist offline — Anruf gerade nicht möglich.'
              : 'Verbindung zum Empfänger wird gerade aufgebaut — gleich nochmal versuchen.';
        showToast?.(msg, 'warning');
        return;
      }
      // 454cn — fail-closed für ALLE Konten: kein Anruf über die ungeprüfte
      // Erstkontakt-Leitung (ECDH). Steht die geprüfte sichere Linie (Signal) noch
      // nicht, lieber gar nicht anrufen — mit klarer Meldung statt stummem
      // Fehlschlag. Der harte Backstop sitzt zusätzlich im P2PManager
      // (sendCallSignal). Im Normalfall steht die Linie via 454k ab Sekunde 1.
      showToast?.(t('call.security.childBlockedToast'), 'warning');
      return;
    }
    // 440ae: ausgehenden Anruf vormerken — die genaue Richtung/Dauer wird beim
    // Anruf-Ende protokolliert.
    callMetaRef.current = { direction: 'outgoing', startedAt: Date.now(), activeAt: 0, wasActive: false };
    // Der Orchestrator fächert selbst über alle Geräte des Kontakts auf und sendet
    // pro Ziel-Room (sendForRoom im Konstruktor).
    await cm.startCall(type);
  }, [p2pStatus, p2pError, chatLockReason, cm, showToast, pickReadyTargetRoom, t, onStartGroupCall]);

  const acceptCall = useCallback(async () => {
    // 506: Nimmt dieses Gerät einen eingehenden Anruf an, den anderen eigenen
    // Geräten Bescheid geben → ihr paralleler Ring (Fan-out) endet sofort.
    if (cm.getState() === 'incoming') {
      const callerId = getPeerIdFromRoomId(cm.getPrimaryRoom() ?? '', loadIdentity()?.deviceId);
      if (callerId) notifyCallHandledElsewhere(callerId);
    }
    await cm.acceptCall();
  }, [cm]);

  // 426: Anruf direkt aus dem Toast/Banner annehmen. App.tsx feuert dieses Event,
  // wenn der Nutzer dort schon „Annehmen" getippt hat. Wir merken das vor und
  // nehmen an, sobald der eingehende Offer als 'incoming' verarbeitet ist — ohne
  // dass im Klingel-Screen ein zweites Mal getippt werden muss.
  // 739ac: room-genau + zeitlich begrenzt + SOFORT-Annahme, wenn der Anruf hier
  // schon 'incoming' läuft. Der offene Chat verarbeitet das Offer selbst (es gibt
  // dann kein App-Banner) — das native „Annehmen" von der Benachrichtigung kam an
  // diesem Screen bisher nie an, der Nutzer musste im Klingel-Screen ein zweites
  // Mal tippen. Die Vormerkung verfällt nach dem Anrufer-Warte-Deckel und gilt
  // nur für ihren Raum, damit sie keinen späteren fremden Anruf auto-annimmt.
  const autoAcceptRef = useRef<{ room: string | null; at: number } | null>(null);
  useEffect(() => {
    const onAutoAccept = (e: Event) => {
      const room = (e as CustomEvent<{ room?: string }>).detail?.room ?? null;
      // Läuft der eingehende Anruf hier bereits (und passt der Raum, wenn bekannt):
      // sofort annehmen — der [callState]-Effekt unten feuert ohne State-Wechsel nicht.
      if (cm.getState() === 'incoming' && (!room || cm.getPrimaryRoom() === room)) {
        void acceptCall();
        return;
      }
      autoAcceptRef.current = { room, at: Date.now() };
    };
    window.addEventListener('aregoland-accept-incoming-call', onAutoAccept);
    return () => window.removeEventListener('aregoland-accept-incoming-call', onAutoAccept);
  }, [cm, acceptCall]);
  useEffect(() => {
    const armed = autoAcceptRef.current;
    if (callState !== 'incoming' || !armed) return;
    if (Date.now() - armed.at > RING_ACCEPT_MAX_TOTAL_MS) { autoAcceptRef.current = null; return; }
    // Vormerkung für einen anderen Raum: stehen lassen — sie wartet auf ihren.
    if (armed.room && cm.getPrimaryRoom() !== armed.room) return;
    autoAcceptRef.current = null;
    void acceptCall();
  }, [callState, acceptCall, cm]);

  const hangup = useCallback(() => {
    cm.hangup();
  }, [cm]);

  const rejectCall = useCallback(() => {
    // 506: Schwester-Geräte über das Ablehnen informieren → ihr Ring endet sofort.
    const callerId = getPeerIdFromRoomId(cm.getPrimaryRoom() ?? '', loadIdentity()?.deviceId);
    if (callerId) notifyCallHandledElsewhere(callerId);
    cm.reject();
    // 440an: Ablehnen zusätzlich per Server-Push an den Anrufer zustellen — der
    // P2P-Kanal liefert das hangup zwar normalerweise (Chat offen), aber der Push
    // schließt die Lücke, falls die Verbindung gerade nicht trägt: der Anrufer
    // verstummt sofort und sieht „Anruf abgelehnt", ohne „versuch nochmal"-Toast.
    if (!isGroup) {
      const identity = loadIdentity();
      if (identity) {
        void sendCallRejectPush(identity.deviceId, getSigningKey(identity), chatId, roomId, identity.publicKeyJwk);
      }
    }
  }, [cm, isGroup, chatId, roomId]);

  // 506: Hat ein anderes eigenes Gerät den eingehenden Anruf bereits behandelt,
  // beendet dieses Gerät seinen Ring (nur wenn es genau für diesen Anrufer klingelt).
  useEffect(() => {
    const onHandledElsewhere = (e: Event) => {
      const callerDeviceId = (e as CustomEvent<CallHandledElsewhereDetail>).detail?.callerDeviceId;
      if (!callerDeviceId || cm.getState() !== 'incoming') return;
      const myCaller = getPeerIdFromRoomId(cm.getPrimaryRoom() ?? '', loadIdentity()?.deviceId);
      if (myCaller && myCaller === callerDeviceId) cm.reject();
    };
    window.addEventListener(CALL_HANDLED_ELSEWHERE_EVENT, onHandledElsewhere);
    return () => window.removeEventListener(CALL_HANDLED_ELSEWHERE_EVENT, onHandledElsewhere);
  }, [cm]);

  // 454cn — Keine sichtbare Verschlüsselungs-/Verifikations-Anzeige mehr (Chat
  // UND Anruf, alle Konten). Die geprüfte Signal-Linie ist durch die ID-Bindung
  // (454r/454af/454ax) und das fail-closed-Senden ohnehin Pflicht, ein Status
  // wäre nur Online-Status-artiges Rauschen (Aras 454cm). Die Sicherheits-Logik
  // (getCallChannelSecurity/resolveCallSecurity) lebt weiter unter der Haube im
  // P2PManager (fail-closed), wird hier aber nicht mehr für eine Anzeige gelesen.

  // ── Call-Recording ──────────────────────────────────────────────────────────
  // Recording-Signale gehen an den GEWINNER des Anrufs (das Gerät, mit dem das
  // Gespräch läuft) — fällt zurück auf die bekannte Chat-Room, falls noch kein
  // Anruf steht.
  const sendRecordSignal = useCallback(
    (signal: CallSignal) => sendCallSignalRef.current(cm.getPrimaryRoom() ?? roomId, signal),
    [cm, roomId],
  );
  const [recordingState, recordingActions] = useCallRecording(
    sendRecordSignal, callType, localStream, remoteStream, chatName,
  );

  // Klingelton beim eingehenden Anruf nur, wenn keine Ruhezeit ihn stummt.
  // (Gruppen-Calls: kein 1:1-Ruhe-Kontext → Ton an.)
  const callSoundEnabled = isGroup
    ? true
    : (() => { const m = getEffectiveDndForSender(chatId); return m === null || m === 'normal'; })();

  // 440ae: Beendeten Anruf als Verlaufs-Zeile in den Chat + ins Anruf-Log
  // schreiben. Aus Sicht dieses Geräts: ausgehend (egal ob angenommen), bei
  // eingehend → „eingehend" wenn verbunden, sonst „verpasst". Dauer nur bei
  // tatsächlichem Gespräch. Gruppen haben (noch) keine 1:1-Anrufe → kein Log.
  const logEndedCall = useCallback(() => {
    const meta = callMetaRef.current;
    callMetaRef.current = null;
    if (!meta || isGroup) return;
    const direction: CallDirection =
      meta.direction === 'outgoing' ? 'outgoing' : meta.wasActive ? 'incoming' : 'missed';
    const durationSeconds = meta.wasActive
      ? Math.max(0, Math.round((Date.now() - meta.activeAt) / 1000))
      : null;
    const ts = meta.startedAt || Date.now();
    const callMsg = buildCallChatMessage({ callType, direction, durationSeconds, timestamp: ts });
    setMessages((prev) => [...prev, callMsg]);
    saveCallLogEntry({
      id: callMsg.id,
      contactId: chatId,
      contactName: chatName,
      callType,
      direction,
      timestamp: ts,
      durationSeconds,
    });
    window.dispatchEvent(new CustomEvent('aregoland-call-logged'));
  }, [isGroup, callType, chatId, chatName, chatAvatar]);

  // Aufnahme aufräumen wenn Anruf endet
  const prevCallStateRef = useRef(callState);
  useEffect(() => {
    const prev = prevCallStateRef.current;
    // 440ae: Beim Eintreffen eines eingehenden Anrufs (Übergang nach 'incoming')
    // die Meta-Daten frisch als „eingehend" setzen — überschreibt auch eine
    // vorherige ausgehende Vormerkung (Glare: wir wurden zum Angerufenen).
    if (callState === 'incoming' && prev !== 'incoming') {
      callMetaRef.current = { direction: 'incoming', startedAt: Date.now(), activeAt: 0, wasActive: false };
    }
    // 440am: Sobald der Anruf-Screen (CallOverlay) erscheint, der nativen Hülle
    // melden — bei einem über dem Sperrbildschirm angenommenen Anruf entfernt sie
    // damit ihre „Verbindung wird aufgebaut"-Abdeckung, sodass Ton/Bild sichtbar
    // werden. Auf entsperrtem Gerät/im Browser ein No-Op.
    // 669: Anruf-Typ mitgeben — bei Video hält der Anruf-Vordergrunddienst nur
    // dann auch die Kamera, wenn er ihren FGS-Typ deklariert; ohne ihn entzieht
    // Android beim Minimieren die Kamera und der Video-Anruf bricht ab.
    if (prev === 'idle' && callState !== 'idle') {
      nativeNotifyCallScreenVisible(callType === 'video');
    }
    // Verbunden → Gesprächsdauer ab hier zählen.
    if (callState === 'active' && prev !== 'active' && callMetaRef.current && !callMetaRef.current.wasActive) {
      callMetaRef.current.activeAt = Date.now();
      callMetaRef.current.wasActive = true;
    }
    if (prev !== 'idle' && callState === 'idle') {
      recordingActions.cleanup();
      logEndedCall();
      // 440am: Anruf vorbei → der nativen Hülle melden. Lief er über dem
      // Sperrbildschirm (ohne Entsperren angenommen), sperrt sie das Gerät jetzt
      // wieder. No-Op auf entsperrtem Gerät/im Browser.
      nativeNotifyCallEnded();
      // 424n: Anruf vorbei. War es ein ausgehender Anruf, den der Empfänger nie
      // angenommen hat (outgoingWakeRef noch gesetzt), die bei ihm noch klingelnde
      // Benachrichtigung per Push wegräumen.
      if (outgoingWakeRef.current) {
        outgoingWakeRef.current = false;
        if (!isGroup) {
          const identity = loadIdentity();
          if (identity) {
            // 538o: Abbruch-Push an ALLE geweckten Geräte (Fan-out), nicht nur das bekannte.
            const key = getSigningKey(identity);
            const targets = outgoingWokenTargetsRef.current.length
              ? outgoingWokenTargetsRef.current
              : [{ deviceId: chatId, room: roomId }];
            for (const t of targets) {
              void sendCallCancelPush(identity.deviceId, key, t.deviceId, t.room, identity.publicKeyJwk);
            }
            outgoingWokenTargetsRef.current = [];
          }
        }
      }
    }
    // 'active' = Empfänger hat angenommen → keine Rücknahme mehr nötig.
    if (callState === 'active') { outgoingWakeRef.current = false; outgoingWokenTargetsRef.current = []; }
    prevCallStateRef.current = callState;
  });

  // 669: Kamera-FGS-Typ nachreichen, sobald der lokale VIDEO-Stream steht. Deckt
  // den allerersten Video-Anruf ab: dort kommt die Kamera-Erlaubnis erst mit dem
  // getUserMedia-Dialog — der Vordergrunddienst startete davor zwangsläufig
  // mic-only (Kamera-Typ ohne Erlaubnis wäre ab Android 14 ein harter Fehler).
  // Die native Seite wertet den laufenden Dienst dann auf; ist der Kamera-Typ
  // schon gesetzt, ist der Aufruf ein No-Op.
  useEffect(() => {
    if (callState !== 'idle' && callType === 'video' && localStream?.getVideoTracks().length) {
      nativeNotifyCallScreenVisible(true);
    }
  }, [callState, callType, localStream]);

  // Call-Signal Handler registrieren.
  // WICHTIG (440ah): Dieser Effekt darf während eines laufenden Anrufs NICHT
  // ab- und neu registrieren. `recordingActions` wird vom useCallRecording-Hook
  // bei jeder Änderung von callType/localStream/remoteStream/chatName neu erzeugt
  // — alles Dinge, die sich MITTEN im Anruf ändern (Stream kommt an, Name löst
  // spät auf). Stünde `recordingActions` in der Dep-Liste, würde der Handler in
  // genau dieser Lücke kurz abgemeldet — und der eingehende ANSWER bzw. eine
  // ICE-Kandidaten fielen durch (App-Fallback kennt nur offer/ice/hangup). Genau
  // das ist der 440c-Fehler, nur von der ChatScreen-Seite. Darum hält ein Ref den
  // jeweils aktuellen recordingActions, und der Effekt hängt nur an stabilen
  // Werten (roomId, die memoisierten Register-Callbacks, der stabile CallManager).
  const recordingActionsRef = useRef(recordingActions);
  useEffect(() => { recordingActionsRef.current = recordingActions; }, [recordingActions]);
  useEffect(() => {
    const handler = (signalRoomId: string, signal: CallSignal) => {
      // Recording-Signale an den Hook weiterleiten (über Ref → kein Re-Subscribe).
      // Sie kommen über die Gewinner-Room; der Hook braucht die Room nicht.
      if (['record-request', 'record-accept', 'record-reject', 'record-stop'].includes(signal.action)) {
        recordingActionsRef.current.handleRecordingSignal(signal.action);
        return;
      }
      void cm.handleSignal(signalRoomId, signal);
    };
    registerCallSignalHandler(handler);
    return () => unregisterCallSignalHandler();
  }, [roomId, registerCallSignalHandler, unregisterCallSignalHandler, cm]);

  // Auto-Start Anruf (aus Kontakt-Detail oder MenschenScreen).
  // 1337: P2P-Verbindung kann bei frisch geöffnetem Chat noch nicht stehen.
  // Vor dem Toast bis zu 5s auf 'connected' warten — der nächste useEffect
  // springt an sobald p2pStatus sich ändert.
  const pendingCallTypeRef = useRef<CallType | null>(null);
  const pendingCallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Anruf-Schnellstart: Kurz-Poll während der Wähl-Phase. Das Session-Frühladen
  // und der WS-Join der gewärmten Ziel-Rooms sind schnelle, aber stille Vorgänge
  // (kein 'connected'-Ereignis — der DataChannel steht ja bewusst noch nicht).
  // Der Poll prüft darum eng getaktet, ob der Relay-Pfad sendbar ist, und startet
  // den vorgemerkten Anruf. Läuft NUR solange ein Anruf vorgemerkt ist.
  const pendingCallPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // 635 (Schicht 1): tryFlushPendingCall ist später definiert; initiateCall pokt es
  // über diesen Ref, nachdem die server-aufgelösten Verwalter-Geräte gewärmt sind
  // (falls eines davon schon verbunden ist und kein neues 'connected' mehr feuert).
  const tryFlushPendingCallRef = useRef<(() => void) | null>(null);

  // 666k: Zeitpunkt des ERSTEN callaccept-Signals des Angerufenen. Jedes weitere
  // Signal verlängert den Wähl-Timer erneut (der Angerufene wiederholt es,
  // solange seine Leitung noch aufbaut), gedeckelt auf RING_ACCEPT_MAX_TOTAL_MS
  // ab dem ersten Signal (Pendant zum Warte-Deckel im CallManager) — fremde/
  // wiederholte Signale strecken die Wähl-Phase also nicht endlos.
  const acceptFirstSignalAtRef = useRef<number | null>(null);
  // 666k: Anrufer-Feedback „Angenommen — Verbindung wird hergestellt": der
  // Angerufene HAT angenommen, seine Leitung baut noch auf. Ohne dieses Signal
  // hört der Anrufer nur Klingeln und legt auf, bevor die Aufwach-Kette des
  // gesperrten/geschlossenen Geräts durch ist.
  const [remoteAcceptPending, setRemoteAcceptPending] = useState(false);

  const clearPendingCall = useCallback(() => {
    pendingCallTypeRef.current = null;
    acceptFirstSignalAtRef.current = null;
    setRemoteAcceptPending(false);
    if (pendingCallTimerRef.current) {
      clearTimeout(pendingCallTimerRef.current);
      pendingCallTimerRef.current = null;
    }
    if (pendingCallPollRef.current) {
      clearInterval(pendingCallPollRef.current);
      pendingCallPollRef.current = null;
    }
  }, []);

  // 435b: Ausgehenden Wähl-Zustand beenden. cancelWake=true räumt zusätzlich die
  // beim Empfänger schon klingelnde Wach-Benachrichtigung weg (Anrufer bricht ab,
  // bevor der Empfänger angenommen hat) — sonst klingelt ein geschlossenes Gerät
  // endlos. Greift, solange noch kein echter Anruf läuft (callState === 'idle').
  const endOutgoingDialing = useCallback((cancelWake: boolean) => {
    clearPendingCall();
    outgoingDialingRef.current = false;
    setOutgoingDialing(false);
    if (cancelWake && outgoingWakeRef.current) {
      outgoingWakeRef.current = false;
      if (!isGroup) {
        const identity = loadIdentity();
        if (identity) {
          // 538o: Abbruch-Push an ALLE geweckten Geräte (Fan-out), nicht nur das bekannte.
          const key = getSigningKey(identity);
          const targets = outgoingWokenTargetsRef.current.length
            ? outgoingWokenTargetsRef.current
            : [{ deviceId: chatId, room: roomId }];
          for (const t of targets) {
            void sendCallCancelPush(identity.deviceId, key, t.deviceId, t.room, identity.publicKeyJwk);
          }
          outgoingWokenTargetsRef.current = [];
        }
      }
    }
  }, [clearPendingCall, isGroup, chatId, roomId]);

  // Nutzer löst einen Anruf aus (84a): Empfänger per Anruf-Push wecken (auch bei
  // geschlossener/gesperrter App), dann den P2P-Offer starten — bzw. vormerken,
  // bis die Verbindung steht. Der woken Empfänger reconnectet, der vorgemerkte
  // Offer geht dann automatisch raus (Effekt unten). Wecken läuft best-effort.
  const initiateCall = useCallback((type: CallType) => {
    if (chatLockReason) {
      showToast?.('Anruf nicht möglich — Chat ist gesperrt.', 'warning');
      return;
    }
    // Gruppen-Chat: der Anruf ist ein Mesh-Gruppen-Call (11.12) — App-Ebene
    // übernimmt (Klingeln + Call-Raum), hier läuft kein 1:1-Orchestrator an.
    if (isGroup && onStartGroupCall) {
      onStartGroupCall(type);
      return;
    }
    // Doppelklick-/Re-Entry-Schutz: läuft schon ein Wähl-Vorgang (outgoingDialing)
    // oder ein echter Anruf (callState ≠ 'idle'), den zweiten Auslöser verwerfen.
    // Der Orchestrator sperrt zwar den echten Doppel-Start (call-orchestrator.ts:107),
    // aber ohne diesen Schutz liefen die UI-Nebenwirkungen (Weck-Push-Fan-out,
    // Pending-Timer) doppelt. Ref statt State, weil im useCallback synchron gelesen.
    if (outgoingDialingRef.current || prevCallStateRef.current !== 'idle') {
      return;
    }
    // 435b: Sofort sichtbares Feedback — ausgehender Anruf-Bildschirm noch bevor
    // P2P steht. Wird gelöscht, sobald der echte Anruf startet (callState-Effekt)
    // oder abgebrochen wird / der Timeout greift.
    outgoingDialingRef.current = true;
    setCallType(type);
    setOutgoingDialing(true);
    if (!isGroup) {
      const identity = loadIdentity();
      if (identity) {
        const signingKey = getSigningKey(identity);
        // 538o: Den Weck-Push an ALLE Geräte der Person fan-outen, nicht nur an das
        // eine bekannte (Aras' Bug „nur ein Gerät klingelt / Handy weckt nicht").
        // resolveCallTargets liefert je Geräte-ID die eigene Pair-Room; ohne geteilte
        // Liste ist das genau das bekannte Gerät (kein Verhaltenswechsel).
        const targets = resolveCallTargets(identity.deviceId, chatId);
        for (const tgt of targets) {
          // 448ab: callType (audio/video) mitgeben → native Anruf-Benachrichtigung
          // des geschlossenen Empfänger-Geräts zeigt „Eingehender Videoanruf".
          void sendCallPush(identity.deviceId, signingKey, tgt.deviceId, tgt.roomId, identity.publicKeyJwk, type);
          // 635 (Schicht 3): Pair-Room JEDES Ziel-Geräts sofort wärmen (lazy mesh),
          // nicht erst beim startCall. So kann ein lebendes Geschwister-Gerät schon
          // verbinden, WÄHREND das eingefrorene Haupt-Gerät tot bleibt — sein
          // 'connected'-Ereignis löst dann tryFlushPendingCall → startCall aus.
          connectCallRoom(tgt.roomId);
        }
        outgoingWokenTargetsRef.current = targets.map((t) => ({ deviceId: t.deviceId, room: t.roomId }));
        // 424n: Merken, dass wir den Empfänger geweckt haben. Legt der Anrufer
        // auf, BEVOR der Empfänger annimmt, müssen wir dessen klingelnde
        // Benachrichtigung wieder wegräumen (sonst klingelt ein geschlossenes
        // Gerät endlos). Wird gelöscht, sobald der Anruf 'active' wird.
        outgoingWakeRef.current = true;
        // 635 (Schicht 1): Für eine berechtigte Kind↔Verwalter-Beziehung beim Server
        // die LEBENDEN Geräte des Verbunds auflösen (Presence) und ebenfalls
        // wecken+wärmen. Heilt #25 ohne Neu-Koppeln: ist der eingefrorene Kontakt
        // tot, aber ein lebendes Verwalter-Gerät erreichbar, kommt der Anruf trotzdem
        // an. Async + best-effort — der Override fließt über resolveCallTargets in
        // pickReadyTargetRoom/Orchestrator ein, sobald aufgelöst. Bei normalen
        // Kontakten liefert der Server 403 → kein Override, kein Verhaltenswechsel.
        void resolveGuardianTargets(identity.deviceId, signingKey, chatId, identity.publicKeyJwk)
          .then((extra) => {
            if (!extra.length) return;
            const known = new Set(outgoingWokenTargetsRef.current.map((t) => t.deviceId));
            const expanded = resolveCallTargets(identity.deviceId, chatId);
            for (const tgt of expanded) {
              if (known.has(tgt.deviceId)) continue;
              void sendCallPush(identity.deviceId, signingKey, tgt.deviceId, tgt.roomId, identity.publicKeyJwk, type);
              connectCallRoom(tgt.roomId);
            }
            outgoingWokenTargetsRef.current = expanded.map((t) => ({ deviceId: t.deviceId, room: t.roomId }));
            // Ist die Verbindung zu einem neu aufgelösten Gerät inzwischen geprüft,
            // startet der vorgemerkte Anruf darüber (sonst greift das 'connected'-
            // Ereignis des wärmenden Mesh).
            tryFlushPendingCallRef.current?.();
          });
      }
    }
    // 538: Sofort starten NUR wenn Verbindung UND geprüfte Signal-Linie stehen.
    // Steht die Verbindung, aber die Signal-Linie ist noch nicht konvergiert
    // (getCallChannelSecurity !== 'signal'), NICHT direkt startCall rufen — das
    // würde sofort den „Sichere Leitung steht noch nicht"-Toast werfen und der
    // Klick wäre verloren. Stattdessen vormerken: tryFlushPendingCall startet den
    // Anruf automatisch, sobald die Signal-Konvergenz das 'connected'-Ereignis
    // re-emittiert. Im Normalfall (454k: Signal ab Sekunde 1) ist das hier sofort.
    if (pickReadyTargetRoom()) {
      startCall(type);
      return;
    }
    // Noch nicht verbunden / Signal noch nicht konvergiert: Empfänger wird geweckt;
    // Anruf vormerken, bis P2P + Signal-Linie stehen. Längeres Fenster als bei
    // reiner Online-Verbindung — eine kalt gestartete App braucht für Push →
    // Aufwachen → Reconnect ein paar Sekunden.
    pendingCallTypeRef.current = type;
    // Anruf-Schnellstart: eng getaktet prüfen, ob der Relay-Pfad der gewärmten
    // Ziel-Rooms sendbar ist (Session-Frühladen + WS-Join sind still — s. Ref).
    if (pendingCallPollRef.current) clearInterval(pendingCallPollRef.current);
    pendingCallPollRef.current = setInterval(() => tryFlushPendingCallRef.current?.(), 300);
    if (pendingCallTimerRef.current) clearTimeout(pendingCallTimerRef.current);
    pendingCallTimerRef.current = setTimeout(() => {
      if (pendingCallTypeRef.current) {
        showToast?.(
          'Empfänger konnte nicht erreicht werden — gleich nochmal versuchen.',
          'warning',
        );
        // 435b: Wähl-Bildschirm schließen und die Wach-Benachrichtigung beim
        // nie-erreichten Empfänger wegräumen.
        endOutgoingDialing(true);
      }
    }, 20_000);
  }, [chatLockReason, isGroup, chatId, startCall, showToast, endOutgoingDialing, connectCallRoom, pickReadyTargetRoom]);

  useEffect(() => {
    const handler = (e: Event) => {
      const type = (e as CustomEvent).detail?.type as CallType;
      if (!type) return;
      initiateCall(type);
    };
    window.addEventListener('aregoland-start-call', handler);
    return () => window.removeEventListener('aregoland-start-call', handler);
  }, [initiateCall]);

  // 440an: Der Angerufene hat ABGELEHNT (Server-Relay, P2P-unabhängig zugestellt
  // über use-p2p-handlers). Den ausgehenden Wähl-/Klingel-Zustand sofort beenden:
  // Wähl-Bildschirm schließen + den 20s-Pending-Timer löschen (unterdrückt den
  // „versuch nochmal"-Toast) + einen ggf. schon laufenden Klingel-Anruf beenden.
  // Klare Rückmeldung statt stummem Verschwinden: „Anruf abgelehnt".
  useEffect(() => {
    const onPeerRejected = (e: Event) => {
      const room = (e as CustomEvent<{ room?: string }>).detail?.room;
      if (!room || room !== roomId) return;
      endOutgoingDialing(false);
      const s = cm.getState();
      if (s === 'ringing' || s === 'connecting') cm.hangup();
      showToastRef.current?.('Anruf abgelehnt.', 'info');
    };
    window.addEventListener('aregoland-call-rejected-by-peer', onPeerRejected);
    return () => window.removeEventListener('aregoland-call-rejected-by-peer', onPeerRejected);
  }, [roomId, endOutgoingDialing, cm]);

  // 666: Der Angerufene hat ANGENOMMEN, seine Leitung steht aber noch nicht
  // (Annehmen am gesperrten Gerät — die aufgetaute WebView braucht für Reconnect
  // + Signal-Konvergenz mehrere Sekunden, oft mehr als das Klingelfenster noch
  // hergibt). Server-Signal callaccept (P2P-unabhängig, use-p2p-handlers):
  // beide Warte-Fristen des Anrufers EINMAL verlängern, damit die Offer-
  // Wiederholung die Aufwach-Kette überlebt: (a) den 20-s-„Empfänger konnte
  // nicht erreicht werden"-Timer der Wähl-Phase (der Anruf ist ja erreichbar,
  // er braucht nur länger), (b) das 30-s-Klingelfenster des laufenden Anrufs.
  useEffect(() => {
    const onPeerAcceptPending = (e: Event) => {
      const room = (e as CustomEvent<{ room?: string }>).detail?.room;
      if (!room) return;
      // Der Accept kommt vom Pair-Room ANRUFER↔angenommenes Gerät — beim
      // Mehrgeräte-Fan-out ist das nicht zwingend die Haupt-Room dieses Chats.
      const isOurs = room === roomId
        || outgoingWokenTargetsRef.current.some((t) => t.room === room);
      if (!isOurs) return;
      logCallDiag('Angenommen-Signal vom Angerufenen — warte auf seine Leitung', `room=${shortId(room)}`);
      setRemoteAcceptPending(true);
      // 666k: Wähl-Timer bei JEDEM Signal neu aufziehen (der Angerufene
      // wiederholt es, solange seine Leitung aufbaut), gedeckelt ab dem ersten
      // Signal — Pendant zum Klingelfenster-Deckel im CallManager.
      if (pendingCallTypeRef.current && pendingCallTimerRef.current) {
        const now = Date.now();
        if (acceptFirstSignalAtRef.current === null) acceptFirstSignalAtRef.current = now;
        if (now - acceptFirstSignalAtRef.current <= RING_ACCEPT_MAX_TOTAL_MS) {
          clearTimeout(pendingCallTimerRef.current);
          pendingCallTimerRef.current = setTimeout(() => {
            if (pendingCallTypeRef.current) {
              showToastRef.current?.(
                'Empfänger konnte nicht erreicht werden — gleich nochmal versuchen.',
                'warning',
              );
              endOutgoingDialing(true);
            }
          }, 30_000);
        }
      }
      cm.noteRemoteAcceptPending(room);
    };
    window.addEventListener('aregoland-call-accept-pending', onPeerAcceptPending);
    return () => window.removeEventListener('aregoland-call-accept-pending', onPeerAcceptPending);
  }, [roomId, endOutgoingDialing, cm]);

  // 538: Vorgemerkten Anruf starten, sobald Verbindung UND geprüfte Signal-Linie
  // stehen. Beide Bedingungen müssen erfüllt sein — sonst würde startCall sofort
  // den „Sichere Leitung steht noch nicht"-Toast werfen und über clearPendingCall
  // die Vormerkung löschen, sodass die spätere Signal-Konvergenz keinen Retry mehr
  // auslöst (der Nutzer hängt fest). Wir warten daher, bis getCallChannelSecurity
  // === 'signal' ist; der 20s-Timer in initiateCall fängt den Fall ab, dass die
  // Leitung nie zustande kommt.
  const tryFlushPendingCall = useCallback(() => {
    // 635 (Schicht 3): Starten, sobald IRGENDEINE Ziel-Room verbunden + Signal ist
    // (pickReadyTargetRoom), nicht nur die eine eingefrorene Haupt-Room.
    if (pendingCallTypeRef.current && pickReadyTargetRoom()) {
      const type = pendingCallTypeRef.current;
      clearPendingCall();
      startCall(type);
    }
  }, [startCall, clearPendingCall, pickReadyTargetRoom]);
  useEffect(() => { tryFlushPendingCallRef.current = tryFlushPendingCall; }, [tryFlushPendingCall]);

  // Erste Verbindung / p2pStatus-Wechsel.
  useEffect(() => { tryFlushPendingCall(); }, [tryFlushPendingCall]);

  // 538: Signal-Konvergenz (ECDH→Signal) re-emittiert 'connected' OHNE den
  // p2pStatus-String zu ändern — der Effekt oben feuert dann nicht erneut. Dieses
  // Fenster-Ereignis (use-p2p-handlers) deckt genau diesen Fall ab.
  // 635 (Schicht 3): KEIN Room-Filter mehr. Ein vorgemerkter Anruf startet, sobald
  // IRGENDEINE aufgelöste Ziel-Room verbindet (Geschwister-Gerät der Person), nicht
  // nur die eingefrorene Haupt-Room. tryFlushPendingCall prüft via
  // pickReadyTargetRoom selbst, ob die verbindende Room ein gültiges Anruf-Ziel ist.
  useEffect(() => {
    const onConnected = () => { tryFlushPendingCall(); };
    window.addEventListener('aregoland-p2p-connected', onConnected);
    return () => window.removeEventListener('aregoland-p2p-connected', onConnected);
  }, [tryFlushPendingCall]);

  // Beim Unmount oder Chat-Wechsel Pending-Anruf verwerfen. 538: ChatScreen wird
  // ohne `key` gerendert (App.tsx) — die Instanz wird beim Chat-Wechsel
  // wiederverwendet, nicht neu gemountet. Darum auch den ausgehenden Wähl-Zustand
  // (`outgoingDialing`) zurücksetzen, sonst bliebe das Dialing-Overlay mit dem
  // FALSCHEN (neuen) Kontakt hängen, ohne dass Pending/Timer es je schließen.
  useEffect(() => () => { clearPendingCall(); outgoingDialingRef.current = false; setOutgoingDialing(false); }, [clearPendingCall, chatId]);

  // 435b: Sobald der echte Anruf läuft (CallManager verlässt 'idle'), den
  // vorgelagerten Wähl-Bildschirm ablösen — das CallOverlay zeigt ab jetzt den
  // echten Zustand ('ringing' → 'connecting' → 'active').
  useEffect(() => {
    if (callState !== 'idle') { outgoingDialingRef.current = false; setOutgoingDialing(false); }
  }, [callState]);

  // Stable ref für onLastMessage
  const onLastMessageRef = useRef(onLastMessage);
  useEffect(() => { onLastMessageRef.current = onLastMessage; }, [onLastMessage]);

  // ── Message-Handler bei App.tsx registrieren ───────────────────────────────
  // Wenn eine P2P-Nachricht ankommt während dieser Chat offen ist,
  // ruft App.tsx diesen Handler auf statt in localStorage zu schreiben.
  useEffect(() => {
    const handler = (msg: StoredMessage) => {
      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
      onLastMessageRef.current?.(msg.text);
    };
    registerMessageHandler(handler);
    return () => unregisterMessageHandler();
  }, [roomId, registerMessageHandler, unregisterMessageHandler]);

  // Status-Updates: wenn pending → delivered (Nachricht wurde nachträglich zugestellt)
  useEffect(() => {
    const handler = (msgId: string, newStatus: StoredMessage['status']) => {
      setMessages((prev) => prev.map((m) =>
        m.id === msgId ? { ...m, status: newStatus } : m
      ));
    };
    registerStatusHandler(handler);
    return () => unregisterStatusHandler();
  }, [roomId, registerStatusHandler, unregisterStatusHandler]);

  // Edit-Signal vom Peer: Nachricht im lokalen State aktualisieren
  useEffect(() => {
    const handler = (msgId: string, newText: string) => {
      setMessages((prev) => prev.map((m) =>
        m.id === msgId ? { ...m, text: newText, isEdited: true } : m
      ));
    };
    registerEditHandler(handler);
    return () => unregisterEditHandler();
  }, [roomId, registerEditHandler, unregisterEditHandler]);

  // Delete-Signal vom Peer: Nachricht aus lokalem State entfernen
  useEffect(() => {
    const handler = (msgId: string) => {
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
    };
    registerDeleteHandler(handler);
    return () => unregisterDeleteHandler();
  }, [roomId, registerDeleteHandler, unregisterDeleteHandler]);

  // Chat-Clear-Signal vom Peer: kompletten lokalen State leeren
  useEffect(() => {
    const handler = () => {
      setMessages([]);
      showToast?.('Der Chatverlauf wurde von der anderen Seite gelöscht.', 'info');
    };
    registerClearHandler(handler);
    return () => unregisterClearHandler();
  }, [roomId, registerClearHandler, unregisterClearHandler, showToast]);

  // Verlauf bei jeder Änderung persistieren
  useEffect(() => {
    if (isRealP2PRoom(roomId)) saveHistory(roomId, messages);
  }, [messages, roomId]);

  // 506 Phase 4c: EIGENE gesendete Nachrichten an die eigenen verknüpften Geräte
  // spiegeln (der Kontakt schickt sie nicht an meine anderen Geräte zurück).
  // Eingehende 'them'-Nachrichten spiegelt der Empfangspfad (use-p2p-handlers).
  // `seededRoom` markiert die initial geladene Historie als „schon gespiegelt",
  // damit beim Öffnen nicht die ganze Alt-Historie neu broadcastet wird (nur ab
  // jetzt). IDs aus dem Live-Merge (Schwestergerät → history-changed) werden dort
  // vorab eingetragen, damit ein gespiegelter eigener Eintrag nicht zurück-echot.
  const mirroredIdsRef = useRef<Set<string>>(new Set());
  const seededRoomRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isRealP2PRoom(roomId)) return;
    const canonical = resolveCanonicalRoomId(roomId, loadIdentity()?.deviceId);
    if (seededRoomRef.current !== roomId) {
      seededRoomRef.current = roomId;
      mirroredIdsRef.current = new Set(messages.map((m) => m.id));
      return;
    }
    for (const m of messages) {
      if (m.sender !== "me" || mirroredIdsRef.current.has(m.id)) continue;
      mirroredIdsRef.current.add(m.id);
      mirrorChatMessage(canonical, m as StoredMessage);
    }
  }, [messages, roomId]);

  // 506 Phase 4c: ein gespiegelter Eintrag eines Schwestergeräts landet im lokalen
  // Verlauf (chat-mirror-sync) und feuert 'aregoland-chat-history-changed'. Ist der
  // betroffene Chat gerade offen, fehlende Einträge live aus dem Verlauf in den
  // State mischen (Entdopplung über die msgId).
  useEffect(() => {
    if (!isRealP2PRoom(roomId)) return;
    const canonical = resolveCanonicalRoomId(roomId, loadIdentity()?.deviceId);
    const onHistoryChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<{ roomId?: string }>).detail;
      if (detail?.roomId !== canonical && detail?.roomId !== roomId) return;
      const stored = loadHistory(canonical);
      setMessages((prev) => {
        const have = new Set(prev.map((m) => m.id));
        const fresh = stored.filter((m) => !have.has(m.id));
        if (fresh.length === 0) return prev;
        // Vor dem Einfügen als „gespiegelt" merken — sonst würde der Mirror-Send-
        // Effekt einen eigenen ('me') Eintrag von einem anderen Gerät zurück-echoen.
        for (const m of fresh) mirroredIdsRef.current.add(m.id);
        return [...prev, ...fresh];
      });
    };
    window.addEventListener("aregoland-chat-history-changed", onHistoryChanged);
    return () => window.removeEventListener("aregoland-chat-history-changed", onHistoryChanged);
  }, [roomId]);

  // Beim Öffnen sofort unten an der neuesten Nachricht stehen (instant, kein
  // sichtbares Durchscrollen des Verlaufs) — erst danach sanft nachscrollen.
  const didInitialScrollRef = useRef(false);
  const scrollToBottom = (behavior: ScrollBehavior = "smooth") =>
    messagesEndRef.current?.scrollIntoView({ behavior });
  useEffect(() => {
    scrollToBottom(didInitialScrollRef.current ? "smooth" : "auto");
    didInitialScrollRef.current = true;
  }, [messages, replyTo, editingMessageId]);

  // 1021s: DeepLink-Scroll — wenn von der Menschen-Suche aus eine Nachricht angetippt wurde
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const consumedDeepLinkRef = useRef<string | null>(null);
  useEffect(() => {
    if (!deepLinkMessageId || consumedDeepLinkRef.current === deepLinkMessageId) return;
    let highlightTimeout: ReturnType<typeof setTimeout> | null = null;
    const tryScroll = () => {
      const el = document.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(deepLinkMessageId)}"]`);
      if (!el) return false;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedMsgId(deepLinkMessageId);
      highlightTimeout = setTimeout(() => setHighlightedMsgId(null), 1800);
      consumedDeepLinkRef.current = deepLinkMessageId;
      onDeepLinkConsumed?.();
      return true;
    };
    if (tryScroll()) return () => { if (highlightTimeout) clearTimeout(highlightTimeout); };
    // History wird async geladen — kurz warten und nochmal probieren
    const retry = setTimeout(tryScroll, 250);
    return () => {
      clearTimeout(retry);
      if (highlightTimeout) clearTimeout(highlightTimeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkMessageId, messages.length]);

  // ── Senden ─────────────────────────────────────────────────────────────────

  const handleSendMessage = async () => {
    if (!inputText.trim()) return;

    if (editingMessageId) {
      setMessages((prev) => prev.map((msg) =>
        msg.id === editingMessageId ? { ...msg, text: inputText, isEdited: true } : msg
      ));
      // Edit-Signal an Peer senden
      sendP2PEdit(editingMessageId, inputText);
      setEditingMessageId(null);
    } else {
      const newMessage: Message = {
        id: Date.now().toString(),
        text: inputText,
        sender: "me",
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        status: "sent",
        type: "text",
        replyTo: replyTo ? { id: replyTo.id, text: replyTo.text, sender: replyTo.sender === "me" ? "Du" : chatName } : undefined,
      };
      setMessages((prev) => [...prev, newMessage]);
      onLastMessageRef.current?.(inputText);

      const result = await sendP2PMessage(inputText, newMessage.id);
      if (result === 'delivered') {
        setMessages((prev) => prev.map((m) =>
          m.id === newMessage.id ? { ...m, status: 'delivered' } : m
        ));
      } else if (result === 'pending') {
        setMessages((prev) => prev.map((m) =>
          m.id === newMessage.id ? { ...m, status: 'pending' } : m
        ));
      }
    }
    setInputText("");
    setReplyTo(null);
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSendMessage(); }
  };

  const insertEmoji = (emoji: any) => {
    const native = emoji.native as string;
    const ta = textareaRef.current;
    if (!ta) { setInputText((prev) => prev + native); return; }
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    setInputText(inputText.slice(0, start) + native + inputText.slice(end));
    requestAnimationFrame(() => { ta.selectionStart = ta.selectionEnd = start + native.length; ta.focus(); });
  };

  // Click-Outside schließt Emoji-Picker
  useEffect(() => {
    if (!showEmojiPicker) return;
    const handler = (e: MouseEvent) => {
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(e.target as Node)) {
        setShowEmojiPicker(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showEmojiPicker]);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = ''; // reset für erneute Auswahl

    // 524ci: keine feste Größengrenze mehr — normale Anhänge zwischen Nutzern sind
    // deren Sache. Die Datei reist gechunkt über den P2P-DataChannel (sendP2PFile),
    // die Wiederhol-Queue liegt in IndexedDB (kein localStorage-Limit). Bis 536 den
    // Direkt-Transfer fertig hat, fließen große Dateien noch durch den Server-Proxy
    // — in der Testphase akzeptiert, der Direkt-Weg zieht nach.

    const reader = new FileReader();
    reader.onload = async () => {
      const base64 = (reader.result as string).split(',')[1]; // nur Daten-Teil
      const isImage = file.type.startsWith('image/');
      const msgId = Date.now().toString();
      const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      const newMsg: Message = {
        id: msgId,
        text: file.name,
        sender: 'me',
        timestamp: ts,
        status: 'sent',
        type: isImage ? 'image' : 'file',
        fileData: reader.result as string, // data:mime;base64,...  (für Anzeige)
        fileName: file.name,
        fileMime: file.type,
      };
      setMessages((prev) => [...prev, newMsg]);
      onLastMessageRef.current?.(isImage ? 'Bild' : file.name);

      // Chunked über P2P senden (nicht als Text-Nachricht, sondern via sendFile)
      const sent = await sendP2PFile(base64, file.name, file.type, msgId);
      setMessages((prev) => prev.map((m) => m.id === msgId ? { ...m, status: sent ? 'delivered' : 'pending' } : m));
    };
    reader.readAsDataURL(file);
  };

  // ── Sprachnachricht aufnehmen ───────────────────────────────────────────────

  const startRecording = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStreamRef.current = stream;
      recordingChunksRef.current = [];

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';

      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordingChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        // Stream stoppen
        recordingStreamRef.current?.getTracks().forEach((t) => t.stop());
        recordingStreamRef.current = null;

        const blob = new Blob(recordingChunksRef.current, { type: mimeType });
        if (blob.size < 1000) return; // zu kurz, verwerfen

        // Base64 konvertieren
        const reader = new FileReader();
        reader.onload = async () => {
          const dataUrl = reader.result as string;
          const base64 = dataUrl.split(',')[1];
          const msgId = Date.now().toString();
          const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

          const newMsg: Message = {
            id: msgId, text: 'Sprachnachricht', sender: 'me', timestamp: ts,
            status: 'sent', type: 'audio',
            fileData: dataUrl, fileName: 'voice.webm', fileMime: mimeType,
          };
          setMessages((prev) => [...prev, newMsg]);
          onLastMessageRef.current?.('Sprachnachricht');

          const sent = await sendP2PFile(base64, 'voice.webm', mimeType, msgId);
          setMessages((prev) => prev.map((m) => m.id === msgId ? { ...m, status: sent ? 'delivered' : 'pending' } : m));
        };
        reader.readAsDataURL(blob);
      };

      recorder.start(100); // 100ms timeslice für regelmäßige Daten
      setIsRecording(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
    } catch (err) {
      console.error('[Voice] Mikrofon nicht verfügbar:', err);
    }
  }, [sendP2PFile]);

  const stopRecording = useCallback(() => {
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    setIsRecording(false);
    setRecordingSeconds(0);
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    mediaRecorderRef.current = null;
  }, []);

  const cancelRecording = useCallback(() => {
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    setIsRecording(false);
    setRecordingSeconds(0);
    // Recorder stoppen ohne ondataavailable auszulösen
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.ondataavailable = null;
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
    recordingStreamRef.current?.getTracks().forEach((t) => t.stop());
    recordingStreamRef.current = null;
    mediaRecorderRef.current = null;
    recordingChunksRef.current = [];
  }, []);

  const handleReply = (msg: Message) => { setReplyTo(msg); setEditingMessageId(null); };
  const handleEdit = (msg: Message) => { setEditingMessageId(msg.id); setInputText(msg.text); setReplyTo(null); };
  const handleDeleteMessage = (msgId: string) => { setMessages((prev) => prev.filter((m) => m.id !== msgId)); };
  const handleDeleteForBoth = (msgId: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== msgId));
    sendP2PDelete(msgId);
  };

  // 555b: Melden im direkten Chat — öffnet den Melde-Dialog (Kontakt/Gruppe oder
  // einzelne Nachricht). Die Meldung selbst geht beim Absenden an den Support.
  const openReportContact = () => { setReportNote(""); setReportTarget({ kind: 'contact' }); };
  const openReportMessage = (msg: Message) => {
    const preview = (msg.text || msg.fileName || '').slice(0, 200);
    setReportNote("");
    setReportTarget({ kind: 'message', messageId: msg.id, preview });
  };

  // Plattform fürs Support-Issue grob bestimmen (analog Haus-Support-Kachel).
  const detectReportPlatform = (): string => {
    const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
    if (/Android/i.test(ua)) return 'Mobile/Android';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'Mobile/iOS';
    if (/Mobile/i.test(ua)) return 'Mobile';
    if (/Macintosh|Mac OS X/i.test(ua)) return 'Desktop/macOS';
    if (/Windows/i.test(ua)) return 'Desktop/Windows';
    if (/Linux/i.test(ua)) return 'Desktop/Linux';
    return 'Desktop';
  };

  const submitReport = async () => {
    if (!reportTarget || reportSending) return;
    const identity = loadIdentity();
    if (!identity) return;
    setReportSending(true);
    const note = reportNote.trim();
    const kindLabel = reportTarget.kind === 'message'
      ? t('chat.report.kindMessage')
      : isGroup ? t('chat.report.kindGroup') : t('chat.report.kindContact');
    // Klartext-Body fürs Support-Issue. Der gemeldete Chat-Partner wird über
    // Anzeigename + chatId (Geräte-/Gruppen-ID) identifiziert, damit der Support
    // den Fall zuordnen kann. Inhalt der gemeldeten Nachricht nur als kurzer
    // Auszug — der Server speichert sonst nichts vom Chat.
    const lines = [
      t('chat.report.issueIntro'),
      '',
      `${t('chat.report.issueKind')}: ${kindLabel}`,
      `${t('chat.report.issueTarget')}: ${displayName} (ID: ${chatId})`,
    ];
    if (reportTarget.kind === 'message') {
      lines.push(`${t('chat.report.issueMessage')}: "${reportTarget.preview}"`);
    }
    lines.push(`${t('chat.report.issueNote')}: ${note || t('chat.report.issueNoteEmpty')}`);
    try {
      const platform = detectReportPlatform();
      const isMobile = platform.startsWith('Mobile');
      // 625: AL-ID des meldenden Kontos automatisch mitsenden (kein Tippfeld) — die
      // KZ liest sie beim Reinkommen aus. Sichtbar, kein Geheimnis; fehlt sie, geht
      // die Meldung ohne sie raus.
      const alId = loadAlId();
      const res = await fetch('/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: lines.join('\n'),
          device_id: identity.deviceId,
          version: `${__APP_VERSION__} (${__GIT_HASH__})`,
          platform,
          locale: i18n.language || 'de',
          labels: ['triage', 'report', 'abuse', isMobile ? 'mobile' : 'desktop'],
          ...(alId ? { al_id: alId } : {}),
        }),
      });
      if (res.ok) {
        setReportTarget(null);
        setReportNote("");
        showToast?.(t('chat.report.sentToast'), 'info');
      } else if (res.status === 429) {
        showToast?.(t('chat.report.errRate'), 'warning');
      } else {
        showToast?.(t('chat.report.errSend'), 'warning');
      }
    } catch {
      showToast?.(t('chat.report.errNetwork'), 'warning');
    }
    setReportSending(false);
  };

  /** Lokales Aufräumen (UI + localStorage) — gemeinsam für „Nur lokal" und „Für beide" */
  const performLocalClear = () => {
    setMessages([]);
    if (isRealP2PRoom(roomId)) clearChatLocal(roomId);
    setIsClearDialogOpen(false);
    onChatCleared?.();
  };

  const handleClearLocal = () => {
    performLocalClear();
  };

  const handleClearForBoth = async () => {
    performLocalClear();
    if (!isRealP2PRoom(roomId)) return;
    try {
      const result = await sendP2PChatClear();
      if (result === 'delivered') {
        showToast?.('Verlauf für beide gelöscht.', 'info');
      } else if (result === 'pending') {
        showToast?.('Verlauf gelöscht — wird beim Peer übermittelt sobald online.', 'info');
      } else {
        showToast?.('Verlauf nur lokal gelöscht — Peer-Sync nicht möglich.', 'warning');
      }
    } catch {
      showToast?.('Verlauf nur lokal gelöscht — Peer-Sync fehlgeschlagen.', 'warning');
    }
  };

  // ── UI ─────────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col h-full w-full bg-gray-900 text-white relative">
      {/* Header */}
      <header className="px-4 py-3 flex items-center justify-between bg-gray-900/95 backdrop-blur-md sticky top-0 z-20 border-b border-gray-800">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <Button variant="ghost" size="icon" onClick={onBack} className="-ms-2 text-gray-400" aria-label={t("common.back")}>
            <ArrowLeft className="rtl-mirror" size={24} aria-hidden="true" />
          </Button>

          <button
            type="button"
            className="flex items-center gap-3 min-w-0 cursor-pointer hover:bg-white/5 p-1 rounded-lg transition-colors pe-2 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            aria-label={isGroup ? t('chat.openGroupProfile', { defaultValue: 'Gruppen-Profil öffnen' }) : t('chat.openContactDetail', { defaultValue: 'Kontakt-Details öffnen' })}
            onClick={() => {
              if (isGroup && onOpenGroupProfile) onOpenGroupProfile(chatId);
              else {
                setContactDetailData({
                  id: chatId,
                  // 74: Bei gelöschtem Konto „Gelöschtes Konto"; sonst der aufgelöste
                  // Anzeigename (419) statt des rohen Snapshots/der Geräte-ID.
                  name: displayName,
                  avatar: accountDeleted ? '' : chatAvatar,
                  type: isGroup ? "group" : "individual",
                  categories: [],
                  status: presenceOrStatus,
                  // 63b: eigene lokale Notizen mitladen (nur für Einzelkontakte).
                  ...(isGroup ? {} : getContactNote(chatId) ?? {}),
                });
                setShowContactDetail(true);
              }
            }}
          >
            <div className="relative">
              <div className="w-10 h-10 rounded-full overflow-hidden border border-gray-700">
                <ImageWithFallback src={displayAvatar} alt={displayName} className="w-full h-full object-cover" />
              </div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-base font-bold text-white leading-tight truncate">{displayName}</h2>
              </div>
              {/* 454cn/469: Keine Verbindungs-/Sicherheits- und keine Online-Status-
                  Anzeige mehr — nur der vom Kontakt geteilte Status-Text, falls da.
                  Kein „P2P · Ende-zu-Ende verschlüsselt"/„E2E"/WLAN mehr (Aras 454cm). */}
              <p className="text-xs text-gray-400">
                {isGroup
                  ? t('chat.groupMembers', { n: groupMemberCount, defaultValue: `${groupMemberCount} Mitglieder · tippen für Profil` })
                  : presenceOrStatus}
              </p>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* 1188: Gruppen-Chat hat (vorerst) keinen Anruf-Knopf — Multi-Party-Audio
              folgt in einer eigenen Welle. 1:1-Chats: Anruf-Knöpfe immer im Header.
              (Der Pro-Gruppe-hideCallButtons-Toggle greift erst, wenn der Gruppen-Anruf-Knopf hier gebaut wird.) */}
          {!isGroup && (
            <>
              {/* 1337: Nicht mehr disabled bei p2pStatus != connected — startCall wirft Toast statt den Klick stumm zu schlucken. */}
              <Button variant="ghost" size="icon" onClick={() => initiateCall('video')} className="text-gray-400" aria-label={t("chat.callVideo")}><Video size={22} aria-hidden="true" /></Button>
              <Button variant="ghost" size="icon" onClick={() => initiateCall('audio')} className="text-gray-400" aria-label={t("chat.callAudio")}><Phone size={20} aria-hidden="true" /></Button>
            </>
          )}

          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button variant="ghost" size="icon" className="text-gray-400" aria-label={t("common.more")}><MoreVertical size={20} aria-hidden="true" /></Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="min-w-[200px] bg-gray-800 rounded-xl shadow-xl p-1.5 border border-gray-700 data-[side=bottom]:animate-slideUpAndFade z-50 me-2" sideOffset={5} align="end">
                <DropdownMenu.Item onSelect={() => { setShowSearch(true); setTimeout(() => searchInputRef.current?.focus(), 100); }} className="flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-gray-700 data-[highlighted]:bg-gray-700 outline-none cursor-pointer"><Search size={16} className="text-gray-400" /><span>Suchen</span></DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => setShowMediaGallery(true)} className="flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-gray-700 data-[highlighted]:bg-gray-700 outline-none cursor-pointer"><FolderOpen size={16} className="text-gray-400" /><span>Medien und Dokumente</span></DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => setShowBgPicker((v) => !v)} className="flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-gray-700 data-[highlighted]:bg-gray-700 outline-none cursor-pointer"><Palette size={16} className="text-gray-400" /><span>Hintergrund ändern</span></DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => { const next = !muted; setMuted(next); setChatMuted(chatId, next); }} className="flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-gray-700 data-[highlighted]:bg-gray-700 outline-none cursor-pointer">{muted ? <Bell size={16} className="text-gray-400" /> : <BellOff size={16} className="text-gray-400" />}<span>{muted ? 'Stummschaltung aufheben' : 'Stummschalten'}</span></DropdownMenu.Item>
                <DropdownMenu.Separator className="h-px bg-gray-700 my-1" />
                <DropdownMenu.Item onSelect={() => openReportContact()} className="flex items-center gap-3 px-3 py-2.5 text-sm text-amber-400 rounded-lg hover:bg-amber-500/10 data-[highlighted]:bg-amber-500/10 outline-none cursor-pointer"><Flag size={16} /><span>{isGroup ? t('chat.report.reportGroup') : t('chat.report.reportContact')}</span></DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => setIsClearDialogOpen(true)} className="flex items-center gap-3 px-3 py-2.5 text-sm text-red-400 rounded-lg hover:bg-red-500/10 data-[highlighted]:bg-red-500/10 outline-none cursor-pointer"><Trash2 size={16} /><span>Chatverlauf löschen</span></DropdownMenu.Item>
                {!isGroup && !isBlocked(chatId) && (
                  <DropdownMenu.Item onSelect={() => { blockContact(chatId); onBack(); }} className="flex items-center gap-3 px-3 py-2.5 text-sm text-orange-400 rounded-lg hover:bg-orange-500/10 data-[highlighted]:bg-orange-500/10 outline-none cursor-pointer"><Ban size={16} /><span>Blockieren</span></DropdownMenu.Item>
                )}
                {!isGroup && onDeleteContact && (
                  <DropdownMenu.Item onSelect={() => setIsDeleteContactDialogOpen(true)} className="flex items-center gap-3 px-3 py-2.5 text-sm text-red-400 rounded-lg hover:bg-red-500/10 data-[highlighted]:bg-red-500/10 outline-none cursor-pointer"><Trash2 size={16} /><span>Kontakt löschen</span></DropdownMenu.Item>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </header>

      {/* Suchleiste */}
      <AnimatePresence>
        {showSearch && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="bg-gray-900 border-b border-gray-800 overflow-hidden"
          >
            <div className="px-4 py-2 flex items-center gap-2">
              <Search size={18} className="text-gray-500 shrink-0" />
              <input aria-label={"Im Chat suchen"}
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Im Chat suchen..."
                className="flex-1 bg-transparent text-white placeholder-gray-500 text-sm outline-none"
              />
              <button onClick={() => { setShowSearch(false); setSearchQuery(''); }} className="p-1 text-gray-400 hover:text-white" aria-label={t("common.close")}>
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Hintergrund-Picker */}
      <AnimatePresence>
        {showBgPicker && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="bg-gray-900 border-b border-gray-800 overflow-hidden"
          >
            <div className="px-4 py-3 flex items-center gap-3">
              <span className="text-xs text-gray-400 shrink-0">Hintergrund:</span>
              {[
                { id: '', label: 'Standard', style: 'bg-gray-900' },
                { id: 'bg-gradient-to-b from-gray-900 to-gray-950', label: 'Dunkel', style: 'bg-gradient-to-b from-gray-800 to-gray-950' },
                { id: 'bg-gradient-to-br from-blue-950 to-gray-950', label: 'Blau', style: 'bg-gradient-to-br from-blue-900 to-gray-950' },
                { id: 'bg-gradient-to-br from-purple-950 to-gray-950', label: 'Lila', style: 'bg-gradient-to-br from-purple-900 to-gray-950' },
                { id: 'bg-gradient-to-br from-green-950 to-gray-950', label: 'Gruen', style: 'bg-gradient-to-br from-green-900 to-gray-950' },
                { id: 'bg-gradient-to-br from-red-950 to-gray-950', label: 'Rot', style: 'bg-gradient-to-br from-red-900/60 to-gray-950' },
              ].map((bg) => (
                <button
                  key={bg.id || 'default'}
                  onClick={() => { setChatBg(bg.id); localStorage.setItem(`aregoland_chatbg_${roomId}`, bg.id); setShowBgPicker(false); }}
                  className={`w-8 h-8 rounded-full border-2 shrink-0 transition-all ${bg.style} ${chatBg === bg.id ? 'border-blue-500 scale-110' : 'border-gray-600 hover:border-gray-400'}`}
                  title={bg.label}
                />
              ))}
              <button onClick={() => setShowBgPicker(false)} className="ms-auto p-1 text-gray-400 hover:text-white" aria-label={t("common.close")}><X size={16} aria-hidden="true" /></button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Medien-Galerie */}
      <AnimatePresence>
        {showMediaGallery && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-30 bg-gray-900 flex flex-col"
          >
            <div className="px-4 py-3 flex items-center gap-3 border-b border-gray-800">
              <button onClick={() => setShowMediaGallery(false)} className="p-2 text-gray-400 hover:text-white rounded-full hover:bg-white/10" aria-label={t("common.back")}>
                <ArrowLeft className="rtl-mirror" size={20} aria-hidden="true" />
              </button>
              <h3 className="text-base font-bold text-white">Medien und Dokumente</h3>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {(() => {
                const media = messages.filter((m) => m.type === 'image' && m.fileData);
                const audio = messages.filter((m) => isVoiceMessage(m) && m.fileData);
                const files = messages.filter((m) => m.type === 'file' && !isVoiceMessage(m) && m.fileData);
                const hasContent = media.length > 0 || audio.length > 0 || files.length > 0;

                if (!hasContent) return (
                  <p className="text-gray-500 text-sm text-center mt-12">Keine Medien oder Dokumente in diesem Chat.</p>
                );

                return (
                  <div className="space-y-6">
                    {media.length > 0 && (
                      <div>
                        <h4 className="text-xs text-gray-400 font-semibold uppercase mb-3">Bilder ({media.length})</h4>
                        <div className="grid grid-cols-3 gap-2">
                          {media.map((m) => (
                            <img
                              key={m.id}
                              src={m.fileData!.startsWith('data:') ? m.fileData! : `data:${m.fileMime};base64,${m.fileData}`}
                              alt={m.fileName ?? ''}
                              className="w-full aspect-square object-cover rounded-lg cursor-pointer hover:opacity-80 transition-opacity"
                              onClick={() => window.open(m.fileData!.startsWith('data:') ? m.fileData! : `data:${m.fileMime};base64,${m.fileData}`, '_blank')}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                    {audio.length > 0 && (
                      <div>
                        <h4 className="text-xs text-gray-400 font-semibold uppercase mb-3">Sprachnachrichten ({audio.length})</h4>
                        <div className="space-y-2">
                          {audio.map((m) => (
                            <div key={m.id} className="bg-gray-800 rounded-xl p-3">
                              <AudioMessage src={m.fileData!} isMine={m.sender === 'me'} />
                              <span className="text-[10px] text-gray-500">{m.timestamp}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {files.length > 0 && (
                      <div>
                        <h4 className="text-xs text-gray-400 font-semibold uppercase mb-3">Dokumente ({files.length})</h4>
                        <div className="space-y-2">
                          {files.map((m) => (
                            <a
                              key={m.id}
                              href={m.fileData!.startsWith('data:') ? m.fileData! : `data:${m.fileMime};base64,${m.fileData}`}
                              download={m.fileName ?? 'datei'}
                              className="flex items-center gap-3 bg-gray-800 rounded-xl p-3 hover:bg-gray-700 transition-colors"
                            >
                              <FileText size={20} className="text-blue-400 shrink-0" />
                              <div className="flex-1 min-w-0">
                                <p className="text-sm text-white truncate">{m.fileName ?? 'Datei'}</p>
                                <p className="text-[10px] text-gray-500">{m.timestamp}</p>
                              </div>
                              <Download size={16} className="text-gray-400 shrink-0" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 454cn: Kein Sicherheits-Warn-Banner mehr (alle Konten). Die Linie ist
          per fail-closed ohnehin geprüft, bevor gesendet wird — es gibt keinen
          unsicheren Zustand zum Anzeigen (Aras 454cm). */}

      {/* Messages Area */}
      <div className={`flex-1 overflow-y-auto p-4 space-y-4 ${chatBg || 'bg-gray-900'}`}>
        <div className="flex justify-center my-4">
          <span className="bg-gray-800/80 text-gray-400 text-xs px-3 py-1 rounded-full shadow-sm backdrop-blur-sm">Heute</span>
        </div>

        {messages.map((msg) => {
          // 440ae: Anruf-Verlaufs-Zeile (zentrierte Pille mit Telefon-Icon,
          // Richtung, Medium, Dauer und Uhrzeit) — wie eine normale Anrufliste.
          if (msg.type === 'call') {
            const dir = msg.callDirection ?? 'incoming';
            const isVideo = msg.callMediaType === 'video';
            const isMissed = dir === 'missed';
            const CallIcon = dir === 'outgoing' ? PhoneOutgoing : isMissed ? PhoneMissed : PhoneIncoming;
            const label =
              dir === 'outgoing'
                ? (isVideo ? t('call.logOutgoingVideo') : t('call.logOutgoing'))
                : isMissed
                  ? (isVideo ? t('call.logMissedVideo') : t('call.logMissed'))
                  : (isVideo ? t('call.logIncomingVideo') : t('call.logIncoming'));
            const detail =
              msg.callDurationSeconds != null
                ? formatCallDuration(msg.callDurationSeconds)
                : dir === 'outgoing'
                  ? t('call.logNoAnswer')
                  : null;
            return (
              <div key={msg.id} data-msg-id={msg.id} className="flex justify-center px-2">
                <div
                  className={`max-w-full flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 px-3 py-1.5 rounded-2xl border text-sm ${
                    isMissed
                      ? 'bg-red-500/10 border-red-500/30 text-red-200'
                      : 'bg-gray-800/70 border-gray-700 text-gray-200'
                  }`}
                >
                  <CallIcon size={15} className={`shrink-0 ${isMissed ? 'text-red-300' : 'text-gray-300'}`} aria-hidden="true" />
                  <span className="font-medium whitespace-nowrap">{label}</span>
                  {detail && (
                    <>
                      <span className="text-gray-500" aria-hidden="true">·</span>
                      <span className="text-gray-400 whitespace-nowrap">{detail}</span>
                    </>
                  )}
                  <span className="text-gray-500" aria-hidden="true">·</span>
                  <span className="text-xs text-gray-500 whitespace-nowrap">{msg.timestamp}</span>
                </div>
              </div>
            );
          }
          // 1155d: task_discussion_marker → Pille statt Bubble. Klick springt
          // zur Container-Bubble im Alltag-Tab.
          if (msg.type === 'task_discussion_marker' && msg.relatedTaskId) {
            const isMe = msg.sender === 'me';
            const authorLabel = isMe ? t('day.miniChatYou') : chatName;
            const verb = t('day.taskDiscussionVerb', { title: msg.relatedTaskTitle ?? t('day.miniChatFallbackTitle') });
            const preview = msg.text.length > 80 ? msg.text.slice(0, 80) + '…' : msg.text;
            const clickable = !!onOpenTaskDiscussion;
            return (
              <div
                key={msg.id}
                data-msg-id={msg.id}
                className={`flex justify-center transition-all ${highlightedMsgId === msg.id ? 'ring-2 ring-yellow-400 rounded-2xl' : ''}`}
              >
                <button
                  type="button"
                  disabled={!clickable}
                  onClick={() => onOpenTaskDiscussion?.(msg.relatedTaskId!, msg.id)}
                  className={`max-w-[85%] flex items-start gap-2 px-3 py-2 rounded-xl border text-start transition-colors ${
                    isMe
                      ? 'bg-blue-900/40 border-blue-700/60 hover:bg-blue-900/60'
                      : 'bg-gray-800/70 border-gray-700 hover:bg-gray-800'
                  } ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <span className="text-base shrink-0 mt-0.5" aria-hidden="true">📋</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12px] text-gray-300">
                      <span className="font-semibold">{authorLabel}</span>
                      <span className="mx-1 text-gray-500">·</span>
                      <span>{verb}</span>
                    </span>
                    <span className="block text-[13px] text-gray-100 mt-0.5 line-clamp-2">
                      {preview}
                    </span>
                    <span className="block text-[10px] text-gray-500 mt-0.5">{msg.timestamp}</span>
                  </span>
                </button>
              </div>
            );
          }
          return (
          <div key={msg.id} data-msg-id={msg.id} className={`flex ${msg.sender === "me" ? "justify-end" : "justify-start"} transition-all ${highlightedMsgId === msg.id ? "ring-2 ring-yellow-400 rounded-2xl" : ""}`}>
            <ContextMenu.Root>
              <ContextMenu.Trigger asChild>
                {/* pointer-coarse: Long-Press öffnet das Aktionsmenü — die native
                    Android-Textauswahl (Griffe + System-Toolbar + Scroll-Sprung)
                    würde gleichzeitig losgehen und kollidieren. Kopieren geht auf
                    Touch über den Menü-Eintrag; am Desktop bleibt Text markierbar. */}
                <div className={`max-w-[75%] min-w-0 rounded-2xl px-4 py-2 shadow-sm relative group cursor-pointer overflow-hidden pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none] ${msg.sender === "me" ? "bg-blue-600 text-white rounded-se-none" : "bg-gray-800 text-gray-100 rounded-ss-none border border-gray-700"}`}>
                  {/* 1188: Sender-Label über them-Bubbles im Gruppen-Chat. */}
                  {isGroup && msg.sender === 'them' && msg.senderLabel && (
                    <p className="text-[11px] font-semibold text-blue-300 mb-1 truncate">
                      {msg.senderLabel}
                    </p>
                  )}
                  {msg.replyTo && (
                    <div className={`mb-2 rounded-lg p-2 text-xs border-s-4 ${msg.sender === "me" ? "bg-blue-700/50 border-blue-300" : "bg-gray-700/50 border-gray-500"}`}>
                      <p className="font-bold opacity-80 mb-0.5">{msg.replyTo.sender}</p>
                      <p className="line-clamp-1 opacity-70">{msg.replyTo.text}</p>
                    </div>
                  )}
                  {msg.type === 'image' && msg.fileData && (
                    <img
                      src={msg.fileData.startsWith('data:') ? msg.fileData : `data:${msg.fileMime ?? 'image/png'};base64,${msg.fileData}`}
                      alt={msg.fileName ?? 'Bild'}
                      className="rounded-lg max-w-full max-h-64 object-contain mb-1 cursor-pointer"
                      onClick={() => {
                        const src = msg.fileData!.startsWith('data:') ? msg.fileData! : `data:${msg.fileMime ?? 'image/png'};base64,${msg.fileData}`;
                        setPreviewImage(src);
                      }}
                    />
                  )}
                  {isVoiceMessage(msg) && msg.fileData && (
                    <AudioMessage
                      src={msg.fileData}
                      isMine={msg.sender === 'me'}
                      timestamp={msg.timestamp}
                    />
                  )}
                  {msg.type === 'file' && !isVoiceMessage(msg) && msg.fileData && (
                    <a
                      href={msg.fileData.startsWith('data:') ? msg.fileData : `data:${msg.fileMime ?? 'application/octet-stream'};base64,${msg.fileData}`}
                      download={msg.fileName ?? 'datei'}
                      className={`flex items-center gap-2 p-2 rounded-lg mb-1 ${msg.sender === 'me' ? 'bg-blue-700/40' : 'bg-gray-700/60'}`}
                    >
                      <Download size={18} />
                      <span className="text-sm truncate">{msg.fileName ?? 'Datei'}</span>
                    </a>
                  )}
                  {msg.type !== 'image' && !isVoiceMessage(msg) && (
                    <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words" style={{ overflowWrap: 'anywhere' }}>
                      {searchQuery && msg.text.toLowerCase().includes(searchQuery.toLowerCase())
                        ? msg.text.split(new RegExp(`(${searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')).map((part, i) =>
                            part.toLowerCase() === searchQuery.toLowerCase()
                              ? <mark key={i} className="bg-yellow-500/40 text-white rounded px-0.5">{part}</mark>
                              : linkifyText(part)
                          )
                        : linkifyText(msg.text)}
                    </p>
                  )}
                  {/* Sprachnachricht: Uhrzeit steht inline in der Player-Zeile —
                      keine zweite Zeile, die Blase bleibt eine Zeile hoch. */}
                  {!(isVoiceMessage(msg) && msg.fileData) && (
                    <div className={`flex items-center justify-end gap-1 mt-1 ${msg.sender === "me" ? "text-blue-200" : "text-gray-400"}`}>
                      {msg.isEdited && <span className="text-[10px] italic opacity-80 me-1">bearbeitet</span>}
                      <span className="text-[10px]">{msg.timestamp}</span>
                      {/* 454az: Keine Zustell-/Lese-Status-Anzeige mehr (kein Häkchen,
                          kein „zugestellt"/„gelesen") — app-weit entfernt. */}
                    </div>
                  )}
                </div>
              </ContextMenu.Trigger>
              <ContextMenu.Portal>
                <ContextMenu.Content collisionPadding={12} className="min-w-[180px] max-h-[var(--radix-context-menu-content-available-height)] overflow-y-auto bg-gray-800 rounded-xl shadow-xl p-1.5 border border-gray-700 z-50 animate-in fade-in zoom-in-95 duration-200">
                  <ContextMenu.Item onSelect={() => handleReply(msg)} className="flex items-center gap-2 px-2 py-2 text-sm text-gray-200 rounded-lg hover:bg-gray-700 data-[highlighted]:bg-gray-700 outline-none cursor-pointer"><Reply size={16} /><span>Antworten</span></ContextMenu.Item>
                  {msg.type !== 'image' && !isVoiceMessage(msg) && !!msg.text && (
                    <ContextMenu.Item
                      onSelect={() => {
                        navigator.clipboard?.writeText(msg.text)
                          .then(() => showToast?.('Nachricht kopiert', 'info'))
                          .catch(() => showToast?.('Kopieren nicht möglich', 'warning'));
                      }}
                      className="flex items-center gap-2 px-2 py-2 text-sm text-gray-200 rounded-lg hover:bg-gray-700 data-[highlighted]:bg-gray-700 outline-none cursor-pointer"
                    ><Copy size={16} /><span>Kopieren</span></ContextMenu.Item>
                  )}
                  {msg.sender === "me" && (
                    <ContextMenu.Item onSelect={() => handleEdit(msg)} className="flex items-center gap-2 px-2 py-2 text-sm text-gray-200 rounded-lg hover:bg-gray-700 data-[highlighted]:bg-gray-700 outline-none cursor-pointer"><Pencil size={16} /><span>Bearbeiten</span></ContextMenu.Item>
                  )}
                  {/* 555b: fremde Nachricht melden — eigene Nachrichten meldet man nicht. */}
                  {msg.sender !== "me" && (
                    <ContextMenu.Item onSelect={() => openReportMessage(msg)} className="flex items-center gap-2 px-2 py-2 text-sm text-amber-400 rounded-lg hover:bg-amber-500/10 data-[highlighted]:bg-amber-500/10 outline-none cursor-pointer"><Flag size={16} /><span>{t('chat.report.reportMessage')}</span></ContextMenu.Item>
                  )}
                  {/* Löschen flach statt seitlichem Untermenü — Flyouts werden auf
                      schmalen Handy-Schirmen am Rand abgeschnitten (gleiche Regel
                      wie bei den Kopf-Menüs im AppHeader). */}
                  <ContextMenu.Separator className="h-px bg-gray-700 my-1" />
                  <ContextMenu.Item onSelect={() => handleDeleteMessage(msg.id)} className="flex items-center gap-2 px-2 py-2 text-sm text-red-400 rounded-lg hover:bg-red-500/10 data-[highlighted]:bg-red-500/10 outline-none cursor-pointer"><Trash2 size={16} /><span>Für mich löschen</span></ContextMenu.Item>
                  <ContextMenu.Item onSelect={() => handleDeleteForBoth(msg.id)} className="flex items-center gap-2 px-2 py-2 text-sm text-red-400 rounded-lg hover:bg-red-500/10 data-[highlighted]:bg-red-500/10 outline-none cursor-pointer"><Trash2 size={16} /><span>Für beide löschen</span></ContextMenu.Item>
                </ContextMenu.Content>
              </ContextMenu.Portal>
            </ContextMenu.Root>
          </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* Input Area */}
      <div className="bg-gray-900 border-t border-gray-800 sticky bottom-0 z-20">
        {isBlocked(chatId) ? (
          <div className="p-4 text-center flex items-center justify-center gap-2">
            <Ban size={16} className="text-orange-400" />
            <p className="text-orange-400 text-sm font-medium">{t('chat.blockedBanner')}</p>
          </div>
        ) : chatLockReason ? (
          <div className="p-4 text-center">
            <p className="text-gray-500 text-sm">{chatLockReason}</p>
          </div>
        ) : (
        <>
        <AnimatePresence>
          {replyTo && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="bg-gray-800/50 backdrop-blur-md border-b border-gray-700 px-4 py-2 flex items-center justify-between">
              <div className="flex items-start gap-3 overflow-hidden">
                <Reply size={20} className="text-blue-400 mt-1 shrink-0" />
                <div className="border-s-2 border-blue-500 ps-3">
                  <p className="text-blue-400 text-xs font-bold mb-0.5">Antwort an {replyTo.sender === "me" ? "Dich" : chatName}</p>
                  <p className="text-gray-300 text-sm line-clamp-1">{replyTo.text}</p>
                </div>
              </div>
              <button onClick={() => setReplyTo(null)} className="p-1 hover:bg-gray-700 rounded-full text-gray-400 hover:text-white transition-colors" aria-label="Antwort verwerfen"><X size={20} aria-hidden="true" /></button>
            </motion.div>
          )}
          {editingMessageId && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="bg-gray-800/50 backdrop-blur-md border-b border-gray-700 px-4 py-2 flex items-center justify-between">
              <div className="flex items-center gap-3"><Pencil size={18} className="text-blue-400" /><p className="text-blue-400 text-sm font-bold">Nachricht bearbeiten</p></div>
              <button onClick={() => { setEditingMessageId(null); setInputText(""); }} className="p-1 hover:bg-gray-700 rounded-full text-gray-400 hover:text-white transition-colors" aria-label="Bearbeitung abbrechen"><X size={20} aria-hidden="true" /></button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Emoji Picker */}
        <AnimatePresence>
          {showEmojiPicker && (
            <motion.div
              ref={emojiPickerRef}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              transition={{ duration: 0.15 }}
              className="absolute bottom-20 start-2 end-2 z-30 flex justify-center"
            >
              <Picker
                data={data}
                onEmojiSelect={insertEmoji}
                theme="dark"
                previewPosition="none"
                skinTonePosition="search"
                maxFrequentRows={2}
                locale="de"
              />
            </motion.div>
          )}
        </AnimatePresence>

        <div className="p-3 flex items-end gap-2">
          <input ref={fileInputRef} type="file" className="hidden" onChange={handleFileSelect} accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt,.zip" />

          {isRecording ? (
            /* ── Aufnahme-UI ──────────────────────────────────────────────── */
            <>
              <button
                onClick={cancelRecording}
                className="p-3 text-gray-400 hover:text-white bg-gray-800 hover:bg-gray-700 rounded-full transition-colors shrink-0"
                aria-label="Aufnahme abbrechen"
              >
                <X size={20} aria-hidden="true" />
              </button>
              <div className="flex-1 bg-red-950/60 rounded-2xl flex items-center min-h-[48px] border border-red-800/50 px-4 gap-3">
                <div className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
                <span className="text-red-400 text-sm font-mono font-medium">
                  {Math.floor(recordingSeconds / 60).toString().padStart(2, '0')}:{(recordingSeconds % 60).toString().padStart(2, '0')}
                </span>
                <span className="text-red-400/60 text-xs">Aufnahme...</span>
              </div>
              <Button
                variant="danger"
                size="icon"
                onPointerUp={stopRecording}
                className="shadow-lg animate-pulse"
                aria-label={t("chat.stopRecording")}
              >
                <Send size={20} className="ms-0.5" aria-hidden="true" />
              </Button>
            </>
          ) : (
            /* ── Normales Eingabefeld ─────────────────────────────────────── */
            <>
              <PlusIconWrapper onPickFile={() => fileInputRef.current?.click()} onCamera={openCamera} />

              <div className="flex-1 bg-gray-800 rounded-2xl flex items-center min-h-[48px] border border-gray-700 focus-within:border-blue-500/50 transition-colors">
                <button
                  onClick={() => setShowEmojiPicker((v) => !v)}
                  aria-label="Emoji einfügen"
                  className={`ps-3 pe-2 transition-colors ${showEmojiPicker ? 'text-yellow-400' : 'text-gray-400 hover:text-yellow-400'}`}
                >
                  <Smile size={24} aria-hidden="true" />
                </button>
                <textarea aria-label={"Nachricht schreiben"}
                  ref={textareaRef}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={handleKeyPress}
                  onFocus={() => setShowEmojiPicker(false)}
                  placeholder={editingMessageId ? "Bearbeite deine Nachricht..." : "Nachricht..."}
                  className="flex-1 bg-transparent border-none focus:ring-0 text-white placeholder-gray-500 max-h-32 py-3 resize-none overflow-y-auto leading-relaxed outline-none"
                  rows={1}
                  style={{ minHeight: "24px" }}
                />
                <div className="pe-2" />
              </div>

              {inputText.trim() ? (
                <Button
                  size="icon"
                  onClick={handleSendMessage}
                  className="shadow-lg transform hover:scale-105 active:scale-95"
                  aria-label={editingMessageId ? t("common.save") : t("chat.send")}
                >
                  {editingMessageId ? <Check size={20} aria-hidden="true" /> : <Send size={20} className="ms-0.5" aria-hidden="true" />}
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="icon"
                  onPointerDown={(e) => { e.preventDefault(); startRecording(); }}
                  className="text-gray-400 shadow-lg select-none"
                  aria-label={t("chat.startRecording")}
                >
                  <Mic size={20} aria-hidden="true" />
                </Button>
              )}
            </>
          )}
        </div>
        </>
        )}
      </div>

      {/* Anruf-Overlay — 435b: 'dialing' zeigt den ausgehenden Anruf-Bildschirm
          sofort beim Tippen, schon bevor die P2P-Verbindung steht. */}
      <AnimatePresence>
        {(callState !== 'idle' || outgoingDialing) && (
          <CallOverlay
            callState={callState !== 'idle' ? callState : 'dialing'}
            callType={callType}
            contactName={callContactName}
            contactAvatar={chatAvatar}
            onAccept={acceptCall}
            onReject={rejectCall}
            onHangup={callState !== 'idle' ? hangup : () => endOutgoingDialing(true)}
            localStream={localStream}
            remoteStream={remoteStream}
            cameraUnavailable={cameraUnavailable}
            recording={recordingState}
            recordingActions={recordingActions}
            soundEnabled={callSoundEnabled}
            remoteAcceptPending={remoteAcceptPending}
          />
        )}
      </AnimatePresence>

      {/* Clear Chat Dialog */}
      <CenteredAlertDialog open={isClearDialogOpen} onOpenChange={setIsClearDialogOpen}>
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-red-500/10 rounded-full text-red-500"><Trash2 size={24} /></div>
            <div>
              <AlertDialogTitle className="text-lg font-semibold text-white">Chatverlauf löschen?</AlertDialogTitle>
              <AlertDialogDescription className="text-sm text-gray-400 mt-1">Möchtest du wirklich alle Nachrichten in diesem Chat löschen? Diese Aktion kann nicht rückgängig gemacht werden.</AlertDialogDescription>
            </div>
          </div>
          <div className="flex flex-col gap-2 mt-2">
            <AlertDialogAction asChild>
              <Button variant="secondary" onClick={handleClearLocal} block>Nur lokal löschen</Button>
            </AlertDialogAction>
            <AlertDialogAction asChild>
              <Button variant="danger" onClick={handleClearForBoth} block>Für beide löschen</Button>
            </AlertDialogAction>
            <AlertDialogCancel asChild>
              <Button variant="ghost" block className="border border-gray-700 text-gray-400">Abbrechen</Button>
            </AlertDialogCancel>
          </div>
        </div>
      </CenteredAlertDialog>

      {/* Forgejo #24: „Konto löschen" — Eintrag samt aller alten Geräte-IDs dieser
          Person restlos von diesem Gerät tilgen (kein Block, echtes Löschen). */}
      <CenteredAlertDialog open={isDeleteContactDialogOpen} onOpenChange={setIsDeleteContactDialogOpen}>
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-red-500/10 rounded-full text-red-500"><Trash2 size={24} /></div>
            <div>
              <AlertDialogTitle className="text-lg font-semibold text-white">Kontakt löschen?</AlertDialogTitle>
              <AlertDialogDescription className="text-sm text-gray-400 mt-1">Dieser Eintrag wird mit allen seinen alten Geräte-Kennungen, dem Chatverlauf und dem Anrufverlauf von deinen Geräten entfernt. Diese Aktion kann nicht rückgängig gemacht werden.</AlertDialogDescription>
            </div>
          </div>
          <div className="flex flex-col gap-2 mt-2">
            <AlertDialogAction asChild>
              <Button variant="danger" onClick={() => { setIsDeleteContactDialogOpen(false); onDeleteContact?.(chatId); }} block>Löschen</Button>
            </AlertDialogAction>
            <AlertDialogCancel asChild>
              <Button variant="ghost" block className="border border-gray-700 text-gray-400">Abbrechen</Button>
            </AlertDialogCancel>
          </div>
        </div>
      </CenteredAlertDialog>

      {/* 555b: Melde-Dialog (Kontakt/Gruppe oder einzelne Nachricht). Geht an den
          Aregoland-Support, kein Server-Verlauf. */}
      <CenteredDialog
        open={reportTarget !== null}
        onClose={() => { if (!reportSending) { setReportTarget(null); setReportNote(""); } }}
        size="md"
        ariaLabel={t('chat.report.dialogTitle')}
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <div className="p-3 bg-amber-500/10 rounded-full text-amber-400 shrink-0"><Flag size={22} aria-hidden="true" /></div>
            <div className="min-w-0">
              <DialogTitle className="text-lg font-semibold text-white">{t('chat.report.dialogTitle')}</DialogTitle>
              <DialogDescription className="text-sm text-gray-400 mt-1">{t('chat.report.dialogDesc')}</DialogDescription>
            </div>
          </div>

          {reportTarget?.kind === 'message' && reportTarget.preview && (
            <div className="bg-gray-900/60 border border-gray-700 rounded-lg px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-gray-500 mb-0.5">{t('chat.report.previewLabel')}</div>
              <p className="text-sm text-gray-200 line-clamp-3 break-words">{reportTarget.preview}</p>
            </div>
          )}

          <div>
            <label htmlFor="chat-report-note" className="block text-sm font-medium text-gray-300 mb-1.5">{t('chat.report.noteLabel')}</label>
            <textarea
              id="chat-report-note"
              value={reportNote}
              onChange={(e) => setReportNote(e.target.value)}
              rows={3}
              maxLength={1000}
              placeholder={t('chat.report.notePlaceholder')}
              className="w-full rounded-xl bg-gray-900 border border-gray-700 px-3 py-2 text-sm text-white placeholder-gray-500 resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="ghost" block className="border border-gray-700 text-gray-400 sm:w-auto" disabled={reportSending} onClick={() => { setReportTarget(null); setReportNote(""); }}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" block className="sm:w-auto" disabled={reportSending} onClick={() => void submitReport()}>
              <Flag size={16} aria-hidden="true" />
              {reportSending ? t('chat.report.sending') : t('chat.report.send')}
            </Button>
          </div>
        </div>
      </CenteredDialog>

      {/* Kontakt-Detail Modal */}
      {showContactDetail && contactDetailData && (
        <ContactDetailModal
          contact={contactDetailData}
          onClose={() => { setShowContactDetail(false); setContactDetailData(null); }}
          onUpdateContact={(updated) => {
            // 63b: eigene lokale Notiz-Felder persistieren (rein lokal, nur für den Betrachter).
            if (updated.type !== "group") {
              saveContactNote(updated.id, {
                phone: updated.phone, email: updated.email, address: updated.address,
                birthday: updated.birthday, note: updated.note, nickname: updated.nickname,
              });
            }
            setContactDetailData(updated);
          }}
          tabs={[]}
          onStartCall={(_contact, type) => { setShowContactDetail(false); setContactDetailData(null); initiateCall(type); }}
        />
      )}


      {/* Kamera-Capture Overlay */}
      <AnimatePresence>
        {showCamera && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black flex flex-col items-center justify-center"
          >
            <button
              onClick={closeCamera}
              className="absolute top-4 end-4 p-2 bg-gray-800/80 rounded-full text-white hover:bg-gray-700 transition-colors z-10"
              aria-label={t("common.close")}
            >
              <X size={24} aria-hidden="true" />
            </button>
            <video
              ref={cameraVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />
            <div className="absolute bottom-8 flex items-center justify-center">
              <button
                onClick={capturePhoto}
                className="w-16 h-16 rounded-full border-4 border-white bg-white/20 hover:bg-white/40 transition-colors"
                aria-label="Foto aufnehmen"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Image Preview Lightbox */}
      <AnimatePresence>
        {previewImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center"
            onClick={() => setPreviewImage(null)}
          >
            <button
              onClick={() => setPreviewImage(null)}
              className="absolute top-4 end-4 p-2 bg-gray-800/80 rounded-full text-white hover:bg-gray-700 transition-colors z-10"
              aria-label={t("common.close")}
            >
              <X size={24} aria-hidden="true" />
            </button>
            <a
              href={previewImage}
              download="bild.png"
              onClick={(e) => e.stopPropagation()}
              className="absolute top-4 end-16 p-2 bg-gray-800/80 rounded-full text-white hover:bg-gray-700 transition-colors z-10"
              aria-label="Bild herunterladen"
            >
              <Download size={24} aria-hidden="true" />
            </a>
            <img
              src={previewImage}
              alt="Vorschau"
              className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg"
              onClick={(e) => e.stopPropagation()}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function PlusIconWrapper({ onPickFile, onCamera }: { onPickFile?: () => void; onCamera?: () => void }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          variant="secondary"
          size="icon"
          aria-label="Anhang hinzufuegen"
          className="shrink-0 text-gray-400 hover:text-white"
        >
          <Plus size={20} aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="min-w-[160px] bg-gray-800 rounded-xl shadow-2xl p-2 border border-gray-700 mb-2 ms-2 data-[side=top]:animate-slideUpAndFade z-50" sideOffset={10} align="start" side="top">
          <DropdownMenu.Item onSelect={() => onPickFile?.()} className="flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-gray-700 data-[highlighted]:bg-gray-700 cursor-pointer outline-none"><div className="p-1.5 bg-purple-500/20 text-purple-400 rounded-lg"><ImageIcon size={18}/></div>Fotos & Videos</DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => onCamera?.()} className="flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-gray-700 data-[highlighted]:bg-gray-700 cursor-pointer outline-none"><div className="p-1.5 bg-blue-500/20 text-blue-400 rounded-lg"><Camera size={18}/></div>Kamera</DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => onPickFile?.()} className="flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-gray-700 data-[highlighted]:bg-gray-700 cursor-pointer outline-none"><div className="p-1.5 bg-indigo-500/20 text-indigo-400 rounded-lg"><FileText size={18}/></div>Dokument</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
