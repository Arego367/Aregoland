import { clockStamp } from "@/app/lib/clock-format";
import { wireName } from "@/app/lib/shareable-name";
import { saveContact, loadContacts, removeContact, updateContactDisplayName } from "@/app/auth/contacts";
import { showAppToast } from '@/app/lib/app-toast';
import { deriveRoomId } from "@/app/auth/share";
import { getVerwalter, isVerwalterConfirmedByServer, loadIdentity, normalizeAlId, setKindStatus, setVerwalterConfirmed, removeVerwalter, getSigningKey, type UserIdentity, IDENTITY_STORAGE_KEY } from "@/app/auth/identity";
import {
  recordVerifiedGuardianAction,
  acceptGuardianAuditNote,
  acceptGuardianAuditRebind,
  noteSignedData,
} from "@/app/lib/child-guardian-audit";
import { auditNoteDeliveryKey, markDeviceForAuditRebind, farewellAuditAndClear } from "@/app/lib/guardian-audit-notify";
import { askChildNicknameSelfEdit, askOwnGuardianConfirmed, askUntilAnswered } from "@/app/lib/account-truth";
import { verifyAnyIdentitySignature, signData, isDeviceId } from "@/app/auth/crypto";
import { savePersistedChat, loadPersistedChats, removePersistedChat, type ContactStatus } from "@/app/lib/chats";
import { markVerwalterApproved, unmarkVerwalterApproved, isChildSelfDetermined, isContactVerwalterApproved } from "@/app/lib/child-lock";
import type { P2PManager } from "@/app/lib/p2p-manager";
import { applyGuardianSettingEncrypted, applyGuardianSafeState, childSettingToastText } from "@/app/lib/guardian-settings";
import { keepUnreadableGuardianSetting, dropUnreadableGuardianSetting, markSafeStateApplied } from "@/app/lib/guardian-setting-unreadable";
import { clearGuardianLocks, isGuardianCategorySelfDetermined } from "@/app/lib/guardian-locks";
import { clearUnreadableGuardianSettings } from "@/app/lib/guardian-setting-unreadable";
import { decryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { addPendingChildRequest, askedFromGroup, addPendingChildSpaceJoinRequest, addPendingChildGroupJoinRequest, addPendingChildGroupCreateRequest, withdrawPendingChildGroupCreateRequest, addPendingChildCalendarInviteRequest, withdrawPendingChildCalendarInviteRequest } from "@/app/lib/parent-inbox";
import { openGuardianRelay } from "@/app/lib/guardian-relay-crypto";
import { logGuardianAnswerIn, logGuardianIn, relayKind } from "@/app/lib/guardian-bridge-diag";
import { shortId } from "@/app/lib/diagnostics";
import { sendGuardianRelayAck, dropGuardianRelaysGuardianshipEnded } from "@/app/lib/guardian-relay-outbox";
import { askReleasedContact } from "@/app/lib/release-ask";
import { SIGNED_NOTICE_KINDS, checkChildNotice } from "@/app/lib/child-notice-signing";
import { addChildCloudNotice } from "@/app/lib/child-cloud-log";
import { decideNotif } from "@/app/lib/notif-gate";
import { postAppNotification } from "@/app/lib/app-notification";
import { childAliasSet } from "@/app/lib/child-device-aliases";
import { isMyChild, isLinkedChildSelfDetermined, getChildDisplayName, getChildPublicKey, removeLinkedChildFromCache, loadLinkedChildren, getChildProfile } from "@/app/lib/guardian-children";
import i18n from "@/i18n/i18n";
import { purgePersonLocally } from "@/app/lib/person-purge";
import { getAccountRoster } from "@/app/lib/account-devices";
import { resolveKnownSenderName, ownShareableName } from "@/app/lib/app-helpers";
import { groupRosterNameOf } from "@/app/lib/menschen-group-members";
import { guardianName } from "@/app/lib/guardian-name";
import { approveContactForChild, contactRevokeAckSignedData, releaseAnswersRequest, revokeDeliveryAt } from "@/app/lib/contact-grants";
import { clearGuardianTarget } from "@/app/lib/signal/guardian-targets";
import { isGuardianAnchored } from "@/app/lib/guardian-anchors";
import { forgetDroppedGuardian } from "@/app/lib/guardian-drop-note";
import { relockAfterGuardianLoss, loadFsk, saveFsk } from "@/app/auth/fsk";
import { clearPendingChildLink } from "@/app/lib/child-link-pending";
import { ensureChildAccountAnchor } from "@/app/lib/fsk-actions";
import { persistChildProfile, removeChildProfile } from "@/app/lib/child-profile-sync";
import { clearChildGuardianState, loadChildGuardianState, holdsGuardianProfile, isGuardianProfileOutdated, recordGuardianContact, recordGuardianProfile, recordGuardianSetting } from "@/app/lib/child-guardian-state";
import { getLearnedIdentityKey, isKeySelfCertifying, learnSealCert, storeLearnedIdentityKey } from "@/app/lib/learned-identity-keys";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { handFamilyCardAtLink } from "@/app/lib/family-card";
import {
  sendGuardianDeliveryAck,
  refuseGuardianDelivery,
  settingDeliveryKey,
  contactDeliveryKey,
  waitingDeliveryKeys,
  spaceJoinDeliveryKey,
  groupJoinDeliveryKey,
  calendarInviteDeliveryKey,
  groupCreateDeliveryKey,
  childProfileDeliveryKey,
  childProfileReportDeliveryKey,
  clearGuardianDeliveriesForChild,
} from "@/app/lib/guardian-delivery-outbox";
import { contactApprovalSignedData, spaceJoinApprovalSignedData, groupJoinApprovalSignedData, groupCreateApprovalSignedData, guardianSettingSignedData, guardianSettingFskField, calendarInviteApprovalSignedData } from "@/app/lib/guardian-grant-signing";
import { heldCalendarInvite, releaseHeldCalendarInvite } from "@/app/lib/calendar-guardian-hold";
import { addInvitation, answerInvitation, loadInvitations } from "@/app/lib/calendar-invitations";
import { dropHeldGroupCreation, retireHeldGroupInvitation, groupCreationDigest, heldGroupCreation, heldGroupInvitation, heldInvitationRosterDigest, holdGroupCreation, markGroupAdmittedByGuardian } from "@/app/lib/group-guardian-admission";
import { createGroupWithCard, GROUP_CREATED_BY_APPROVAL_EVENT } from "@/app/lib/group-create-request";
import { applyHeldGroupInvitation, INVITATION_NOT_STORED, reaskGuardianForHeldInvitation } from "@/app/lib/group-invitation-apply";
import { loadPendingChildGroupJoinRequests, removePendingChildGroupJoinRequest } from "@/app/lib/parent-inbox";
import { admitGuardianGrant, contactGrantSubject, spaceJoinGrantSubject, groupJoinGrantSubject, groupCreateGrantSubject, calendarInviteGrantSubject } from "@/app/lib/guardian-grant-ledger";
import { admitGuardianSetting } from "@/app/lib/guardian-setting-admission";
import { removeSpaceJoinWish, hasAboveLevelSpaceJoinWish } from "@/app/lib/space-join-guardian";
import { savePendingRequest } from "@/app/lib/spaces-api";
import { localWriteRejections, readLocal, writeLocal } from "@/app/lib/local-store";
import { PROFILE_KEY } from "@/app/lib/own-profile-sync";
import { getOpeningKey } from "@/app/lib/device-seal-key";
import { isMyGuardianDevice, isClaimedGuardianDevice } from "@/app/lib/share-consent";

/**
 * 297 / 374c / 467: Holt den Public-Key eines Verwalters für die Signaturprüfung.
 * Der Server-Verzeichnis-Rückfall (`/directory/public-key`) entfiel mit 374, das
 * öffentliche Verzeichnis selbst später ganz. Der Schlüssel muss daher
 * lokal vorliegen — in dieser Reihenfolge:
 *  1) als Kontakt (`aregoland_contacts`),
 *  2) als live aus dem P2P-id-Handshake gelernter Identitäts-Schlüssel,
 *  3) aus der Freigabe selbst (`parent_public_key_jwk`), die der Verwalter
 *     mitschickt — self-zertifizierend gegen die Verwalter-ID geprüft.
 *
 * 467: Bisher kannte die Funktion NUR (1). Der Verwalter ist beim Kind aber oft
 * KEIN Kontakt (er wird nicht zwingend als Familien-Kontakt synchronisiert).
 * Dann gab sie `null` zurück, die Signaturprüfung in `applyApprovedContact`
 * scheiterte still (console.warn wird im Production-Build entfernt) und der vom
 * Verwalter freigegebene Kontakt kam beim Kind NIE an — genau der gemeldete
 * Befund (Server 200 + delivered:true, aber 0 Kontakte beim Kind).
 *
 * Quelle (3) ist sicher: Die Verwalter-ID ist der Fingerabdruck seines Public-
 * Keys (`deriveDeviceIdFromJwk`). `isKeySelfCertifying` rechnet das nach — ein
 * bösartiger Server kann hier also keinen fremden Schlüssel unter der echten
 * Verwalter-ID unterschieben. Ein einmal so aufgelöster Schlüssel wird gelernt,
 * damit künftige Freigaben/Widerrufe ihn sofort lokal finden.
 */
async function resolveGuardianPublicKey(
  guardianId: string,
  fallbackJwk?: JsonWebKey | null,
): Promise<JsonWebKey | null> {
  const local = loadContacts().find((c) => c.deviceId === guardianId);
  if (local?.publicKeyJwk) return local.publicKeyJwk;
  const learned = getLearnedIdentityKey(guardianId);
  if (learned) return learned;
  if (fallbackJwk && typeof fallbackJwk === 'object') {
    if (await isKeySelfCertifying(guardianId, fallbackJwk)) {
      storeLearnedIdentityKey(guardianId, fallbackJwk);
      return fallbackJwk;
    }
  }
  return null;
}

/**
 * Flash-Toasts der child_* WS-Branches — laufen über den zentralen
 * AppToast-Baustein (React rendert Text escaped, Wire-Strings können kein
 * HTML/JS einschleusen; ersetzt die frühere createElement-Lösung aus 1366).
 * Palette-Namen bleiben als Kurzform für die vielen Aufrufer erhalten.
 */
function showFlashToast(
  text: string,
  palette: 'green' | 'red' | 'blue' | 'orange',
  opts?: { durationMs?: number; onClick?: () => void },
) {
  const type =
    palette === 'green' ? 'success'
    : palette === 'red' ? 'danger'
    : palette === 'orange' ? 'warning'
    : 'info';
  showAppToast({ text, type, durationMs: opts?.durationMs ?? 4000, onClick: opts?.onClick });
}

/**
 * Ein Toast, der zum Handeln auffordert, muss auch dorthin FÜHREN
 * (`0 App Module.md` 0.1.20) — sonst sagt er nur, dass anderswo etwas liegt, und
 * ist weg, bevor der Mensch gefunden hat, wo. Die drei Bitten eines Kindes
 * („in „Familie" prüfen") öffnen darum den Familien-Bereich beim Antippen.
 */
function openFamily() {
  window.dispatchEvent(new Event('aregoland-open-family'));
}

/**
 * 1588: Wer in einem Hinweis AN DAS KIND steht — „Papa hat …" statt „Dein
 * Verwalter hat …".
 *
 * Aras' Anlass: „das es dort Verwalter steht, kling wie ein Sklavenhändler. Das
 * sollte Freundliche sein". Ein Kind kennt den Menschen, nicht seine Rolle; die
 * Rolle bleibt Beschriftung in den Einstellungen, in einem Zuruf hat sie nichts
 * zu suchen.
 *
 * Den Namen löst {@link guardianName} auf — dieselbe Kaskade wie der
 * Sperr-Hinweis: eigener Spitzname zuerst, dann Kontakt/Profil, notfalls die
 * AL-ID. Die rohe Geräte-Kennung kommt dort nie heraus (439k), sie liefert
 * stattdessen `null`.
 *
 * Ohne Namen ein freundlicher Einschub ohne Rollenwort, der auch für Schule und
 * Verein trägt — nicht nur für die Familie (`guardianNotice.someone`). Das Komma
 * gehört zum Einschub und fehlt darum beim Namen.
 *
 * 2708: Geliefert wird nur noch das SUBJEKT (`who`); der ganze Satz steht als
 * ein Text in `guardianNotice.*` und nimmt es als `{{who}}` auf. Vorher setzte
 * die Aufrufstelle „<Name> hat" und ein festes deutsches Satz-Ende zusammen —
 * so liess sich keiner der Sätze übersetzen.
 */
function guardianWho(setterId?: unknown, guardians: string[] = getVerwalter()): string {
  const name = guardianName(typeof setterId === 'string' && setterId ? setterId : null, guardians);
  return name ?? i18n.t('guardianNotice.someone');
}

export interface ChildActionsContext {
  identity: UserIdentity | null;
  manager: P2PManager;
  updateContactStatus: (id: string, status: ContactStatus) => void;
  setContactsVersion: (fn: (v: number) => number) => void;
  setChatListVersion: (fn: (v: number) => number) => void;
}

export interface ChildActionHandlers {
  applyApprovedContact: (payload: {
    contact_device_id?: unknown;
    /**
     * 368c: PWCv1-Ciphertext des Kontakt-Anzeigenamens (E2E vom Verwalter).
     * Einzige Namensquelle — ein Klartext-Feld gibt es bewusst nicht, es wäre von
     * der Verwalter-Signatur nicht gedeckt.
     */
    display_name_encrypted?: unknown;
    contact_public_key_jwk?: unknown;
    contact_seal_cert?: unknown;
    parent_id?: unknown;
    /** 467: Verwalter-Public-Key, self-zertifizierend gegen parent_id (Fallback,
     *  falls der Verwalter beim Kind kein Kontakt ist). */
    parent_public_key_jwk?: unknown;
    child_id?: unknown;
    signature?: unknown;
    timestamp?: unknown;
    /** 2943 D11: the guardian's package stamp, echoed signed in the ack. */
    delivery_at?: unknown;
    /** 4351b: the guardian's device that delivered a package another of his devices signed. */
    via?: unknown;
  }) => Promise<boolean>;
  /** 2955cf: `serverConfirmedChild` — the guardian's own account (owner-proven /whoami) lists the child, though the local cache does not yet. */
  handleChildLinked: (msg: any, opts?: { serverConfirmedChild?: boolean }) => void;
  /** 2943 C3: called only after the listener verified the end with the server. */
  handleChildUnlinked: (msg: any, opts?: { serverStillChild?: boolean }) => void;
  handleChildFskUpgraded: (msg: any) => void;
  handleChildProfileSync: (msg: any, ws: WebSocket) => void;
  handleChildProfileSelfEdit: (msg: any) => void;
  handleChildDetached: (msg: any) => void;
  handleChildContactApproved: (msg: any) => void;
  handleChildContactRevoked: (msg: any) => void;
  handleChildSettingsUpdate: (msg: any) => void;
  handleGuardianAuditNote: (msg: any) => Promise<void>;
  handleGuardianAuditRebind: (msg: any) => Promise<void>;
  handleGuardianRelay: (msg: any) => void;
  /**
   * 1824i — DIE ZEHN BRIDGE-ZWEIGE SAGEN, OB SIE ABGELEGT HABEN.
   *
   * `true` heißt: der Eintrag liegt auf diesem Gerät. `false` heißt: dieser
   * Zweig hat nichts abgelegt (Pflichtfeld fehlt, Sorte unzulässig, fremdes
   * Kind, voller Speicher). Daran hängt die Quittung an das Kind — ein „Ja"
   * ohne Ablage nähme dem Kind die Meldung aus der Warteschlange, obwohl sie
   * nirgends liegt (**P16**). Der Rückgabewert ist darum keine Höflichkeit,
   * sondern die Bedingung; wer einen Zweig dazuschreibt, muss sie beantworten,
   * sonst übersetzt `handleGuardianRelay` nicht.
   */
  handleStrangerRequest: (msg: any) => boolean;
  handleChildCloudService: (msg: any) => boolean;
  /** 3791: an old guardian app's calendar yes or revoke — acknowledged, never taken. */
  handleRetiredCalendarSubAnswer: (msg: any) => void;
  handleChildSpaceJoinRequest: (msg: any) => boolean;
  handleChildSpaceJoinApproved: (msg: any) => Promise<void>;
  handleChildContactScanRequest: (msg: any) => boolean;
  /** 1730: a child under 12 was invited into a group — the guardian decides. */
  handleChildGroupJoinRequest: (msg: any) => boolean;
  handleChildGroupJoinApproved: (msg: any) => Promise<void>;
  /** 1730o: a child under 12 wants to create a group — the guardian decides. */
  handleChildGroupCreateRequest: (msg: any) => boolean;
  /** 3382ao: the child took such a wish back — its row leaves the guardian's inbox. */
  handleChildGroupCreateWithdrawn: (msg: any) => boolean;
  handleChildGroupCreateApproved: (msg: any) => Promise<void>;
  /** 4175: an appointment invitation for a child under 12 — the guardian decides. */
  handleChildCalendarInviteRequest: (msg: any) => boolean;
  /** 4175: its organizer withdrew it — the row leaves the guardian's inbox. */
  handleChildCalendarInviteWithdrawn: (msg: any) => boolean;
  handleChildCalendarInviteApproved: (msg: any) => Promise<void>;
}

/**
 * Dedup-Merker für die Sitzung. Bewusst `sessionStorage` und bewusst blind
 * (1445): Der Merker hält KEINEN Inhalt, er verhindert nur eine doppelte
 * Meldung — geht er verloren, sieht der Mensch einen Hinweis zweimal, mehr
 * nicht. Wichtig ist das Fangnetz drumherum: diese Handler laufen auf eine
 * WebSocket-Nachricht, also AUSSERHALB von React. Ein durchgeworfener Fehler
 * ließe die ganze Nachricht spurlos verschwinden (derselbe Bruch, den
 * `chats.ts` beschreibt), statt nur den Merker zu verlieren.
 */
/**
 * 3023n: the child's request about a guardian's OWN device that this device
 * already answered with an approval — by its `relay_id`, for this run. The
 * child resends a waiting request at every flush until the relay ack reaches
 * it, and every copy used to sign a FRESH approval: on dev (P75, 19.10.) one
 * accept left ~110 „applied/acked" lines in 2.5 minutes, the older copies
 * coming back as „superseded". 6460: kept as a session mark (survives a
 * page reload, like the dedup marks below), set when the server took the yes.
 */
const OWN_DEVICE_APPROVAL_MARK = 'aregoland_own_device_approved:';
/**
 * 6460: child|contact of an own-device approval being signed right now — a
 * copy of the request arriving meanwhile neither signs nor acks.
 */
const ownDeviceApprovalsInFlight = new Set<string>();

/**
 * 5734i (P75): the approvals this page already took — `<child>|<contact>|<signed timestamp>`.
 * One yes reaches the child as several copies within seconds: the live push,
 * the signer's held package, each sister device's verbatim copy (4351b, `via`)
 * and the answer to the child's own pull. Each copy ran the whole take again —
 * „applied" ×4/×5/×7 in the probe, and the pair room torn down and rebuilt
 * (`ensureFreshConnection`) once per copy. A copy of a yes already taken is
 * now only acknowledged (every sending device must end its package), logged
 * `acked · repeat`. A NEW yes for the same contact carries a new timestamp
 * and is taken in full.
 */
const takenApprovals = new Set<string>();
const takingApprovals = new Map<string, Promise<void>>();

const sessionMark = {
  has(key: string): boolean {
    try { return sessionStorage.getItem(key) !== null; } catch { return false; }
  },
  set(key: string): void {
    try { sessionStorage.setItem(key, '1'); } catch { /* voll/gesperrt — höchstens eine doppelte Meldung */ }
  },
  drop(key: string): void {
    try { sessionStorage.removeItem(key); } catch { /* siehe oben */ }
  },
};

/**
 * Factory: builds handler-Set for all `child_*` / `guardian_*` WebSocket
 * branches. Used by `useInboxListener` — separating these out keeps the WS
 * dispatch loop readable.
 */
export function createChildActionHandlers(ctx: ChildActionsContext): ChildActionHandlers {
  const { identity, manager, updateContactStatus, setContactsVersion, setChatListVersion } = ctx;

  // 1186e: Verwalter hat fremden Kontakt für dieses Konto genehmigt — hier landet der
  // Live-WS-Push (`child_contact_approved`) ebenso wie dasselbe Paket aus der
  // Hold-und-Pull-Outbox des Verwalter-Geräts (483h: kein Server-Offline-Puffer mehr). Wir speichern den Kontakt lokal, markieren ihn als guardian-approved
  // (sonst filtert der 4.9-Hardlock ihn raus), legen einen PersistedChat an und
  // verbinden den P2P-Room.
  //
  // 297: Vorher prüfen wir die Verwalter-Signatur. Der offene Inbox-WS-Relay
  // authentifiziert den Absender nicht — ein Fremder kann ohne Login eine
  // gefälschte child_contact_approved-Nachricht direkt ans Kind-Gerät schicken.
  // Ein Kontakt gilt darum NUR dann als genehmigt, wenn die Freigabe
  // kryptografisch von einem tatsächlichen Verwalter des Kindes signiert ist
  // (dieselbe ECDSA-Signatur, die der Server bei /child-settings/approve-contact
  // prüft: child_id + 'approve_contact' + contact_device_id + timestamp
  // + display_name_encrypted).
  // Gibt true zurück, wenn der Kontakt akzeptiert wurde, sonst false.
  // 2943 D13: from 12 a guardian package is not taken — but it must still be
  // ACKED, or the guardian's outbox re-sends and wakes the child until the link
  // ends. Only to one of my own guardians; the ack says "arrived", not "applied".
  const ackSelfDetermined = (parentId: unknown, key: string, deliveryAt: unknown, via?: unknown): void => {
    if (!identity || typeof parentId !== 'string' || !key || !isMyGuardianDevice(parentId)) return;
    void sendGuardianDeliveryAck(identity, parentId, key, deliveryAt, via);
  };

  // 3356c: a genuine yes, checked to the end, that is OLDER than what this
  // device already took for the same thing (a second guardian device answered
  // later, or a revoke followed). It can never be taken, and it needs nothing:
  // the newer state stands. Acknowledged, so that device stops sending it — on
  // #20 (17.10.) such replays came back on every start. Only after the
  // signature and the guardian gate held (the callers stand behind both).
  const ackSuperseded = (kind: string, parentId: string, key: string, deliveryAt: unknown, via?: unknown): void => {
    if (!identity) return;
    logGuardianAnswerIn(kind, 'acked', 'superseded');
    void sendGuardianDeliveryAck(identity, parentId, key, deliveryAt, via);
  };

  // 3356c: the final „not my guardian" (3356b) only for a signer no roster of
  // my guardians names. A device the roster names but no proof has reached yet
  // can still turn — the proof is this session's and is re-checked after every
  // start (`contact-device-rosters.ts`), and the guardian's yes often arrives
  // before it (#20, 17.10.: refused at 10:50, taken at 12:26). It is pulled
  // again once the proof stands (`pullFromProvenGuardianDevices`).
  const refuseUnknownSigner = (kind: string, args: { guardianId: string; key: string; deliveryAt: unknown; proof: { jwk: unknown; signature: unknown; signedData: string } }): void => {
    if (isClaimedGuardianDevice(args.guardianId)) {
      logGuardianAnswerIn(kind, 'not_my_guardian', 'roster_unproven');
      return;
    }
    void refuseGuardianDelivery(identity, { ...args, reason: 'not_my_guardian' });
  };

  const applyApprovedContact: ChildActionHandlers['applyApprovedContact'] = async (payload) => {
    // 2170: every exit below writes its name. Until then they were all
    // `console.warn`, and the production build drops `console.*` — so on the
    // device a person holds, a refused approval left no trace at all.
    const SORTE = 'child_contact_approved';
    const rejectionsAtStart = localWriteRejections();
    // 467: Diese drei Frühausstiege gaben bisher KEINE Diagnose aus — bei einer
    // verworfenen Freigabe sah man auf dem Kind-Gerät weder einen Kontakt noch
    // eine Warnung (genau der Befund 467d: HTTP 200 + delivered:true, aber kein
    // Kontakt und keine Console-Meldung). Jetzt loggen sie, welcher Riegel greift.
    if (!identity) { console.warn('[467] applyApprovedContact: keine Identität geladen — verworfen'); logGuardianAnswerIn(SORTE, 'no_identity'); return false; }
    // 987 (Aras' Regel aus 4.26): Ab FSK 12 entscheidet das Kind selbst über seine
    // Kontakte — eine Verwalter-Freigabe wird NICHT mehr übernommen, auch wenn sie
    // echt signiert ist und ankommt. Der Server weist sie schon ab
    // (`child_self_verified`); dieser Riegel deckt den Weg ab, den der Server nicht
    // sieht: die gehaltene Zustellung des Verwalter-Geräts über den offenen
    // Inbox-Relay. Vorher war die Regel NUR in der Verwalter-Oberfläche versteckt
    // (ausgeblendete Karte) — eine versteckte Regel ist keine Regel (Lehre aus 863).
    if (isChildSelfDetermined()) {
      console.warn('[987] child_contact_approved verworfen — ab FSK 12 entscheidet das Kind selbst über seine Kontakte');
      logGuardianAnswerIn(SORTE, 'self_determined');
      if (typeof payload.contact_device_id === 'string') ackSelfDetermined(payload.parent_id, contactDeliveryKey(payload.contact_device_id), payload.delivery_at, payload.via);
      return false;
    }
    const contactId = typeof payload.contact_device_id === 'string' ? payload.contact_device_id : null;
    if (!contactId || contactId === identity.deviceId) {
      console.warn('[467] applyApprovedContact: contact_device_id fehlt oder ist das eigene Gerät — verworfen', { contactId, self: identity.deviceId });
      logGuardianAnswerIn(SORTE, 'no_subject');
      return false;
    }
    // 5734az: every line below names the contact by its short id (the same
    // cut the call diagnosis uses), so two `applied` lines read as two
    // contacts or as one contact taken twice. Never the name (368g).
    const contactTag = `Kontakt ${shortId(contactId)}`;
    const said = (result: string, detail?: string): void =>
      logGuardianAnswerIn(SORTE, result, detail ? `${detail} · ${contactTag}` : contactTag);

    // ── Echtheitsprüfung der Verwalter-Freigabe ──
    const parentId = typeof payload.parent_id === 'string' ? payload.parent_id : null;
    const signature = typeof payload.signature === 'string' ? payload.signature : null;
    const timestamp = typeof payload.timestamp === 'string' ? payload.timestamp : null;
    // child_id muss — wenn mitgeliefert — dieses Konto sein.
    if (typeof payload.child_id === 'string' && payload.child_id !== identity.deviceId) {
      console.warn('[467] applyApprovedContact: child_id der Freigabe passt nicht zur eigenen Geräte-ID — verworfen', { payloadChildId: payload.child_id, self: identity.deviceId });
      said('not_for_me');
      return false;
    }
    if (!parentId || !signature || !timestamp) {
      console.warn('[297] child_contact_approved ohne Signatur verworfen');
      said('unsigned');
      // 3356b: this package can never pass — said back, so it is not sent again for good.
      void refuseGuardianDelivery(identity, { guardianId: parentId, key: contactDeliveryKey(contactId), deliveryAt: payload.delivery_at, reason: 'unsigned' });
      return false;
    }
    // parent_id muss ein Verwalter dieses Kindes sein — oder sein bewiesenes Zweitgerät (3329).
    if (!isMyGuardianDevice(parentId)) {
      console.warn('[297] child_contact_approved von Nicht-Verwalter verworfen');
      said('not_my_guardian');
      refuseUnknownSigner(SORTE, {
        guardianId: parentId, key: contactDeliveryKey(contactId), deliveryAt: payload.delivery_at,
        proof: {
          jwk: payload.parent_public_key_jwk, signature,
          signedData: contactApprovalSignedData(identity.deviceId, contactId, timestamp, typeof payload.display_name_encrypted === 'string' ? payload.display_name_encrypted : ''),
        },
      });
      return false;
    }
    // 2943 D4: an unconfirmed guardian (1346) approves nothing — same bolt as
    // at the group approvals.
    if (!isVerwalterConfirmedByServer()) {
      said('guardian_not_confirmed');
      return false;
    }
    // 467: Verwalter-Public-Key auch aus der mitgelieferten `parent_public_key_jwk`
    // auflösen (self-zertifizierend), falls der Verwalter beim Kind kein Kontakt ist.
    const guardianFallback = (payload.parent_public_key_jwk && typeof payload.parent_public_key_jwk === 'object')
      ? payload.parent_public_key_jwk as JsonWebKey : null;
    const guardianKey = await resolveGuardianPublicKey(parentId, guardianFallback);
    if (!guardianKey) {
      console.warn('[297] Verwalter-Public-Key nicht auflösbar — Freigabe verworfen');
      said('no_guardian_key');
      return false;
    }
    // Der verschlüsselte Anzeigename hängt mit in der Signatur — er muss also VOR
    // der Prüfung feststehen. Ohne ihn deckte die Signatur nur child+contact+Zeit
    // ab: der Server könnte einen ECHTEN, für dieses Kind gültigen Namens-Blob aus
    // einer anderen Freigabe umhängen (Blob „Oma" an die Freigabe für „Lena"), das
    // Kind entschlüsselte ihn sauber und die Signatur bliebe gültig. Passt der Blob
    // nicht zur Signatur, wird die ganze Freigabe verworfen (fail-closed) — wie
    // beim untergeschobenen Kontakt-Schlüssel weiter unten.
    const encName = typeof payload.display_name_encrypted === 'string' ? payload.display_name_encrypted : '';
    const dataToVerify = contactApprovalSignedData(identity.deviceId, contactId, timestamp, encName);
    const valid = await verifyAnyIdentitySignature(guardianKey, signature, dataToVerify);
    if (!valid) {
      console.warn('[297] child_contact_approved mit ungültiger Signatur verworfen');
      said('bad_signature');
      return false;
    }

    // 835: Replay-Schutz gegen wieder-eingespielte alte Freigaben. Der Server kann
    // eine ECHT signierte, aber längst widerrufene Freigabe erneut durch den offenen
    // Inbox-Relay ans Kind schicken — die Signatur allein erkennt das nicht. Wir
    // merken pro Kontakt den zuletzt verarbeiteten Verwalter-Stand (Zeitstempel) und
    // verwerfen jede strikt ältere Freigabe. Der Merker überlebt das spätere Entfernen
    // des Kontakts (eigener Speicher). NACH der Signaturprüfung, damit kein
    // unsignierter Fake den Merker vergiften kann. Gleicher Zeitstempel bleibt
    // zugelassen (idempotente Wiederholung → Quittung). Siehe guardian-grant-ledger.ts.
    if (!admitGuardianGrant(contactGrantSubject(contactId), timestamp)) {
      console.warn('[835] child_contact_approved älter als der zuletzt verarbeitete Verwalter-Stand — Replay verworfen');
      said('replay');
      ackSuperseded(SORTE, parentId, contactDeliveryKey(contactId), payload.delivery_at, payload.via);
      return false;
    }
    // 1375h: Ab hier ist die Freigabe echt — die Unterschrift des Verwalters ist
    // geprüft. Genau das ist der Verlaufs-Eintrag wert: „dein Verwalter hat dir
    // einen Kontakt freigegeben, und zwar dann". WELCHEN, steht bewusst nicht
    // dabei; das bleibt beim Verwalter (368g, Weg A).
    // 5734i: a copy of a yes this page already took — acknowledge, nothing else.
    // The copies come together, so a copy that arrives while the first is
    // still being taken waits for it (`takingApprovals`) instead of running too.
    const takenKey = `${identity.deviceId}|${contactId}|${timestamp}`;
    const running = takingApprovals.get(takenKey);
    if (running) await running;
    if (takenApprovals.has(takenKey) && loadContacts().some((c) => c.deviceId === contactId) && isContactVerwalterApproved(contactId)) {
      said('acked', 'repeat');
      void sendGuardianDeliveryAck(identity, parentId, contactDeliveryKey(contactId), payload.delivery_at, payload.via);
      return true;
    }
    let endTaking: () => void = () => {};
    takingApprovals.set(takenKey, new Promise<void>((r) => { endTaking = r; }));
    try {
    recordVerifiedGuardianAction(parentId, 'contact_approval', 'approve_contact', timestamp);

    // 368c: Der Anzeigename kommt als PWCv1-Ciphertext (`display_name_encrypted`,
    // E2E vom Verwalter). Lokal mit dem eigenen Private-Key entschlüsseln. KEIN
    // Klartext-Rückfall: ein Klartext-Name wäre von der Signatur nicht gedeckt
    // (der Verwalter sendet ihn seit 811b ohnehin nicht mehr), der Server könnte
    // ihn also frei erfinden und das Kind vertraut anhand des Namens.
    //
    // 1588: Schlägt das Entschlüsseln fehl oder fehlt das Feld, bleibt der Name
    // LEER — bis dahin stand hier die Kontakt-ID, und die landete über
    // `saveContact`/`savePersistedChat` DAUERHAFT als Name beim Kind. Die rohe
    // Kennung ist nirgends ein Anzeigename (439k/711); leer ist die ehrliche
    // Form, und die Anzeige-Kaskaden lösen sie beim Rendern auf (AL-ID, sonst
    // „Unbekannt" — `menschen.ts`, `resolveKnownSenderName`). Gleiche Regel wie
    // beim Auto-Freigeben eines eigenen Verwalter-Geräts weiter unten.
    let displayName = '';
    // 3329as: did the name come from the guardian (signed, decrypted here)?
    let nameFromGuardian = false;
    const openingKey = getOpeningKey(identity);
    if (encName && openingKey) {
      try {
        const dec = await decryptGuardianSettingPayload(openingKey, identity.deviceId, encName);
        if (dec) { displayName = dec; nameFromGuardian = true; }
      } catch { said('name_not_opened'); /* → Kontakt-ID */ }
    }
    // 2943cz: an approval without the key (a guardian app from before the fix,
    // or a request forwarded without it) took the contact nowhere — the child
    // kept an anonymous stranger row for the person just released. The key this
    // device already learned from the person's own id handshake is self-
    // certifying like the delivered one (checked below either way).
    const publicKeyJwk = (payload.contact_public_key_jwk && typeof payload.contact_public_key_jwk === 'object')
      ? payload.contact_public_key_jwk as JsonWebKey : getLearnedIdentityKey(contactId);
    // 2943cz: no name in the approval → what this device knows of the person
    // (a shared group roster included). Never the placeholder (0.1.60).
    if (!displayName) displayName = resolveKnownSenderName(contactId, { withLocalNickname: false }) ?? groupRosterNameOf(contactId) ?? '';

    // 454af / 454r: ID↔Schlüssel-Bindung auch im Verwalter-Freigabe-Pfad nachrechnen.
    // Die oben geprüfte Verwalter-Signatur deckt nur child_id + contact_device_id +
    // timestamp — NICHT den mitgelieferten contact_public_key_jwk. Ein bösartiger
    // Server könnte den Schein also behalten und unter der echten Arego-ID des
    // freigegebenen Kontakts seinen EIGENEN Schlüssel unterschieben (das
    // Erstkontakt-/ECDH-Fenster aus 454e/g/p, hier schon beim Anlegen). Da die
    // Arego-ID der Fingerabdruck des Schlüssels ist (deriveDeviceIdFromJwk), fällt
    // genau das auf: stimmt der Fingerabdruck nicht mit der ID überein, die ganze
    // Freigabe verwerfen (fail-closed) statt den falschen Schlüssel zu speichern.
    // Spiegelt learnIdentityKeyFromPresence (nur volle 96-Bit-IDs gelten als
    // selbst-zertifizierend) — rein lokale Rechnung, Gegenseite muss nicht online
    // sein. Fehlt der Schlüssel ganz, bleibt es beim bisherigen Lazy-Lernen (§4.18).
    let newSeal = false;
    if (publicKeyJwk) {
      // 1949: the same arithmetic stood here by hand. It was correct — and
      // exactly the copy that drifts. Now through the one door.
      if (!(await isKeySelfCertifying(contactId, publicKeyJwk))) {
        console.warn('[454af] child_contact_approved: Kontakt-Schlüssel passt nicht zur Arego-ID — Freigabe verworfen');
        said('contact_key_mismatch');
        return false;
      }
      // 478: Schlüssel↔ID ist hier self-zertifizierend bestätigt → als gelernten
      // Identitäts-Schlüssel ablegen. Sonst findet die Rück-Anfrage unten
      // (since 3357 a pairing) keinen Empfänger-Schlüssel,
      // kann den Namen nicht sealen und landet nur blind in der Outbox — sie würde
      // erst zugestellt, wenn das Kind die Gegenseite zufällig online-werden sieht.
      // Mit dem gelernten Schlüssel sealt+liefert die Rück-Anfrage sofort.
      storeLearnedIdentityKey(contactId, publicKeyJwk, displayName || undefined);
      // 6682: what the person's app opens with, from the guardian's device; checked against their key.
      if (payload.contact_seal_cert) newSeal = await learnSealCert(contactId, publicKeyJwk, payload.contact_seal_cert).catch(() => false);
    }

    markVerwalterApproved(contactId);
    const existingContacts = loadContacts();
    const alreadyKnown = existingContacts.some(c => c.deviceId === contactId);
    // 2955gc: the release counts only when the contact really stands in the
    // list. Before, an approval without a usable key or one the store refused
    // still went on: chat row, „… hat … für dich hinzugefügt", and the ack that
    // made the guardian stop delivering — while the contact never came (4:P25).
    // Not stored → no notice, no ack; the guardian's outbox keeps delivering.
    if (!alreadyKnown && !publicKeyJwk) {
      said('contact_not_stored', 'no_key');
      return false;
    }
    // 3329as: the contact stands already, under an identifier (it came in
    // before, without a name) — the guardian's signed name takes its place.
    // A real name already there stays: it is not overwritten.
    if (alreadyKnown && nameFromGuardian) {
      const was = (existingContacts.find(c => c.deviceId === contactId)?.displayName ?? '').trim();
      if ((!was || /^AL-/i.test(was) || isDeviceId(was)) && updateContactDisplayName(contactId, displayName)) {
        said('name_updated');
      }
    }
    if (!alreadyKnown && publicKeyJwk) {
      const stored = saveContact({
        deviceId: contactId,
        displayName,
        publicKeyJwk,
        addedAt: new Date().toISOString(),
      });
      if (!stored) {
        said('contact_not_stored', 'store_refused');
        return false;
      }
      said('contact_stored');
      updateContactStatus(contactId, 'mutual');
    }
    const rid = deriveRoomId(identity.deviceId, contactId);
    const existingChat = loadPersistedChats().find(c => c.id === contactId);
    if (!existingChat) {
      savePersistedChat({
        id: contactId, name: displayName, avatarUrl: '',
        isGroup: false, lastMessage: '', roomId: rid,
        time: clockStamp(),
        sortKey: Date.now(), unreadCount: 0,
      });
    }
    // 448bd: frische Verbindung erzwingen — ein toter Pair-Room-Socket (häufig
    // direkt nach Verknüpfen/Reset) würde sonst von connect() per Early-Return
    // übersprungen, der Anruf-/Chat-Kanal käme nie hoch.
    manager.ensureFreshConnection(rid);
    setContactsVersion(v => v + 1);
    setChatListVersion(v => v + 1);
    // 483h: Empfang dem Verwalter quittieren (signiert) → er löscht die gehaltene
    // Zustellung und hört auf nachzustellen. Kein Server-Puffer mehr.
    // 1445: Nur quittieren, wenn die Übernahme WIRKLICH im Speicher gelandet
    // ist. Mit der Quittung löscht der Verwalter die gehaltene Zustellung —
    // nach einem abgelehnten Schreibvorgang wäre sie damit für immer weg
    // (**P16**, und hier hängt Kinderschutz dran).
    // 3329as: without a name the child shows an identifier — said in the probe.
    // 4014bm: a guardian's own device approved as a contact (its own approval
    // when it first reaches the child, 506/3023n) says so. Without it, that yes
    // and the yes for a stranger read as one `applied` line twice within a
    // second (4:P75); since 5734az every line also carries `Kontakt <short id>`.
    const appliedDetail = [
      ...(isClaimedGuardianDevice(contactId) || getVerwalter().includes(contactId)
        // 6460: which guardian device signed — the device itself (its own
        // auto-approval, 506) or a sister device of the same guardian (4014bm).
        // Names nobody (R2): only whether signer and contact are the same.
        ? ['Verwalter-Gerät', parentId === contactId ? 'selbst signiert' : 'Schwester signiert'] : []),
      ...(displayName ? [] : ['ohne Namen']),
      // 5734az: the time the yes was signed (UTC, as the diagnosis reads):
      // the same contact with two times is two signatures, one time twice a
      // repeat the take-once guard (5734i) should have caught.
      ...(/T(\d\d:\d\d:\d\d(?:\.\d{1,3})?)/.exec(timestamp ?? '')?.slice(1, 2).map((t) => `signiert ${t}`) ?? []),
    ].join(' · ');
    said('applied', appliedDetail || undefined);
    if (localWriteRejections() === rejectionsAtStart) {
      said('acked');
      takenApprovals.add(takenKey);
      void sendGuardianDeliveryAck(identity, parentId, contactDeliveryKey(contactId), payload.delivery_at, payload.via);
    } else {
      // The store refused a write in between: the yes is taken but not proven
      // to lie anywhere, so it is NOT acknowledged and the guardian's outbox
      // keeps delivering (**P16**). That is the state the two lines apart.
      said('not_acked');
    }
    // 1707: Die Freigabe steht jetzt — jeder Verwalter soll sie sehen und
    // zurücknehmen können, nicht nur der, der sie erteilt hat.
    const held = loadChildGuardianState().contacts[contactId];
    recordGuardianContact(contactId, true, timestamp, { name: displayName, publicKeyJwk, fresh: !alreadyKnown });
    // 437 / 3357 / 6682: the other side must hold the child too, or nothing
    // passes. It gets a pairing (the answer, if it had asked the child) and a
    // contact request under its switch for recommendation and link; on its
    // side its own level applies (below 12 its guardian decides). Released
    // again = asked again, also for a contact already here: until 6682 a
    // person whose app had dropped the first pairing could never be reached.
    // The same release comes more than once (server, guardian's outbox): one ask.
    const repeated = alreadyKnown && held?.granted === true && held.at === timestamp && !!held.answer;
    if (!repeated || newSeal) void askReleasedContact(identity, contactId, publicKeyJwk, !alreadyKnown);
    return true;
    } finally {
      takingApprovals.delete(takenKey);
      endTaking();
    }
  };

  // 454z (Weg B): Gegenstück zu applyApprovedContact — der Verwalter nimmt einen
  // Kontakt für dieses Kind zurück (Freigabe widerrufen / Kontakt entfernt /
  // blockiert). Das Kind prüft dieselbe Verwalter-Signatur-Echtheit wie bei der
  // Freigabe (der offene Inbox-Relay authentifiziert den Absender nicht) und
  // entfernt den Kontakt dann lokal: damit fällt er aus `aregoland_contacts`, und
  // das Empfänger-Gate (shouldDropIncomingFrom) verwirft jeden weiteren Anruf/jede
  // Nachricht dieses Kontakts SOFORT. Still — Kind-Konten zeigen keine Anzeige (454ay).
  const handleChildContactRevoked = (msg: any): void => {
    void (async () => {
      if (!identity) return;
      const contactId = typeof msg?.contact_device_id === 'string' ? msg.contact_device_id : null;
      if (!contactId || contactId === identity.deviceId) return;
      const parentId = typeof msg?.parent_id === 'string' ? msg.parent_id : null;
      const signature = typeof msg?.signature === 'string' ? msg.signature : null;
      const timestamp = typeof msg?.timestamp === 'string' ? msg.timestamp : null;
      if (typeof msg?.child_id === 'string' && msg.child_id !== identity.deviceId) return;
      if (!parentId || !signature || !timestamp) {
        console.warn('[454z] child_contact_revoked ohne Signatur verworfen');
        return;
      }
      if (!isMyGuardianDevice(parentId)) {
        console.warn('[454z] child_contact_revoked von Nicht-Verwalter verworfen');
        return;
      }
      const revokeFallback = (msg?.parent_public_key_jwk && typeof msg.parent_public_key_jwk === 'object')
        ? msg.parent_public_key_jwk as JsonWebKey : null;
      const guardianKey = await resolveGuardianPublicKey(parentId, revokeFallback);
      if (!guardianKey) {
        console.warn('[454z] Verwalter-Public-Key nicht auflösbar — Widerruf verworfen');
        return;
      }
      const dataToVerify = identity.deviceId + 'revoke_contact_child' + contactId + timestamp;
      const valid = await verifyAnyIdentitySignature(guardianKey, signature, dataToVerify);
      if (!valid) {
        console.warn('[454z] child_contact_revoked mit ungültiger Signatur verworfen');
        return;
      }
      // 835: Denselben Stand-Merker wie die Freigabe fortschreiben. Der Widerruf trägt
      // einen frischen Verwalter-Zeitstempel (relayRevokeFor erzeugt ihn bei jeder
      // Zustellung neu) und ist damit IMMER neuer als die Freigabe, die er aufhebt —
      // er hebt den Merker an, sodass eine danach wieder-eingespielte alte Freigabe
      // strikt älter ist und verworfen wird. Ein strikt älterer Widerruf (Replay eines
      // alten Entzugs, den eine neuere Freigabe längst überholt hat) wird hier ebenso
      // verworfen, sonst könnte der Server einen re-freigegebenen Kontakt per altem
      // Widerruf wieder entfernen. Nach der Signaturprüfung. Siehe guardian-grant-ledger.ts.
      // 2943 D14: from 12 the child decides its contacts itself (987) — a
      // guardian revoke removes nothing any more. It is still ACKED below, or
      // the guardian's device would keep re-sending it until the link ends.
      // 4616c (Aras 4690h): the guardian learns what became of the revoke —
      // removed (the plain ack), `self` (from 12 nothing is removed) or
      // `failed` (it did not land here: the guardian keeps it and sends it
      // again). Never a silent drop of a revoke from a proven guardian.
      let outcome: '' | 'self' | 'failed' = '';
      if (isChildSelfDetermined()) {
        outcome = 'self';
      } else {
      const rejectionsAtStart = localWriteRejections();
      if (!admitGuardianGrant(contactGrantSubject(contactId), timestamp)) {
        // A newer guardian state already stands here; the next delivery
        // carries a fresh stamp and tries again — the guardian sees it waits.
        console.warn('[835] child_contact_revoked älter als der zuletzt verarbeitete Verwalter-Stand — Replay verworfen');
        outcome = 'failed';
      } else {
      // Echt: Kontakt + Genehmigung + Chat lokal entfernen. removeContact räumt
      // Verifikation/Notizen mit weg und meldet die Entfernung per device-sync an
      // die eigenen Geräte des Kindes.
      unmarkVerwalterApproved(contactId);
      removeContact(contactId, 'revoke');
      removePersistedChat(contactId);
      setContactsVersion(v => v + 1);
      setChatListVersion(v => v + 1);
      // 1707: Die Rücknahme gilt für jeden Verwalter — auch der, der die
      // Freigabe erteilt hat, soll sehen, dass sie weg ist.
      recordGuardianContact(contactId, false, timestamp);
      // 1445 / P16: only a removal that landed in the store is reported as done.
      if (localWriteRejections() !== rejectionsAtStart) outcome = 'failed';
      }
      }
      // 454cx (Hold-und-Pull): dem Verwalter quittieren, dass der Widerruf angekommen
      // ist — danach hört sein Gerät auf, ihn erneut zuzustellen. Auch bei einer
      // Wieder-Zustellung (Kontakt schon weg) wird quittiert, damit der gehaltene
      // Eintrag wegfällt. Reine Relay-Vermittlung, kein Server-Speicher.
      // 454dc: Quittung SIGNIERT (sonst könnte ein bösartiger Kontakt eine gefälschte
      // Quittung schicken und den Widerruf beim Verwalter dauerhaft unterdrücken —
      // fail-OPEN). Der Verwalter rechnet den mitgelieferten Kind-Schlüssel gegen die
      // Kind-ID nach und prüft die Signatur (handleContactRevokedAck).
      const ackTs = new Date().toISOString();
      const revokeAt = revokeDeliveryAt(msg?.delivery_at); // 2943 D11: bind the ack to the package
      let ackSig: string;
      try {
        ackSig = await signData(getSigningKey(identity), contactRevokeAckSignedData(identity.deviceId, contactId, ackTs, revokeAt, outcome));
      } catch {
        return; // ohne Signatur nicht quittieren — der Verwalter würde sie ohnehin verwerfen
      }
      relayToInbox(parentId, {
        type: 'child_contact_revoked_ack',
        child_id: identity.deviceId,
        contact_device_id: contactId,
        child_public_key_jwk: identity.publicKeyJwk,
        signature: ackSig,
        timestamp: ackTs,
        ...(revokeAt ? { delivery_at: revokeAt } : {}),
        ...(outcome ? { outcome } : {}),
      });
    })();
  };

  // Kind-Eltern-Verknuepfung — Toast anzeigen (Dedup: nur einmal pro child_id/parent_id)
  const handleChildLinked: ChildActionHandlers['handleChildLinked'] = (msg, opts) => {
    const dedupKey = `child_linked_${msg.child_id ?? ''}_${msg.parent_id ?? ''}`;
    if (sessionMark.has(dedupKey)) return; // Bereits verarbeitet
    // 2943 D13: the mark is set only for a frame this device actually takes —
    // a forged one with the right ids must not swallow the real one after it.
    // A relink also lifts the unlink mark, so a later unlink is seen again.
    // 2955cf: on the guardian side the own account vouches for the child until
    // the linked-children cache has caught up (see the listener's branch).
    const myChild = (id: unknown) => typeof id === 'string' && (isMyChild(id) || (opts?.serverConfirmedChild === true && id === msg.child_id));
    const linkedTakes = (msg.role === 'child' && typeof msg.parent_id === 'string' && isGuardianAnchored(msg.parent_id))
      || (msg.role === 'parent' && myChild(msg.child_id));
    if (linkedTakes) {
      sessionMark.set(dedupKey);
      if (typeof msg.child_id === 'string') sessionMark.drop(`child_unlinked_${msg.child_id}`);
    }

    if (msg.role === 'child' && msg.parent_id) {
      // 834: Verwalter lokal speichern — aber nur mit OUT-OF-BAND bezeugtem Anker.
      // role:'child' geht laut Server nur an das Gerät, dessen Bitte gerade
      // bestätigt wurde (es hat also gescannt/getippt und dabei verankert); eine
      // nicht-bezeugte ID wird verworfen und still geloggt (Server = Bote).
      if (isGuardianAnchored(msg.parent_id)) {
        setKindStatus(msg.parent_id);
        // 1353d: HIER wird das Konto zum Kind-Konto — nicht mehr beim Scannen.
        // Der Scan legt nur eine Bitte an (`requestGuardianLink`); erst die
        // Bestätigung des Verwalters trägt die Verknüpfung ein, und dieser Push
        // ist ihre Quittung. Die wartende Bitte ist damit erledigt.
        clearPendingChildLink(msg.parent_id);
        // 1353c: Die Stufe fällt nur, wenn sie UNTER 12 liegt — genau die Regel,
        // die der Server beim Verknüpfen fährt (`fsk_stufe < 12`, wie im
        // Gegenstück /child-unlink). Ein Konto ab 12 behält seine Stufe und damit
        // sein Recht, den Verwalter selbst wieder zu entfernen (987/987k).
        // Darunter gilt der sicherste Zustand (**P1**); die Stufe setzt der
        // Verwalter. Der Konto-Anker bleibt stehen — er ist der Treffpunkt fürs
        // Gerät-Koppeln, keine Alters-Aussage.
        const currentFsk = loadFsk();
        if ((currentFsk?.level ?? 0) < 12) {
          saveFsk({
            level: 0,
            verified: false,
            verifiedAt: null,
            method: null,
            eudiHash: currentFsk?.eudiHash ?? null,
          });
        }
        // 755: dem frisch verknüpften Kind seinen Konto-Anker geben, damit es
        // später ein zweites Gerät koppeln kann. Läuft erst jetzt — die Funktion
        // prüft `isChildAccount()`, und das gilt erst nach `setKindStatus`.
        void ensureChildAccountAnchor();
        // 2955ec: `setKindStatus` just dropped the stored `guardian_confirmed`;
        // without it every approval of this guardian is refused until the next
        // reconnect (2943 D4). Ask my own account now, and once it says yes,
        // pull what the guardian may already have sent in that gap — an
        // approval refused here is not acked and waits in his outbox.
        const me = identity ?? loadIdentity();
        const linkedGuardian = msg.parent_id;
        if (me) {
          void askUntilAnswered(() => askOwnGuardianConfirmed(me)).then((confirmed) => {
            if (confirmed === null) return;
            setVerwalterConfirmed(confirmed);
            if (confirmed) relayToInbox(linkedGuardian, { type: 'child_pull_guardian_settings', child_id: me.deviceId });
          });
        }
      } else {
        console.warn('[834] child_linked-Verwalter ohne bezeugten Anker verworfen:', msg.parent_id);
      }
    }

    // 1375r: Ich bin Verwalter und ein GERÄT meines Kindes ist neu dazugekommen.
    // Liegen für seine anderen Geräte noch Verlaufs-Notizen offen — typisch,
    // wenn das alte Handy verloren ging und nie wieder online geht —, werden sie
    // an dieses Gerät neu gebunden. Nur vormerken: das Umhängen braucht eine
    // Unterschrift, und die kann gerade scheitern.
    //
    // Der Auslöser hängt HIER und nicht an der Ersatz-Karte: Ein Ersatzgerät
    // kann auf mehr als einem Weg dazukommen, und eine Regel an der Aufrufstelle
    // wird beim nächsten Weg vergessen (die Lehre aus 1375o).
    if (msg.role === 'parent' && typeof msg.child_id === 'string' && msg.child_id && myChild(msg.child_id)) { // 2943 D13
      markDeviceForAuditRebind(msg.child_id);
    }

    // Automatisch als Kontakte verknüpfen — eigene Identität an Gegenseite senden
    //
    // 1301e: NUR AN EINE GEGENSEITE, DIE ICH SCHON KENNE. Bis hierher lief dieser
    // Block ohne jede Schranke — auch dann, wenn der `role: 'child'`-Zweig oben
    // die Verknüpfung gerade wegen eines fehlenden Ankers VERWORFEN hatte (834).
    // Ein Fremder schickte also `child_linked` mit frei gewählter Kennung, und
    // dieses Gerät schickte ihm daraufhin seinen eigenen Share-Payload:
    // Geräte-Kennung, öffentlicher Schlüssel, Anzeigename. Der Rahmen fragte
    // nach, und die App antwortete.
    //
    // Gefragt wird jetzt dieselbe lokale Quelle wie oben — je nach Richtung der
    // bezeugte Verwalter-Anker oder die eigene Kind-Liste. Beide stehen lokal und
    // sind von der Leitung aus nicht beschreibbar.
    const currentId = identity ?? loadIdentity();
    if (currentId) {
      const targetId = msg.role === 'parent' ? msg.child_id : msg.parent_id;
      const zielIstBekannt = msg.role === 'parent'
        ? myChild(msg.child_id)
        : (typeof msg.parent_id === 'string' && isGuardianAnchored(msg.parent_id));
      if (!zielIstBekannt) {
        console.warn('[1301e] child_linked: Gegenseite weder eigenes Kind noch bezeugter Verwalter — kein Share hinaus');
        return;
      }
      if (targetId) {
        // 448ax/1859: several attempts over ~22 s on my own proven line; the
        // server delivers the card attested, only for a guardian–child pair.
        // 2955eb: the guardian also hands it over on its child's pull
        // (`family-card.ts`), so a reload in this window loses nothing.
        handFamilyCardAtLink(targetId, currentId);
      }
    }

    showAppToast({
      text: msg.role === 'parent'
        ? i18n.t('guardianNotice.childLinkedParent')
        : i18n.t('guardianNotice.childLinkedChild'),
      type: 'success',
      durationMs: 4000,
    });

    // Aufgabe 79: Verwalter-Seite — Kinderliste im FamilyTab live nachladen,
    // damit ein auf einem anderen Gerät verknüpftes Kind sofort erscheint.
    if (msg.role === 'parent') {
      window.dispatchEvent(new CustomEvent('aregoland-family-refresh'));
    }
  };

  // 417k: Verwalter hat die Verknüpfung zu einem Kind gelöst.
  //  - Verwalter-Seite (msg.child_id): Kind aus Cache + Profil entfernen, Liste
  //    auffrischen.
  //  - Kind-Seite (msg.parent_id): den Verwalter lokal entfernen; bleibt keiner
  //    übrig, ist das Konto kein Kind-Konto mehr.
  const handleChildUnlinked: ChildActionHandlers['handleChildUnlinked'] = (msg, opts) => {
    const me = identity?.deviceId ?? loadIdentity()?.deviceId;
    if (msg.child_id && msg.child_id !== me) {
      // 1301e: dieselbe lokale Schranke wie bei den Geschwister-Zweigen.
      if (!isMyChild(msg.child_id)) {
        console.warn('[1301e] child_unlinked nennt kein eigenes Kind — verworfen');
        return;
      }
      const dedupKey = `child_unlinked_${msg.child_id}`;
      if (sessionMark.has(dedupKey)) return;
      sessionMark.set(dedupKey);
      // Re-Link-Toast nach einem späteren Neu-Verknüpfen wieder zulassen
      // (Verwalter-Push trägt keine parent_id → Dedup-Key endet auf „_").
      sessionMark.drop(`child_linked_${msg.child_id}_`);
      // 1375af: ZUERST — und ausdruecklich VOR `removeLinkedChildFromCache`.
      // Der Abschied sammelt die noch offenen Verlaufs-Notizen ein, raeumt dann
      // die Outbox (483h) und stellt sie danach zu. Ohne den Cache liessen sich
      // weder die Geraete des Kindes noch seine AL-ID aufloesen — der
      // synchrone Teil der Funktion laeuft darum fertig, bevor es hier weitergeht.
      // Das gilt auch hier, wo das KIND den Verwalter entfernt hat: dort zaehlt es
      // am meisten.
      const abschiedIdentity = identity ?? loadIdentity();
      if (abschiedIdentity) {
        void farewellAuditAndClear(abschiedIdentity, getSigningKey(abschiedIdentity), msg.child_id);
      } else {
        clearGuardianDeliveriesForChild(msg.child_id);
      }
      // 1589: Die Geraete des Kindes einsammeln, SOLANGE der Cache noch steht —
      // aus demselben Grund wie der Abschied darueber. Ein Kind hat oft mehrere
      // Geraete (gleiche `group_id`); nach `removeLinkedChildFromCache` waeren
      // die Geschwister-Kennungen nicht mehr aufloesbar, und genau die sind es,
      // die Aras als „deren Alte Geraete" in der Gruppen-Auswahl gesehen hat.
      const alle = loadLinkedChildren();
      const meineGruppe = alle.find((c) => c.childId === msg.child_id);
      const gruppe = meineGruppe?.groupId ?? msg.child_id;
      const kindGeraete = alle
        .filter((c) => (c.groupId ?? c.childId) === gruppe)
        .map((c) => c.childId);

      removeLinkedChildFromCache(msg.child_id);
      removeChildProfile(msg.child_id);
      // 2943 D14: the call-target override for this child is stale now.
      for (const id of new Set([msg.child_id, ...kindGeraete])) clearGuardianTarget(id);
      // 1589 (Support #122 / 1596): „Entfernt" muss entfernt heissen. Bis hier
      // raeumte dieser Weg nur Verwalter-Cache und Kind-Profil — die
      // KONTAKT-Zeilen des Kindes blieben liegen, eine je Geraet, und standen
      // weiter in jeder Menschen-Auswahl (`NewGroupModal` liest `loadContacts`).
      // Aras: „getrennt aber die Daten sind immer noch da" (**R6**), und
      // versteckt statt weg ist kein Schutz (**S12**). Die Loesch-Notiz aus
      // `removeContact` haelt sie auch auf den Schwester-Geraeten unten.
      const meinGeraet = abschiedIdentity?.deviceId ?? null;
      purgePersonLocally(msg.child_id, { meDeviceId: meinGeraet, zusaetzlicheIds: kindGeraete });
      window.dispatchEvent(new CustomEvent('aregoland-family-refresh'));
      window.dispatchEvent(new CustomEvent('aregoland-contacts-changed'));
      showFlashToast(i18n.t('guardianNotice.aboutChild.removed'), 'blue');
      return;
    }
    if (msg.parent_id) {
      // 1588: Den Namen VOR `removeVerwalter` holen. Danach steht der Mensch
      // nicht mehr in `getVerwalter()`, und der dritte Anlauf von `guardianName`
      // („es gibt nur einen — dann war er es") liefe ins Leere.
      const wer = guardianWho(msg.parent_id);
      // 2943 D13: lift this link's session mark, or a relink to the same
      // guardian in this session is swallowed as „already seen" (the child-side
      // frame may or may not carry child_id, so both key forms go).
      sessionMark.drop(`child_linked_${me ?? ''}_${msg.parent_id}`);
      sessionMark.drop(`child_linked__${msg.parent_id}`);
      removeVerwalter(msg.parent_id);
      clearGuardianTarget(msg.parent_id); // 2943 D14: stale call-target override
      // 1725: Gelöst ist gelöst — auch ein hier nur vermerkter Verwalter.
      forgetDroppedGuardian(msg.parent_id);
      // 1353j: Die wartenden Bitten werden hier BEWUSST NICHT geräumt, obwohl der
      // Server sie nach einem Lösen abweist (`link_request_spent`). `child_unlinked`
      // ist unauthentifiziert (siehe direkt darunter) — ein gefälschter Push
      // könnte sonst jede laufende Verknüpfungs-Bitte wegwerfen, und anders als
      // der Verwalter-Stand heilt eine weggeworfene Bitte sich nicht von selbst:
      // das Kind müsste neu scannen. Geräumt wird darum nur dort, wo wir die
      // Antwort des Servers selbst in der Hand haben (`handleRemoveGuardian` im
      // FamilyTab). Bleibt eine Bitte stehen, verfällt sie spätestens mit ihrer
      // 24-Stunden-Frist.
      // 834: Den bezeugten Anker bewusst NICHT entfernen (Anker ist wachstums-only).
      // child_unlinked ist unauthentifiziert; würde es den Anker löschen, könnte ein
      // gefälschtes Lösen ein Kind dauerhaft ent-sperren (kein Selbst-Heilen mehr
      // über das nächste auth_ok). Das echte Lösen wirkt darüber, dass der Server
      // die ID nicht mehr in guardians meldet, nicht über das Anker-Löschen.
      // Gruppen bleiben stehen (Aras 1039b): seit dem Familien-Rückbau gibt es
      // keine automatisch gebildete Familien-Gruppe mehr, die mit der Verknüpfung
      // fiele — eine Gruppe hat ein Mensch angelegt, und wer da raus will, tritt
      // aus oder wird entfernt wie in jeder anderen Gruppe auch.
      // Rück-Sperre (441l): War das der letzte Verwalter, fällt das Konto zurück
      // in den stummen, unbestätigten Zustand (verified=false) — sonst behielte
      // ein gelöstes Kind seine vom Verwalter gesetzte FSK-Stufe. Eine eigene
      // EUDI-Bestätigung bleibt erhalten (relockAfterGuardianLoss prüft das).
      // 2943 C3: and only when the server itself no longer holds any guardian
      // for this account — a local list that misses a co-guardian must not unlock.
      if (getVerwalter().length === 0 && opts?.serverStillChild !== true) {
        relockAfterGuardianLoss();
        // 989: Ohne Verwalter gibt es niemanden mehr, der etwas gesetzt haben
        // kann — die Sperr-Merker weg, sonst nennt ein Hinweis später einen
        // Namen, der nichts mehr zu sagen hat.
        clearGuardianLocks();
        // 1979f: … und dasselbe für ein aufgehobenes Paket, das diese Fassung
        // nicht lesen konnte. Es käme nie wieder (die Outbox, die es hielt, ist
        // mit der Verknüpfung weg), sein Satz stünde aber bis zu 30 Tage weiter
        // da und verspräche eine Übernahme, die nicht mehr kommt (**R6**).
        clearUnreadableGuardianSettings();
      }
      window.dispatchEvent(new CustomEvent('aregoland-family-refresh'));
      showFlashToast(i18n.t('guardianNotice.linkEnded', { who: wer }), 'blue');
    }
  };

  // 2943: `child_action_request`/`child_action_response` are gone — no sender
  // existed anywhere, and a forged request put attacker text with Allow/Deny
  // (hardcoded German) on the guardian's screen. The server still drops both
  // names on the relay (RELAY_SERVER_ONLY_TYPES).

  // Verwalter: Kind hat FSK hochgestuft
  const handleChildFskUpgraded: ChildActionHandlers['handleChildFskUpgraded'] = (msg) => {
    // 1301e: Der Rahmen muss ein Kind nennen, das WIRKLICH meines ist. Gefragt
    // wird die eigene Verwalter-Liste (`isMyChild`), nicht der Rahmen — dieselbe
    // Zeile, die die signatur-geprüften Geschwister-Zweige dieser Datei ohnehin
    // ziehen; die Anzeige-Zweige haben sie nur nie gezogen. Sie beweist den
    // Absender nicht, aber sie nimmt jedem Fremden die frei gewählte Kind-Kennung
    // aus der Hand: wer hier etwas anzeigen will, muss den Namen eines echten
    // Kindes dieses Verwalters treffen.
    if (typeof msg.child_id !== 'string' || !isMyChild(msg.child_id)) {
      console.warn('[1301e] child_fsk_upgraded nennt kein eigenes Kind — verworfen');
      return;
    }
    showFlashToast(i18n.t('guardianNotice.aboutChild.fskUpgraded', { fsk: msg.new_fsk }), 'blue', { durationMs: 5000 });
  };

  // Kind: Vollständiges Profil-Sync vom Verwalter
  const handleChildProfileSync: ChildActionHandlers['handleChildProfileSync'] = async (msg, _ws) => {
    const rejectionsAtStart = localWriteRejections(); // 1445: siehe applyApprovedContact
    if (!identity) return;
    // 368h: Das Kind-Profil kommt Ende-zu-Ende (PWCv1) über `encrypted_profile`,
    // empfänger-gebunden für genau dieses Konto verschlüsselt. Lokal mit dem
    // eigenen privaten Schlüssel entschlüsseln.
    //
    // 1301d: DER KLARTEXT-RÜCKFALL IST WEG. `msg.profile` war laut eigenem
    // Kommentar „nur als Übergang für evtl. in-flight Alt-Nachrichten
    // zugelassen" — der Übergang ist lange vorbei, und er kostete: dieser Weg
    // brauchte GAR KEINEN Schlüssel. Wer die Geräte-Kennung eines Kindes kannte,
    // schrieb ihm über den offenen Inbox-Relay Vor-, Nach- und Spitznamen,
    // Status, Adressen und Kontakt-Einträge ins Profil — ohne irgendetwas zu
    // besitzen. Der verschlossene Weg daneben ist kein Nachweis des ABSENDERS
    // (**S13**, siehe `guardian-setting-admission.ts`), aber er verlangt
    // wenigstens den öffentlichen Schlüssel des Ziels; der Klartext-Weg verlangte
    // nichts.
    //
    // Was es kostet: ein Paket eines sehr alten Absenders wird nicht mehr
    // übernommen und nicht quittiert. Die Verwalter-Outbox (483l) hält je Kind
    // und Schlüssel nur EINEN Stand — der nächste echte Profil-Sync ersetzt ihn.
    if (typeof msg.encrypted_profile !== 'string' || !msg.encrypted_profile) {
      console.warn('[1301d] child_profile_sync ohne verschlossenes Profil verworfen');
      return;
    }
    const openingKey = getOpeningKey(identity);
    if (!openingKey) return;
    let profile: any;
    try {
      const json = await decryptGuardianSettingPayload(
        openingKey, identity.deviceId, msg.encrypted_profile,
      );
      profile = JSON.parse(json);
    } catch {
      // 4133: Der Umschlag geht mit dem eigenen Schlüssel nicht auf — gesiegelt
      // auf einen Schlüssel, den dieses Gerät nicht hält (auf einem Gerät mit
      // Hardware-Identität: auf den Identitäts- statt den Siegel-Schlüssel,
      // 2952). Bisher endete das hier still: keine Quittung, keine Absage, kein
      // Eintrag. Der Verwalter stellte dieselben Bytes tagelang neu zu, und der
      // Name kam beim Kind nie an — sein geteiltes Profil trug keinen, seine
      // Kontakte sahen nur die AL-ID (Aras, Mia). Wie bei einer Einstellung
      // (3356b) geht jetzt die Absage zurück: der Verwalter hört auf, zeigt das
      // X an der Zeile und siegelt beim „Erneut senden" auf den Schlüssel, den
      // er dann kennt.
      logGuardianAnswerIn('child_profile_sync', 'apply_null · unopened');
      if (msg.child_id === identity.deviceId && typeof msg.from === 'string' && msg.from) {
        void refuseGuardianDelivery(identity, { guardianId: msg.from, key: childProfileDeliveryKey(identity.deviceId), deliveryAt: msg.delivery_at, reason: 'unreadable' });
      }
      return;
    }
    if (!profile || typeof profile !== 'object') return;
    const isMe = msg.child_id === identity.deviceId;
    // 987: Ab FSK 12 ändert nur noch das Kind selbst sein Profil (Name, Bild,
    // Status, Adressen) — ein Verwalter-Sync fürs EIGENE Konto wird verworfen.
    if (isMe && isChildSelfDetermined()) {
      console.warn('[987] child_profile_sync verworfen — ab FSK 12 ändert nur das Kind selbst sein Profil');
      ackSelfDetermined(msg.from, childProfileDeliveryKey(msg.child_id), msg.delivery_at, msg.via); // 2943 D13
      return;
    }
    // 1707: Der Setz-Zeitpunkt des Verwalters reist im Profil mit. Ohne ihn
    // (Absender vor 1707) gilt der Empfang als Zeitpunkt.
    const profileAt = typeof profile.updatedAt === 'string' && Number.isFinite(Date.parse(profile.updatedAt))
      ? profile.updatedAt : new Date().toISOString();
    let stored = false;
    let superseded = false;
    const fromGuardianId = typeof msg.from === 'string' ? msg.from : '';
    if (isMe && profile.reportOnly === true) {
      // 1707: Ein Verwalter-Gerät reicht ein Profil von vor dem Umbau nach —
      // nur als MELDUNG an die anderen Verwalter (`resendLegacyProfileForReport`).
      // Das eigene Profil bleibt unberührt: übernommen wurde es, als es damals
      // ankam, und was das Kind seither selbst geändert hat, bleibt stehen.
      // Festgehalten wird es nur, wenn noch kein Verwalter-Profil gehalten ist —
      // eines seit dem Umbau ist ohnehin neuer. Kein Hinweis ans Kind: für es
      // ändert sich nichts.
      const held = holdsGuardianProfile() || recordGuardianProfile(profile, profileAt);
      if (held && fromGuardianId && localWriteRejections() === rejectionsAtStart) {
        void sendGuardianDeliveryAck(identity, fromGuardianId, childProfileReportDeliveryKey(msg.child_id), msg.delivery_at, msg.via); // 2943 D11
      }
      return;
    }
    if (!isMe) {
      // 1707: Hier stand der Zweig „Ich bin der andere Verwalter" — ein Profil,
      // das ein Verwalter für den ZWEITEN Verwalter verschlüsselt hatte. Er kam
      // gemessen nie an (1707c: der Absender hatte den Schlüssel des anderen
      // gar nicht), und über den offenen Relay nahm er von jedem an, der den
      // öffentlichen Schlüssel des Verwalters kannte, ein Profil für dessen
      // Kind. Der zweite Verwalter bekommt das Profil jetzt vom KIND, geprüft
      // an dessen Unterschrift (`child-guardian-state.ts`).
      return;
    }
    if (isGuardianProfileOutdated(profileAt)) {
      // Ein anderer Verwalter hat danach schon gesetzt, und das steht hier. Das
      // ältere Profil wird nicht übernommen — aber quittiert, sonst stellt der
      // Absender es endlos weiter zu. Was er stattdessen sieht, meldet dieses
      // Gerät ihm zurück.
      stored = true;
      superseded = true;
    } else {
      // Ich bin das Kind — Profil übernehmen
      try {
        // Bestehendes Profil robust lesen — defektes JSON darf das Sync nicht abbrechen.
        let current: Record<string, unknown> = {};
        try { current = JSON.parse(readLocal('aregoland_profile') ?? '{}'); } catch { current = {}; }
        const p = profile;
        if (p.firstName !== undefined) current.firstName = p.firstName;
        if (p.lastName !== undefined) current.lastName = p.lastName;
        if (p.nickname !== undefined) current.nickname = p.nickname;
        if (p.status !== undefined) current.status = p.status;
        if (p.addresses !== undefined) current.addresses = p.addresses;
        if (p.socialLinks !== undefined) current.socialLinks = p.socialLinks;
        if (p.contactEntries !== undefined) current.contactEntries = p.contactEntries;
        // Kernfelder zuerst OHNE Avatar speichern — ein großes Avatar-Base64 darf
        // bei knappem Speicher (Quota) nicht Name/Kontaktdaten mitreißen.
        writeLocal(PROFILE_KEY, JSON.stringify(current));
        const idRaw = readLocal('aregoland_identity');
        if (idRaw) {
          const id = JSON.parse(idRaw);
          const fullName = [p.firstName, p.lastName].filter(Boolean).join(' ');
          if (fullName) id.displayName = fullName;
          writeLocal(IDENTITY_STORAGE_KEY, JSON.stringify(id));
        }
        stored = true;
        // Avatar separat nachziehen — schlägt das fehl (Quota), bleiben die
        // Kernfelder dennoch dauerhaft gespeichert.
        if (p.avatarBase64 !== undefined) {
          try {
            current.avatarBase64 = p.avatarBase64;
            writeLocal(PROFILE_KEY, JSON.stringify(current));
          } catch { /* Avatar zu groß — Kernprofil bleibt erhalten */ }
        }
        window.dispatchEvent(new Event('aregoland-profile-updated'));
        // 1707: festhalten, was ein Verwalter gesetzt hat — und nur das —, damit
        // jeder Verwalter es sieht, nicht nur der, der es geschickt hat.
        recordGuardianProfile(p, profileAt);
      } catch { /* Kernschreibvorgang fehlgeschlagen — kein ACK; Verwalter-Outbox (483l) stellt erneut zu */ }
    }
    // 483l: ACK erst NACH erfolgreichem lokalem Speichern — jetzt SIGNIERT direkt
    // ans Verwalter-Gerät (guardian_delivery_ack), nicht mehr an den Server (der
    // Server-Puffer pending_child_sync ist ausgebaut). Der Verwalter prüft die
    // Signatur und löscht daraufhin die lokal gehaltene Zustellung. Schlägt das
    // Speichern fehl, bleibt die Outbox des Verwalters erhalten und der Backoff/
    // Kind-Pull holt den Sync beim nächsten Mal nach. Der zweite Verwalter quittiert
    // ebenfalls (No-op beim Sender, da nur das Kind gehalten wird).
    const fromGuardian = typeof msg.from === 'string' ? msg.from : '';
    logGuardianAnswerIn('child_profile_sync', stored ? (superseded ? 'applied · superseded' : 'applied') : 'apply_null');
    if (stored && fromGuardian && localWriteRejections() === rejectionsAtStart) {
      void sendGuardianDeliveryAck(identity, fromGuardian, childProfileDeliveryKey(msg.child_id), msg.delivery_at, msg.via); // 2943 D11
      logGuardianAnswerIn('child_profile_sync', 'acked');
    }
    if (stored && !superseded) {
      showFlashToast(i18n.t('guardianNotice.profileUpdated', { who: guardianWho(fromGuardian) }), 'blue');
    }
  };

  // Verwalter: Kind hat seinen Spitznamen geändert (2941: nur noch über die
  // verschlossene Bridge, nur Kinder unter FSK 12) — oder die AL-ID des Kindes
  // hat gewechselt (1042a). Beides sind verschiedene Wege:
  //  - Spitzname: `handleChildProfileEditSealed`, aufgerufen aus
  //    `handleGuardianRelay` (Umschlag geöffnet, Kind-Kennung gegen die eigene
  //    Kind-Liste geprüft).
  //  - AL-ID-Hinweis: der Klartext-Rahmen des Servers (`notifyGuardiansOfAlIdChange`).
  //    Profil-Felder in einem Klartext-Rahmen werden NICHT mehr übernommen — der
  //    Server liest sie nicht mehr mit und gibt sie nicht mehr weiter.
  const handleChildProfileSelfEdit: ChildActionHandlers['handleChildProfileSelfEdit'] = (msg) => {
    // 1859: The frame is the server's (the gate let only an attested one in),
    // and it names a child — which must be one of mine.
    if (typeof msg.child_id !== 'string' || !isMyChild(msg.child_id)) {
      console.warn('[1859] child_profile_self_edit nennt kein eigenes Kind — verworfen');
      return;
    }
    // 3023: ab 12 kein Hinweis an den Verwalter (Aras 3022 Q27) — der Server
    // schickt ihn dann nicht mehr; das hier hält einen Rahmen eines älteren
    // Servers ab.
    if (isLinkedChildSelfDetermined(msg.child_id)) return;
    // 1042a: Die AL-ID ist der Ersatz-Anzeigename. Heißt das Kind auf einmal
    // anders, muss der Verwalter das mitbekommen — mit der neuen ID im Satz.
    // Gespeichert wird hier nichts: die angezeigte Kind-AL-ID kommt aus
    // `linkedChildren` vom Server und zieht beim nächsten Anmelden von selbst nach.
    const neueAlId = typeof msg.profile?.alId === 'string' ? msg.profile.alId.trim() : '';
    if (!neueAlId) {
      console.warn('[2941] child_profile_self_edit ohne AL-ID im Klartext — Profil-Felder nur noch über die Bridge, verworfen');
      return;
    }
    // 1042f: Der Name des Kindes gehört in den Satz.
    const wer = getChildDisplayName(msg.child_id);
    showFlashToast(i18n.t('guardianNotice.aboutChild.newAlId', { name: wer, alId: neueAlId }), 'blue', { durationMs: 6000 });
  };

  // 2941: Verwalter — der Spitzname eines Kindes unter FSK 12, aus der
  // verschlossenen Bridge. Die Kennung des Kindes kam vom Server (angemeldete
  // Sitzung) und steht gegen die eigene Kind-Liste; Quittung gibt es keine
  // (kein relay_id: der Hinweis wartet nirgends).
  const handleChildProfileEditSealed = (payload: Record<string, unknown>): boolean => {
    const childId = typeof payload.child_id === 'string' ? payload.child_id : '';
    if (!childId || !isMyChild(childId)) {
      console.warn('[2941] child_profile_self_edit (Bridge) nennt kein eigenes Kind — verworfen');
      return false;
    }
    // 3023: ab 12 entscheidet das Kind allein über sein Profil, und nichts davon
    // geht an den Verwalter; das Kind-Gerät schickt es dann nicht (2941).
    if (isLinkedChildSelfDetermined(childId)) return true;
    if (typeof payload.nickname !== 'string') return false;
    const nickname = payload.nickname.trim().slice(0, 64);
    // 2943 D3: the nickname only when the child may set it itself (the
    // guardian's switch) — asked from the server for MY account (owner proof).
    // A child's device that sends it without the switch is not believed;
    // unknown keeps the guardian's nickname.
    const me = identity ?? loadIdentity();
    if (!me) return false;
    void askChildNicknameSelfEdit(me, childId).then((may) => {
      if (may !== true) {
        console.warn('[2943] child_profile_self_edit (Bridge): Spitzname nicht freigegeben — verworfen');
        return;
      }
      try {
        // 368i: über den Device-Sync-Chokepoint speichern (lokal + Cache + Geräte).
        persistChildProfile(childId, { updatedAt: new Date().toISOString(), nickname });
        window.dispatchEvent(new Event('aregoland-child-profile-updated'));
      } catch {
        return;
      }
      showFlashToast(i18n.t('guardianNotice.aboutChild.profileEdited'), 'blue');
    }).catch(() => {});
    return true;
  };

  // Kind: FSK 18 — Loslösung vom Verwalter
  const handleChildDetached: ChildActionHandlers['handleChildDetached'] = (msg) => {
    const isMe = identity && msg.child_id === identity.deviceId;
    if (isMe) {
      // Eigenes Konto: Verwalter-Daten entfernen
      try {
        const idRaw = readLocal('aregoland_identity');
        if (idRaw) {
          const id = JSON.parse(idRaw);
          delete id.is_child;
          id.guardians = [];
          id.accountType = 'adult';
          writeLocal(IDENTITY_STORAGE_KEY, JSON.stringify(id));
        }
        // 989: eigenständig → keine Verwalter-Sperren mehr, auch keine Merker.
        clearGuardianLocks();
        // 1979f: … und kein aufgehobenes Paket mehr. Ab 12 wirkt keine
        // Verwalter-Vorgabe (987), ein Update übernähme es also nie — der Satz
        // dazu wäre ein Versprechen, das wir nicht halten können.
        clearUnreadableGuardianSettings();
        // 1707: … und niemanden mehr, dem gemeldet wird, was Verwalter gesetzt hatten.
        clearChildGuardianState();
        // 2912x: … and no report waiting for a guardian any more (the end of
        // GUARDIAN_RELAY_EXPIRY; before, the queue stayed for ever).
        dropGuardianRelaysGuardianshipEnded();
        window.dispatchEvent(new Event('aregoland-profile-updated'));
      } catch {}
      showFlashToast(i18n.t('guardianNotice.becameAdult'), 'green', { durationMs: 6000 });
    } else {
      // Verwalter: Kind aus linkedChildren entfernen (368i: lokal + an die eigenen
      // Geräte broadcasten, damit das Profil auf allen Geräten verschwindet).
      // 1276: Hier kommt nur an, wessen Kind beim Server nicht mehr unter uns
      // steht (use-inbox-listener fragt das eigene Konto). Belegt ist damit das
      // Ende der Verknüpfung, nicht der Grund — der Hinweis sagt darum weder
      // Stufe noch „eigenständig" (**P16**). Der Name kommt aus dem lokalen
      // Profil und wird VOR dem Räumen gelesen; nie die rohe Kennung (1588).
      const childId = typeof msg.child_id === 'string' ? msg.child_id : '';
      // Der Cache-Anzeigename fällt bis auf die Kennung zurück — darum nur das
      // Profil, über alle Geräte-Kennungen des Kindes gesucht (1347a).
      const cached = childId ? loadLinkedChildren().find(c => c.childId === childId) : undefined;
      const profil = childId ? getChildProfile(childId, { groupId: cached?.groupId, alId: cached?.alId }) : undefined;
      // 2941b: ein früher gespeicherter Nicht-Text (Objekt-Spitzname über den
      // Relay) darf hier nicht werfen — nur Texte zählen.
      const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
      const name = text(profil?.nickname)
        || [text(profil?.firstName), text(profil?.lastName)].filter(Boolean).join(' ')
        || '';
      try {
        // 1375af: erst zustellen, dann raeumen — VOR `removeChildProfile`, damit
        // der Cache die Geraete des Kindes noch hergibt. Beim eigenstaendig
        // gewordenen Kind ist der Verlust reiner Verlust: es ist sicher
        // erreichbar und sicher berechtigt.
        const abschiedId = identity ?? loadIdentity();
        if (typeof msg.child_id === 'string') {
          if (abschiedId) void farewellAuditAndClear(abschiedId, getSigningKey(abschiedId), msg.child_id);
          else clearGuardianDeliveriesForChild(msg.child_id);
        }
        removeChildProfile(msg.child_id);
        window.dispatchEvent(new Event('aregoland-child-profile-updated'));
      } catch {}
      showFlashToast(
        name ? i18n.t('settings.childLinkEndedToast', { name }) : i18n.t('settings.childLinkEndedToastNoName'),
        'blue',
        { durationMs: 5000, onClick: openFamily },
      );
    }
  };

  // Kind: Verwalter hat fremden Kontakt genehmigt (1186e — Verwalter-Inbox-Approve-Flow)
  const handleChildContactApproved: ChildActionHandlers['handleChildContactApproved'] = (msg) => {
    // 297: Erst übernehmen, wenn die Verwalter-Signatur geprüft ist — sonst
    // (gefälschte/unsignierte Freigabe) keinen Toast und keine Übernahme.
    void applyApprovedContact(msg).then(async (accepted) => {
      if (!accepted || !identity) return;
      // 368c: Name für den Hinweis aus dem PWCv1-Ciphertext entschlüsseln (E2E).
      // KEIN Klartext-Rückfall — der wäre von der Signatur nicht gedeckt (siehe
      // applyApprovedContact); sonst zeigte der Hinweis einen server-erfundenen
      // Namen.
      //
      // 1588: Kommt kein Name heraus, steht hier KEIN Ersatz mit Kennung mehr —
      // Aras: „das mit Geräte ID anzeigen, das ist auch kacke, Toast sollte
      // sowas nicht anzeigen." Zweiter Anlauf ist der kanonische Resolver (der
      // Kontakt ist eine Zeile vorher gespeichert worden, er kennt evtl. schon
      // die AL-ID) — auch der gibt die rohe Kennung nie heraus (439k). Bleibt
      // beides leer, heißt es schlicht „einen Kontakt": die Meldung selbst muss
      // ankommen (**P14**).
      let name: string | null = null;
      const encName = typeof msg.display_name_encrypted === 'string' ? msg.display_name_encrypted : '';
      const openingKey = getOpeningKey(identity);
      if (encName && openingKey) {
        try {
          const dec = await decryptGuardianSettingPayload(openingKey, identity.deviceId, encName);
          if (dec) name = dec;
        } catch { /* ohne Namen — siehe unten */ }
      }
      const contactId = typeof msg.contact_device_id === 'string' ? msg.contact_device_id : '';
      // 3023n: a device of my own guardian is no new person — the guardian lets
      // his second device (the PC app) reach me, and „Prüf-A hat Prüf-A für
      // dich hinzugefügt" said nothing true. The contact is taken all the same.
      if (contactId && (isMyGuardianDevice(contactId) || isClaimedGuardianDevice(contactId))) return;
      if (!name && contactId) name = resolveKnownSenderName(contactId);
      // 437i: Das Kind soll es klar mitbekommen, wenn der Verwalter einen Kontakt
      // einfügt — nicht „still und leise" wie früher (Aras' ursprünglicher Ärger).
      // Breiter, länger sichtbarer Hinweis. Entscheiden muss ein unter-12-Kind
      // nicht (nur Bescheid); ab FSK 12 läuft das Einfügen ohnehin nicht über
      // diesen Pfad, sondern über eine normale, vom Kind selbst entschiedene Anfrage.
      showFlashToast(
        i18n.t('guardianNotice.contactAdded', { who: guardianWho(msg.parent_id), name: name ?? i18n.t('guardianNotice.aContact') }),
        'green',
        { durationMs: 6000 },
      );
    });
  };

  // Kind: Verwalter hat Einstellung geaendert (child_settings_update)
  // Aufgabe 80: jede Kategorie (Sprache, Start-Bildschirm, Benachrichtigungen,
  // Sichtbarkeit, sichtbare Kalender) wird über `applyGuardianSetting` echt auf
  // diesem Kind-Gerät übernommen — gemeinsame Logik mit dem Offline-Nachhol-Pfad.
  const handleChildSettingsUpdate: ChildActionHandlers['handleChildSettingsUpdate'] = (msg) => {
    const kategorie = typeof msg.kategorie === 'string' ? msg.kategorie : '';
    const payload = typeof msg.payload_encrypted === 'string' ? msg.payload_encrypted : '';
    const guardianId = typeof msg.guardian_id === 'string' ? msg.guardian_id : '';
    // ── 1301i: Die Unterschrift entscheidet, OB übernommen wird ──────────────
    //
    // Der Zweig HATTE eine Prüfung, sie fragte nur das Falsche: übernommen wurde,
    // was sich ENTSCHLÜSSELN ließ — und der PWCv1/ECIES-Umschlag hängt allein am
    // ÖFFENTLICHEN Schlüssel des Kindes. Gemessen (1301h): eine rohe Verbindung
    // ohne jede Anmeldung legte damit den Schutzschalter „Links öffnen" um.
    // Begründung, Abgrenzung und der Übergang von der Unterschrift ohne Wert
    // stehen am Modul-Kopf von `guardian-setting-admission.ts`.
    const sigVerw = typeof msg.signature === 'string' ? msg.signature : '';
    const tsVerw = typeof msg.timestamp === 'string' ? msg.timestamp : '';
    void (async () => {
      // 2170: the settings kind travels through the same outbox, and its exits
      // sit behind ONE funnel that already names its reason (`no-signature`,
      // `not-a-guardian`, `no-key`, `bad-signature`, `replay`) — a closed set of
      // words, none of them an identifier. So one line carries all of them.
      const SORTE = 'child_settings_update';
      if (!identity) { logGuardianAnswerIn(SORTE, 'no_identity'); return; }
      const urteil = await admitGuardianSetting({
        childDeviceId: identity.deviceId,
        kategorie,
        guardianId,
        signature: sigVerw,
        timestamp: tsVerw,
        // 1855: derselbe Umschlag, der unten übernommen wird — die Unterschrift
        // deckt ihn, also muss er hier geprüft werden und nicht ein anderer.
        payloadEncrypted: payload,
        fskLevel: msg.fsk_level,
        guardianKeyFallback: (msg.guardian_public_key_jwk && typeof msg.guardian_public_key_jwk === 'object')
          ? msg.guardian_public_key_jwk as JsonWebKey : null,
        // 1979f: the format and the frozen head — so a package from a newer app
        // reads as „too old here", not as „forged".
        format: msg.format,
        headSignature: msg.head_signature,
        headDevices: msg.head_devices,
      }, resolveGuardianPublicKey);
      if (urteil.reason === 'newer-format') {
        // 1979aj: AB 12 QUITTIEREN, obwohl nichts übernommen wird — sonst endet
        // diese Sendung nie. Ab 12 wirkt keine Verwalter-Vorgabe (987), also
        // wird auch nichts aufgehoben (`keepUnreadableGuardianSetting` weist von
        // 12 an ab) und der sichere Zustand greift nicht. Ohne Quittung blieb
        // das Paket damit für immer in der Outbox des Verwalters, seine Zeile
        // sagte für immer „In Zustellung", und das Kind wurde bei jedem
        // Verbinden dafür geweckt — genau das eine, was 0.1.88 dem Bau verbietet.
        //
        // Der gewöhnliche Weg macht es seit je andersherum und aus demselben
        // Grund: `applyGuardianSettingValue` gibt ab 12 `ACKED_ONLY` zurück,
        // „sonst hielte das Verwalter-Gerät ihn in seiner Outbox und stellte ihn
        // bis in alle Ewigkeit neu zu". Hier fehlte dieselbe Überlegung.
        //
        // Sicher ist es, weil der eingefrorene KOPF geprüft ist: das Paket kommt
        // nachweislich von einem Verwalter aus der eigenen Liste und lautet auf
        // dieses Kind, diese Kategorie, diesen Zeitpunkt. Angewendet wird nichts
        // — die Quittung ist der Empfangsbeleg, kein Ja zum Wert. Und sie verrät
        // nichts (**P18**): dieselbe Quittung schickt der gewöhnliche Weg ab 12
        // auch, sie trägt keinen Grund.
        // Aras 2944z: `rewards` is kept from 12 too — the guardian sets it.
        if (isGuardianCategorySelfDetermined(kategorie)) {
          logGuardianAnswerIn(SORTE, 'ignored', 'self-determined');
          if (identity && guardianId) {
            logGuardianAnswerIn(SORTE, 'acked');
            void sendGuardianDeliveryAck(identity, guardianId, settingDeliveryKey(kategorie), msg.delivery_at, msg.via);
          }
          return;
        }
        // Genuine, but this app cannot check or read its value. Kept for the
        // updated app, the safe state meanwhile, no acknowledgement — the
        // guardian keeps seeing „not arrived yet", and learns nothing more.
        logGuardianAnswerIn(SORTE, 'kept', urteil.reason);
        keepUnreadableGuardianSetting(kategorie, guardianId, tsVerw, msg);
        // 1979ar: nur festhalten, was WIRKLICH geschrieben wurde — sonst läse
        // das Kind „hier steht die sicherste Einstellung", während der alte
        // Wert steht (abgelehnter Speicher).
        if (applyGuardianSafeState(kategorie, guardianId)?.applied) markSafeStateApplied(kategorie);
        return;
      }
      if (!urteil.ok) {
        console.warn('[1301i] child_settings_update nicht übernommen —', urteil.reason);
        logGuardianAnswerIn(SORTE, 'refused', urteil.reason);
        // 3356b: the two of these that can never pass on this package go back
        // signed; the others (unconfirmed guardian, no key, replay …) can turn.
        if (urteil.reason === 'no-signature') {
          void refuseGuardianDelivery(identity, { guardianId, key: settingDeliveryKey(kategorie), deliveryAt: msg.delivery_at, reason: 'unsigned' });
        } else if (urteil.reason === 'replay') {
          // 3356c: an older setting of this category than the one that stands.
          ackSuperseded(SORTE, guardianId, settingDeliveryKey(kategorie), msg.delivery_at, msg.via);
        } else if (urteil.reason === 'not-a-guardian') {
          refuseUnknownSigner(SORTE, {
            guardianId, key: settingDeliveryKey(kategorie), deliveryAt: msg.delivery_at,
            proof: {
              jwk: msg.guardian_public_key_jwk, signature: sigVerw,
              signedData: guardianSettingSignedData(identity.deviceId, kategorie, tsVerw, guardianSettingFskField(msg.fsk_level), payload),
            },
          });
        }
        return;
      }
      // 1979f: Der Verlaufs-Eintrag steht erst NACH der Übernahme, und nur wenn
      // sie wirklich geschah (`uebernimmEinstellung`). Vorher stand er hier, vor
      // der Übernahme — ein Paket mit einem unbekannten Wert kam durch die
      // Prüfung, wurde nicht übernommen und stand trotzdem im Verlauf (1979b).
      uebernimmEinstellung();
      // Erst jetzt die Oberfläche anstoßen: `detail` ist der rohe Rahmen, und
      // solange der nicht belegt ist, darf er auch keine Anzeige bewegen.
      window.dispatchEvent(new CustomEvent('aregoland-child-settings-update', { detail: msg }));
    })();

    // Aufgabe 154f: payload_encrypted ist echt E2E-verschlüsselt — lokal mit dem
    // eigenen Private-Key entschlüsseln, bevor die Einstellung angewendet wird.
    function uebernimmEinstellung() {
    const openingKey = getOpeningKey(identity);
    if (identity && openingKey) {
      // 989: `guardianId` wandert mit — bei echter Übernahme wird gemerkt, WER
      // die Kategorie gesetzt hat. Daraus baut die Einstellungs-Seite beim Kind
      // den Sperr-Hinweis mit dem Namen aus dem lokalen Kontakt-Eintrag.
      void applyGuardianSettingEncrypted(kategorie, payload, openingKey, identity.deviceId, guardianId)
        .then((result) => {
          // 483h: Erst NACH erfolgreicher Übernahme dem Verwalter quittieren
          // (signiert) → er löscht die gehaltene Zustellung. Kein Server-Puffer mehr.
          // Quittung feuert auch bei gleichem Wert (result.applied), damit die
          // gehaltene Zustellung sicher gelöscht wird und nicht endlos nachkommt.
          // 2170: the kind spelled out, not `SORTE` — that one lives in the async
          // block above, and this runs in a function declaration beside it.
          // 1979f: verified, but this app does not know the category or the
          // value — kept for the updated app, safe state meanwhile, and neither
          // an acknowledgement nor a history entry: neither would be true.
          if (result.unknown) {
            logGuardianAnswerIn('child_settings_update', 'kept', 'unknown');
            keepUnreadableGuardianSetting(kategorie, guardianId, tsVerw, msg);
            // 1979ar: siehe oben — festgehalten wird nur ein gelungener Schreibvorgang.
            if (applyGuardianSafeState(kategorie, guardianId)?.applied) markSafeStateApplied(kategorie);
            return;
          }
          // 3471: a refused store write says which (`full`/`blocked`) — #68 showed
          // only `apply_null`, hundreds of times, with nothing to read the cause from.
          logGuardianAnswerIn('child_settings_update', result.applied ? 'applied'
            : result.unopened ? 'apply_null · unopened'
            : result.refused ? `apply_null · store_${result.refused}` : 'apply_null');
          // 3356b: sealed to a key this device does not hold — the same bytes
          // will never open here, so the guardian is told to stop sending them.
          if (result.unopened && identity && guardianId) {
            void refuseGuardianDelivery(identity, { guardianId, key: settingDeliveryKey(kategorie), deliveryAt: msg.delivery_at, reason: 'unreadable' });
          }
          if (result.applied && !result.ignored) {
            // 1375h: der Verlaufs-Eintrag des Kindes — jetzt erst, wo die
            // Einstellung wirklich gilt (1979f). Und was hier für diese Kategorie
            // noch unlesbar lag, ist damit überholt.
            recordVerifiedGuardianAction(guardianId, kategorie, 'update', tsVerw);
            dropUnreadableGuardianSetting(kategorie);
          }
          if (result.applied && identity && guardianId) {
            logGuardianAnswerIn('child_settings_update', 'acked');
            void sendGuardianDeliveryAck(identity, guardianId, settingDeliveryKey(kategorie), msg.delivery_at, msg.via);
          }
          // 1707: Was wirklich übernommen wurde, bekommt jeder Verwalter zu
          // sehen. Ein ignorierter Auftrag (ab 12 entscheidet das Kind) nicht —
          // er gilt hier nicht.
          if (result.applied && !result.ignored && identity) {
            void decryptGuardianSettingPayload(openingKey, identity.deviceId, payload)
              .then((klartext) => recordGuardianSetting(kategorie, klartext, tsVerw))
              .catch(() => { /* bereits übernommen; die Rückmeldung fehlt nur für diese Kategorie */ });
          }
          // Forgejo #51: Die Meldung ans Kind NUR bei echter Wert-Änderung — nicht
          // bei jedem Sync/jeder Re-Zustellung mit gleichem Wert (falscher
          // "Verwalter hat die FSK angepasst"-Toast, obwohl nichts geändert wurde).
          if (result.changed) {
            // 1588: Satz mit dem NAMEN des Verwalters, je Kategorie ein Text
            // (`childSettingToastText`, seit 2708 der ganze Satz aus
            // `guardianNotice.setting.*`). `guardianId` steht hier ohnehin schon (zwei Zeilen
            // darüber quittieren wir damit), die Kaskade findet den Namen hier
            // also zuverlässiger als bei den Hinweisen ohne Absender-Kennung.
            showFlashToast(childSettingToastText(kategorie, guardianWho(guardianId)), 'blue');
          }
        });
    }
    }
  };

  /**
   * 1375h: Verlaufs-Notiz für die drei Verwalter-Handlungen, die dem Kind bis
   * dahin gar nicht zugestellt wurden — Konto-Anker holen, Verknüpfung lösen,
   * Daten herunterladen. Ausgerechnet die drei, die gegen das Kind gehen können.
   *
   * Geprüft wird in `acceptGuardianAuditNote` gegen die Unterschrift der
   * HANDLUNG (nicht gegen eine eigene Notiz-Unterschrift). Angenommen quittieren
   * wir dem Verwalter, damit seine Outbox loslässt — sonst weckt sie das Kind
   * endlos für etwas, das längst dasteht (836).
   */
  const handleGuardianAuditNote: ChildActionHandlers['handleGuardianAuditNote'] = async (msg) => {
    if (!identity) return;
    const rejectionsAtStart = localWriteRejections(); // 1445: siehe applyApprovedContact
    // 3536g: a refusal names its reason in the report — it was a console line only.
    let refusal: string | null = null;
    const ok = await acceptGuardianAuditNote(msg ?? {}, resolveGuardianPublicKey,
      (reason) => { refusal = reason; logGuardianAnswerIn('guardian_audit_note', 'refused', reason); });
    if (!ok) {
      // 4222c: a signer no roster of my guardians names can never pass — said
      // back signed (3356b), so the guardian's outbox stops re-sending the note
      // on every start. A device a roster names but no proof has reached yet
      // stays open (`refuseUnknownSigner` holds it back), it can still turn.
      const gid = typeof msg?.guardian_id === 'string' ? msg.guardian_id : '';
      const akt = typeof msg?.aktion === 'string' ? msg.aktion : '';
      const zeit = typeof msg?.timestamp === 'string' ? msg.timestamp : '';
      const signed = refusal === 'not-a-guardian' && gid && akt && zeit ? noteSignedData(identity.deviceId, akt, zeit) : null;
      if (signed !== null) {
        refuseUnknownSigner('guardian_audit_note', {
          guardianId: gid, key: auditNoteDeliveryKey(akt, zeit), deliveryAt: msg?.delivery_at,
          proof: { jwk: msg?.guardian_public_key_jwk, signature: msg?.signature, signedData: signed },
        });
      }
      return;
    }
    if (localWriteRejections() !== rejectionsAtStart) { logGuardianAnswerIn('guardian_audit_note', 'not_stored'); return; }
    const guardianId = typeof msg?.guardian_id === 'string' ? msg.guardian_id : '';
    const aktion = typeof msg?.aktion === 'string' ? msg.aktion : '';
    const ts = typeof msg?.timestamp === 'string' ? msg.timestamp : '';
    if (guardianId && aktion && ts) {
      logGuardianAnswerIn('guardian_audit_note', 'acked');
      void sendGuardianDeliveryAck(identity, guardianId, auditNoteDeliveryKey(aktion, ts), msg.delivery_at, msg.via);
    }
  };

  /**
   * 1375r: Verlaufs-Notizen, die an ein VERLORENES Gerät dieses Kindes gingen,
   * weitergereicht an dieses (Ersatz-)Gerät. Geprüft wird in
   * `acceptGuardianAuditRebind` — eigene Unterschrift-Domäne, alles oder nichts.
   */
  const handleGuardianAuditRebind: ChildActionHandlers['handleGuardianAuditRebind'] = async (msg) => {
    if (!identity) return;
    const rejectionsAtStart = localWriteRejections(); // 1445: siehe applyApprovedContact
    const ok = await acceptGuardianAuditRebind(msg ?? {}, resolveGuardianPublicKey);
    if (!ok || localWriteRejections() !== rejectionsAtStart) return;
    const guardianId = typeof msg?.guardian_id === 'string' ? msg.guardian_id : '';
    if (guardianId) {
      void sendGuardianDeliveryAck(identity, guardianId, `audit-rebind:${identity.deviceId}`, msg.delivery_at, msg.via);
    }
  };

  // Verwalter: Kind-Gerät hat eine fremde Kontaktanfrage weitergereicht (302 — Bridge).
  // Der Server hat sie via pushToGuardianDevices an alle Verwalter-Geräte gefächert
  // (online WS + Offline-Inbox). Wir legen sie in die lokale Verwalter-Inbox, damit
  // FamilyTab sie cross-device anzeigt und der Verwalter sie annehmen/ablehnen kann.
  //
  // 2943 (C HIGH 2): Authenticity. This arrives only inside child_guardian_relay,
  // which is server-attested: the server builds the frame from the proven child
  // session (outer child_id = session), the inner child_id must match it, and
  // isMyChild runs before this handler. A forgery is NOT harmless — a guardian
  // approval would make the forger a contact of a locked child — which is why
  // the relay frame is attested instead of trusted for its content.
  const handleStrangerRequest: ChildActionHandlers['handleStrangerRequest'] = (msg) => {
    const childId = typeof msg.child_id === 'string' ? msg.child_id : '';
    const fromId = typeof msg.from_device_id === 'string' ? msg.from_device_id : '';
    if (!childId || !fromId || !isMyChild(childId)) return false;
    // 437: a forwarded contact request arrives as 'connect' — folding it into
    // 'message' labelled it „Will … per Nachricht erreichen" in the inbox.
    const kind = msg.kind === 'call' ? 'call' : msg.kind === 'connect' ? 'connect' : 'message';

    // 506: Der „Fremde" ist in Wahrheit ein EIGENES Gerät des Verwalters (z.B. der
    // Verwalter schreibt seinem Kind vom PC statt vom Handy). Dann ist es absurd, den
    // Verwalter um Erlaubnis zu fragen, sein eigenes Kind zu erreichen — wir geben das
    // Gerät automatisch frei (signierter Freigabe-Pfad), statt es in die Inbox zu legen.
    //
    // 834R (Weg X): Name UND Schlüssel des einzutragenden Kontakts kommen NICHT aus den
    // server-gelieferten Feldern (`from_display_name`/`from_public_key_jwk`) — der Bridge-
    // Umschlag ist nur verschlossen, nicht vom Absender signiert, ein bösartiger Server
    // könnte sie frei setzen (834e: sonst „echtes Verwalter-Gerät unter frei gewähltem
    // Namen"). Stattdessen LOKAL aus der eigenen, authentifizierten Konto-Geräte-Liste
    // (self-zertifiziert, account-devices): der echte Schlüssel des Geräts + der eigene
    // Verwalter-Name. Die Auto-Freigabe feuert NUR, wenn `from_device_id` dort matcht;
    // sonst fällt es unten auf den manuellen Weg zurück (fail-safe). So kann der Server
    // bestenfalls bewirken, dass das Kind ein ECHTES eigenes Verwalter-Gerät unter seinem
    // RICHTIGEN Namen+Schlüssel bekommt — kein Schaden, keine Namens-Täuschung.
    const ownDevice = identity ? getAccountRoster().find((d) => d.deviceId === fromId) : undefined;
    if (identity && ownDevice) {
      const ownRelayId = typeof msg.relay_id === 'string' ? msg.relay_id : '';
      const relayMark = ownRelayId ? `${OWN_DEVICE_APPROVAL_MARK}${ownRelayId}` : '';
      const pairKey = `${childId}|${fromId}`;
      // 3023n: ONE approval per request. A copy of a request this device has
      // answered, or one whose approval still waits in this device's delivery
      // queue, gets the relay ack again — and no new signature.
      // 6460: the mark now stands BEFORE signing and survives a reload of the
      // page (session mark): the child resends every ~3 s until the relay ack
      // reaches it, and a copy arriving while the approval was in flight, or
      // after A2's page reloaded around pairing (its delivery already acked, so
      // the queue check is empty), signed a FRESH approval — 6008aa saw five.
      if (relayMark && sessionMark.has(relayMark)) {
        void sendGuardianRelayAck(identity, childId, ownRelayId);
        return false;
      }
      // A copy while this device is still signing: no ack yet (the approval may
      // still be refused), no second signature — the child asks again later.
      if (ownDeviceApprovalsInFlight.has(pairKey)) return false;
      if (waitingDeliveryKeys([childId], contactDeliveryKey(fromId)).size > 0) {
        if (ownRelayId) void sendGuardianRelayAck(identity, childId, ownRelayId);
        return false;
      }
      ownDeviceApprovalsInFlight.add(pairKey);
      let serverAccepted = false;
      void approveContactForChild({
        signingKey: getSigningKey(identity),
        guardianId: identity.deviceId,
        childId,
        contactDeviceId: fromId,
        // 961: NIE auf `fromId` ausweichen — das ist eine rohe Geräte-ID, und sie
        // stünde beim Kind dauerhaft als Kontakt-Name in der Liste. Der eigene
        // Name kommt über die Anzeige-Kaskade (echter Name → lesbare AL-ID);
        // weiß die nichts, geht der Name leer mit und `approveContactForChild`
        // lässt ihn weg (das Kind zeigt dann seine übliche Notlösung).
        contactDisplayName: ownShareableName(),
        contactPublicKeyJwk: ownDevice.publicKeyJwk,
        childPublicKeyJwk: getChildPublicKey(childId),
        asksContact: false,
        // 6460: the mark is set the moment the server took the signed yes —
        // a later throw (bookkeeping, history note) must not leave the request
        // unanswered, or the next copy signs again.
        onServerAccepted: () => {
          serverAccepted = true;
          if (relayMark) sessionMark.set(relayMark);
        },
      })
        .catch(() => { /* refused by the server: not acked — the request stays with the child */ })
        .finally(() => {
          ownDeviceApprovalsInFlight.delete(pairKey);
          // 1885 — QUITTIERT WIRD HIER, UND ERST JETZT. Seit die Fremd-Anfrage
          // in der Warteschlange des Kindes wartet, trägt sie eine `relay_id`,
          // und ohne Quittung bliebe sie dort für immer liegen und käme bei
          // jedem Anlass erneut. Die Quittung hängt aber am ERFOLG: nur wenn der
          // Server die Freigabe angenommen hat und sie in der
          // Verwalter→Kind-Warteschlange liegt. Schlägt sie fehl, bleibt die
          // Bitte beim Kind liegen und wird beim nächsten Anlass erneut
          // vorgelegt — vor 1885 war sie in diesem Fall spurlos weg.
          if (serverAccepted && identity && ownRelayId) void sendGuardianRelayAck(identity, childId, ownRelayId);
        });
      // 1824i: Hier liegt NICHTS in der Inbox — der Kontakt wird freigegeben
      // statt vorgelegt. „Abgelegt" ist darum `false`, auch wenn der Fall sauber
      // behandelt ist; die Quittung dieses Falls steht oben im `then` und hängt
      // an der Freigabe, nicht am Ablegen.
      return false;
    }

    // 6682aw: released already, the child just had not taken it when it asked — ack, no card.
    if (releaseAnswersRequest(childId, fromId, msg.at)) return true;
    if (!addPendingChildRequest({
      childId,
      fromDeviceId: fromId,
      fromDisplayName: typeof msg.from_display_name === 'string' && msg.from_display_name ? msg.from_display_name : fromId,
      ...(normalizeAlId(msg.from_al_id) ? { fromAlId: normalizeAlId(msg.from_al_id)! } : {}), // 6958
      fromPublicKeyJwk: (msg.from_public_key_jwk && typeof msg.from_public_key_jwk === 'object')
        ? msg.from_public_key_jwk as JsonWebKey : undefined,
      kind,
      preview: kind === 'message' && typeof msg.preview === 'string' ? msg.preview : undefined,
      relayId: typeof msg.relay_id === 'string' ? msg.relay_id : undefined, // 2943 D13
    })) return true; // 2943 D13: already answered here — ack, no second card
    showFlashToast(
      i18n.t('guardianNotice.aboutChild.strangerRequest', { name: getChildDisplayName(childId) }),
      'orange',
      { durationMs: 5000, onClick: openFamily },
    );
    return true;
  };

  // Verwalter: Das eigene Kind (unter 12) hat den Kontakt-Code eines anderen VOR
  // ORT gescannt und bittet um Zustimmung (1349e). Landet in derselben Inbox wie
  // eine Fremd-Anfrage — der ganze Weg dahinter (Annehmen → approveContactForChild
  // → Kontakt beim Kind) ist schon gebaut und wird hier nur von der anderen Seite
  // her betreten. Nur die BESCHRIFTUNG unterscheidet sich (`initiatedByChild`):
  // hier klopft niemand von draußen an, hier hat das Kind jemanden getroffen.
  //
  // 2943 (C HIGH 2): Authenticity as in `handleStrangerRequest` — the sealed
  // envelope proves nothing about the sender (834R), but the relay frame is
  // server-attested (child_id from the proven child session) and isMyChild is
  // checked before this handler. An approval here makes the scanned person a
  // contact of the child, so a forgery would not be harmless. Eine
  // Auto-Freigabe wie beim eigenen Verwalter-Gerät gibt es hier bewusst NICHT:
  // wer hier steht, ist per Definition ein Fremder für den Verwalter.
  const handleChildContactScanRequest: ChildActionHandlers['handleChildContactScanRequest'] = (msg) => {
    const childId = typeof msg.child_id === 'string' ? msg.child_id : '';
    const fromId = typeof msg.from_device_id === 'string' ? msg.from_device_id : '';
    if (!childId || !fromId || !isMyChild(childId)) return false;
    if (releaseAnswersRequest(childId, fromId)) return true; // 6682aw, as in handleStrangerRequest
    if (!addPendingChildRequest({
      childId,
      fromDeviceId: fromId,
      // 961: NIE auf die rohe Geräte-ID ausweichen — sie stünde beim Kind
      // dauerhaft als Kontakt-Name in der Liste. Hier ist sie der letzte
      // Ausweg, damit die Zeile überhaupt jemanden benennt.
      fromDisplayName: typeof msg.from_display_name === 'string' && msg.from_display_name ? msg.from_display_name : fromId,
      ...(normalizeAlId(msg.from_al_id) ? { fromAlId: normalizeAlId(msg.from_al_id)! } : {}), // 6958
      fromPublicKeyJwk: (msg.from_public_key_jwk && typeof msg.from_public_key_jwk === 'object')
        ? msg.from_public_key_jwk as JsonWebKey : undefined,
      kind: 'connect',
      initiatedByChild: true,
      ...askedFromGroup(msg as Record<string, unknown>), // 6660
      relayId: typeof msg.relay_id === 'string' ? msg.relay_id : undefined, // 2943 D13
    })) return true; // 2943 D13: already answered here — ack, no second card
    showFlashToast(
      i18n.t('guardianNotice.aboutChild.keepContactRequest', { name: getChildDisplayName(childId) }),
      'orange',
      { durationMs: 5000, onClick: openFamily },
    );
    return true;
  };

  // Verwalter: Kind unter 12 (FSK 0/6) hat eine eigene externe Cloud angebunden (590b).
  // Aras-Entscheidung 590a: kein Kind-Gate auf der Cloud-Sicherung, aber der
  // Verwalter wird über eine selbst angebundene externe Cloud informiert. Wir
  // legen den Hinweis ins Cloud-Dienst-Log (FamilyTab) und weisen per Toast +
  // Benachrichtigung darauf hin.
  //
  // 3023: Ab 12 erfährt der Verwalter nichts mehr davon (Aras 3022 Q27). Das
  // Kind-Gerät schickt dann keinen Hinweis; schickt ihn eine ältere Kind-App
  // doch, wird er quittiert und nicht abgelegt.
  //
  // 2943 (C HIGH 2): Authenticity — arrives only via the server-attested
  // child_guardian_relay (child_id from the proven child session, inner == outer,
  // isMyChild before dispatch). It only adds a log entry and changes nothing.
  const handleChildCloudService: ChildActionHandlers['handleChildCloudService'] = (msg) => {
    const childId = typeof msg.child_id === 'string' ? msg.child_id : '';
    if (!childId || !isMyChild(childId)) return false;
    if (isLinkedChildSelfDetermined(childId)) return true;
    const provider = typeof msg.provider === 'string' ? msg.provider : '';
    if (!provider) return false;
    const label = typeof msg.label === 'string' && msg.label ? msg.label : '';
    addChildCloudNotice({ childId, provider, label });

    const childName = getChildDisplayName(childId);
    const text = i18n.t('guardianNotice.aboutChild.cloudAdded', { name: childName });
    showFlashToast(text, 'blue', { durationMs: 5000 });
    // 873i: Familien-Meldung folgt jetzt Master + Kategorie „Familie" + Ruhezeit
    // (vorher nur der Master-Schalter).
    if (decideNotif('family').show) {
      postAppNotification(i18n.t('guardianNotice.aboutChild.cloudTitle'), {
        body: text,
        icon: '/favicon.ico',
        tag: `aregoland-child-cloud-${childId}-${provider}`,
      }, { screen: 'family' });
    }
    return true;
  };

  // Verwalter: FSK-<12-Kind bittet darum, einem Haus beizutreten (1129a —
  // Aras 1104t: „FSK 0/6 dürfen nur nicht eigenständig beitreten"). Die Bitte
  // landet in der Verwalter-Inbox (FamilyTab); der Verwalter stimmt zu oder
  // verwirft sie.
  //
  // 2943 (C HIGH 2): Authenticity — arrives only via the server-attested
  // child_guardian_relay (child_id from the proven child session, inner == outer,
  // isMyChild before dispatch). The join request itself is created only via the
  // separately signed approve-space-join path, where the server re-checks the
  // guardian relation, age and space level.
  const handleChildSpaceJoinRequest: ChildActionHandlers['handleChildSpaceJoinRequest'] = (msg) => {
    const childId = typeof msg.child_id === 'string' ? msg.child_id : '';
    const spaceId = typeof msg.space_id === 'string' ? msg.space_id : '';
    const gruenderId = typeof msg.gruender_id === 'string' ? msg.gruender_id : '';
    if (!childId || !spaceId || !gruenderId || !isMyChild(childId)) return false;
    const spaceName = typeof msg.space_name === 'string' && msg.space_name ? msg.space_name : '';
    const sealed = typeof msg.sealed === 'string' ? msg.sealed : '';
    // 1291: Das Pre-Key-Bündel des Kindes nur durchreichen — beurteilt wird es
    // beim Gründer gegen die Kind-Kennung, nicht hier (**S17**).
    const bundle = msg.bundle && typeof msg.bundle === 'object' ? msg.bundle : undefined;
    // 2945ao: whether the house lies above the child's level — only shown on the card.
    const aboveLevel = msg.above_level === true;
    addPendingChildSpaceJoinRequest({ childId, spaceId, spaceName, gruenderId, sealed, bundle, ...(aboveLevel ? { aboveLevel } : {}) });
    showFlashToast(
      i18n.t('guardianNotice.aboutChild.spaceJoinRequest', { name: getChildDisplayName(childId) }),
      'orange',
      { durationMs: 5000, onClick: openFamily },
    );
    return true;
  };

  /**
   * 1730 — Guardian: a child under 12 was invited into a group. The invitation
   * waits on the child device; here the request lands in the guardian inbox.
   *
   * 2943 (C HIGH 2): authenticity as with every request on this bridge — the
   * child_guardian_relay frame is server-attested (child_id from the proven
   * child session, inner == outer) and only MY children pass (`isMyChild`);
   * the child takes nothing in without the guardian's signed yes.
   */
  const handleChildGroupJoinRequest: ChildActionHandlers['handleChildGroupJoinRequest'] = (msg) => {
    const childId = typeof msg.child_id === 'string' ? msg.child_id : '';
    const groupId = typeof msg.group_id === 'string' ? msg.group_id : '';
    const inviterId = typeof msg.inviter_id === 'string' ? msg.inviter_id : '';
    if (!childId || !groupId || !inviterId || !isMyChild(childId)) return false;
    // 2950e: a request about ANOTHER roster of the same group is a new
    // question, even when the old one was answered already — the old yes is
    // bound to the old roster and the child will not take it.
    const rosterDigest = typeof msg.roster_digest === 'string' ? msg.roster_digest : undefined;
    const earlier = loadPendingChildGroupJoinRequests().find((r) => r.childId === childId && r.groupId === groupId);
    if (earlier && rosterDigest && earlier.rosterDigest !== rosterDigest) removePendingChildGroupJoinRequest(earlier.id);
    addPendingChildGroupJoinRequest({
      rosterDigest,
      childId,
      groupId,
      groupName: typeof msg.group_name === 'string' ? msg.group_name : '',
      inviterId,
      inviterName: wireName(msg.inviter_name),
      memberCount: Number(msg.member_count) || 0,
      members: msg.members,
    });
    showFlashToast(
      i18n.t('guardianNotice.aboutChild.groupInviteRequest', { name: getChildDisplayName(childId) }),
      'orange',
      { durationMs: 5000, onClick: openFamily },
    );
    return true;
  };

  /**
   * 1730o — Guardian: a child under 12 wants to create a group. Only via the
   * server-attested child_guardian_relay and only for MY children
   * (`isMyChild`, 2943 C HIGH 2) — and the yes is bound to the list he was
   * shown, so it never creates another group on the child device.
   */
  const handleChildGroupCreateRequest: ChildActionHandlers['handleChildGroupCreateRequest'] = (msg) => {
    const childId = typeof msg.child_id === 'string' ? msg.child_id : '';
    const requestId = typeof msg.request_id === 'string' ? msg.request_id : '';
    const groupName = typeof msg.group_name === 'string' ? msg.group_name.trim() : '';
    if (!childId || !requestId || !groupName || !isMyChild(childId)) return false;
    if (!addPendingChildGroupCreateRequest({ childId, requestId, groupName, members: msg.members })) return false;
    showFlashToast(
      i18n.t('guardianNotice.aboutChild.groupCreateRequest', { name: getChildDisplayName(childId) }),
      'orange',
      { durationMs: 5000, onClick: openFamily },
    );
    return true;
  };

  /**
   * 3382ao — Guardian: the child withdrew its wish to create a group. Same door
   * as the wish itself (server-attested relay, `isMyChild`), and only the row
   * THIS child sent goes: the inbox binds a wish to the pair child + request id
   * (`addPendingChildGroupCreateRequest`), and the removal asks the same pair —
   * a sibling cannot take back its brother's wish. Nothing to remove (already
   * answered and gone, or the wish never arrived) is still a filed answer: the
   * child's withdrawal is done here, and the ack stops its resends.
   */
  const handleChildGroupCreateWithdrawn: ChildActionHandlers['handleChildGroupCreateWithdrawn'] = (msg) => {
    const childId = typeof msg.child_id === 'string' ? msg.child_id : '';
    const requestId = typeof msg.request_id === 'string' ? msg.request_id : '';
    if (!childId || !requestId || !isMyChild(childId)) return false;
    withdrawPendingChildGroupCreateRequest(childId, requestId);
    return true;
  };

  /**
   * 4175 (Aras 4175e) — Guardian: a child under 12 of mine was invited to an
   * appointment by somebody who is not its guardian. The invitation waits on
   * the child device; here he decides (FamilyTab, „Termin-Einladungen für dein
   * Kind"). Authenticity as on every request of this bridge (server-attested
   * child, `isMyChild`); the child files nothing without his signed yes.
   */
  const handleChildCalendarInviteRequest: ChildActionHandlers['handleChildCalendarInviteRequest'] = (msg) => {
    const childId = typeof msg.child_id === 'string' ? msg.child_id : '';
    if (!childId || !isMyChild(childId)) return false;
    if (!addPendingChildCalendarInviteRequest(childId, msg)) return false;
    showFlashToast(
      i18n.t('guardianNotice.aboutChild.calendarInviteRequest', { name: getChildDisplayName(childId) }),
      'orange',
      { durationMs: 5000, onClick: openFamily },
    );
    return true;
  };

  const handleChildCalendarInviteWithdrawn: ChildActionHandlers['handleChildCalendarInviteWithdrawn'] = (msg) => {
    const childId = typeof msg.child_id === 'string' ? msg.child_id : '';
    const eventId = typeof msg.event_id === 'string' ? msg.event_id : '';
    if (!childId || !eventId || !isMyChild(childId)) return false;
    withdrawPendingChildCalendarInviteRequest(childId, eventId);
    return true;
  };

  // Verwalter: verschlossene Kind→Verwalter-Bridge öffnen (812). Bis 812 kamen die
  // Meldungen eines Kind-Geräts als fünf Klartext-Nachrichten durch den Server; jetzt
  // liegen sie in einem für unser Gerät verschlossenen Umschlag, und erst der
  // geöffnete Inhalt sagt, worum es geht. Wir bauen daraus die gewohnte Nachrichten-
  // Form und geben sie an denselben Handler wie bisher — die Prüf-Logik dahinter
  // (isMyChild, Echtheit) bleibt unverändert.
  //
  // Der Umschlag trägt die Kind-ID nochmal in sich: außen setzt sie der Server aus der
  // Sitzung, innen das Kind selbst. Weichen sie ab, verwerfen wir. Das stoppt ein
  // bösartiges Geschwister-Kind, das sich für ein anderes Kind desselben Verwalters
  // ausgeben will — dessen äußere ID setzt der Server aus der Sitzung.
  //
  // Gegen den SERVER trägt die Prüfung NICHT: Der Umschlag ist mit dem öffentlichen
  // Schlüssel gebaut und weist den Absender nicht aus, und der Server kennt die
  // Schlüssel der Online-Geräte — er könnte selbst einen gültigen Umschlag bauen und
  // beide IDs gleich setzen. 812 bringt Vertraulichkeit, nicht Echtheit; das ist keine
  // Verschlechterung (bis 812 baute der Server diese Nachrichten ohnehin selbst).
  // 2943 (C HIGH 2): against everyone EXCEPT the server the frame is now proven —
  // it is server-attested (admitInboxMessage drops relayed copies), the outer
  // child_id comes from the proven child session. A forgery was not harmless
  // (an approved scan/FSK request changes the child's contacts or level).
  const handleGuardianRelay: ChildActionHandlers['handleGuardianRelay'] = (msg) => {
    const outerChildId = typeof msg.child_id === 'string' ? msg.child_id : '';
    if (!outerChildId) return;
    void (async () => {
      // 2025 (Sonde `guardian`): Bis hierher konnte auf dem Verwalter-Gerät
      // niemand sehen, ob je eine Bitte ankam — genau die Frage aus Support #128.
      // Die Sorte steht erst NACH dem Aufschließen fest; eine Zeile davor kann
      // also nur „etwas kam an" sagen, und genau das sagt sie.
      logGuardianIn('?', 'arrived', `${Array.isArray(msg.sealed) ? msg.sealed.length : 0} Umschläge`);
      const inner = await openGuardianRelay(msg.sealed);
      if (!inner) { logGuardianIn('?', 'not_for_me'); return; }
      // 2943 C2: the outer child_id is the server's (attested frame, set from the
      // proven child session); it must be MY child before any sub-handler sees
      // the payload — not just before the ack.
      if (!isMyChild(outerChildId)) { logGuardianIn(relayKind(inner), 'dropped_not_my_child'); return; }
      // The inner one must match it — or, since 4351a, be another device of the
      // SAME child: a report that waits travels to the child's own devices, and a
      // sealed one (the stranger request, 1885) goes out verbatim from a sibling,
      // naming the device the stranger reached. It is filed under that device,
      // as if it had sent it itself; the receipt goes to the device that sent.
      const innerChildId = typeof inner.child_id === 'string' ? inner.child_id : '';
      if (innerChildId !== outerChildId && !(innerChildId && childAliasSet(outerChildId).has(innerChildId))) {
        logGuardianIn(relayKind(inner), 'dropped_child_mismatch');
        return;
      }
      logGuardianIn(relayKind(inner), 'unsealed');
      // 2944c #18: a notice that carries a signature must verify against this
      // child's key; unsigned is still taken (old live client, touch-key
      // children — reasons in child-notice-signing.ts). Not acknowledged.
      if (SIGNED_NOTICE_KINDS.has(String(inner.t ?? ''))
          && await checkChildNotice(innerChildId, inner, getChildPublicKey(innerChildId)) === 'bad') {
        logGuardianIn(relayKind(inner), 'dropped_bad_signature');
        return;
      }
      const payload = { ...inner, child_id: innerChildId };
      const rejectionsAtStart = localWriteRejections(); // 1445: siehe applyApprovedContact
      // 1824i — WAS HIER HERAUSKOMMT, IST DIE BEDINGUNG DER QUITTUNG: hat dieser
      // Zweig die Meldung wirklich abgelegt? Jeder Zweig antwortet selbst; eine
      // Sorte, die dieses Gerät nicht kennt, fällt in den `default` und antwortet
      // NEIN. Vorher stand hier ein `switch` ohne Rückgabe, und quittiert wurde
      // danach in jedem Fall — gemessen (1824h, 12a/12b): eine unbekannte Sorte
      // und eine unzulässige Stufen-Bitte wurden quittiert, ohne dass irgendwo
      // etwas lag, und die Warteschlange des Kindes war danach leer (**P16**).
      //
      // Der Riegel ist der Übersetzer, nicht die Aufmerksamkeit: Der Ausdruck
      // MUSS `boolean` liefern, also muss jeder neue Zweig eine Antwort
      // zurückgeben. Wer es vergisst, bekommt entweder einen Übersetzungs-Fehler
      // oder fällt in den `default` — und der sagt NEIN, die Meldung bleibt beim
      // Kind liegen. Beide Wege sind der sichere Zustand.
      const abgelegt: boolean = ((): boolean => {
        switch (inner.t) {
          case 'stranger_request': return handleStrangerRequest(payload);
          // 3023: Die beiden Hinweise über ein Kind ab 12 (seine Entscheidung
          // über eine Kontakt-Anfrage, sein Kalender-Abo) gibt es nicht mehr —
          // ab 12 geht nichts an den Verwalter (Aras 3022 Q27). Einer von einer
          // älteren Kind-App wird quittiert, damit er dort nicht ewig liegt —
          // abgelegt und gezeigt wird nichts.
          case 'child_request_decision': return true;
          case 'child_calendar_subscription': return true;
          case 'child_cloud_service_added': return handleChildCloudService(payload);
          // 3791: Kalender-Abos in der App gibt es nicht mehr — der Haus-Kalender
          // liegt am Knoten des Hauses. Eine Bitte von einer älteren Kind-App
          // wird quittiert, damit sie dort nicht ewig liegt — abgelegt wird nichts.
          case 'calendar_subscription_request': return true;
          case 'space_join_request': return handleChildSpaceJoinRequest(payload);
          // 2990: Die Stufen-Bitte gibt es nicht mehr. Eine von einer älteren
          // Kind-App wird quittiert, damit sie dort nicht ewig liegt — abgelegt
          // wird nichts.
          case 'fsk_request': return true;
          case 'contact_scan_request': return handleChildContactScanRequest(payload);
          case 'group_join_request': return handleChildGroupJoinRequest(payload);
          case 'group_create_request': return handleChildGroupCreateRequest(payload);
          case 'group_create_withdrawn': return handleChildGroupCreateWithdrawn(payload);
          case 'calendar_invite_request': return handleChildCalendarInviteRequest(payload);
          case 'calendar_invite_withdrawn': return handleChildCalendarInviteWithdrawn(payload);
          case 'child_profile_self_edit': return handleChildProfileEditSealed(payload);
          default: logGuardianIn(relayKind(inner), 'unknown_kind'); return false;
        }
      })();
      // 1824: Dem Kind quittieren, dass DIESES Gerät die Meldung hat — sonst gilt
      // sie dort nie als zugestellt und bleibt in seiner Warteschlange. Seit
      // 1824i hängt das Ja am ABLEGEN, nicht am Ankommen: `abgelegt` oben, dazu
      // die eigene Kind-Liste (derselbe Anker wie in den Zweigen) und ein
      // Schreibvorgang, den der Speicher nicht abgewiesen hat (1445).
      //
      // 1885: Die Fremd-Anfrage trägt jetzt AUCH eine `relay_id` — sie wartet
      // beim Kind wie jede andere Meldung. Ihr einer Sonderfall (der „Fremde"
      // ist ein eigenes Verwalter-Gerät) quittiert an seiner eigenen Stelle,
      // weil dort nichts abgelegt, sondern freigegeben wird.
      const relayId = typeof inner.relay_id === 'string' ? inner.relay_id : '';
      if (identity && relayId && abgelegt && isMyChild(outerChildId) && localWriteRejections() === rejectionsAtStart) {
        logGuardianIn(relayKind(inner), 'acked');
        void sendGuardianRelayAck(identity, outerChildId, relayId);
      } else if (relayId) {
        // Warum nicht quittiert wird, steht im Protokoll dieses Geräts — dem Kind
        // geht nichts zurück (**S10**). Es merkt es daran, dass seine Meldung
        // liegen bleibt und beim nächsten Anlass erneut kommt.
        logGuardianIn(relayKind(inner), abgelegt ? 'not_acked' : 'not_stored');
      }
    })();
  };

  // Kind (3791): Kalender-Abos in der App gibt es nicht mehr — der Haus-Kalender
  // liegt als `calendar.ics` am Knoten des Hauses. Ein Ja oder eine Rücknahme
  // (`child_calendar_sub_approved` / `_revoked`) von einer älteren Verwalter-App
  // wird nicht übernommen und nicht geprüft; es wird nur quittiert, damit jenes
  // Gerät nicht bei jedem Abholen wieder zustellt — und nur an ein Gerät aus der
  // eigenen Verwalter-Liste (wie bei `ackSelfDetermined` ab 12). Eine gefälschte
  // Meldung erreicht damit nichts: die Quittung räumt beim Verwalter höchstens
  // ein gehaltenes Kalender-Paket, das ohnehin um nichts mehr bittet. Der
  // Schlüssel ist der, den die alte Verwalter-App dafür hält (`calendar:<Haus>`).
  const handleRetiredCalendarSubAnswer: ChildActionHandlers['handleRetiredCalendarSubAnswer'] = (msg) => {
    const kind = msg?.type === 'child_calendar_sub_revoked' ? 'child_calendar_sub_revoked' : 'child_calendar_sub_approved';
    const spaceId = typeof msg?.space_id === 'string' ? msg.space_id : '';
    logGuardianAnswerIn(kind, 'retired');
    if (spaceId) ackSelfDetermined(msg.parent_id, `calendar:${spaceId}`, msg.delivery_at, msg.via);
  };

  // Kind: Verwalter hat dem Haus-Beitritt zugestimmt (1129a). Hier landet der
  // Live-WS-Push (`child_space_join_approved`) ebenso wie dasselbe Paket aus der
  // Hold-und-Pull-Outbox des Verwalter-Geräts (483h: kein Server-Offline-Puffer).
  //
  // **Diese Nachricht schaltet nichts frei** — die Beitrittsanfrage hat der
  // Server beim Zustimmen längst angelegt (`recordJoinRequest`). Sie stellt nur
  // den Bildschirm des Kindes von „warte auf deinen Verwalter" auf „Anfrage
  // gestellt" um. 2943: it is still verified below (guardian signature against
  // the anchored guardian key, branch-verifies) — a false display would be a lie
  // to the child, even though nothing is unlocked by it.
  const handleChildSpaceJoinApproved: ChildActionHandlers['handleChildSpaceJoinApproved'] = async (msg) => {
    const SORTE = 'child_space_join_approved'; // 2170: siehe applyApprovedContact
    if (!identity) { logGuardianAnswerIn(SORTE, 'no_identity'); return; }
    // 987: Ab FSK 12 entscheidet das Kind selbst, welchem Haus es beitritt —
    // eine Verwalter-Zusage wird nicht mehr übernommen, auch echt signiert nicht.
    // 2945ak: außer für ein Haus über seiner Stufe, um das dieses Gerät seinen
    // Verwalter selbst gebeten hat — dort ist der Verwalter der Weg hinein.
    if (isChildSelfDetermined() && !hasAboveLevelSpaceJoinWish(typeof msg.space_id === 'string' ? msg.space_id : '')) {
      console.warn('[987] child_space_join_approved verworfen — ab FSK 12 entscheidet das Kind selbst über seine Häuser');
      logGuardianAnswerIn(SORTE, 'self_determined');
      if (typeof msg.space_id === 'string') ackSelfDetermined(msg.parent_id, spaceJoinDeliveryKey(msg.space_id), msg.delivery_at, msg.via); // 2943 D13
      return;
    }
    const rejectionsAtStart = localWriteRejections(); // 1445: siehe applyApprovedContact
    const spaceId = typeof msg.space_id === 'string' ? msg.space_id : null;
    const gruenderId = typeof msg.gruender_id === 'string' ? msg.gruender_id : null;
    if (!spaceId || !gruenderId) { logGuardianAnswerIn(SORTE, 'no_subject'); return; }
    const parentId = typeof msg.parent_id === 'string' ? msg.parent_id : null;
    const signature = typeof msg.signature === 'string' ? msg.signature : null;
    const timestamp = typeof msg.timestamp === 'string' ? msg.timestamp : null;
    if (typeof msg.child_id === 'string' && msg.child_id !== identity.deviceId) { logGuardianAnswerIn(SORTE, 'not_for_me'); return; }
    if (!parentId || !signature || !timestamp) {
      console.warn('[1129a] child_space_join_approved ohne Signatur verworfen');
      logGuardianAnswerIn(SORTE, 'unsigned');
      void refuseGuardianDelivery(identity, { guardianId: parentId, key: spaceJoinDeliveryKey(spaceId), deliveryAt: msg.delivery_at, reason: 'unsigned' }); // 3356b
      return;
    }
    if (!isMyGuardianDevice(parentId)) {
      console.warn('[1129a] child_space_join_approved von Nicht-Verwalter verworfen');
      logGuardianAnswerIn(SORTE, 'not_my_guardian');
      refuseUnknownSigner(SORTE, { // 3356b
        guardianId: parentId, key: spaceJoinDeliveryKey(spaceId), deliveryAt: msg.delivery_at,
        proof: {
          jwk: msg.parent_public_key_jwk, signature,
          signedData: spaceJoinApprovalSignedData(
            identity.deviceId, spaceId, gruenderId, timestamp,
            typeof msg.sealed === 'string' ? msg.sealed : '',
            typeof msg.space_name_encrypted === 'string' ? msg.space_name_encrypted : '',
          ),
        },
      });
      return;
    }
    if (!isVerwalterConfirmedByServer()) { logGuardianAnswerIn(SORTE, 'guardian_not_confirmed'); return; } // 2943 D4
    const joinFallback = (msg?.parent_public_key_jwk && typeof msg.parent_public_key_jwk === 'object')
      ? msg.parent_public_key_jwk as JsonWebKey : null;
    const guardianKey = await resolveGuardianPublicKey(parentId, joinFallback);
    if (!guardianKey) {
      console.warn('[1129a] Verwalter-Public-Key nicht auflösbar — Haus-Zusage verworfen');
      logGuardianAnswerIn(SORTE, 'no_guardian_key');
      return;
    }
    // Haus, Gründer, der durchgereichte Namens-Blob und der verschlüsselte
    // Haus-Name hängen mit in der Signatur — sie müssen also VOR der Prüfung
    // feststehen. Passt eines nicht, wird die ganze Zusage verworfen (fail-closed).
    const sealed = typeof msg.sealed === 'string' ? msg.sealed : '';
    const encName = typeof msg.space_name_encrypted === 'string' ? msg.space_name_encrypted : '';
    const dataToVerify = spaceJoinApprovalSignedData(identity.deviceId, spaceId, gruenderId, timestamp, sealed, encName);
    if (!(await verifyAnyIdentitySignature(guardianKey, signature, dataToVerify))) {
      console.warn('[1129a] child_space_join_approved mit ungültiger Signatur verworfen');
      logGuardianAnswerIn(SORTE, 'bad_signature');
      return;
    }
    // 835: Replay-Schutz — derselbe High-Water-Merker wie bei Kontakt-
    // Freigaben, NACH der Signaturprüfung (sonst vergiftete ihn ein
    // unsignierter Fake). Gleicher Zeitstempel bleibt zugelassen, damit die
    // Hold-und-Pull-Wiederholung erneut quittiert werden kann.
    if (!admitGuardianGrant(spaceJoinGrantSubject(spaceId), timestamp)) {
      console.warn('[835] child_space_join_approved älter als der zuletzt verarbeitete Verwalter-Stand — Replay verworfen');
      logGuardianAnswerIn(SORTE, 'replay');
      ackSuperseded(SORTE, parentId, spaceJoinDeliveryKey(spaceId), msg.delivery_at, msg.via);
      return;
    }
    // 1375h: hinter der geprüften Unterschrift — siehe Kontakt-Freigabe.
    recordVerifiedGuardianAction(parentId, 'space_join_approval', 'approve_space_join', timestamp);
    // 368c: Haus-Name kommt als PWCv1-Ciphertext (E2E vom Verwalter). Lokal
    // entschlüsseln; bei Fehler/Fehlen bleibt die Haus-ID stehen. KEIN
    // Klartext-Rückfall (nicht von der Signatur gedeckt).
    let spaceName = spaceId;
    const openingKey = getOpeningKey(identity);
    if (encName && openingKey) {
      try {
        const dec = await decryptGuardianSettingPayload(openingKey, identity.deviceId, encName);
        if (dec) spaceName = dec;
      } catch { /* Haus-ID als Rückfall */ }
    }
    // Die Bitte ist erledigt, die Anfrage steht beim Gründer: aus „warte auf
    // deinen Verwalter" wird „Anfrage gestellt" — dieselbe Liste, die auch ein
    // Konto ab FSK 12 nach `sendJoinRequest` führt.
    removeSpaceJoinWish(spaceId);
    savePendingRequest({
      space_id: spaceId,
      space_name: spaceName,
      gruender_id: gruenderId,
      sent_at: new Date().toISOString(),
    });
    // 483h: Empfang dem Verwalter quittieren (signiert) → gehaltene Zustellung
    // fällt weg. Kein Server-Puffer mehr.
    // 1445: siehe applyApprovedContact — ohne echten Schreibvorgang keine Quittung.
    logGuardianAnswerIn(SORTE, 'applied');
    if (localWriteRejections() === rejectionsAtStart) {
      logGuardianAnswerIn(SORTE, 'acked');
      void sendGuardianDeliveryAck(identity, parentId, spaceJoinDeliveryKey(spaceId), msg.delivery_at, msg.via);
    } else {
      logGuardianAnswerIn(SORTE, 'not_acked');
    }
    showFlashToast(i18n.t('guardianNotice.joinRequestApproved', { who: guardianWho(parentId) }), 'green', { durationMs: 5000 });
  };

  /**
   * 1730 — Child: the guardian said yes to a group invitation. Lands from the
   * live relay and from the guardian's hold-and-pull outbox alike (483h).
   *
   * THIS is the bolt, not a display switch: no server stands in between (**S2**),
   * so what the child device lets through here is all there is. Checked in the
   * same chain as every other guardian yes — guardian anchored and confirmed
   * (1346: an unconfirmed guardian cannot decide for a child), key self-certifying,
   * signature over child, group and time, replay stamp — and only then the group
   * comes into being. Not a server bolt, and never described as one (**S7**).
   */
  const handleChildGroupJoinApproved: ChildActionHandlers['handleChildGroupJoinApproved'] = async (msg) => {
    // 2170 — THIS is the handler the report is about: „I confirm the two group
    // invitations on the Windows app and nothing happens" (noticed at 1705).
    // Eleven ways out of here and every one of them was silent, so the sentence
    // could not be answered from either device. Now each names itself
    // (`guardian-bridge-diag.ts`). What is written is the SORT and the RESULT —
    // never the group, never a person (**R2**, **S2**).
    const SORTE = 'child_group_join_approved';
    if (!identity) { logGuardianAnswerIn(SORTE, 'no_identity'); return; }
    // 987: from 12 the child decides itself — a guardian yes is not taken, even
    // when genuinely signed. Same bolt as the three other approvals.
    if (isChildSelfDetermined()) {
      console.warn('[987] child_group_join_approved verworfen — ab FSK 12 entscheidet das Kind selbst über seine Gruppen');
      logGuardianAnswerIn(SORTE, 'self_determined');
      if (typeof msg.group_id === 'string') ackSelfDetermined(msg.parent_id, groupJoinDeliveryKey(msg.group_id), msg.delivery_at, msg.via); // 2943 D13
      return;
    }
    const rejectionsAtStart = localWriteRejections(); // 1445: siehe applyApprovedContact
    const groupId = typeof msg.group_id === 'string' ? msg.group_id : null;
    if (!groupId) { logGuardianAnswerIn(SORTE, 'no_subject'); return; }
    const parentId = typeof msg.parent_id === 'string' ? msg.parent_id : null;
    const signature = typeof msg.signature === 'string' ? msg.signature : null;
    const timestamp = typeof msg.timestamp === 'string' ? msg.timestamp : null;
    if (typeof msg.child_id === 'string' && msg.child_id !== identity.deviceId) { logGuardianAnswerIn(SORTE, 'not_for_me'); return; }
    if (!parentId || !signature || !timestamp) {
      console.warn('[1730] child_group_join_approved ohne Signatur verworfen');
      logGuardianAnswerIn(SORTE, 'unsigned');
      void refuseGuardianDelivery(identity, { guardianId: parentId, key: groupJoinDeliveryKey(groupId), deliveryAt: msg.delivery_at, reason: 'unsigned' }); // 3356b
      return;
    }
    // 3329: the guardian's second device carries the yes too (`isMyGuardianDevice`) —
    // the signature below binds `parentId` to its self-certifying key.
    if (!isMyGuardianDevice(parentId) || !isVerwalterConfirmedByServer()) {
      console.warn('[1730] child_group_join_approved von Nicht-Verwalter verworfen');
      // Two reasons in one bolt, and a person needs them apart: a yes from
      // somebody who is not a guardian of this child at all, or a yes from a
      // guardian whose bind the server has not confirmed (1346). The second is
      // the one that looks like „nothing happens" while everything else is right.
      logGuardianAnswerIn(SORTE, isMyGuardianDevice(parentId) ? 'guardian_not_confirmed' : 'not_my_guardian');
      // 3356b: not a guardian of mine is final; an unconfirmed one can still turn.
      if (!isMyGuardianDevice(parentId)) {
        refuseUnknownSigner(SORTE, {
          guardianId: parentId, key: groupJoinDeliveryKey(groupId), deliveryAt: msg.delivery_at,
          proof: {
            jwk: msg.parent_public_key_jwk, signature,
            signedData: groupJoinApprovalSignedData(identity.deviceId, groupId, typeof msg.roster_digest === 'string' ? msg.roster_digest : '', timestamp),
          },
        });
      }
      return;
    }
    const fallback = (msg?.parent_public_key_jwk && typeof msg.parent_public_key_jwk === 'object')
      ? msg.parent_public_key_jwk as JsonWebKey : null;
    const guardianKey = await resolveGuardianPublicKey(parentId, fallback);
    if (!guardianKey) {
      console.warn('[1730] Verwalter-Public-Key nicht auflösbar — Gruppen-Zusage verworfen');
      logGuardianAnswerIn(SORTE, 'no_guardian_key');
      return;
    }
    // 2950e: the yes names the roster it covers (card 11.34). A yes without one
    // (an app before 2950) covers no roster and is not taken. 2950x: but the
    // guardian's card is answered and gone — so he is asked again, about the
    // roster held here, instead of the child waiting for good.
    const rosterDigest = typeof msg.roster_digest === 'string' ? msg.roster_digest : null;
    if (!rosterDigest) {
      // The old string is the new one with an empty digest — only a genuinely
      // signed old yes asks again.
      if (await verifyAnyIdentitySignature(guardianKey, signature, groupJoinApprovalSignedData(identity.deviceId, groupId, '', timestamp))) {
        reaskGuardianForHeldInvitation(groupId, identity.deviceId);
      }
      logGuardianAnswerIn(SORTE, 'unsigned');
      return;
    }
    const dataToVerify = groupJoinApprovalSignedData(identity.deviceId, groupId, rosterDigest, timestamp);
    if (!(await verifyAnyIdentitySignature(guardianKey, signature, dataToVerify))) {
      console.warn('[1730] child_group_join_approved mit ungültiger Signatur verworfen');
      logGuardianAnswerIn(SORTE, 'bad_signature');
      return;
    }
    // 835: replay stamp AFTER the signature check (an unsigned fake would
    // otherwise poison it). The same timestamp stays admitted, so the outbox
    // repeat can be acknowledged again.
    if (!admitGuardianGrant(groupJoinGrantSubject(groupId), timestamp)) {
      console.warn('[835] child_group_join_approved älter als der zuletzt verarbeitete Verwalter-Stand — Replay verworfen');
      logGuardianAnswerIn(SORTE, 'replay');
      ackSuperseded(SORTE, parentId, groupJoinDeliveryKey(groupId), msg.delivery_at, msg.via);
      return;
    }
    // 2950e: the held invitation must be the roster he said yes to. Another
    // one (a newer invitation replaced it and asked him again) is not covered:
    // nothing is stored, nothing acknowledged — his answer to the new question
    // comes under the same key and replaces this one.
    const held = heldGroupInvitation(groupId);
    if (held && heldInvitationRosterDigest(held, identity.deviceId) !== rosterDigest) {
      console.warn('[2950e] child_group_join_approved für eine andere Mitglieder-Liste — nichts aufgenommen');
      // 2950x: a yes over a shortened list (a request from before 2950) never
      // fits; ask once more about exactly the held roster.
      reaskGuardianForHeldInvitation(groupId, identity.deviceId);
      logGuardianAnswerIn(SORTE, 'other_list');
      return;
    }
    recordVerifiedGuardianAction(parentId, 'group_join_approval', 'approve_group_join', timestamp);
    // Without the stored yes nothing is acknowledged: the outbox keeps
    // delivering until it holds (**P16**).
    if (!markGroupAdmittedByGuardian(groupId)) { logGuardianAnswerIn(SORTE, 'not_stored'); return; }
    if (held) {
      const applied = await applyHeldGroupInvitation(held, { deviceId: identity.deviceId, displayName: ownShareableName() });
      // 2950e: the storage did not take the group — the invitation stays held,
      // nothing is acknowledged, the outbox delivers the yes again.
      if (applied === INVITATION_NOT_STORED) { logGuardianAnswerIn(SORTE, 'not_stored'); return; }
      // Through the funnel (1705s): a yes that produced a group leaves the row
      // about the announcement standing (it now reads „a second group stands
      // beside it" — what the previous shape promised a yes would do); a yes
      // whose invitation no longer applies takes it with it.
      // 2170 (card 0.1.87): and it was TRIED — so a `null` here turns the
      // waiting row into the row that says the yes came and no group did.
      retireHeldGroupInvitation(groupId, applied, { attempted: true });
      if (applied) {
        logGuardianAnswerIn(SORTE, 'applied');
        setChatListVersion((v) => v + 1);
        showFlashToast(i18n.t('guardianNotice.groupJoined', { who: guardianWho(parentId), group: applied.name }), 'green', { durationMs: 5000 });
      } else {
        // The invitation was held but produced no group. Until 2170 nothing at
        // all was shown for it — and a person who reports „nothing happens" is
        // very likely standing exactly here. Now the Kreis row says so and who
        // can resolve it (card 0.1.87, `doneInvitationLine`); no toast, it is
        // no refusal on a press.
        logGuardianAnswerIn(SORTE, 'apply_null');
      }
    } else {
      logGuardianAnswerIn(SORTE, 'no_held_invitation');
    }
    // No held invitation (storage did not take it, or this device never held
    // it): the stored yes lets the next invitation or group message create the
    // group. Nothing to show until then — a toast would promise a group that is
    // not there yet.
    if (localWriteRejections() === rejectionsAtStart) {
      logGuardianAnswerIn(SORTE, 'acked');
      void sendGuardianDeliveryAck(identity, parentId, groupJoinDeliveryKey(groupId), msg.delivery_at, msg.via);
    } else {
      logGuardianAnswerIn(SORTE, 'not_acked');
    }
  };

  /**
   * 4175 (Aras 4175e) — Child: the guardian said yes to an appointment
   * invitation held for him. The bolt is the same chain as the group yes — from
   * 12 refused, addressed to this device, guardian anchored and confirmed, key
   * self-certifying, signature over child, appointment, digest and time, replay
   * stamp — plus the content: the held invitation must give the signed digest.
   * Only then it is filed, as accepted (his yes is the yes; the answer goes to
   * the organizer like a tapped „Zusagen").
   */
  const handleChildCalendarInviteApproved: ChildActionHandlers['handleChildCalendarInviteApproved'] = async (msg) => {
    const SORTE = 'child_calendar_invite_approved';
    if (!identity) { logGuardianAnswerIn(SORTE, 'no_identity'); return; }
    const eventId = typeof msg.event_id === 'string' ? msg.event_id : null;
    if (!eventId) { logGuardianAnswerIn(SORTE, 'no_subject'); return; }
    const key = calendarInviteDeliveryKey(eventId);
    if (isChildSelfDetermined()) {
      logGuardianAnswerIn(SORTE, 'self_determined');
      ackSelfDetermined(msg.parent_id, key, msg.delivery_at, msg.via);
      return;
    }
    const rejectionsAtStart = localWriteRejections();
    const parentId = typeof msg.parent_id === 'string' ? msg.parent_id : null;
    const signature = typeof msg.signature === 'string' ? msg.signature : null;
    const timestamp = typeof msg.timestamp === 'string' ? msg.timestamp : null;
    const inviteDigest = typeof msg.invite_digest === 'string' ? msg.invite_digest : '';
    if (typeof msg.child_id === 'string' && msg.child_id !== identity.deviceId) { logGuardianAnswerIn(SORTE, 'not_for_me'); return; }
    if (!parentId || !signature || !timestamp || !inviteDigest) {
      logGuardianAnswerIn(SORTE, 'unsigned');
      void refuseGuardianDelivery(identity, { guardianId: parentId, key, deliveryAt: msg.delivery_at, reason: 'unsigned' });
      return;
    }
    const signedData = calendarInviteApprovalSignedData(identity.deviceId, eventId, inviteDigest, timestamp);
    if (!isMyGuardianDevice(parentId) || !isVerwalterConfirmedByServer()) {
      logGuardianAnswerIn(SORTE, isMyGuardianDevice(parentId) ? 'guardian_not_confirmed' : 'not_my_guardian');
      if (!isMyGuardianDevice(parentId)) {
        refuseUnknownSigner(SORTE, {
          guardianId: parentId, key, deliveryAt: msg.delivery_at,
          proof: { jwk: msg.parent_public_key_jwk, signature, signedData },
        });
      }
      return;
    }
    const fallback = (msg?.parent_public_key_jwk && typeof msg.parent_public_key_jwk === 'object')
      ? msg.parent_public_key_jwk as JsonWebKey : null;
    const guardianKey = await resolveGuardianPublicKey(parentId, fallback);
    if (!guardianKey) { logGuardianAnswerIn(SORTE, 'no_guardian_key'); return; }
    if (!(await verifyAnyIdentitySignature(guardianKey, signature, signedData))) {
      logGuardianAnswerIn(SORTE, 'bad_signature');
      return;
    }
    if (!admitGuardianGrant(calendarInviteGrantSubject(eventId), timestamp)) {
      logGuardianAnswerIn(SORTE, 'replay');
      ackSuperseded(SORTE, parentId, key, msg.delivery_at, msg.via);
      return;
    }
    const held = heldCalendarInvite(eventId);
    if (held && held.digest !== inviteDigest) {
      // A changed version waits — it asked him again under the same key, and
      // his answer to THAT replaces this one. Nothing filed, nothing acknowledged.
      logGuardianAnswerIn(SORTE, 'other_version');
      return;
    }
    recordVerifiedGuardianAction(parentId, 'calendar_invite_approval', 'approve_calendar_invite', timestamp);
    if (held) {
      const invite = (held.record as { invite?: Parameters<typeof addInvitation>[0] } | null)?.invite;
      if (invite && invite.eventId === eventId) {
        const rec = addInvitation(invite);
        if (!loadInvitations().some((i) => i.eventId === eventId)) { logGuardianAnswerIn(SORTE, 'not_stored'); return; }
        if (rec.myStatus === 'pending') answerInvitation(eventId, 'accepted');
        logGuardianAnswerIn(SORTE, 'applied');
      } else {
        logGuardianAnswerIn(SORTE, 'apply_null');
      }
      releaseHeldCalendarInvite(eventId);
    } else {
      // Nothing held any more (withdrawn, its day passed, or already filed):
      // the yes asks for nothing — acknowledged so it stops.
      logGuardianAnswerIn(SORTE, 'no_held_invitation');
    }
    if (localWriteRejections() === rejectionsAtStart) {
      logGuardianAnswerIn(SORTE, 'acked');
      void sendGuardianDeliveryAck(identity, parentId, key, msg.delivery_at, msg.via);
    } else {
      logGuardianAnswerIn(SORTE, 'not_acked');
    }
  };

  /**
   * 1730o — Child: the guardian said yes to a group this child wants to create.
   * The bolt, like the yes to an invitation above: no server in between (**S2**),
   * so what this device checks is all there is. Same chain — from 12 refused,
   * addressed to this device, guardian anchored and confirmed, key
   * self-certifying, signature, replay stamp — plus the content: the signed
   * digest must be the digest of the wish this device holds. Only then the
   * group comes into being and is announced.
   */
  const handleChildGroupCreateApproved: ChildActionHandlers['handleChildGroupCreateApproved'] = async (msg) => {
    const SORTE = 'child_group_create_approved'; // 2170: siehe applyApprovedContact
    if (!identity) { logGuardianAnswerIn(SORTE, 'no_identity'); return; }
    if (isChildSelfDetermined()) {
      console.warn('[987] child_group_create_approved verworfen — ab FSK 12 legt das Kind seine Gruppen selbst an');
      logGuardianAnswerIn(SORTE, 'self_determined');
      if (typeof msg.request_id === 'string') ackSelfDetermined(msg.parent_id, groupCreateDeliveryKey(msg.request_id), msg.delivery_at, msg.via); // 2943 D13
      return;
    }
    const rejectionsAtStart = localWriteRejections(); // 1445: siehe applyApprovedContact
    const requestId = typeof msg.request_id === 'string' ? msg.request_id : null;
    const digest = typeof msg.content_digest === 'string' ? msg.content_digest : null;
    if (!requestId || !digest) { logGuardianAnswerIn(SORTE, 'no_subject'); return; }
    const parentId = typeof msg.parent_id === 'string' ? msg.parent_id : null;
    const signature = typeof msg.signature === 'string' ? msg.signature : null;
    const timestamp = typeof msg.timestamp === 'string' ? msg.timestamp : null;
    if (typeof msg.child_id === 'string' && msg.child_id !== identity.deviceId) { logGuardianAnswerIn(SORTE, 'not_for_me'); return; }
    if (!parentId || !signature || !timestamp) {
      console.warn('[1730o] child_group_create_approved ohne Signatur verworfen');
      logGuardianAnswerIn(SORTE, 'unsigned');
      void refuseGuardianDelivery(identity, { guardianId: parentId, key: groupCreateDeliveryKey(requestId), deliveryAt: msg.delivery_at, reason: 'unsigned' }); // 3356b
      return;
    }
    if (!isMyGuardianDevice(parentId) || !isVerwalterConfirmedByServer()) { // 3329: as the yes to an invitation
      console.warn('[1730o] child_group_create_approved von Nicht-Verwalter verworfen');
      logGuardianAnswerIn(SORTE, isMyGuardianDevice(parentId) ? 'guardian_not_confirmed' : 'not_my_guardian');
      if (!isMyGuardianDevice(parentId)) { // 3356b
        refuseUnknownSigner(SORTE, {
          guardianId: parentId, key: groupCreateDeliveryKey(requestId), deliveryAt: msg.delivery_at,
          proof: { jwk: msg.parent_public_key_jwk, signature, signedData: groupCreateApprovalSignedData(identity.deviceId, requestId, digest, timestamp) },
        });
      }
      return;
    }
    const fallback = (msg?.parent_public_key_jwk && typeof msg.parent_public_key_jwk === 'object')
      ? msg.parent_public_key_jwk as JsonWebKey : null;
    const guardianKey = await resolveGuardianPublicKey(parentId, fallback);
    if (!guardianKey) {
      console.warn('[1730o] Verwalter-Public-Key nicht auflösbar — Anlege-Zusage verworfen');
      logGuardianAnswerIn(SORTE, 'no_guardian_key');
      return;
    }
    const dataToVerify = groupCreateApprovalSignedData(identity.deviceId, requestId, digest, timestamp);
    if (!(await verifyAnyIdentitySignature(guardianKey, signature, dataToVerify))) {
      console.warn('[1730o] child_group_create_approved mit ungültiger Signatur verworfen');
      logGuardianAnswerIn(SORTE, 'bad_signature');
      return;
    }
    if (!admitGuardianGrant(groupCreateGrantSubject(requestId), timestamp)) {
      console.warn('[835] child_group_create_approved älter als der zuletzt verarbeitete Verwalter-Stand — Replay verworfen');
      logGuardianAnswerIn(SORTE, 'replay');
      ackSuperseded(SORTE, parentId, groupCreateDeliveryKey(requestId), msg.delivery_at, msg.via);
      return;
    }
    const held = heldGroupCreation(requestId);
    if (held) {
      // The yes is bound to the list the guardian was shown. Another list —
      // a request the relay did not prove, or a wish changed in between — is
      // not what he said yes to: nothing is created, and nothing acknowledged.
      const own = await groupCreationDigest(held.name, held.members.map((m) => m.deviceId));
      if (own !== digest) {
        console.warn('[1730o] child_group_create_approved für eine andere Liste — nichts angelegt');
        logGuardianAnswerIn(SORTE, 'other_list');
        return;
      }
      recordVerifiedGuardianAction(parentId, 'group_create_approval', 'approve_group_create', timestamp);
      // Remove the wish BEFORE creating: a repeated delivery of the same yes
      // must find nothing, or it would create the group a second time. If the
      // store does not take the removal, nothing is created now — the yes
      // comes again (**P16**).
      if (!dropHeldGroupCreation(requestId)) { logGuardianAnswerIn(SORTE, 'not_stored'); return; }
      let meta;
      try {
        meta = await createGroupWithCard({
          name: held.name,
          owner: { deviceId: identity.deviceId, displayName: ownShareableName(), role: 'owner' },
          members: held.members.map((m) => ({ deviceId: m.deviceId, displayName: m.displayName, role: 'member' as const })),
        }, { guardianYes: true }); // 2950f: the checked yes is this account's door
      } catch (err) {
        // Not created: the wish goes back where it stood, and without an
        // acknowledgement the yes comes again.
        console.error('[1730o] Gruppe nach Zusage nicht angelegt:', err);
        logGuardianAnswerIn(SORTE, 'apply_null');
        holdGroupCreation(held);
        return;
      }
      // 1730t: The group travels to the child's other devices through the
      // device sync, and there it asks `mayJoinGroup` like every other way. The
      // yes it was created on travels with it (`group_admission`) — otherwise
      // the second device would refuse a group the guardian approved.
      markGroupAdmittedByGuardian(meta.id);
      window.dispatchEvent(new CustomEvent(GROUP_CREATED_BY_APPROVAL_EVENT, { detail: { groupId: meta.id } }));
      setChatListVersion((v) => v + 1);
      logGuardianAnswerIn(SORTE, 'applied');
      showFlashToast(i18n.t('guardianNotice.groupCreated', { who: guardianWho(parentId), group: meta.name }), 'green', { durationMs: 5000 });
    } else {
      logGuardianAnswerIn(SORTE, 'no_held_invitation');
    }
    // No held wish: the child took it back, or this yes already created the
    // group. Either way there is nothing to create — acknowledged, so the
    // guardian's outbox stops.
    if (localWriteRejections() === rejectionsAtStart) {
      logGuardianAnswerIn(SORTE, 'acked');
      void sendGuardianDeliveryAck(identity, parentId, groupCreateDeliveryKey(requestId), msg.delivery_at, msg.via);
    } else {
      logGuardianAnswerIn(SORTE, 'not_acked');
    }
  };

  // 987b: handleGuardianAccessChanged ENTFERNT. Der Schalter „Verwalter-
  // Einstellungen erlauben" (ab FSK 16) gibt es nicht mehr — samt Server-Feld und
  // Endpunkt —, also kommt auch die Meldung `guardian_access_changed` nie mehr.
  // Ab FSK 12 wirkt ohnehin keine Verwalter-Einstellung (isChildSelfDetermined).

  return {
    applyApprovedContact,
    handleChildLinked,
    handleChildUnlinked,
    handleChildFskUpgraded,
    handleChildProfileSync,
    handleChildProfileSelfEdit,
    handleChildDetached,
    handleChildContactApproved,
    handleChildContactRevoked,
    handleChildSettingsUpdate,
    handleGuardianAuditNote,
    handleGuardianAuditRebind,
    handleGuardianRelay,
    handleStrangerRequest,
    handleChildCloudService,
    handleRetiredCalendarSubAnswer,
    handleChildSpaceJoinRequest,
    handleChildSpaceJoinApproved,
    handleChildContactScanRequest,
    handleChildGroupJoinRequest,
    handleChildGroupJoinApproved,
    handleChildGroupCreateRequest,
    handleChildGroupCreateWithdrawn,
    handleChildGroupCreateApproved,
    handleChildCalendarInviteRequest,
    handleChildCalendarInviteWithdrawn,
    handleChildCalendarInviteApproved,
  };
}
