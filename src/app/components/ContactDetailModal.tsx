import {
  CenteredDialog,
  CenteredAlertDialog,
  DialogTitle,
  DialogDescription,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  X, MessageCircle, Phone, PhoneOff, Video, Calendar, Mail, MapPin,
  Users, User, Shield, Crown, Briefcase, ListPlus, Check, Trash2, Ban, Copy, Pencil, Lock, Baby, Loader2, Share2
} from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { useTranslation } from 'react-i18next';
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import Button from "@/app/components/Button";
import Toggle from "@/app/components/Toggle";
import { Contact, Tab } from "@/app/types";
import { blockContact, isBlocked, loadContacts, updateContactAlId } from "@/app/auth/contacts";
import { getGroupSettings, setGroupSettings } from "@/app/lib/menschen-groups";
import { getSharedContactProfile, type StoredSharedProfile } from "@/app/lib/shared-contact-profiles";
import BirthdayAge from "@/app/components/BirthdayAge";
import { loadLinkedChildren, getChildPublicKey, type CachedLinkedChild } from "@/app/lib/guardian-children";
import { approveContactForChild, loadCallGrants, removeCallGrant, notifyContactRevoked } from "@/app/lib/contact-grants";
import ActionRow from "@/app/components/ActionRow";
import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { isDeviceId } from "@/app/auth/crypto";
import { sendContactShare } from "@/app/lib/contact-pairing";

interface ContactDetailModalProps {
  contact: Contact | null;
  onClose: () => void;
  onUpdateContact: (updatedContact: Contact) => void;
  tabs: Tab[];
  onStartChat?: (contact: Contact) => void;
  onStartCall?: (contact: Contact, type: 'audio' | 'video') => void;
  onRemoveContact?: (contactId: string) => void;
  onBlockContact?: (contactId: string) => void;
}

export function ContactDetailModal({ contact, onClose, onUpdateContact, tabs, onStartChat, onStartCall, onRemoveContact, onBlockContact }: ContactDetailModalProps) {
  const { t } = useTranslation();
  const [showListSelector, setShowListSelector] = useState(false);
  const [comingSoon, setComingSoon] = useState<string | null>(null);
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);
  const [idCopied, setIdCopied] = useState(false);
  // 442 (Forgejo #24): erzwingt ein Neu-Rendern (und damit Neu-Lesen des Kontakt-
  // Schnappschusses), sobald die AL-ID via /whoami nachgeladen wurde.
  const [, setContactTick] = useState(0);
  // 1021t: Pro-Gruppe Toggle Anruf-Knöpfe verstecken in Listen-Ansichten.
  const [groupHideCalls, setGroupHideCalls] = useState(false);
  // 63c: Vom-Kontakt-geteiltes Profil (Name/Bild/Status) — read-only Quelle für den oberen Bereich.
  const [sharedProfile, setSharedProfile] = useState<StoredSharedProfile | null>(null);
  // 81: „Beim Kind einfügen" — vom Verwalter betreute Kinder (lokaler Cache, kein Extra-Signieren).
  const [managedChildren, setManagedChildren] = useState<CachedLinkedChild[]>([]);
  const [insertOpen, setInsertOpen] = useState(false);
  const [insertingChildId, setInsertingChildId] = useState<string | null>(null);
  const [insertDoneChild, setInsertDoneChild] = useState<string | null>(null);
  const [insertFailed, setInsertFailed] = useState(false);
  // 454i: Welche Anruf-Freigabe (für welches Kind) soll zurückgenommen werden?
  // null = kein Bestätigungs-Dialog offen. bumpGrants erzwingt ein Neu-Lesen der
  // Freigabe-Liste nach einem Widerruf (loadCallGrants läuft im Render).
  const [revokeTarget, setRevokeTarget] = useState<{ childId: string; name: string } | null>(null);
  const [, bumpGrants] = useState(0);
  // 343b: „Teilen" — Kontaktkarte dieses Kontakts an einen anderen Kontakt empfehlen.
  const [shareOpen, setShareOpen] = useState(false);
  const [sharingToId, setSharingToId] = useState<string | null>(null);
  const [shareDoneTo, setShareDoneTo] = useState<string | null>(null);
  const [shareFailed, setShareFailed] = useState(false);
  const comingSoonTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Kategorien = alle Tabs außer "Alle"
  const categoryTabs = tabs.filter(t => t.id !== 'all');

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
    if (!contact) {
      setShowListSelector(false);
      setComingSoon(null);
      setShowRemoveConfirm(false);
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

  // 442 (Forgejo #24): AL-ID des Kontakts nachladen, falls noch nicht lokal.
  // Bestandskontakte (vor 359) tragen keine AL-ID — ohne sie zeigte das Profil
  // den Krypto-Fingerabdruck (Geräte-ID) als Namen. /whoami ist die Server-
  // Wahrheitsquelle (liefert `al_id` ohne Eigentümer-Nachweis). Nur Einzel-
  // kontakte ohne gespeicherte AL-ID.
  useEffect(() => {
    if (!contact || contact.type === 'group') return;
    const stored = loadContacts().find((c) => c.deviceId === contact.id);
    if (!stored || stored.alId) return;
    let cancelled = false;
    fetch(`/whoami/${encodeURIComponent(contact.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data?.al_id) return;
        if (updateContactAlId(contact.id, data.al_id)) setContactTick((n) => n + 1);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [contact]);

  const handleCopyId = () => {
    if (!contact) return;
    // 377: die kopierte Kennung ist die AL-ID des Kontakts, nie seine Geräte-ID.
    const al = loadContacts().find((c) => c.deviceId === contact.id)?.alId;
    if (!al) return;
    navigator.clipboard?.writeText(al);
    setIdCopied(true);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setIdCopied(false), 2000);
  };

  if (!contact) return null;

  const isGroup = contact.type === "group";

  // 377/442: lokaler Kontakt-Schnappschuss + öffentliche AL-ID. Früh berechnet,
  // weil schon der Anzeige-Name auf die AL-ID zurückfällt; nach dem /whoami-
  // Nachladen erzwingt setContactTick ein Neu-Lesen.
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
  const rawSharedName = (!isGroup && sharedProfile?.displayName) || contact.name;
  const sharedName = isGroup
    ? contact.name
    : rawSharedName && !isDeviceId(rawSharedName)
      ? rawSharedName
      : contactAlId || t('menschen.unknownLabel');
  const sharedAvatar = (!isGroup && sharedProfile?.avatarBase64) || contact.avatar;
  const sharedStatus = !isGroup ? sharedProfile?.status?.trim() : undefined;

  const handleToggleList = (tabId: string) => {
    const currentCategories = contact.categories || [];
    let newCategories;

    if (currentCategories.includes(tabId)) {
      newCategories = currentCategories.filter(id => id !== tabId);
    } else {
      newCategories = [...currentCategories, tabId];
    }
    
    // Ensure at least one category if needed, or allow none? 
    // Usually 'other' is default. But let's allow empty for now or handle it.
    // If empty, maybe default to 'other'?
    if (newCategories.length === 0) newCategories = ["other"];

    onUpdateContact({ ...contact, categories: newCategories });
  };

  // 81: „Beim Kind einfügen" — nur für echte P2P-Einzelkontakte (mit Public-Key)
  // und nur wenn der Nutzer mindestens ein Kind verwaltet. storedForInsert ist
  // oben (für den Anzeige-Namen) bereits berechnet.
  // 437i: Direktes Einfügen nur bei Kindern unter FSK 12 (gelockt) — dort
  // bestimmt der Verwalter. Ab FSK 12 entscheidet das Kind selbst; der Verwalter
  // teilt den Kontakt dann ganz normal („Teilen", weiter unten) und das Kind
  // nimmt ihn wie ein Erwachsener an. Fehlt die FSK-Stufe im Cache (Alt-Stand),
  // gilt das Kind als unter 12 (Default 0), bis der nächste auth_ok sie nachträgt.
  const insertableChildren = managedChildren.filter((c) => (c.fsk_stufe ?? 0) < 12);
  const hasOlderChildren = managedChildren.length > insertableChildren.length;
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
        contactDisplayName: stored.displayName || sharedName,
        contactPublicKeyJwk: stored.publicKeyJwk,
        childPublicKeyJwk: child.publicKeyJwk ?? getChildPublicKey(child.childId),
      });
      setInsertDoneChild(child.displayName || child.childId);
    } catch {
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
    name: managedChildren.find((c) => c.childId === g.childId)?.displayName || g.childId,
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
  const canShareContact = !isGroup && !!storedForInsert && shareTargets.length > 0;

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
        // 463: sharedName ist bereits Geräte-ID-sicher (fällt auf AL-ID/Platzhalter
        // zurück), damit der Empfänger nie nur den Krypto-Fingerabdruck als Name sieht.
        displayName: sharedName,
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

  return (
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
              <button
                onClick={onClose}
                className="absolute top-4 end-4 p-2 bg-fg/10 hover:bg-fg/20 rounded-full text-fg backdrop-blur-md transition-colors z-10"
                aria-label={t('common.close')}
              >
                <X size={20} aria-hidden="true" />
              </button>

              {isGroup && (
                <div className="absolute top-4 start-4 flex gap-2">
                   <div className="bg-fg/10 backdrop-blur-md px-3 py-1 rounded-full text-xs font-medium text-fg flex items-center gap-1">
                     <Users size={12} />
                     {t('contactDetail.group')}
                   </div>
                </div>
              )}
            </div>

            {/* Avatar — überlappt den Header nach oben (-mt-12), bleibt fest. */}
            <div className="w-24 h-24 rounded-full border-4 border-line overflow-hidden bg-surface shadow-xl mx-auto -mt-12 relative group">
              <ImageWithFallback src={sharedAvatar} alt={sharedName} className="w-full h-full object-cover" />
              {isGroup && (
                <div className="absolute inset-0 flex items-center justify-center bg-fg/20 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer">
                  <span className="text-xs font-medium">{t('contactDetail.change')}</span>
                </div>
              )}
            </div>
          </div>

          <div className="px-6 pb-8 pt-4 flex-1 overflow-y-auto no-scrollbar">

            {/* Name & Role */}
            <div className="flex flex-col items-center mb-6 w-full">
              {isGroup ? (
                <input
                  type="text"
                  value={contact.name}
                  onChange={(e) => onUpdateContact({...contact, name: e.target.value})}
                  className="text-2xl font-bold text-center bg-transparent border-b border-transparent hover:border-line focus:border-accent outline-none w-full transition-colors text-fg mb-1"
                  placeholder="Gruppenname"
                  aria-label={t('contactDetail.groupName')}
                />
              ) : (
                /* 63c: „Was [Name] teilt" — read-only aus dem vom-Kontakt-geteilten Speicher. */
                <section
                  aria-label={t('contactDetail.sharedSectionLabel')}
                  className="w-full rounded-2xl bg-surface border border-line px-4 py-3 mb-2 flex flex-col items-center text-center"
                >
                  <span className="inline-flex items-center gap-1.5 bg-surface-2 text-fg-muted px-2.5 py-1 rounded-full text-[11px] font-semibold mb-2">
                    <User size={12} aria-hidden="true" />
                    {t('contactDetail.fromContact')}
                  </span>
                  <h2 className="text-2xl font-bold text-fg break-words w-full">{sharedName}</h2>
                  {sharedStatus ? (
                    <p className="text-sm text-fg-muted mt-1 break-words w-full">{sharedStatus}</p>
                  ) : (
                    <p className="text-sm text-fg-muted italic mt-1">{t('contactDetail.noStatusShared')}</p>
                  )}
                  {/* Support #74: geteilter Geburtstag / Alter (Spielerei). */}
                  {sharedProfile?.birthday && <BirthdayAge birthday={sharedProfile.birthday} />}
                </section>
              )}
              <div className="flex items-center gap-2 text-fg-muted text-sm flex-wrap justify-center mt-2">
                {(contact.categories || []).map(catId => {
                  const label = categoryTabs.find(t => t.id === catId)?.label ?? catId;
                  return (
                    <span key={catId} className="bg-accent-soft text-accent px-2.5 py-0.5 rounded-full text-xs border border-accent/30 font-medium">
                      {label}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* 377: Aregoland-ID — die AL-ID des Kontakts, nicht seine Geräte-ID. Nur
                bei Einzel-Kontakten und nur wenn die AL-ID lokal vorliegt. */}
            {!isGroup && contactAlId && (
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

            {/* 454cn: Sicherheits-Check (Sicherheitsnummer) aus der Oberfläche
                entfernt — die Schlüssel-Echtheit ist durch die ID-Bindung
                (454r/454af/454ax: Arego-ID = Fingerabdruck des Schlüssels)
                ohnehin garantiert, ein manueller Abgleich bringt keinen sichtbaren
                Zusatz-Schutz mehr (Aras 454cm). */}

            {/* Actions */}
            <div className="flex flex-col items-center mb-8 gap-3">
              <div className="flex justify-center gap-6">
                <button
                  onClick={() => { if (onStartChat) { onStartChat(contact); onClose(); } }}
                  className="flex flex-col items-center gap-2 group"
                  title="Nachricht"
                >
                  <div className={`w-12 h-12 ${isGroup ? 'bg-icon-indigo-solid shadow-icon-indigo/30' : 'bg-accent shadow-accent/30'} rounded-full flex items-center justify-center shadow-lg group-hover:scale-110 transition-transform`}>
                    <MessageCircle size={24} className="text-fg" aria-hidden="true" />
                  </div>
                  <span className="text-xs text-fg-muted font-medium">{t('chatList.title')}</span>
                </button>

                <button
                  onClick={() => { if (onStartCall) { onStartCall(contact, 'audio'); onClose(); } else showComingSoon(t('contactDetail.audio')); }}
                  className="flex flex-col items-center gap-2 group" title={t('contactDetail.audio')}
                >
                  <div className="w-12 h-12 bg-accent rounded-full flex items-center justify-center shadow-lg shadow-accent/30 group-hover:scale-110 transition-transform">
                    <Phone size={24} className="text-fg" aria-hidden="true" />
                  </div>
                  <span className="text-xs text-fg-muted font-medium">{t('contactDetail.audio')}</span>
                </button>

                <button
                  onClick={() => { if (onStartCall) { onStartCall(contact, 'video'); onClose(); } else showComingSoon(t('contactDetail.video')); }}
                  className="flex flex-col items-center gap-2 group" title={t('contactDetail.video')}
                >
                  <div className="w-12 h-12 bg-icon-violet-solid rounded-full flex items-center justify-center shadow-lg shadow-icon-violet/30 group-hover:scale-110 transition-transform">
                    <Video size={24} className="text-fg" aria-hidden="true" />
                  </div>
                  <span className="text-xs text-fg-muted font-medium">{t('contactDetail.video')}</span>
                </button>

                <button
                  onClick={() => {
                    if (isGroup) { showComingSoon(t('contactDetail.plan')); return; }
                    window.dispatchEvent(new CustomEvent('aregoland-open-slot-request', {
                      detail: { contact },
                    }));
                    onClose();
                  }}
                  className="flex flex-col items-center gap-2 group"
                  title={t('contactDetail.plan')}
                >
                  <div className="w-12 h-12 bg-warning rounded-full flex items-center justify-center shadow-lg shadow-warning/30 group-hover:scale-110 transition-transform">
                    <Calendar size={24} className="text-fg" aria-hidden="true" />
                  </div>
                  <span className="text-xs text-fg-muted font-medium">{t('contactDetail.plan')}</span>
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

              {isGroup ? (
                /* GROUP VIEW */
                <div className="space-y-3">
                   <div className="bg-surface p-3 rounded-xl border border-line">
                     <div className="flex items-center gap-3 mb-2">
                       <Crown size={18} className="text-warning shrink-0" />
                       <span className="text-sm font-medium text-fg-muted">{t('contactDetail.creator')}</span>
                     </div>
                     <input aria-label={t('contactDetail.creatorPlaceholder')}
                       type="text"
                       placeholder={t('contactDetail.creatorPlaceholder')}
                       value={contact.groupCreator || "Du"}
                       onChange={(e) => onUpdateContact({...contact, groupCreator: e.target.value})}
                       className="bg-transparent w-full outline-none text-sm text-fg ps-8 placeholder:text-fg-muted"
                     />
                   </div>

                   <div className="bg-surface p-3 rounded-xl border border-line">
                     <div className="flex items-center gap-3 mb-2">
                       <Shield size={18} className="text-accent shrink-0" />
                       <span className="text-sm font-medium text-fg-muted">{t('contactDetail.admin')}</span>
                     </div>
                     <input aria-label={t('contactDetail.adminPlaceholder')}
                       type="text"
                       placeholder={t('contactDetail.adminPlaceholder')}
                       value={contact.groupAdmin || "Du"}
                       onChange={(e) => onUpdateContact({...contact, groupAdmin: e.target.value})}
                       className="bg-transparent w-full outline-none text-sm text-fg ps-8 placeholder:text-fg-muted"
                     />
                   </div>

                   <div className="bg-surface p-3 rounded-xl border border-line">
                     <div className="flex items-center gap-3 mb-2">
                       <Briefcase size={18} className="text-fg-muted shrink-0" />
                       <span className="text-sm font-medium text-fg-muted">{t('contactDetail.manager')}</span>
                     </div>
                     <input aria-label={t('contactDetail.addManager')}
                       type="text"
                       placeholder={t('contactDetail.addManager')}
                       value={contact.groupManagers ? contact.groupManagers.join(", ") : ""}
                       onChange={(e) => onUpdateContact({...contact, groupManagers: e.target.value.split(", ")})}
                       className="bg-transparent w-full outline-none text-sm text-fg ps-8 placeholder:text-fg-muted"
                     />
                   </div>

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
              ) : (
                /* INDIVIDUAL VIEW — 63c: „Deine Notizen", rein lokal, editierbar, dezent
                   pink getönt (Menschen-Modul-Farbe) zur klaren Abgrenzung vom read-only
                   „vom Kontakt"-Bereich oben. */
                <section
                  aria-label={t('contactDetail.notesSectionLabel')}
                  className="space-y-3 rounded-2xl bg-pink-500/[0.06] border border-icon-pink/30 p-4"
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-icon-pink uppercase tracking-wider">
                      <Pencil size={14} aria-hidden="true" />
                      {t('contactDetail.yourNotes')}
                    </h3>
                    <span className="inline-flex items-center gap-1 bg-icon-pink-soft text-icon-pink px-2.5 py-1 rounded-full text-[11px] font-semibold">
                      <Lock size={11} aria-hidden="true" />
                      {t('contactDetail.onlyForYou')}
                    </span>
                  </div>

                  {/* 63b: Spitzname — rein lokal, nur für den Betrachter. */}
                  <div className="flex items-center gap-3 bg-background p-3 rounded-xl border border-icon-pink/30 focus-within:border-icon-pink transition-colors">
                    <User size={18} className="text-icon-pink shrink-0" aria-hidden="true" />
                    <input
                      type="text"
                      placeholder={t('contactDetail.addNickname')}
                      aria-label={t('contactDetail.addNickname')}
                      value={contact.nickname || ""}
                      onChange={(e) => onUpdateContact({...contact, nickname: e.target.value})}
                      className="bg-transparent w-full outline-none text-sm text-fg placeholder:text-fg-muted"
                    />
                  </div>

                  <div className="flex items-center gap-3 bg-background p-3 rounded-xl border border-icon-pink/30 focus-within:border-icon-pink transition-colors">
                    <Phone size={18} className="text-icon-pink shrink-0" aria-hidden="true" />
                    <input
                      type="text"
                      placeholder={t('contactDetail.addPhone')}
                      aria-label={t('contactDetail.addPhone')}
                      value={contact.phone || ""}
                      onChange={(e) => onUpdateContact({...contact, phone: e.target.value})}
                      className="bg-transparent w-full outline-none text-sm text-fg placeholder:text-fg-muted"
                    />
                  </div>

                  <div className="flex items-center gap-3 bg-background p-3 rounded-xl border border-icon-pink/30 focus-within:border-icon-pink transition-colors">
                    <Mail size={18} className="text-icon-pink shrink-0" aria-hidden="true" />
                    <input
                      type="email"
                      placeholder={t('contactDetail.addEmail')}
                      aria-label={t('contactDetail.addEmail')}
                      value={contact.email || ""}
                      onChange={(e) => onUpdateContact({...contact, email: e.target.value})}
                      className="bg-transparent w-full outline-none text-sm text-fg placeholder:text-fg-muted"
                    />
                  </div>

                  <div className="flex items-center gap-3 bg-background p-3 rounded-xl border border-icon-pink/30 focus-within:border-icon-pink transition-colors">
                    <MapPin size={18} className="text-icon-pink shrink-0" aria-hidden="true" />
                    <input
                      type="text"
                      placeholder={t('contactDetail.addAddress')}
                      aria-label={t('contactDetail.addAddress')}
                      value={contact.address || ""}
                      onChange={(e) => onUpdateContact({...contact, address: e.target.value})}
                      className="bg-transparent w-full outline-none text-sm text-fg placeholder:text-fg-muted"
                    />
                  </div>

                  <div className="flex items-center gap-3 bg-background p-3 rounded-xl border border-icon-pink/30 focus-within:border-icon-pink transition-colors relative">
                    <Calendar size={18} className="text-icon-pink shrink-0 pointer-events-none" aria-hidden="true" />
                    <input
                      type="date"
                      placeholder={t('contactDetail.addBirthday')}
                      aria-label={t('contactDetail.addBirthday')}
                      value={contact.birthday ? contact.birthday.split('.').reverse().join('-') : ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) {
                          onUpdateContact({...contact, birthday: ""});
                        } else {
                          const [y, m, d] = val.split('-');
                          onUpdateContact({...contact, birthday: `${d}.${m}.${y}`});
                        }
                      }}
                      className="bg-transparent w-full outline-none text-sm text-fg placeholder:text-fg-muted appearance-none [&::-webkit-calendar-picker-indicator]:invert [&::-webkit-calendar-picker-indicator]:opacity-50 hover:[&::-webkit-calendar-picker-indicator]:opacity-100 [&::-webkit-calendar-picker-indicator]:cursor-pointer"
                    />
                  </div>

                  {/* 63b: freie Notiz — rein lokal, nur für den Betrachter. */}
                  <div className="flex items-start gap-3 bg-background p-3 rounded-xl border border-icon-pink/30 focus-within:border-icon-pink transition-colors">
                    <Pencil size={18} className="text-icon-pink shrink-0 mt-1" aria-hidden="true" />
                    <textarea
                      rows={3}
                      placeholder={t('contactDetail.addNote')}
                      aria-label={t('contactDetail.addNote')}
                      value={contact.note || ""}
                      onChange={(e) => onUpdateContact({...contact, note: e.target.value})}
                      className="bg-transparent w-full outline-none text-sm text-fg placeholder:text-fg-muted resize-none no-scrollbar"
                    />
                  </div>

                  <p className="flex items-center gap-1.5 text-[11px] text-icon-pink px-1">
                    <Lock size={12} className="shrink-0" aria-hidden="true" />
                    {t('contactDetail.noteHint')}
                  </p>
                </section>
              )}
            </div>

            {/* Zu Liste hinzufügen */}
            <div className="mt-8">
               <button
                 onClick={() => setShowListSelector(!showListSelector)}
                 className={`w-full py-3 px-4 rounded-xl flex items-center justify-center gap-2 transition-all ${
                    showListSelector
                    ? "bg-accent text-accent-fg shadow-lg shadow-accent/20"
                    : "bg-surface text-fg-muted hover:bg-surface-2"
                 }`}
               >
                 <ListPlus size={20} aria-hidden="true" />
                 <span className="font-medium">{t('contactDetail.addToList')}</span>
               </button>

               {showListSelector && (
                 <div className="mt-3 bg-surface border border-line rounded-xl overflow-hidden animate-slideUpAndFade">
                   <div className="p-2 grid grid-cols-2 gap-2">
                     {categoryTabs.map(tab => {
                       const isSelected = (contact.categories || []).includes(tab.id);
                       return (
                         <button
                           key={tab.id}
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
                 </div>
               )}
            </div>

            {/* 81: „Beim Kind einfügen" — nur sichtbar, wenn der Nutzer ein
                Kinderkonto verwaltet. Setzt den Kontakt direkt als freigegeben
                beim Kind ein (Verwalter-Freigabe, ohne Umweg über die Inbox). */}
            {canInsertAtChild && (
              <div className="mt-6">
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

            {/* 454i: Bestehende Anruf-Freigaben dieses Kontakts pro Kind, sichtbar
                zurücknehmbar. Der Widerruf stoppt die 7-Tage-Erneuerung des
                Erlaubnis-Scheins (FamilyTab); der vorhandene Schein wird dann nicht
                mehr aufgefrischt und läuft aus. Nur sichtbar, wenn Freigaben
                bestehen (also nur auf dem Verwalter-Gerät). */}
            {revocableChildren.length > 0 && (
              <div className="mt-6">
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

            {/* 343b: „Teilen" — die Kontaktkarte dieses Kontakts einem anderen
                eigenen Kontakt empfehlen. Der Empfänger entscheidet selbst, ob er
                daraus eine Anfrage startet. */}
            {canShareContact && (
              <div className="mt-6">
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

            {/* Kontakt entfernen + Blockieren — nur für echte P2P-Kontakte */}
            {isDeviceId(contact.id) && (
              <div className="mt-6 space-y-2">
                <Button
                  onClick={() => setShowRemoveConfirm(true)}
                  block
                  className="text-danger bg-danger-soft hover:bg-danger-soft border border-danger/30 focus-visible:ring-danger"
                >
                  <Trash2 size={18} aria-hidden="true" />
                  <span>{t('people.removeContact')}</span>
                </Button>
                {!isBlocked(contact.id) && (
                  <Button
                    onClick={() => {
                      blockContact(contact.id);
                      onBlockContact?.(contact.id);
                      onClose();
                    }}
                    block
                    className="text-warning bg-warning-soft hover:bg-warning-soft border border-warning/30 focus-visible:ring-warning"
                  >
                    <Ban size={18} aria-hidden="true" />
                    <span>{t('people.blockContact')}</span>
                  </Button>
                )}
              </div>
            )}
          </div>

      {/* 454i: Anruf-Freigabe-Widerruf bestätigen */}
      <CenteredAlertDialog open={!!revokeTarget} onOpenChange={(o) => { if (!o) setRevokeTarget(null); }} layer="stacked">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-danger-soft rounded-full text-danger"><PhoneOff size={24} aria-hidden="true" /></div>
            <div>
              <AlertDialogTitle className="text-lg font-semibold text-fg">
                {t('contactDetail.revokeAtChildConfirmTitle')}
              </AlertDialogTitle>
              <AlertDialogDescription className="text-sm text-fg-muted mt-1">
                {t('contactDetail.revokeAtChildConfirmBody', { contact: sharedName, child: revokeTarget?.name ?? '' })}
              </AlertDialogDescription>
            </div>
          </div>
          <div className="flex flex-col gap-2 mt-2">
            <AlertDialogAction asChild>
              <Button
                variant="danger"
                block
                onClick={() => { if (revokeTarget) handleRevokeAtChild(revokeTarget.childId); }}
              >
                {t('contactDetail.revokeAtChildAction')}
              </Button>
            </AlertDialogAction>
            <AlertDialogCancel asChild>
              <Button variant="ghost" block className="border border-line text-fg-muted">
                {t('common.cancel')}
              </Button>
            </AlertDialogCancel>
          </div>
        </div>
      </CenteredAlertDialog>

      {/* Bestätigungsdialog */}
      <CenteredAlertDialog open={showRemoveConfirm} onOpenChange={setShowRemoveConfirm} layer="stacked">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-danger-soft rounded-full text-danger"><Trash2 size={24} /></div>
            <div>
              <AlertDialogTitle className="text-lg font-semibold text-fg">
                {t('people.removeConfirmTitle', { name: sharedName })}
              </AlertDialogTitle>
              <AlertDialogDescription className="text-sm text-fg-muted mt-1">
                {t('people.removeConfirmDesc')}
              </AlertDialogDescription>
            </div>
          </div>
          <div className="flex flex-col gap-2 mt-2">
            <AlertDialogAction asChild>
              <Button
                variant="danger"
                onClick={() => {
                  onRemoveContact?.(contact.id);
                  setShowRemoveConfirm(false);
                  onClose();
                }}
                block
              >
                {t('common.delete')}
              </Button>
            </AlertDialogAction>
            <AlertDialogCancel asChild>
              <Button variant="ghost" block className="border border-line text-fg-muted">
                {t('common.cancel')}
              </Button>
            </AlertDialogCancel>
          </div>
        </div>
      </CenteredAlertDialog>

      {/* 81: „Beim Kind einfügen" — Kind-Auswahl + Erfolgs-/Fehler-Zustand. */}
      <CenteredAlertDialog open={insertOpen} onOpenChange={(o) => { setInsertOpen(o); if (!o) { setInsertDoneChild(null); setInsertFailed(false); } }} layer="stacked">
        {insertDoneChild ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-accent-soft rounded-full text-accent"><Check size={24} aria-hidden="true" /></div>
              <div>
                <AlertDialogTitle className="text-lg font-semibold text-fg">
                  {t('contactDetail.insertAtChildSuccess', { contact: sharedName, child: insertDoneChild })}
                </AlertDialogTitle>
                <AlertDialogDescription className="text-sm text-fg-muted mt-1">
                  {t('contactDetail.insertAtChildSuccessHint', { contact: sharedName })}
                </AlertDialogDescription>
              </div>
            </div>
            <AlertDialogAction asChild>
              <Button variant="primary" block onClick={() => { setInsertOpen(false); setInsertDoneChild(null); }}>
                {t('common.done')}
              </Button>
            </AlertDialogAction>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-icon-teal-soft rounded-full text-icon-teal"><Baby size={24} aria-hidden="true" /></div>
              <div>
                <AlertDialogTitle className="text-lg font-semibold text-fg">
                  {t('contactDetail.insertAtChildTitle')}
                </AlertDialogTitle>
                <AlertDialogDescription className="text-sm text-fg-muted mt-1">
                  {t('contactDetail.insertAtChildBody', { name: sharedName })}
                </AlertDialogDescription>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {insertableChildren.map((child) => {
                const already = loadCallGrants().some((g) => g.childId === child.childId && g.contactId === contact.id);
                const busy = insertingChildId === child.childId;
                return (
                  <button
                    key={child.childId}
                    onClick={() => handleInsertAtChild(child)}
                    disabled={!!insertingChildId}
                    className="min-h-[44px] w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-surface hover:bg-surface-2 border border-line text-start text-fg transition-colors focus-visible:ring-2 focus-visible:ring-icon-teal disabled:opacity-60"
                    aria-label={t('contactDetail.insertAtChildConfirm', { contact: sharedName, child: child.displayName || child.childId })}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Baby size={16} className="text-icon-teal shrink-0" aria-hidden="true" />
                      <span className="font-medium truncate">{child.displayName || child.childId}</span>
                      {already && (
                        <span className="text-[10px] text-fg-muted bg-surface-2 px-2 py-0.5 rounded-full shrink-0">
                          {t('contactDetail.insertAtChildAlready')}
                        </span>
                      )}
                    </span>
                    {busy
                      ? <Loader2 size={18} className="motion-safe:animate-spin text-icon-teal shrink-0" aria-hidden="true" />
                      : <Check size={18} className="text-fg-muted shrink-0" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>

            {hasOlderChildren && (
              <p className="text-[11px] text-fg-muted px-1">{t('contactDetail.insertAtChildOlderHint')}</p>
            )}

            {insertFailed && (
              <p className="text-sm text-danger" role="alert">{t('contactDetail.insertAtChildError')}</p>
            )}

            <AlertDialogCancel asChild>
              <Button variant="ghost" block disabled={!!insertingChildId} className="border border-line text-fg-muted">
                {t('common.cancel')}
              </Button>
            </AlertDialogCancel>
          </div>
        )}
      </CenteredAlertDialog>

      {/* 343b: „Teilen" — Auswahl des Kontakts, dem diese Karte empfohlen wird. */}
      <CenteredAlertDialog open={shareOpen} onOpenChange={(o) => { setShareOpen(o); if (!o) { setShareDoneTo(null); setShareFailed(false); } }} layer="stacked">
        {shareDoneTo ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-accent-soft rounded-full text-accent"><Check size={24} aria-hidden="true" /></div>
              <div>
                <AlertDialogTitle className="text-lg font-semibold text-fg">
                  {t('contactDetail.shareContactSuccess', { contact: sharedName, target: shareDoneTo })}
                </AlertDialogTitle>
                <AlertDialogDescription className="text-sm text-fg-muted mt-1">
                  {t('contactDetail.shareContactSuccessHint', { target: shareDoneTo })}
                </AlertDialogDescription>
              </div>
            </div>
            <AlertDialogAction asChild>
              <Button variant="primary" block onClick={() => { setShareOpen(false); setShareDoneTo(null); }}>
                {t('common.done')}
              </Button>
            </AlertDialogAction>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-icon-cyan-soft rounded-full text-icon-cyan"><Share2 size={24} aria-hidden="true" /></div>
              <div>
                <AlertDialogTitle className="text-lg font-semibold text-fg">
                  {t('contactDetail.shareContactTitle')}
                </AlertDialogTitle>
                <AlertDialogDescription className="text-sm text-fg-muted mt-1">
                  {t('contactDetail.shareContactBody', { name: sharedName })}
                </AlertDialogDescription>
              </div>
            </div>

            <div className="flex flex-col gap-2 max-h-[50vh] overflow-y-auto no-scrollbar">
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
                      <span className="w-7 h-7 rounded-full bg-icon-blue-solid text-white flex items-center justify-center text-xs font-bold text-white shrink-0" aria-hidden="true">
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

            {shareFailed && (
              <p className="text-sm text-danger" role="alert">{t('contactDetail.shareContactError')}</p>
            )}

            <AlertDialogCancel asChild>
              <Button variant="ghost" block disabled={!!sharingToId} className="border border-line text-fg-muted">
                {t('common.cancel')}
              </Button>
            </AlertDialogCancel>
          </div>
        )}
      </CenteredAlertDialog>
    </CenteredDialog>
  );
}