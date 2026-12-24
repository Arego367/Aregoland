import { wireName } from "@/app/lib/shareable-name";
import {
  CenteredDialog,
  DialogTitle,
  DialogDescription,
  ConfirmDialog,
} from "@/app/components/ui/AppDialog";
import {
  X, MessageCircle, Phone, Video, Calendar, Mail, MapPin,
  Users, User, Shield, Crown, ListPlus, Check, Trash2, Ban, Copy, Pencil, Lock, Baby, Loader2, Share2, Unlink, Flag, CalendarOff, RotateCcw
} from "lucide-react";
import { useContactAbsence } from "@/app/hooks/use-contact-absence";
import { formatAbsenceDay } from "@/app/lib/contact-absence";
import ReportSheet from "@/app/components/ReportSheet";
import { loadHistory } from "@/app/lib/chats";
import { deriveRoomId } from "@/app/auth/share";
import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "@/app/components/AppHeader";
import { PageBar, PageBarRow } from "@/app/components/PageBar";
import { ContactDeleteQuestion } from "@/app/components/ContactDeleteQuestion";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import { getInitials } from "@/app/lib/initials";
import Button from "@/app/components/Button";
import Badge from "@/app/components/Badge";
import TextField from "@/app/components/TextField";
import Toggle from "@/app/components/Toggle";
import { Contact } from "@/app/types";
import { CONTACT_CATEGORIES_EVENT, loadContactCategories, toggleContactTab } from "@/app/lib/contact-categories";
import { loadOwnTabs, type MenschenTab } from "@/app/lib/menschen-tabs";
import { blockContact, isBlocked, loadContacts } from "@/app/auth/contacts";
import { getGroupSettings, setGroupSettings } from "@/app/lib/menschen-groups";
import { getSharedContactProfile, type StoredSharedProfile } from "@/app/lib/shared-contact-profiles";
import BirthdayAge from "@/app/components/BirthdayAge";
import { loadLinkedChildren, getChildPublicKey, childOwnName, type CachedLinkedChild } from "@/app/lib/guardian-children";
import { approveContactForChild, loadCallGrants, removeCallGrant, notifyContactRevoked, ApprovalRateLimited, CALL_GRANTS_UPDATED_EVENT, releaseAnswerOf } from "@/app/lib/contact-grants";
import ActionRow from "@/app/components/ActionRow";
import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { isDeviceId } from "@/app/auth/crypto";
import i18n from "@/i18n/i18n";
import { ReleaseRefused, ReleaseWaiting } from "@/app/components/ReleaseAnswerNotice";
import LiveRegion from "@/app/components/LiveRegion";
import StatusCard from "@/app/components/StatusCard";
import { ACCOUNT_KEY_LINEAGE_CHANGED_EVENT, isAccountKeyPinAmbiguous } from "@/app/lib/account-key-lineage";
import { sendContactShare } from "@/app/lib/contact-pairing";
import { resolveContactDetailName, resolveShareableSenderName } from "@/app/lib/app-helpers";
import { isChildLocked } from "@/app/lib/child-lock";
import { useDeviceTrust } from "@/app/auth/device-trust";
import InlineError from "./InlineError";

interface ContactDetailModalProps {
  contact: Contact | null;
  onClose: () => void;
  onUpdateContact: (updatedContact: Contact) => void;
  onStartChat?: (contact: Contact) => void;
  onStartCall?: (contact: Contact, type: 'audio' | 'video') => void;
  onRemoveContact?: (contactId: string) => void;
  onBlockContact?: (contactId: string) => void;
  /** 5812bq: the page stands as a column of Menschen's frame (0.1.120) — no portal over the screen. */
  inFrame?: boolean;
  /** The one app header's account menu (0.1.1) — the contact is a page of its own (5812bq, 0.1.124). */
  onOpenProfile?: () => void;
  onOpenQRCode?: () => void;
  onOpenSettings?: () => void;
  onOpenHelp?: () => void;
}

/**
 * 1101a: Anzeige-Name eines betreuten Kindes — Name, sonst AL-ID, sonst
 * Platzhalter. Die interne Kind-Geräte-ID (`childId`) stand hier vorher als
 * Rückfall in vier Stellen (Bestätigungs-Text, Rücknahme-Liste, Knopf-Label,
 * Vorlese-Text); sie gehört in keine Oberfläche.
 */
function childLabel(child: Pick<CachedLinkedChild, 'childId' | 'displayName' | 'alId' | 'groupId'> | undefined): string {
  // 2955eb: a cache that holds only the AL-ID (its own name came after the list
  // was cached) asks the same source as „Verknüpfte Kinder" — the name the
  // child gave itself — before it falls back to the AL-ID.
  const cached = child?.displayName?.trim() ?? '';
  const alId = child?.alId?.trim() ?? '';
  if (cached && cached !== alId) return cached;
  const own = child ? childOwnName(child.childId, { groupId: child.groupId, alId: child.alId }) : '';
  return own || alId || i18n.t('menschen.unknownLabel');
}

/** 6053: the fields of the „Über …" card that fill from the contact's shared profile. */
type AboutField = "nickname" | "phone" | "email" | "address" | "birthday";

/**
 * 6053: the contact's own value of a field, as the card shows it — from his
 * shared profile (`profile_share`). The birthday only as a whole date
 * („TT.MM.JJJJ", the card's form); a date without its year fills nothing.
 */
function sharedAboutValue(shared: StoredSharedProfile | null, field: AboutField): string {
  if (!shared) return "";
  if (field === "birthday") {
    const b = shared.birthday;
    if (!b?.year || !b.month || !b.day) return "";
    return `${String(b.day).padStart(2, "0")}.${String(b.month).padStart(2, "0")}.${String(b.year).padStart(4, "0")}`;
  }
  const v = shared[field];
  return typeof v === "string" ? v.trim() : "";
}

export function ContactDetailModal({ contact, onClose, onUpdateContact, onStartChat, onStartCall, onRemoveContact, onBlockContact, inFrame, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: ContactDetailModalProps) {
  const { t } = useTranslation();
  // 3375bi — the report window for this contact (0.1.104).
  const [reportOpen, setReportOpen] = useState(false);
  const [showListSelector, setShowListSelector] = useState(false);
  const [comingSoon, setComingSoon] = useState<string | null>(null);
  // 5812bq: „Löschen" asks in the page's bar (PageDeleteQuestion, 0.1.124).
  const [asking, setAsking] = useState(false);
  const [idCopied, setIdCopied] = useState(false);
  // 442/1187f: erzwingt ein Neu-Rendern (und damit Neu-Lesen des Kontakt-
  // Schnappschusses), sobald die AL-ID des Kontakts eingetroffen ist.
  const [, setContactTick] = useState(0);
  // 2958jc: Löscht der Kontakt sein Profil, während das Detail offen ist, darf
  // der beim Öffnen mitgegebene Name/Bild-Schnappschuss (`contact.name/avatar`)
  // nicht stehen bleiben — die Liste daneben zeigt dann schon die AL-ID.
  const [snapshotGone, setSnapshotGone] = useState(false);
  // 1021t: Pro-Gruppe Toggle Anruf-Knöpfe verstecken in Listen-Ansichten.
  const [groupHideCalls, setGroupHideCalls] = useState(false);
  // 63c: Vom-Kontakt-geteiltes Profil (Name/Bild/Status) — read-only Quelle für den oberen Bereich.
  const [sharedProfile, setSharedProfile] = useState<StoredSharedProfile | null>(null);
  // 6053: what is being typed in a field of the „Über …" card, while it has the
  // focus — so emptying a field to type anew does not snap back to the
  // contact's value under the finger. Gone on blur and with another contact.
  const [aboutDrafts, setAboutDrafts] = useState<Partial<Record<AboutField, string>>>({});
  const aboutContactId = contact?.id;
  useEffect(() => { setAboutDrafts({}); }, [aboutContactId]);
  // 1827: the contact's absence, as a line under his status.
  const { shown: contactAbsence } = useContactAbsence(contact && contact.type !== "group" ? contact.id : null);
  // 81: „Beim Kind einfügen" — vom Verwalter betreute Kinder (lokaler Cache, kein Extra-Signieren).
  const [managedChildren, setManagedChildren] = useState<CachedLinkedChild[]>([]);
  const trusted = useDeviceTrust();
  const [insertOpen, setInsertOpen] = useState(false);
  const [insertingChildId, setInsertingChildId] = useState<string | null>(null);
  const [insertDoneChild, setInsertDoneChild] = useState<string | null>(null);
  const [insertFailed, setInsertFailed] = useState(false);
  // 2958lx: minutes until the guardian limit lets the next approval through.
  const [insertWaitMinutes, setInsertWaitMinutes] = useState<number | null>(null);
  // 454i: Welche Anruf-Freigabe (für welches Kind) soll zurückgenommen werden?
  // null = kein Bestätigungs-Dialog offen. bumpGrants erzwingt ein Neu-Lesen der
  // Freigabe-Liste nach einem Widerruf (loadCallGrants läuft im Render).
  const [revokeTarget, setRevokeTarget] = useState<{ childId: string; name: string } | null>(null);
  const [, bumpGrants] = useState(0);
  // 6682: the child's report brings the person's answer while the page is open.
  useEffect(() => {
    const read = () => bumpGrants((n) => n + 1);
    window.addEventListener(CALL_GRANTS_UPDATED_EVENT, read);
    return () => window.removeEventListener(CALL_GRANTS_UPDATED_EVENT, read);
  }, []);
  const [insertDoneId, setInsertDoneId] = useState<string | null>(null);
  // 343b: „Teilen" — Kontaktkarte dieses Kontakts an einen anderen Kontakt empfehlen.
  const [shareOpen, setShareOpen] = useState(false);
  const [sharingToId, setSharingToId] = useState<string | null>(null);
  const [shareDoneTo, setShareDoneTo] = useState<string | null>(null);
  const [shareFailed, setShareFailed] = useState(false);
  const comingSoonTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 6084 (sheet Kontakt-Reiter-Fassung2-6084): the „Liste" of a contact is
  // the own Menschen tabs (Einstellungen › Menschen › Reiter), every tab but
  // „Aktivität", read from the store — the callers' `tabs={[]}` was the lost
  // wire that left the button dead. Which tabs he is in is read live: a
  // change on an own device shows here too.
  const [ownTabs] = useState<MenschenTab[]>(() => loadOwnTabs());
  const [sortedInto, setSortedInto] = useState<string[]>([]);
  const sortedId = contact?.id;
  useEffect(() => {
    if (!sortedId) return;
    const read = () => setSortedInto(loadContactCategories()[sortedId] ?? []);
    read();
    window.addEventListener(CONTACT_CATEGORIES_EVENT, read);
    return () => window.removeEventListener(CONTACT_CATEGORIES_EVENT, read);
  }, [sortedId]);
  // Only tabs that exist on this device: a tab id from another device shows nowhere (6084).
  const memberTabs = ownTabs.filter((tab) => sortedInto.includes(tab.id));

  const showComingSoon = (feature: string) => {
    if (comingSoonTimer.current) clearTimeout(comingSoonTimer.current);
    setComingSoon(feature);
    comingSoonTimer.current = setTimeout(() => setComingSoon(null), 2500);
  };

  useEffect(() => {
    setInsertOpen(false);
    setInsertingChildId(null);
    setInsertDoneChild(null);
    setInsertFailed(false);
    setRevokeTarget(null);
    setShareOpen(false);
    setSharingToId(null);
    setShareDoneTo(null);
    setShareFailed(false);
    setAsking(false);
    if (!contact) {
      setShowListSelector(false);
      setComingSoon(null);
      setIdCopied(false);
      setSharedProfile(null);
      setManagedChildren([]);
      return;
    }
    if (contact.type === "group") {
      setGroupHideCalls(getGroupSettings(contact.id).hideCallButtons);
      setSharedProfile(null);
      setManagedChildren([]);
    } else {
      // 63c: aktuell vom Kontakt geteilte Profildaten laden (read-only).
      setSharedProfile(getSharedContactProfile(contact.id));
      // 81: betreute Kinder aus dem lokalen auth_ok-Cache (kein Extra-Signieren).
      const refreshChildren = () => setManagedChildren(loadLinkedChildren());
      refreshChildren();
      window.addEventListener("aregoland-linked-children-updated", refreshChildren);
      return () => window.removeEventListener("aregoland-linked-children-updated", refreshChildren);
    }
  }, [contact]);

  // 1843r: Ist die Nachfolge des Konto-Schlüssels, an den dieser Kontakt gebunden
  // ist, mehrdeutig (ein entferntes Gerät hat selbst gewechselt), zählt keines
  // seiner weiteren Geräte mehr — erreichbar bleibt nur das gekoppelte. Das darf
  // nicht still sein (**S6**): der Grund steht hier, bleibt bis er aufgelöst ist,
  // und nennt, wer ihn auflöst (**P14**) — neu koppeln bindet an den Schlüssel,
  // den das Gegenüber jetzt vorzeigt (`internalSaveContact`, Card 4.118).
  const [keyAmbiguous, setKeyAmbiguous] = useState(false);
  useEffect(() => {
    setKeyAmbiguous(false);
    if (!contact || contact.type === 'group') return;
    const contactId = contact.id;
    let alive = true;
    const check = () => {
      const bound = loadContacts().find((c) => c.deviceId === contactId);
      const pin = bound?.accountKeyCert ? bound.accountKeyJwk : undefined;
      if (!pin) { setKeyAmbiguous(false); return; }
      void isAccountKeyPinAmbiguous(pin).then((v) => { if (alive) setKeyAmbiguous(v); }).catch(() => {});
    };
    check();
    window.addEventListener(ACCOUNT_KEY_LINEAGE_CHANGED_EVENT, check);
    window.addEventListener('aregoland-contacts-changed', check);
    return () => {
      alive = false;
      window.removeEventListener(ACCOUNT_KEY_LINEAGE_CHANGED_EVENT, check);
      window.removeEventListener('aregoland-contacts-changed', check);
    };
  }, [contact]);

  // 1187f: Hier stand der Server-Nachschlag „welche AL-ID hat diese Geräte-ID?"
  // (`GET /whoami/<Kontakt>`, aus 442). Genau den darf es nicht geben: jeder
  // Aufruf sagt dem Server „dieses Gerät interessiert sich für jenes" — die
  // Beziehung, die er nicht haben darf (S2, ausdrücklich in Card 1101a; dieselbe
  // Grenze führte im Haus zum P2P-Weg in 6.88). Die AL-ID eines Kontakts kommt
  // jetzt von ihm selbst: sie reist im geteilten Profil mit und füllt sich bei
  // jedem (Wieder-)Verbinden nach.
  //
  // 1245: Seither gibt der Endpunkt die AL-ID auch nur noch gegen Eigentümer-
  // Nachweis heraus — hier zurückzubauen ginge also gar nicht mehr, aber der
  // Grund oben bleibt der eigentliche: die Frage selbst ist das Leck, nicht erst
  // die Antwort.
  //
  // Trifft sie ein, während das Detail offen ist, zieht diese Zeile nach — das
  // geteilte Profil wurde bisher nur beim Öffnen einmal gelesen.
  useEffect(() => {
    setSnapshotGone(false);
    if (!contact || contact.type === 'group') return;
    const contactId = contact.id;
    const refresh = (e: Event) => {
      if ((e as CustomEvent<{ deviceId?: string }>).detail?.deviceId !== contactId) return;
      const shared = getSharedContactProfile(contactId);
      setSharedProfile(shared);
      // Kein geteiltes Profil und kein gespeicherter Name mehr: Profil gelöscht
      // (bzw. persönliche Daten zurückgezogen) — die Namens-Kaskade gilt neu.
      const stored = loadContacts().find((c) => c.deviceId === contactId);
      setSnapshotGone(!shared?.displayName && !stored?.displayName);
      setContactTick((n) => n + 1);
    };
    window.addEventListener('aregoland-shared-profile-updated', refresh);
    return () => window.removeEventListener('aregoland-shared-profile-updated', refresh);
  }, [contact]);

  const handleCopyId = () => {
    if (!contact) return;
    // 377: die kopierte Kennung ist die AL-ID des Kontakts, nie seine Geräte-ID.
    const al = loadContacts().find((c) => c.deviceId === contact.id)?.alId;
    if (!al || !navigator.clipboard) return;
    // 2943: „kopiert" erst, wenn die Zwischenablage es angenommen hat.
    void navigator.clipboard.writeText(al).then(() => {
      setIdCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setIdCopied(false), 2000);
    }).catch(() => {});
  };

  if (!contact) return null;

  const isGroup = contact.type === "group";

  // 377/442: lokaler Kontakt-Schnappschuss + öffentliche AL-ID. Früh berechnet,
  // weil schon der Anzeige-Name auf die AL-ID zurückfällt; trifft die AL-ID
  // später ein (1187f), erzwingt setContactTick ein Neu-Lesen.
  const storedForInsert = !isGroup ? loadContacts().find((c) => c.deviceId === contact.id) : undefined;
  // 377: sichtbare Personen-Kennung ist die AL-ID (aus dem Kontakt-/QR-Austausch,
  // Aufgabe 359). contact.id ist die interne Geräte-ID und wird nie als „seine ID"
  // gezeigt. Liegt keine AL-ID vor (Bestandskontakt vor 359), Block ganz weglassen.
  const contactAlId = storedForInsert?.alId;

  // 63c: Anzeige-Werte für den „Was [Name] teilt"-Bereich. Vorrang hat das aktuell
  // vom Kontakt geteilte Profil; Fallback ist der lokale Kontakt-Schnappschuss.
  // 442 (Forgejo #24): die interne Geräte-ID wird NIE als Name gezeigt — ist der
  // einzige vorhandene „Name" nur der Krypto-Fingerabdruck (Bestandskontakt ohne
  // echten Namen), tritt die AL-ID bzw. ein neutraler Platzhalter an seine Stelle.
  // 4133: Is it my own child and it shares no name (its device never opened
  // the profile I set, so it has none to share), the name I gave it stands
  // before the AL-ID — within the family that one is right (3329as). A parent saw
  // „AL-1002C" for the child while its profile in „Kinder" read its full name.
  // 4477t: the rule is the core's (`names` `detailName`), the native detail asks it too.
  const sharedName = isGroup
    ? contact.name
    : resolveContactDetailName(contact.id, snapshotGone ? contact.nickname?.trim() : contact.name);
  // 732: `sharedName` ist der ANGEZEIGTE Name. Er speist sich aus `contact.name`,
  // und der trägt seit Forgejo #70 meinen eigenen lokalen Spitznamen (der Chat-Kopf
  // reicht ihn so herein) — für die Anzeige genau richtig. Zwei Werte gehen aber
  // RAUS: der weiterempfohlene Kontakt (`sendContactShare`) und die Freigabe ans
  // eigene Kind (`approveContactForChild`). Dort darf mein Spitzname nicht hinein
  // (`contact-notes.ts`: rein lokal) — der Empfänger soll erfahren, wie der Kontakt
  // wirklich heißt, nicht wie ich ihn bei mir nenne.
  const shareableName = isGroup ? wireName(contact.name) : resolveShareableSenderName(contact.id);
  const sharedAvatar = (!isGroup && sharedProfile?.avatarBase64) || (snapshotGone ? undefined : contact.avatar);
  const sharedStatus = !isGroup ? sharedProfile?.status?.trim() : undefined;

  const handleToggleList = (tabId: string) => {
    // Saved at once, and on to the own devices (pot contact_category).
    if (!toggleContactTab(contact.id, tabId)) console.warn("[contact] tab sorting not saved (store full)");
  };

  // 6084: the panel of own tabs (tap toggles the tick; several at once).
  const tabPanel = (
    <div>
       {/* Werkzeug-Knopf mit Zustand (0.1.7): zu ist die leise Stufe, auf
           die weiche Akzent-Tönung — die volle Fläche gehört der einen
           Haupt-Aktion, nicht einem Auf/Zu-Schalter. */}
       <Button
         variant={showListSelector ? "soft" : "secondary"}
         size="lg"
         block
         aria-expanded={showListSelector}
         onClick={() => setShowListSelector(!showListSelector)}
       >
         <ListPlus size={20} aria-hidden="true" />
         {t('contactDetail.addToTab')}
       </Button>

       {showListSelector && (
         <div className="mt-3 bg-surface border border-line rounded-xl overflow-hidden animate-slideUpAndFade">
           {ownTabs.length === 0 ? (
             <p className="p-3 text-sm text-fg-muted">{t('contactDetail.noOwnTab')}</p>
           ) : (
           <div className="p-2 grid grid-cols-2 gap-2">
             {ownTabs.map(tab => {
               const isSelected = sortedInto.includes(tab.id);
               return (
                 <button
                   key={tab.id}
                   type="button"
                   aria-pressed={isSelected}
                   onClick={() => handleToggleList(tab.id)}
                   className={`flex items-center justify-between p-3 rounded-lg text-sm transition-all border ${
                     isSelected
                     ? "bg-accent-soft text-accent border-accent/50 shadow-sm shadow-accent/30"
                     : "bg-surface hover:bg-surface-2 border-transparent text-fg-muted"
                   }`}
                 >
                   <span className="font-medium">{tab.label}</span>
                   {isSelected && <Check size={16} aria-hidden="true" />}
                 </button>
               );
             })}
           </div>
           )}
         </div>
       )}
    </div>
  );

  // 81: „Beim Kind einfügen" — nur für echte P2P-Einzelkontakte (mit Public-Key)
  // und nur wenn der Nutzer mindestens ein Kind verwaltet. storedForInsert ist
  // oben (für den Anzeige-Namen) bereits berechnet.
  // 437i: Direktes Einfügen nur bei Kindern unter FSK 12 (gelockt) — dort
  // bestimmt der Verwalter. Ab FSK 12 entscheidet das Kind selbst; der Verwalter
  // teilt den Kontakt dann ganz normal („Teilen", weiter unten) und das Kind
  // nimmt ihn wie ein Erwachsener an. Fehlt die FSK-Stufe im Cache (Alt-Stand),
  // gilt das Kind als unter 12 (Default 0), bis der nächste auth_ok sie nachträgt.
  // 2822u: Ist der offene Kontakt selbst eines meiner Kinder, steht er nicht zur
  // Wahl — ein Kind bei sich selbst einfügen ergibt nichts.
  const otherChildren = managedChildren.filter((c) => c.childId !== contact.id);
  const insertableChildren = otherChildren.filter((c) => (c.fsk_stufe ?? 0) < 12);
  const hasOlderChildren = otherChildren.length > insertableChildren.length;
  const canInsertAtChild = !isGroup && insertableChildren.length > 0 && !!storedForInsert?.publicKeyJwk;

  // 81: Kontakt direkt beim gewählten Kind als freigegeben einsetzen — derselbe
  // signierte Verwalter-Pfad wie beim Annehmen einer Inbox-Anfrage, ohne Umweg
  // über die Verwalter-Inbox. Schutzgrenze liegt serverseitig (Verwalter-Signatur).
  const handleInsertAtChild = async (child: CachedLinkedChild) => {
    const id = loadIdentity();
    const stored = loadContacts().find((c) => c.deviceId === contact.id);
    if (!id || !stored?.publicKeyJwk) { setInsertFailed(true); return; }
    setInsertFailed(false);
    setInsertingChildId(child.childId);
    try {
      await approveContactForChild({
        signingKey: getSigningKey(id),
        guardianId: id.deviceId,
        childId: child.childId,
        contactDeviceId: contact.id,
        contactDisplayName: shareableName,
        contactPublicKeyJwk: stored.publicKeyJwk,
        childPublicKeyJwk: getChildPublicKey(child.childId),
      });
      // 1101a: nie die Geräte-ID des Kindes — Name, sonst AL-ID, sonst Platzhalter.
      setInsertDoneId(child.childId);
      setInsertDoneChild(childLabel(child));
    } catch (err) {
      setInsertWaitMinutes(err instanceof ApprovalRateLimited ? err.minutes : null);
      setInsertFailed(true);
    } finally {
      setInsertingChildId(null);
    }
  };

  // 454i: Bereits erteilte Anruf-Freigaben dieses Kontakts (pro Kind) — Basis für
  // das sichtbare Zurücknehmen. loadCallGrants liegt nur auf dem Verwalter-Gerät
  // (sonst leer). Kind-Name aus dem lokalen auth_ok-Cache; fehlt das Kind dort
  // (entkoppelt), fällt der Name auf die Kind-ID zurück.
  const contactGrants = !isGroup ? loadCallGrants().filter((g) => g.contactId === contact.id) : [];
  const revocableChildren = contactGrants.map((g) => ({
    childId: g.childId,
    // 1101a: Kennt der Cache das Kind nicht (entkoppelt), stand hier die rohe
    // Kind-ID. Sie gehört in keine Oberfläche — Platzhalter statt Kennung.
    name: childLabel(managedChildren.find((c) => c.childId === g.childId)),
  }));

  // 454i: Eine einzelne Anruf-Freigabe dieses Kontakts fürs gewählte Kind
  // zurücknehmen. removeCallGrant entfernt die Freigabe auf dem Verwalter-Gerät,
  // sodass die 7-Tage-Erneuerung (FamilyTab) den Schein nicht mehr auffrischt.
  const handleRevokeAtChild = (childId: string) => {
    removeCallGrant(childId, contact.id);
    // 454cx (Hold-und-Pull, ersetzt den Server-Widerruf aus 454ar): Der Widerruf
    // wird auf dem Verwalter-Gerät gehalten und dem Kind sofort + danach in
    // wachsenden Abständen zugestellt, bis es quittiert — ein online Kind entfernt
    // den Kontakt gleich (Empfänger-Gate greift), der Anrufer löscht den Schein.
    // Der Schein läuft als Backstop nach ≤14 Tagen ohnehin aus.
    void notifyContactRevoked([{ childId, contactId: contact.id }]);
    bumpGrants((n) => n + 1);
    setRevokeTarget(null);
  };

  // 343b: Andere eigene P2P-Kontakte, an die die Karte dieses Kontakts empfohlen
  // werden kann — alle echten Einzelkontakte ausser diesem selbst.
  // 464: Eigene gelockte Kinder (FSK < 12) werden hier ausgenommen — eine
  // Empfehlung an ein gelocktes Kind wird auf dessen Gerät still verworfen
  // (Hardlock 4.9), der Verwalter sah aber trotzdem „erfolgreich". Für genau
  // diese Kinder gibt es direkt darunter „Beim Kind einfügen" (signierte
  // Freigabe, kommt wirklich an). So verschwindet kein Teilen mehr im Nichts.
  const lockedChildTargetIds = new Set(insertableChildren.map((c) => c.childId));
  const shareTargets = !isGroup
    ? loadContacts().filter((c) => c.deviceId !== contact.id && !lockedChildTargetIds.has(c.deviceId))
    : [];

  // 463 (Forgejo #27): Wie bei 442 wird die interne Geräte-ID NIE als Name eines
  // Empfehlungs-Ziels gezeigt. Ist der gespeicherte Name nur der Krypto-
  // Fingerabdruck (Bestandskontakt ohne echten Namen), tritt die AL-ID bzw. ein
  // neutraler Platzhalter an seine Stelle.
  const targetName = (c: { displayName?: string; alId?: string }): string => {
    if (c.displayName && !isDeviceId(c.displayName)) return c.displayName;
    if (c.alId && !isDeviceId(c.alId)) return c.alId;
    return t('menschen.unknownLabel');
  };
  // 2943 C6: a locked child (FSK 0/6) passes nobody's card on — its contacts
  // are the guardian's decision, a recommendation would route around it.
  const canShareContact = !isGroup && !!storedForInsert && shareTargets.length > 0 && !isChildLocked();

  // 343b: Empfehlung an einen anderen Kontakt schicken. Empfänger wird nie
  // automatisch verbunden — er sieht die Empfehlung und kann selbst eine Anfrage
  // starten (Weg A, Inbox-Strecke contact_share).
  const handleShareToContact = async (targetDeviceId: string) => {
    const id = loadIdentity();
    if (!id) { setShareFailed(true); return; }
    setShareFailed(false);
    setSharingToId(targetDeviceId);
    try {
      const ok = await sendContactShare(id, targetDeviceId, {
        deviceId: contact.id,
        // 463: der Name ist Geräte-ID-sicher (fällt auf AL-ID/Platzhalter zurück),
        // damit der Empfänger nie nur den Krypto-Fingerabdruck als Name sieht.
        // 732: und ohne meinen rein lokalen Spitznamen — der geht nie raus.
        displayName: shareableName,
      });
      if (ok) {
        const target = shareTargets.find((c) => c.deviceId === targetDeviceId);
        setShareDoneTo(target ? targetName(target) : t('menschen.unknownLabel'));
      } else {
        setShareFailed(true);
      }
    } catch {
      setShareFailed(true);
    } finally {
      setSharingToId(null);
    }
  };

  const overlays = (
    <>
            {reportOpen && (
              <ReportSheet
                open
                onClose={() => setReportOpen(false)}
                target={{ kind: "person", name: sharedName, deviceId: contact.id }}
                firstName={sharedName.split(' ')[0]}
                history={(() => {
                  const me = loadIdentity()?.deviceId;
                  return me ? loadHistory(deriveRoomId(me, contact.id)) : [];
                })()}
                senderOf={() => ({ name: sharedName, deviceId: contact.id })}
                roomId={(() => { const me = loadIdentity()?.deviceId; return me ? deriveRoomId(me, contact.id) : null; })()}
                canBlock={!isBlocked(contact.id)}
                onBlocked={() => { onBlockContact?.(contact.id); onClose(); }}
                // 5812bt: the report is a page over the contact's (0.1.124).
                onOpenHelp={onOpenHelp}
                onOpenProfile={onOpenProfile}
                onOpenQRCode={onOpenQRCode}
                onOpenSettings={onOpenSettings}
              />
            )}
      {/* 454i: Anruf-Freigabe-Widerruf bestätigen — zweistufig (0.1.8, 3276). */}
      <ConfirmDialog
        open={!!revokeTarget}
        onOpenChange={(o) => { if (!o) setRevokeTarget(null); }}
        layer="stacked"
        title={t('contactDetail.revokeAtChildConfirmTitle')}
        description={t('contactDetail.revokeAtChildConfirmBody', { contact: sharedName, child: revokeTarget?.name ?? '' })}
        confirmLabel={t('contactDetail.revokeAtChildAction')}
        cancelLabel={t('common.cancel')}
        variant="delete"
        finalDescription={t('contactDetail.revokeAtChildConfirmFinal', { contact: sharedName, child: revokeTarget?.name ?? '' })}
        onConfirm={() => { if (revokeTarget) handleRevokeAtChild(revokeTarget.childId); }}
      />
    </>
  );

  if (isGroup) return (
    <CenteredDialog
      open={!!contact}
      onClose={onClose}
      size="sm"
      radius="3xl"
      padding="none"
      className="overflow-hidden flex flex-col"
    >
      <DialogTitle className="sr-only">
        {isGroup ? t('contactDetail.groupDetails') : t('contactDetail.contactDetails')}
      </DialogTitle>
      <DialogDescription className="sr-only">
            {t('contactDetail.detailsFor', { name: sharedName })}
          </DialogDescription>
          
          {/* 479: Header + Avatar bilden einen festen, nicht scrollenden Kopf
              (shrink-0). Der Avatar überlappt den Verlaufs-Header nach oben; der
              scrollende Bereich beginnt erst darunter und wird an seiner Oberkante
              abgeschnitten — so läuft gescrollter Inhalt nicht mehr in den Header. */}
          <div className="shrink-0">
            {/* Header */}
            <div className={`relative h-32 ${isGroup ? 'bg-icon-indigo-solid text-white' : 'bg-icon-blue-solid text-white'}`}>
              {/* Kopf ist eine voll-deckende Palette-Kachel: die Aufschrift darauf
                  bleibt weiss (0.1.2). `text-fg` wäre im Hell-Theme dunkel und
                  säße dann auf einem satten Blau/Indigo. */}
              <button
                onClick={onClose}
                className="absolute top-4 end-4 min-h-[44px] min-w-[44px] flex items-center justify-center bg-white/20 hover:bg-white/30 rounded-full text-white backdrop-blur-md transition-colors z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                aria-label={t('common.close')}
              >
                <X size={20} aria-hidden="true" />
              </button>

              {isGroup && (
                <div className="absolute top-4 start-4 flex gap-2">
                   <Badge icon={Users}>{t('contactDetail.group')}</Badge>
                </div>
              )}
            </div>

            {/* Avatar — überlappt den Header nach oben (-mt-12), bleibt fest. */}
            {/* Without a picture the initials circle of the Menschen row and the chat
                header — an empty src would show the „could not be loaded" placeholder. */}
            <div className={`w-24 h-24 rounded-full border-4 border-line overflow-hidden shadow-xl mx-auto -mt-12 relative group ${sharedAvatar ? 'bg-surface' : 'bg-icon-blue-solid text-white flex items-center justify-center'}`}>
              {sharedAvatar ? (
                <ImageWithFallback src={sharedAvatar} alt={sharedName} className="w-full h-full object-cover" />
              ) : (
                <span className="text-2xl font-bold select-none" aria-hidden="true">{getInitials(sharedName)}</span>
              )}
              {isGroup && (
                <div className="absolute inset-0 flex items-center justify-center bg-fg/20 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer">
                  <span className="text-xs font-medium">{t('contactDetail.change')}</span>
                </div>
              )}
            </div>
          </div>

          <div className={`${SCREEN_EDGE} pb-8 pt-4 flex-1 overflow-y-auto no-scrollbar`}>

            {/* Name & Role */}
            <div className="flex flex-col items-center mb-6 w-full">
                <TextField
                  value={contact.name}
                  onChange={(v) => onUpdateContact({...contact, name: v})}
                  ariaLabel={t('contactDetail.groupName')}
                  placeholder={t('contactDetail.groupName')}
                  className="w-full mb-1"
                />
              {/* 6084i: a group carries no tab chips. */}
            </div>


            {/* 454cn: Sicherheits-Check (Sicherheitsnummer) entfernt — die
                Schlüssel-Echtheit ist durch die ID-Bindung (454r/454af/454ax:
                Arego-ID = Fingerabdruck des Schlüssels) ohnehin garantiert, ein
                manueller Abgleich bringt keinen sichtbaren Zusatz-Schutz mehr
                (Aras 454cm). Since 4.46 the code behind it (safety-number.ts,
                contact-verification.ts) is gone too, not only the UI. */}

            {/* Actions */}
            <div className="flex flex-col items-center mb-8 gap-3">
              <div className="flex justify-center gap-6">
                <button
                  onClick={() => { if (onStartChat) { onStartChat(contact); onClose(); } }}
                  className="flex flex-col items-center gap-2 group"
                  title={t('contactDetail.message')}
                >
                  {/* Glyph auf voll-deckender Fläche trägt deren Aufschrift-Farbe
                      (0.1.2): Palette-Kachel = weiss, Akzent = `accent-fg`. */}
                  <div className={`w-12 h-12 ${isGroup ? 'bg-icon-indigo-solid text-white shadow-icon-indigo/30' : 'bg-accent text-accent-fg shadow-accent/30'} rounded-full flex items-center justify-center shadow-lg group-hover:scale-110 transition-transform`}>
                    <MessageCircle size={24} aria-hidden="true" />
                  </div>
                  <span className="text-xs text-fg-muted font-medium">{t('contactDetail.message')}</span>
                </button>

                <button
                  onClick={() => { if (onStartCall) { onStartCall(contact, 'audio'); onClose(); } else showComingSoon(t('contactDetail.audio')); }}
                  className="flex flex-col items-center gap-2 group" title={t('contactDetail.audio')}
                >
                  <div className="w-12 h-12 bg-accent text-accent-fg rounded-full flex items-center justify-center shadow-lg shadow-accent/30 group-hover:scale-110 transition-transform">
                    <Phone size={24} aria-hidden="true" />
                  </div>
                  <span className="text-xs text-fg-muted font-medium">{t('contactDetail.audio')}</span>
                </button>

                <button
                  onClick={() => { if (onStartCall) { onStartCall(contact, 'video'); onClose(); } else showComingSoon(t('contactDetail.video')); }}
                  className="flex flex-col items-center gap-2 group" title={t('contactDetail.video')}
                >
                  <div className="w-12 h-12 bg-icon-violet-solid text-white rounded-full flex items-center justify-center shadow-lg shadow-icon-violet/30 group-hover:scale-110 transition-transform">
                    <Video size={24} aria-hidden="true" />
                  </div>
                  <span className="text-xs text-fg-muted font-medium">{t('contactDetail.video')}</span>
                </button>

              </div>

              {comingSoon && (
                <div className="text-xs text-fg-muted bg-surface border border-line rounded-full px-3 py-1.5 animate-in fade-in duration-200">
                  {t('common.comingSoon', { feature: comingSoon })}
                </div>
              )}
            </div>
            
            {/* Conditional Content */}
            <div className="space-y-4 pt-4 border-t border-line">
              {isGroup && (
                <h3 className="text-sm font-bold text-fg-muted uppercase tracking-wider mb-2">
                  {t('contactDetail.groupInfo')}
                </h3>
              )}

                <div className="space-y-3">
                   {/* Die Zeilen-Überschrift ist die sichtbare Beschriftung des
                       Feldes — darum trägt das Feld `ariaLabel` statt `label`
                       (0.1.37), sonst stünde der Name zweimal da. */}
                   <div className="bg-surface p-3 rounded-xl border border-line">
                     <div className="flex items-center gap-3 mb-2">
                       <Crown size={18} className="text-warning shrink-0" aria-hidden="true" />
                       <span className="text-sm font-medium text-fg-muted">{t('contactDetail.creator')}</span>
                     </div>
                     <TextField
                       value={contact.groupCreator || t('contactDetail.you')}
                       onChange={(v) => onUpdateContact({...contact, groupCreator: v})}
                       ariaLabel={t('contactDetail.creator')}
                       size="sm"
                     />
                   </div>

                   <div className="bg-surface p-3 rounded-xl border border-line">
                     <div className="flex items-center gap-3 mb-2">
                       <Shield size={18} className="text-accent shrink-0" aria-hidden="true" />
                       <span className="text-sm font-medium text-fg-muted">{t('contactDetail.admin')}</span>
                     </div>
                     <TextField
                       value={contact.groupAdmin || t('contactDetail.you')}
                       onChange={(v) => onUpdateContact({...contact, groupAdmin: v})}
                       ariaLabel={t('contactDetail.admin')}
                       size="sm"
                     />
                   </div>

                   {/* 2943 (H LOW): the "managers" field (comma-split free text)
                       is gone. Nothing ever stored `groupManagers` — both callers
                       of `onUpdateContact` keep group edits in React state only
                       (App.tsx / ChatScreen.tsx persist notes for non-groups), so
                       there is no legacy data to show, and the split(", ") turned
                       every edit into a broken list. */}

                   {/* 1021t: Pro-Gruppe Anruf-Knöpfe in Listen-Ansichten verbergen. */}
                   <div className="flex items-start gap-3 bg-surface p-3 rounded-xl border border-line">
                     <div className="flex-1 min-w-0">
                       <p className="text-sm font-semibold text-fg">{t('contactDetail.groupHideCalls')}</p>
                       <p className="text-[11px] text-fg-muted mt-0.5">{t('contactDetail.groupHideCallsDesc')}</p>
                     </div>
                     <Toggle
                       tone="blue"
                       checked={groupHideCalls}
                       onChange={(next) => {
                         setGroupSettings(contact.id, { hideCallButtons: next });
                         setGroupHideCalls(next);
                       }}
                       aria-label={t('contactDetail.groupHideCalls')}
                       title={t('contactDetail.groupHideCalls')}
                     />
                   </div>
                </div>
            </div>

            {/* 6084i: no „Reiter" in the group dialog — an own tab shows persons only (Aras Q1480). */}
          </div>
    </CenteredDialog>
  );

  // 5812bq (0.1.124 „The page pattern"): the contact is a page of its own —
  // the one app header (back, the contact's name, the account menu), the
  // content in cards with a heading over each, and Löschen · Blockieren ·
  // Melden fixed in the bar at the bottom. Löschen asks in that bar, no
  // window opens over the page. In Menschen's column frame (0.1.120) the page
  // stands as a column; elsewhere it lies over the screen.
  const canAct = isDeviceId(contact.id);
  const blocked = isBlocked(contact.id);
  const bar = !canAct ? null : asking ? (
    <ContactDeleteQuestion
      name={sharedName}
      from="contact"
      onCancel={() => setAsking(false)}
      onConfirm={() => { setAsking(false); onRemoveContact?.(contact.id); onClose(); }}
    />
  ) : (
    <PageBar>
      <PageBarRow>
        {onRemoveContact && (
          <Button variant="secondary" onClick={() => setAsking(true)} className="px-2 text-danger hover:bg-danger-soft">
            <Trash2 size={16} aria-hidden="true" /> {t('common.delete')}
          </Button>
        )}
        {!blocked && (
          <Button
            variant="secondary"
            onClick={() => { blockContact(contact.id); onBlockContact?.(contact.id); onClose(); }}
            className="px-2 text-warning hover:bg-warning-soft"
          >
            <Ban size={16} aria-hidden="true" /> {t('people.blockContact')}
          </Button>
        )}
        <Button variant="secondary" onClick={() => setReportOpen(true)} className="px-2 text-danger hover:bg-danger-soft">
          <Flag size={16} aria-hidden="true" /> {t('contactDetail.report')}
        </Button>
      </PageBarRow>
    </PageBar>
  );

  const passOn = canInsertAtChild || revocableChildren.length > 0 || canShareContact;
  // 6053: the „Über …" card. The name is the contact's first name as he
  // shares it, else the name the page shows.
  const aboutName = (!isGroup && sharedProfile?.firstName?.trim()) || sharedName;
  /**
   * One field of the card: my own entry wins (kept even when the contact later
   * changes his), an empty own entry shows the contact's value, a field he does
   * not share stays empty with its placeholder. Only under a field where my
   * entry differs from his value: „von dir geändert · Zurücksetzen".
   */
  const aboutRow = (
    field: AboutField,
    Icon: typeof User,
    render: (value: string, onChange: (v: string) => void, onFocus: () => void, onBlur: () => void) => React.ReactNode,
  ) => {
    const own = (contact[field] ?? "").trim();
    const theirs = sharedAboutValue(sharedProfile, field);
    const draft = aboutDrafts[field];
    const value = draft ?? (own || theirs);
    const changed = !!own && !!theirs && own !== theirs;
    const setOwn = (v: string) => onUpdateContact({ ...contact, [field]: v });
    const onChange = (v: string) => {
      setAboutDrafts((d) => ({ ...d, [field]: v }));
      setOwn(v);
    };
    const onFocus = () => setAboutDrafts((d) => ({ ...d, [field]: value }));
    const onBlur = () => setAboutDrafts((d) => { const n = { ...d }; delete n[field]; return n; });
    const reset = () => {
      setAboutDrafts((d) => { const n = { ...d }; delete n[field]; return n; });
      setOwn("");
    };
    return (
      <div>
        <div className="flex items-center gap-3">
          <Icon size={18} className="text-icon-pink shrink-0" aria-hidden="true" />
          <div className="flex-1 min-w-0">{render(value, onChange, onFocus, onBlur)}</div>
        </div>
          {changed && (
            <p className="flex items-center gap-1 flex-wrap text-[11px] ml-[30px] text-icon-pink">
              <Pencil size={12} className="shrink-0" aria-hidden="true" />
              <span>{t('contactDetail.changedByYou')} ·</span>
              <button
                type="button"
                onClick={reset}
                className="inline-flex items-center gap-1 min-h-[44px] text-xs font-semibold text-accent"
              >
                <RotateCcw size={12} className="shrink-0" aria-hidden="true" />
                {t('contactDetail.resetField')}
              </button>
            </p>
          )}
      </div>
    );
  };

  const section = (title: React.ReactNode, children: React.ReactNode, extra?: string) => (
    <section className="mb-6">
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{title}</h3>
      <div className={`bg-surface rounded-2xl border border-line ${extra ?? "p-4"}`}>{children}</div>
    </section>
  );

  // One frame for the contact page and the pages it opens (5812br/bs): the one
  // app header, the content scrolling under it, the bar below.
  const frame = (attr: Record<string, string>, title: string, onBack: () => void, content: React.ReactNode, foot?: React.ReactNode) => (
    <div
      className={inFrame ? "h-full min-h-0 flex flex-col bg-background text-fg font-sans" : "inset-visible z-40 flex flex-col bg-background text-fg font-sans safe-edges"}
      {...attr}
    >
      <AppHeader
        title={title}
        onBack={onBack}
        onOpenProfile={onOpenProfile ?? (() => {})}
        onOpenQRCode={onOpenQRCode ?? (() => {})}
        onOpenSettings={onOpenSettings ?? (() => {})}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto">{content}</div>
      </div>
      {foot}
    </div>
  );

  // A done state of „Kontakt teilen"/„Beim Kind einfügen": what happened and
  // „Fertig", which leaves the page back to the contact (as the window's did).
  const doneBlock = (title: string, hint: string, onDone: () => void, note?: React.ReactNode) => (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <div className="p-3 bg-accent-soft rounded-full text-accent"><Check size={24} aria-hidden="true" /></div>
        <div>
          <p className="text-lg font-semibold text-fg">{title}</p>
          <p className="text-sm text-fg-muted mt-1">{hint}</p>
        </div>
      </div>
      {note}
      <Button variant="primary" block onClick={onDone}>{t('common.done')}</Button>
    </div>
  );

  /** 6682: what the released person answered, over all devices of that child. */
  const answerAt = (childId: string | null) => {
    const child = managedChildren.find((c) => c.childId === childId);
    return child ? releaseAnswerOf(managedChildren.filter((c) => c === child || (!!child.groupId && c.groupId === child.groupId)).map((c) => c.childId), contact.id) : null;
  };
  const closeShare = () => { setShareOpen(false); setShareDoneTo(null); setShareFailed(false); };
  const closeInsert = () => { setInsertOpen(false); setInsertDoneChild(null); setInsertFailed(false); };

  // 343b/5812br: „Kontakt teilen" — a page of its own (0.1.124), the card „Wem
  // empfehlen?" with its sentence and one row per contact; no bar, back leaves.
  const sharePage = frame({ "data-contact-share-page": "" }, t('contactDetail.shareContact'), closeShare,
    section(t('contactDetail.shareContactTitle'), shareDoneTo
      ? doneBlock(t('contactDetail.shareContactSuccess', { contact: sharedName, target: shareDoneTo }), t('contactDetail.shareContactSuccessHint', { target: shareDoneTo }), closeShare)
      : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fg-muted">{t('contactDetail.shareContactBody', { name: sharedName })}</p>
          <div className="flex flex-col gap-2">
              {shareTargets.map((target) => {
                const busy = sharingToId === target.deviceId;
                const name = targetName(target);
                return (
                  <button
                    key={target.deviceId}
                    onClick={() => handleShareToContact(target.deviceId)}
                    disabled={!!sharingToId}
                    className="min-h-[44px] w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-surface hover:bg-surface-2 border border-line text-start text-fg transition-colors focus-visible:ring-2 focus-visible:ring-icon-cyan disabled:opacity-60"
                    aria-label={t('contactDetail.shareContactConfirm', { contact: sharedName, target: name })}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="w-7 h-7 rounded-full bg-icon-blue-solid text-white flex items-center justify-center text-xs font-bold shrink-0" aria-hidden="true">
                        {(name[0] ?? "?").toUpperCase()}
                      </span>
                      <span className="font-medium truncate">{name}</span>
                    </span>
                    {busy
                      ? <Loader2 size={18} className="motion-safe:animate-spin text-icon-cyan shrink-0" aria-hidden="true" />
                      : <Share2 size={18} className="text-fg-muted shrink-0" aria-hidden="true" />}
                  </button>
                );
              })}
          </div>
          {/* Ansage-Bereich steht vorher schon da (0.1.64). */}
            <InlineError>{shareFailed ? t('contactDetail.shareContactError') : null}</InlineError>
        </div>
      )));

  // 81/5812bs: „Beim Kind einfügen" — a page of its own (0.1.124), the card „Bei
  // welchem Kind einfügen?" with its sentence and one row per child; no bar.
  const insertPage = frame({ "data-contact-insert-page": "" }, t('contactDetail.insertAtChild'), closeInsert,
    section(t('contactDetail.insertAtChildTitle'), insertDoneChild
      ? doneBlock(t('contactDetail.insertAtChildSuccess', { contact: sharedName, child: insertDoneChild }), t('contactDetail.insertAtChildPendingHint', { contact: sharedName }), closeInsert,
        <LiveRegion tone="polite">{answerAt(insertDoneId) === 'off' && <ReleaseRefused name={sharedName} />}</LiveRegion>)
      : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fg-muted">{t('contactDetail.insertAtChildBody', { name: sharedName })}</p>
          <div className="flex flex-col gap-2">
              {insertableChildren.map((child) => {
                const already = loadCallGrants().some((g) => g.childId === child.childId && g.contactId === contact.id);
                const busy = insertingChildId === child.childId;
                const answer = already ? answerAt(child.childId) : null;
                return (
                  <div key={child.childId} className="flex flex-col gap-2">
                  <button
                    onClick={() => handleInsertAtChild(child)}
                    disabled={!!insertingChildId || !trusted}
                    className="min-h-[44px] w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-surface hover:bg-surface-2 border border-line text-start text-fg transition-colors focus-visible:ring-2 focus-visible:ring-icon-teal disabled:opacity-60"
                    aria-label={t('contactDetail.insertAtChildConfirm', { contact: sharedName, child: childLabel(child) })}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Baby size={16} className="text-icon-teal shrink-0" aria-hidden="true" />
                      <span className="font-medium truncate">{childLabel(child)}</span>
                      {already && (
                        <Badge className="shrink-0">{t('contactDetail.insertAtChildAlready')}</Badge>
                      )}
                    </span>
                    {busy
                      ? <Loader2 size={18} className="motion-safe:animate-spin text-icon-teal shrink-0" aria-hidden="true" />
                      : <Check size={18} className="text-fg-muted shrink-0" aria-hidden="true" />}
                  </button>
                  <LiveRegion tone="polite">
                    {answer === 'waiting' || answer === 'silent' ? <ReleaseWaiting name={sharedName} silent={answer === 'silent'} /> : answer === 'off' ? <ReleaseRefused name={sharedName} /> : null}
                  </LiveRegion>
                  </div>
                );
              })}
          </div>
            {hasOlderChildren && (
              <p className="text-[11px] text-fg-muted px-1">{t('contactDetail.insertAtChildOlderHint')}</p>
            )}
            {/* 2822y: Einfügen ist eine Verwalter-Freigabe — nur von einem bestätigten
                Gerät (Server: device_not_verified). Der Grund steht da, kein Scheitern. */}
            {!trusted && (
              <p className="text-[11px] text-fg-muted px-1">{t('deviceTrust.actionLockedHintFamily')}</p>
            )}

            {/* Ansage-Bereich steht vorher schon da (0.1.64): die Absage kommt nach dem
                Eintragen — sonst bliebe sie beim Erscheinen stumm. */}
            <InlineError>{insertFailed ? (insertWaitMinutes !== null
              ? t('contactDetail.insertAtChildRateLimited', { count: insertWaitMinutes })
              : t('contactDetail.insertAtChildError')) : null}</InlineError>
        </div>
      )));

  const pageEl = shareOpen ? sharePage : insertOpen ? insertPage : frame({ "data-contact-page": "" }, sharedName, onClose, (
        <>
          {section(t('contactDetail.cardContact'), (
            <div className="flex flex-col items-center text-center gap-3">
              {/* Without a picture the initials circle of the Menschen row and the chat
                  header — an empty src would show the „could not be loaded" placeholder. */}
              <div className={`w-24 h-24 rounded-full border-4 border-line overflow-hidden ${sharedAvatar ? 'bg-surface' : 'bg-icon-blue-solid text-white flex items-center justify-center'}`}>
                {sharedAvatar ? (
                  <ImageWithFallback src={sharedAvatar} alt={sharedName} className="w-full h-full object-cover" />
                ) : (
                  <span className="text-2xl font-bold select-none" aria-hidden="true">{getInitials(sharedName)}</span>
                )}
              </div>
              {/* 63c: „Was [Name] teilt" — read-only aus dem vom-Kontakt-geteilten Speicher. */}
              <div aria-label={t('contactDetail.sharedSectionLabel')} role="group" className="w-full flex flex-col items-center">
                  <Badge icon={User} className="mb-2">{t('contactDetail.fromContact')}</Badge>
                  <h2 className="text-2xl font-bold text-fg break-words w-full">{sharedName}</h2>
                  {sharedStatus ? (
                    <p className="text-sm text-fg-muted mt-1 break-words w-full">{sharedStatus}</p>
                  ) : (
                    <p className="text-sm text-fg-muted italic mt-1">{t('contactDetail.noStatusShared')}</p>
                  )}
                  {/* 1827: his absence — a line under the status, before and during. */}
                  {contactAbsence && (
                    <div className="flex items-start gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm text-fg text-start mt-2">
                      <CalendarOff size={16} className="shrink-0 mt-0.5 text-fg-muted" aria-hidden="true" />
                      <div className="flex-1 min-w-0">
                        {t('absence.profileLine', {
                          a: formatAbsenceDay(contactAbsence.absence.from, i18n.language),
                          b: formatAbsenceDay(contactAbsence.absence.until, i18n.language),
                        })}
                        {contactAbsence.absence.text && <> <i className="text-fg-muted">„{contactAbsence.absence.text}“</i></>}
                      </div>
                    </div>
                  )}
                  {/* Support #74: geteilter Geburtstag / Alter (Spielerei). */}
                  {sharedProfile?.birthday && <BirthdayAge birthday={sharedProfile.birthday} />}
              </div>
              <div className="flex items-center gap-2 text-fg-muted text-sm flex-wrap justify-center mt-2">
                {/* 6084: the own tabs he is sorted into, by the tab's label. */}
                {memberTabs.map(tab => <Badge key={tab.id} tone="accent">{tab.label}</Badge>)}
              </div>
              {/* 377: Aregoland-ID — die AL-ID des Kontakts, nicht seine Geräte-ID. */}
              {contactAlId && (
              <div className="w-full bg-accent-soft border border-accent/30 rounded-xl p-3 mb-6 flex flex-col items-center text-center">
                <span className="text-accent text-[10px] font-bold uppercase tracking-wider mb-1">
                  {t('contactDetail.aregolandId')}
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-mono font-semibold tracking-wider text-fg break-all">{contactAlId}</span>
                  <Button
                    variant="ghost"
                    onClick={handleCopyId}
                    className="w-11 h-11 rounded-lg px-0 text-accent hover:bg-accent-soft"
                    title={t('profile.copyId')}
                    aria-label={t('profile.copyId')}
                  >
                    {idCopied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                  </Button>
                </div>
              </div>
              )}
              {/* 1843r: nur das gekoppelte Gerät ist erreichbar (0.1.13). */}
            <LiveRegion tone="polite" className="w-full mb-6">
              {!isGroup && keyAmbiguous && (
                <StatusCard
                  tone="warning"
                  icon={<Unlink size={18} />}
                  title={t('contactDetail.keyAmbiguousTitle', { name: sharedName })}
                  description={t('contactDetail.keyAmbiguousDesc', { name: sharedName })}
                />
              )}
            </LiveRegion>
            <div className="flex flex-col items-center mb-8 gap-3">
              <div className="flex justify-center gap-6">
                <button
                  onClick={() => { if (onStartChat) { onStartChat(contact); onClose(); } }}
                  className="flex flex-col items-center gap-2 group"
                  title={t('contactDetail.message')}
                >
                  {/* Glyph auf voll-deckender Fläche trägt deren Aufschrift-Farbe
                      (0.1.2): Palette-Kachel = weiss, Akzent = `accent-fg`. */}
                  <div className={`w-12 h-12 ${isGroup ? 'bg-icon-indigo-solid text-white shadow-icon-indigo/30' : 'bg-accent text-accent-fg shadow-accent/30'} rounded-full flex items-center justify-center shadow-lg group-hover:scale-110 transition-transform`}>
                    <MessageCircle size={24} aria-hidden="true" />
                  </div>
                  <span className="text-xs text-fg-muted font-medium">{t('contactDetail.message')}</span>
                </button>

                <button
                  onClick={() => { if (onStartCall) { onStartCall(contact, 'audio'); onClose(); } else showComingSoon(t('contactDetail.audio')); }}
                  className="flex flex-col items-center gap-2 group" title={t('contactDetail.audio')}
                >
                  <div className="w-12 h-12 bg-accent text-accent-fg rounded-full flex items-center justify-center shadow-lg shadow-accent/30 group-hover:scale-110 transition-transform">
                    <Phone size={24} aria-hidden="true" />
                  </div>
                  <span className="text-xs text-fg-muted font-medium">{t('contactDetail.audio')}</span>
                </button>

                <button
                  onClick={() => { if (onStartCall) { onStartCall(contact, 'video'); onClose(); } else showComingSoon(t('contactDetail.video')); }}
                  className="flex flex-col items-center gap-2 group" title={t('contactDetail.video')}
                >
                  <div className="w-12 h-12 bg-icon-violet-solid text-white rounded-full flex items-center justify-center shadow-lg shadow-icon-violet/30 group-hover:scale-110 transition-transform">
                    <Video size={24} aria-hidden="true" />
                  </div>
                  <span className="text-xs text-fg-muted font-medium">{t('contactDetail.video')}</span>
                </button>

              </div>

              {comingSoon && (
                <div className="text-xs text-fg-muted bg-surface border border-line rounded-full px-3 py-1.5 animate-in fade-in duration-200">
                  {t('common.comingSoon', { feature: comingSoon })}
                </div>
              )}
            </div>
            </div>
          ))}

          {/* 6053 (Aras Q1472): „Über <Vorname>" — Spitzname, Telefon, E-Mail,
              Adresse und Geburtstag füllen sich von selbst aus dem, was der
              Kontakt in seinem Profil teilt (`sharedAboutValue`). Was ich
              eintippe, ist meine eigene Angabe (rein lokal, `contact-notes.ts`)
              und bleibt, auch wenn er seinen Wert später ändert; „Zurücksetzen"
              lässt sie fallen. Die Eigene Notiz bleibt rein lokal. */}
          <section className="mb-6" aria-label={t('contactDetail.aboutTitle', { name: aboutName })}>
            <div className="flex items-center justify-between gap-2 px-2 mb-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider">{t('contactDetail.aboutTitle', { name: aboutName })}</h3>
            </div>
            <div className="bg-surface rounded-2xl border border-line p-4 space-y-3">
                  <p className="text-xs text-fg-muted px-1">{t('contactDetail.aboutIntro', { name: aboutName })}</p>
                  {/* Die Zeilen-Symbole sind Schmuck; die Beschriftung trägt das
                      Feld selbst (0.1.37). */}
                  {aboutRow("nickname", User, (value, onChange, onFocus, onBlur) => (
                    <TextField
                      value={value}
                      onChange={onChange}
                      onFocus={onFocus}
                      onBlur={onBlur}
                      label={t('contactDetail.nickname')}
                      placeholder={t('contactDetail.addNickname')}
                      size="sm"
                      className="w-full"
                    />
                  ))}

                  {aboutRow("phone", Phone, (value, onChange, onFocus, onBlur) => (
                    <TextField
                      value={value}
                      onChange={onChange}
                      onFocus={onFocus}
                      onBlur={onBlur}
                      label={t('contactDetail.phone')}
                      placeholder={t('contactDetail.addPhone')}
                      inputMode="tel"
                      size="sm"
                      className="w-full"
                    />
                  ))}

                  {aboutRow("email", Mail, (value, onChange, onFocus, onBlur) => (
                    <TextField
                      value={value}
                      onChange={onChange}
                      onFocus={onFocus}
                      onBlur={onBlur}
                      label={t('contactDetail.email')}
                      placeholder={t('contactDetail.addEmail')}
                      inputMode="email"
                      size="sm"
                      className="w-full"
                    />
                  ))}

                  {aboutRow("address", MapPin, (value, onChange, onFocus, onBlur) => (
                    <TextField
                      value={value}
                      onChange={onChange}
                      onFocus={onFocus}
                      onBlur={onBlur}
                      label={t('contactDetail.address')}
                      placeholder={t('contactDetail.addAddress')}
                      size="sm"
                      className="w-full"
                    />
                  ))}

                  {/* Gespeichert bleibt „TT.MM.JJJJ"; das Feld spricht ISO
                      (0.1.37), darum hier hin und zurück gedreht. */}
                  {aboutRow("birthday", Calendar, (value, onChange) => (
                    <TextField
                      form="date"
                      value={value ? value.split('.').reverse().join('-') : ""}
                      onChange={(v) => {
                        if (!v) { onChange(""); return; }
                        const [y, m, d] = v.split('-');
                        onChange(`${d}.${m}.${y}`);
                      }}
                      label={t('contactDetail.birthday')}
                      size="sm"
                      className="w-full"
                    />
                  ))}

                  <div className="flex items-center gap-3">
                    <Pencil size={18} className="text-icon-pink shrink-0" aria-hidden="true" />
                    <TextField
                      form="multiline"
                      rows={3}
                      value={contact.note || ""}
                      onChange={(v) => onUpdateContact({...contact, note: v})}
                      label={t('contactDetail.note')}
                      placeholder={t('contactDetail.addNote')}
                      size="sm"
                      className="flex-1 min-w-0"
                    />
                  </div>

                  <p className="flex items-center gap-1.5 text-[11px] text-icon-pink px-1">
                    <Lock size={12} className="shrink-0" aria-hidden="true" />
                    {t('contactDetail.noteHint')}
                  </p>
            </div>
          </section>

          {section(t('contactDetail.cardTabs'), tabPanel)}

          {passOn && section(t('contactDetail.cardPassOn'), (
            <div className="space-y-5">
              {canInsertAtChild && (
                <div>
                <Button
                  onClick={() => { setInsertFailed(false); setInsertDoneChild(null); setInsertOpen(true); }}
                  block
                  className="text-icon-teal bg-icon-teal-soft hover:bg-icon-teal-soft border border-icon-teal/30 focus-visible:ring-icon-teal"
                  aria-label={t('contactDetail.insertAtChild')}
                >
                  <Baby size={18} aria-hidden="true" />
                  <span>{t('contactDetail.insertAtChild')}</span>
                </Button>
                <p className="text-[11px] text-fg-muted mt-1.5 px-1">{t('contactDetail.insertAtChildHint')}</p>
                </div>
              )}
            {revocableChildren.length > 0 && (
              <div>
                <p className="text-xs font-medium text-fg-muted px-1 mb-1.5">
                  {t('contactDetail.revokeAtChildSection')}
                </p>
                <div className="rounded-xl bg-surface-2 border border-line divide-y divide-line overflow-hidden">
                  {revocableChildren.map((rc) => (
                    <ActionRow
                      key={rc.childId}
                      icon={<Baby size={16} aria-hidden="true" />}
                      iconTone="accent"
                      title={rc.name}
                      subtitle={t('contactDetail.revokeAtChildAllowed', { contact: sharedName })}
                      actionLabel={t('contactDetail.revokeAtChildActionShort')}
                      actionAriaLabel={t('contactDetail.revokeAtChildActionFor', { child: rc.name })}
                      actionVariant="danger"
                      onAction={() => setRevokeTarget({ childId: rc.childId, name: rc.name })}
                    />
                  ))}
                </div>
                <p className="text-[11px] text-fg-muted mt-1.5 px-1">{t('contactDetail.revokeAtChildHint')}</p>
              </div>
            )}
              {canShareContact && (
                <div>
                <Button
                  onClick={() => { setShareFailed(false); setShareDoneTo(null); setShareOpen(true); }}
                  block
                  className="text-icon-cyan bg-icon-cyan-soft hover:bg-icon-cyan-soft border border-icon-cyan/30 focus-visible:ring-icon-cyan"
                  aria-label={t('contactDetail.shareContact')}
                >
                  <Share2 size={18} aria-hidden="true" />
                  <span>{t('contactDetail.shareContact')}</span>
                </Button>
                <p className="text-[11px] text-fg-muted mt-1.5 px-1">{t('contactDetail.shareContactHint')}</p>
                </div>
              )}
            </div>
          ))}
        </>
  ), <>{bar}{overlays}</>);
  return inFrame ? pageEl : createPortal(pageEl, document.body);
}
