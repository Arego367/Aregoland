import { useEffect, useRef } from "react";
import type { P2PManager } from "@/app/lib/p2p-manager";
import { loadIdentity, ACCOUNT_ANCHOR_SET_EVENT, type UserIdentity } from "@/app/auth/identity";
import { registerFskPurge } from "@/app/auth/fsk";
import { initContactSync } from "@/app/auth/contacts";
import { initPersonRemovedSync } from "@/app/lib/person-purge";
import { backfillContactChats, CONTACT_LINKED_EVENT } from "@/app/lib/contact-link";
import { loadPersistedChats } from "@/app/lib/chats";
import { isGroupId, subscribeGroupMembersChanged } from "@/app/lib/menschen-group-members";
import { groupMemberRoomIds } from "@/app/lib/group-member-rooms";
import { kreisDeviceId } from "@/app/lib/identities/kreis-identity";
import { initIdentityContactsSync } from "@/app/lib/identities/identity-contacts";
import { staggerConnects, type ConnectStagger } from "@/app/lib/connect-stagger";
import { useP2PHandlers } from "@/app/hooks/use-p2p-handlers";
import { useMlsCommitReceiver } from "@/app/hooks/use-mls-commit-receiver";
import { useMlsGroupDuty } from "@/app/hooks/use-mls-group-duty";
import { useMlsKeyOffer } from "@/app/hooks/use-mls-key-offer";
import { useInboxListener } from "@/app/hooks/use-inbox-listener";
import { useCalendarSyncOutbox } from "@/app/hooks/use-calendar-sync-outbox";
import { useShoppingMealPlanReconcile } from "@/app/hooks/use-shopping-meal-plan-reconcile";
import { startDeviceSync } from "@/app/lib/device-sync";
import { initSyncEngine } from "@/app/lib/sync-engine";
import { startNestSyncBridge } from "@/app/lib/nest/nest-sync-bridge";
import { initRelayMailbox } from "@/app/lib/relay-mailbox";
import { initSendWithdraw } from "@/app/lib/send-withdraw";
import { initRewardSync } from "@/app/lib/task-rewards";
import { initDayLayoutSync } from "@/app/lib/day-layout";
import { initPastSync } from "@/app/lib/past";
import { initTaskPlacesSync } from "@/app/lib/task-places";
import { dropFormerStores } from "@/app/lib/former-stores";
import { initBirthdayReminderWatch } from "@/app/lib/calendar-birthday-sources";
import { initPointsSync } from "@/app/lib/points";
import { initMealSuggestionSync } from "@/app/lib/meal-suggestions";
import { initRecipesSync } from "@/app/lib/recipes";
import { initCookingSettingsSync } from "@/app/lib/cooking-settings";
import { whenCards } from "@/app/lib/core/app-core";
import { initPasswordsSync } from "@/app/lib/passwords/entries";
import { initVaultCardsSync } from "@/app/lib/passwords/cards";
import { initVaultFiltersSync } from "@/app/lib/passwords/vault-filters";
import { initPasskeysSync } from "@/app/lib/passwords/passkeys";
import { initAutofillSync } from "@/app/lib/passwords/autofill-sync";
import { initPasskeyCopy } from "@/app/lib/passwords/passkey-sync";
import { initVaultFeed } from "@/app/lib/passwords/vault-feed";
import { initMealPlanSync } from "@/app/lib/meal-plan";
import { initShoppingListSync } from "@/app/lib/shopping-list";
import { initContactCategoriesSync } from "@/app/lib/contact-categories";
import { initPocketMoneySync } from "@/app/lib/pocket-money";
import { initDiarySync } from "@/app/lib/diary";
import { initGroupAreasSync } from "@/app/lib/group-areas";
import { initGroupAreaContentSync } from "@/app/lib/group-area-sync";
import { initGroupSync } from "@/app/lib/menschen-group-members";
import { initGroupMembershipEndedWatch } from "@/app/lib/group-membership-ended";
import { initGroupTeardown } from "@/app/lib/group-teardown";
import { initGroupMoveFollow } from "@/app/lib/group-move";
import { initFamilyRoundSync } from "@/app/lib/family-round";
import { initNestInviteSync } from "@/app/lib/nest/nest-invite";
import { initSpaceLeaveSync } from "@/app/lib/space-leave-sync";
import { initCrossOwnerOutboxSync } from "@/app/lib/cross-owner-delivery";
import { initCloudFileSync } from "@/app/lib/cloud-file-sync";
import { initCloudIndexSync } from "@/app/lib/cloud-index-sync";
import { initWorldSync } from "@/app/lib/world-sync";
import { initChildProfileSync } from "@/app/lib/child-profile-sync";
import { initChildAliasMemorySync } from "@/app/lib/child-alias-memory-sync";
import { initGuardianMirrorSync } from "@/app/lib/guardian-mirror";
import { initGuardianRelaySync } from "@/app/lib/guardian-relay-outbox";
import { initGuardianDeliverySync } from "@/app/lib/guardian-delivery-outbox";
import { initChildResendSync } from "@/app/lib/child-settings-resend";
import { initChildLinkSync } from "@/app/lib/child-link-pending";
import { initContactOutboxSync } from "@/app/lib/contact-outbox";
import { initWelcomePendingSync } from "@/app/lib/mls/welcome-pending";
import { initGuardianAuditSync } from "@/app/lib/guardian-audit-local";
import { initChildGuardianAuditSync } from "@/app/lib/child-guardian-audit";
import { initOwnProfileSync } from "@/app/lib/own-profile-sync";
import { announceSelfDevice, initAccountDevices } from "@/app/lib/account-devices";
import { initAccountKeySync } from "@/app/lib/account-key";
import { initSpaceMemberDevices } from "@/app/lib/space-member-devices-sync";
import { initSenderKeyReaderWatch } from "@/app/lib/sender-key-reader-watch";
import { initOwnHouseMirror } from "@/app/lib/own-house-mirror";
import { initHouseTaskMirror } from "@/app/lib/room-task-devices";
import { initHouseChatPosts } from "@/app/lib/house-chat-post";
import { initHouseClosed } from "@/app/lib/house-closed";
import { initHousePointsSync } from "@/app/lib/house-points";
import { initTaskPhotoDevices } from "@/app/lib/task-photo-devices";
import { initSiblingAnchorRecheck } from "@/app/lib/space-anchor-recheck";
import { initChatMirrorSync } from "@/app/lib/chat-mirror-sync";
import { initChatReadSync } from "@/app/lib/chat-read-sync";
import { initSiteStore } from "@/app/lib/space-site-store";
import { initBookingDevices } from "@/app/lib/booking-sync";
import { initMediaHolderSync } from "@/app/lib/media-holders";
import { initCallRingSync } from "@/app/lib/call-ring-sync";
import { initDesktopCloudRelay } from "@/app/lib/desktop-cloud-relay";
import { initIdentityListSync } from "@/app/lib/identities/identity-list-sync";
import { initIdentityJoin } from "@/app/lib/identities/identity-join";
import { initIdentityRecovery } from "@/app/lib/identities/identity-recovery";
import { initCloudAccessSync } from "@/app/lib/cloud-access-sync";
import { initCloudFolderSecretSync } from "@/app/lib/cloud-folder-secret-sync";
import { initSpaceStorageAccess } from "@/app/lib/space-cloud-folder-secret-sync";
import { initSettingsSync } from "@/app/lib/settings-sync";
import { initAllowLinksSync } from "@/app/lib/allow-links-sync";
import { initUnlockSecretSync } from "@/app/lib/unlock-secret-sync";
import { initAccountProofFpSync } from "@/app/lib/account-proof-fp-sync";
import { initAccountProofPendingSync } from "@/app/lib/account-proof-pending-sync";
import { initLinkSafetySync } from "@/app/lib/link-safety-sync";
import { initNestPlacementSync } from "@/app/lib/nest/nest-placement-sync";
import { initNestEndpointsSync } from "@/app/lib/nest/nest-endpoints-sync";
import { initNestAttentionSync } from "@/app/lib/nest/nest-attention-sync";
import { initDeviceKeepMode } from "@/app/lib/device-keep-mode";
import { startNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import { initNestCallRelay } from "@/app/lib/nest/nest-call-relay";
import { refreshRecoveryDepositIfStale } from "@/app/lib/nest/nest-recovery";
import { initRecoveryCopyDeposit } from "@/app/auth/recovery-copy-deposit";
import { initRecoveryCopyRequests } from "@/app/auth/recovery-copy-requests";
import { initCloudBackupManifest } from "@/app/lib/cloud-backup-manifest";
import { initCloudBackupScheduler } from "@/app/lib/cloud-backup-scheduler";
import { initCloudBackupSources } from "@/app/lib/cloud-backup-sources";
import { holdListenLatchWatch, openListening, reportListenSetupFailure, startListenLatchWatch } from "@/app/lib/listen-latch";

/**
 * The surfaces that only appear on an event or a state, loaded with this piece
 * (Deckblatt 1966, Schritt F). Each is usable without a connection, so each is
 * precached — and none belongs before the first paint. `App.tsx` renders them
 * through `afterPaint(…)`; re-exported HERE so they land in this one piece
 * instead of a piece of their own.
 *
 * What stays before paint on purpose: the gates (device lock `AccountLockedModal`,
 * `LockScreen`, `SecurityGateScreen`), the forced update screens and the incoming
 * call banner — they are there in the first frame (S16, card 0.35).
 */
export { default as OnboardingScreen } from "@/app/components/OnboardingScreen";
export { ContactDetailModal } from "@/app/components/ContactDetailModal";
export { default as CallOverlay } from "@/app/components/CallOverlay";
export { default as SpaceCallOverlay } from "@/app/components/SpaceCallOverlay";
export { default as RestoreChoiceDialog } from "@/app/components/RestoreChoiceDialog";
export { default as RecoveryAskDialog } from "@/app/components/RecoveryAskDialog";
export { ContactLinkDialog } from "@/app/components/ContactLinkDialog";
export { ContactShareDialog } from "@/app/components/ContactShareDialog";
export { ContactRequestDialog } from "@/app/components/ContactRequestDialog";
export { default as AlIdForcedNoticeDialog } from "@/app/components/AlIdForcedNoticeDialog";
export { default as ThemeLinkDialog } from "@/app/components/ThemeLinkDialog";
export { PendingShareDialog } from "@/app/components/PendingShareDialog";

/**
 * The background piece: everything that receives and syncs, loaded after the
 * first paint (Deckblatt 1966, card 0.35).
 *
 * WHY A PIECE OF ITS OWN. Until 1966 this wiring sat in `App.tsx` and thereby on
 * the chain that has to load before anything can be shown — measured at
 * `5c5b465d`, the inbound hooks alone held 286 KB exclusively, the P2P handlers
 * 82 KB more. None of it is needed to draw the first screen; all of it is needed
 * from the start. So it is fetched alongside the start (`App.tsx` renders it at
 * once), precached like the start pieces (`vite.config.ts`, `HINTERGRUND_ROOT`),
 * and runs as soon as it arrives. It is ONE piece — the build refuses a second.
 *
 * THE ORDER IS THE WHOLE POINT. React runs the effects of one component in
 * declaration order, and the order below is the one `App.tsx` had:
 *
 *   1. `useP2PHandlers` registers every callback on the P2P manager,
 *   2. `useMlsCommitReceiver`, then the connection starter (it only asks for
 *      rooms — the shared line stays shut, see 7),
 *   3. `useInboxListener` opens its own line and sets its handler itself,
 *   4. `useCalendarSyncOutbox`,
 *   5. the late anchor start (1840),
 *   6. device sync starts and every `init…Sync` registers on it,
 *   7. and only when 6 has run through, `openListening()` lets the shared
 *      signaling line open. Before that, no frame can arrive on it that nobody
 *      listens to (`listen-latch.ts`). A setup that throws halfway leaves the
 *      latch shut and says so (`reportListenSetupFailure` → `ListenLatchBanner`).
 *      2942: every init in 6 runs on its own, so one that throws no longer
 *      hides which one it was nor skips the others' registration — but any
 *      failure still keeps the latch shut (half registered never listens).
 *
 * Whoever adds a receiver adds it ABOVE step 7. Whoever moves one out of here
 * checks that it opens no line of its own before its handler stands.
 */

export type BackgroundPieceProps = {
  identity: UserIdentity | null;
  manager: P2PManager;
  p2pHandlers: Parameters<typeof useP2PHandlers>[0];
  inboxListener: Parameters<typeof useInboxListener>[0];
};

export default function BackgroundPiece({ identity, manager, p2pHandlers, inboxListener }: BackgroundPieceProps) {
  // ── 1. P2P-Manager-Callbacks registrieren ──────────────────────────────────
  // P2P-Messages, Calls, Calendar-Invites, Tasks, Groups, Contact-Discover/-Removed.
  // Refs werden reingereicht, damit der ChatScreen seine live-Handler registrieren kann.
  useP2PHandlers(p2pHandlers);

  // 596: MLS-Commit-Empfang. Hält pro lokal gehaltenem MLS-Group-State einen
  // Dauer-Subscriber auf `space-mls:<spaceId>` offen und wendet fremde Commits
  // (Add/Remove) via applyIncomingCommit an, damit alle Mitglieder eines
  // MLS-Großraums auf die neue Epoch mitziehen — nicht nur der Gründer.
  useMlsCommitReceiver(identity);
  // 6832: a device not yet in a house's group offers the node its KeyPackage,
  // whatever screen is open. Opens no line.
  useMlsKeyOffer(identity);
  // 7095: the device acting for the founder takes late members into the group.
  useMlsGroupDuty(identity);

  // 2942ad: A level change takes along the houses stored under the old one —
  // also while the house screen is closed. `saveFsk` runs this on every change
  // of the stored level (and once now, for a change made before this ran);
  // the rule itself (member's house stays, non-member public house above the
  // level goes) is `space-fsk-load.ts`'s.
  const myDeviceId = identity?.deviceId;
  useEffect(() => {
    if (!myDeviceId) return;
    return registerFskPurge("spaces", () =>
      import("@/app/lib/space-fsk-load").then((m) => m.purgeSpacesAboveOwnFsk(myDeviceId)));
  }, [myDeviceId]);

  // ── 2. Verbindungen anfordern, wenn die Identität da ist ───────────────────
  // Die Räume werden hier nur angemeldet: die gemeinsame Leitung geht erst mit
  // Schritt 7 auf (`listen-latch.ts`).
  useEffect(() => {
    if (!identity) return;

    // Identity-Payload für alle Verbindungen. The name is read from the STORED
    // identity, and again whenever the own profile changes: `identity` is the
    // object from start-up, so a rename or a profile deletion (4.24) went on
    // travelling in every id handshake of this session — and the peer wrote
    // that old name back into its contact entry at each reconnect.
    const setIdPayload = () => {
      const stored = loadIdentity();
      const name = stored?.deviceId === identity.deviceId ? stored.displayName : identity.displayName;
      manager.setIdentityPayload(
        JSON.stringify({
          deviceId: identity.deviceId,
          // An emptied name (deleted profile) stands in as the device id, like a
          // nameless account's: the receiver never shows that as a name.
          displayName: name || identity.deviceId,
          publicKeyJwk: identity.publicKeyJwk,
        }),
      );
    };
    setIdPayload();
    window.addEventListener('aregoland-profile-updated', setIdPayload);

    // Für jeden persistierten Chat eine Verbindung starten.
    // 502a: NICHT mehr synchron vor dem Signal-Setup — sonst öffnet der
    // DataChannel, bevor Store + Bundle stehen, und der id-Handshake geht ohne
    // Bundle über ECDH raus. Die Gegenseite kann dann keine Signal-Session bauen,
    // beide bleiben fail-closed auf ECDH hängen und Anruf/Chat werden still
    // verworfen ("mal geht, mal nicht"). Erst Store + Bundle setzen, DANN
    // verbinden. setSignalBundle heilt zusätzlich bereits offene Conns (Race-Netz).
    // 740: gestaffelt statt alle im selben Moment — der jüngste Chat sofort,
    // die übrigen versetzt. Beim Kaltstart konkurrieren sonst 6-7 gleichzeitige
    // Socket-Boots mit dem App-Aufbau (CPU/Funk) und fluten den Server mit einer
    // Join-Welle. Die Regel steht seit 1826 in `connect-stagger.ts`, weil die
    // Rückkehr (`flushAllPending`) dieselbe braucht. Ein zwischenzeitliches
    // ensureFreshConnection (Anruf/Senden) verbindet denselben Room sofort —
    // manager.connect ist idempotent, der spätere Anstoß läuft dann ins Leere.
    let coldStagger: ConnectStagger | null = null;
    let connectsCancelled = false;
    let connectsStarted = false;
    const startPersistedConnections = () => {
      // Effect schon abgeräumt (Identitäts-Wechsel, während das Signal-Setup
      // noch lief)? Dann nichts mehr verbinden — sonst verbände der späte
      // .finally()-Aufruf Rooms der alten Identität und armierte Timer, die
      // kein Cleanup mehr sieht.
      if (connectsCancelled) return;
      const me = identity ?? loadIdentity();
      // Alt-Bestand heilen: wer einen Kurzcode/QR eingelöst hat, BEVOR der
      // Einlöser-Pfad den Chat anlegte, hat einen Kontakt ohne Chat — und wäre
      // ohne dieses Nachziehen für immer unerreichbar (die Start-Verbindungen
      // unten lesen NUR die Chats). Idempotent, ohne Alt-Bestand ein No-Op.
      if (me) backfillContactChats(me.deviceId);
      const chats = loadPersistedChats();
      const roomIds: string[] = [];
      for (const chat of chats) {
        if (chat.roomId.includes(':')) {
          roomIds.push(chat.roomId);
        } else if (chat.isGroup && me && isGroupId(chat.roomId)) {
          // 1188: Gruppen-Chat — pro Mitglied (außer mir) die Pair-Room aufmachen,
          // damit eingehende Gruppen-Nachrichten live ankommen.
          // 3301 (H5c): from the identity the group knows (a profile's rooms).
          const self = kreisDeviceId(chat.roomId);
          if (self) roomIds.push(...groupMemberRoomIds(chat.roomId, self));
        }
      }
      coldStagger = staggerConnects(roomIds, (roomId) => manager.connect(roomId));
      connectsStarted = true;
    };

    // Frisch verknüpfter Kontakt (Kurzcode/QR eingelöst): sofort den Pair-Room
    // betreten. Ohne das wartet die Gegenseite in einem leeren Room — sie
    // offeriert erst, wenn wir joinen (der Handshake hängt an `peer_joined`).
    const onContactLinked = (e: Event) => {
      const roomId = (e as CustomEvent<{ roomId?: string }>).detail?.roomId;
      if (roomId) manager.ensureFreshConnection(roomId);
    };
    window.addEventListener(CONTACT_LINKED_EVENT, onContactLinked);
    // 2955ey: contacts that arrive later over the device sync (a second device
    // after „Zurückholen") get their chat and pair room at once, not only at the
    // next cold start. Idempotent; `ensureContactChat` fires the event above.
    const onContactsChanged = () => {
      if (connectsCancelled) return;
      const me = identity ?? loadIdentity();
      if (me) backfillContactChats(me.deviceId);
    };
    window.addEventListener("aregoland-contacts-changed", onContactsChanged);

    // 2943dp: a group that arrives or grows while the app runs (created here,
    // joined by welcome or first message, a member added) gets the pair rooms
    // to its members at once — the start above opens them only at the next
    // cold start. Measured on dev: two members who are no contacts of each
    // other got their group messages only after both reloaded. Before the
    // start has run, the start covers it (502a: no connect before the Signal
    // setup).
    // 2943dr: spread like the start (`staggerConnects`), and only the rooms
    // that do not stand yet and are not already waiting in an earlier spread —
    // a big group (up to MAX_GROUP_MEMBERS) and every later member change of it
    // would otherwise fire all its joins over the line in one go.
    const watchStaggers: ConnectStagger[] = [];
    const watchQueued = new Set<string>();
    const stopGroupMembersWatch = subscribeGroupMembersChanged((groupId) => {
      if (connectsCancelled || !connectsStarted || !groupId) return;
      // 3301 (H5c): the rooms of the identity the group knows.
      const self = kreisDeviceId(groupId);
      if (!self) return;
      const fresh = groupMemberRoomIds(groupId, self)
        .filter((roomId) => !manager.hasConnection(roomId) && !watchQueued.has(roomId));
      if (fresh.length === 0) return;
      for (const roomId of fresh) watchQueued.add(roomId);
      let left = fresh.length;
      let stagger: ConnectStagger | null = null;
      stagger = staggerConnects(fresh, (roomId) => {
        watchQueued.delete(roomId);
        manager.connect(roomId);
        // Spent: out of the cleanup list once its last room went. The first
        // room runs at once, before `stagger` is even assigned.
        if (--left === 0 && stagger) watchStaggers.splice(watchStaggers.indexOf(stagger), 1);
      });
      if (left > 0) watchStaggers.push(stagger);
    });

    // Signal Key-Manager initialisieren (ARE-342; 379e: kein Server-Vorrat, das
    // signierte Live-Bundle geht im id-Handshake direkt P2P raus).
    void (async () => {
      try {
        const { getSigningKey } = await import('@/app/auth/identity');
        const { initializeKeyManager } = await import('@/app/lib/signal/key-manager');
        const result = await initializeKeyManager(identity.deviceId, getSigningKey(identity));
        manager.setSignalStore(result.store);
        manager.setSignalBundle(result.bundle);
        // 454k: das eigene Bundle synchron spiegeln, damit createSharePayload
        // es jedem Pairing-Payload beilegt (geprüfte Linie schon beim Kontakt).
        void import('@/app/lib/signal/local-bundle-mirror')
          .then(({ saveLocalSignalBundle }) => saveLocalSignalBundle(result.bundle))
          // 3305: the own device entry carries the bundle to the own devices —
          // announce it again now that the mirror holds it (a no-op when the
          // entry already carries this bundle).
          .then(() => announceSelfDevice())
          .catch((err) => console.warn('[App] Signal-Bundle-Spiegel nicht ladbar:', err));
        console.log('[App] Signal Key-Manager initialisiert', result.isNewIdentity ? '(neue Identität)' : '(geladen)');
        // 3301 (H2): every further identity on this device (a profile in a
        // Haus) gets its own key manager, bundle and MLS pool the same way.
        void import('@/app/lib/identities/identity-signal')
          .then(({ initIdentitySignal }) => initIdentitySignal())
          .catch((err) => console.warn('[App] Identitäts-Schlüssel nicht ladbar:', err));
      } catch (err) {
        // Deckt jetzt AUCH den Fall ab, dass das Krypto-Stück selbst nicht kommt
        // (kein Netz beim Kaltstart, oder nach einem Update ist der alte
        // Dateiname weg — Deckblatt 1059). Vorher hing der `finally` unten am
        // INNEREN Versprechen: scheiterte schon der Import, lief er nie, und die
        // App stand ohne Verbindungen da, ohne dass irgendwo etwas gemeldet wurde.
        console.warn('[App] Signal Key-Manager Fehler:', err);
      } finally {
        // 502a: Verbindungen erst NACH dem Signal-Setup starten (auch bei Fehler,
        // damit die App nicht offline bleibt — dann greift das ECDH-/Reconnect-Netz).
        startPersistedConnections();
      }
    })();

    // 380a/381: eigenen MLS-Handshake-Pool proaktiv füllen, damit JEDES Gerät
    // im id-Handshake frische KeyPackages anbietet (p2p-manager liest den
    // gecachten Pool synchron). Ohne das offeriert ein nie selbst ge-bootstrapptes
    // Gerät kein KeyPackage und könnte keiner MLS-Gruppe beitreten; mit nur einem
    // KP scheiterte der zweite/dritte Beitritt (verbrauchte private Hälfte).
    // Fire-and-forget: WASM läuft nur beim Nachlegen, sonst billiger
    // localStorage-Treffer.
    import('@/app/lib/mls/key-package')
      .then(({ replenishHandshakeKeyPackages }) => replenishHandshakeKeyPackages(identity.deviceId))
      .catch((err) => console.warn('[App] MLS-Handshake-Pool konnte nicht gefüllt werden:', err));

    // 3412: no notification permission request at start any more — it comes
    // when a notification feature is used (`notif-permission-ask.ts`).

    // 740: noch ausstehende gestaffelte Verbindungs-Timer stoppen, wenn die
    // Identität wechselt/verschwindet — sonst verbänden sie Rooms der alten.
    // Das Flag deckt zusätzlich den Fall, dass startPersistedConnections erst
    // NACH diesem Cleanup aufgerufen wird (spät settelndes Signal-Setup).
    return () => {
      connectsCancelled = true;
      coldStagger?.cancel();
      for (const stagger of watchStaggers) stagger.cancel();
      window.removeEventListener(CONTACT_LINKED_EVENT, onContactLinked);
      window.removeEventListener("aregoland-contacts-changed", onContactsChanged);
      stopGroupMembersWatch();
      window.removeEventListener('aregoland-profile-updated', setIdPayload);
    };
  }, [identity?.deviceId, manager]);

  // ── 3. Persistenter Inbox-Listener + Online-Presence ───────────────────────
  useInboxListener(inboxListener);

  // ── 4. Kalender-Abgleich an Eingeladene ────────────────────────────────────
  useCalendarSyncOutbox({ identity, manager });
  // Einkaufsliste aus dem Essensplan app-weit nachführen (5.62) — rechnet erst
  // nach dem offenen Riegel (`whenListening`), öffnet selbst keine Leitung.
  useShoppingMealPlanReconcile(identity?.deviceId);

  // ── 5. ── 1840: Entsteht der Konto-Anker erst in der laufenden App (Tür „Neues Konto
  // anlegen", Anker in den Einstellungen, Kind-Anker oben), fand der Start-Lauf
  // weiter unten noch keinen vor und hat Geräte-Abgleich und Nest-Wege nicht
  // gestartet. Hier dieselben Starts nachholen, sobald der Anker liegt — sonst
  // bliebe ein gleich danach gekoppeltes Gerät bis zum nächsten Neustart leer.
  // Die `init…`-Anbindungen braucht es nicht erneut: sie hängen am Singleton
  // und liefen im Start-Lauf schon, auch ohne Anker.
  useEffect(() => {
    const onAnchor = () => {
      void startDeviceSync().then(() => { startNestByteTransport(); startNestSyncBridge(); }).catch(() => {});
    };
    window.addEventListener(ACCOUNT_ANCHOR_SET_EVENT, onAnchor);
    return () => window.removeEventListener(ACCOUNT_ANCHOR_SET_EVENT, onAnchor);
  }, []);

  // ── 6. + 7. Geräte-Abgleich starten, danach den Riegel öffnen ──────────────
  // Multi-Device-Sync starten (1070 Sub b) — verteilt Kontakte/Blocklist P2P
  // an alle anderen verknüpften Geräte unter demselben EUDI-Hash. Einmal je
  // Sitzung, sobald die Identität steht — wie vorher im Start-Lauf von App.tsx.
  const deviceSyncStarted = useRef(false);
  useEffect(() => {
    // 3202bb: without an account there is nothing to receive yet — the watch
    // waits, and counts from the moment the setup really starts.
    if (!identity) { if (!deviceSyncStarted.current) holdListenLatchWatch(); return; }
    if (deviceSyncStarted.current) return;
    deviceSyncStarted.current = true;
    startListenLatchWatch();
    // 2942: EACH init on its own. Until 2942 the ~47 calls stood in one chain:
    // the first that threw skipped every init after it, and the log did not say
    // which one it was. Now every init runs, a failing one is logged by its
    // source text — and if any failed, the latch stays shut as before (a
    // half-registered piece must not listen, card 0.35) and the banner says so.
    // The calls stay written out as `initX()` (source checks look for them).
    const failed: string[] = [];
    const runInit = (init: () => unknown) => {
      try {
        const result = init();
        if (result instanceof Promise) {
          // Async tails (deposit refresh) register nothing on the line; their
          // failure is logged, not a reason to keep receiving shut.
          result.catch((err: unknown) => console.error(`[BackgroundPiece] ${String(init)} failed:`, err));
        }
      } catch (err) {
        failed.push(String(init));
        console.error(`[BackgroundPiece] ${String(init)} failed:`, err);
      }
    };
    startDeviceSync()
      .then(() => {
        runInit(() => initContactSync()); runInit(() => initPersonRemovedSync()); runInit(() => initContactCategoriesSync()); runInit(() => whenCards().then(() => initPocketMoneySync())); runInit(() => whenCards().then(() => initDiarySync())); runInit(() => initGroupAreasSync()); runInit(() => initGroupTeardown()); runInit(() => initGroupMoveFollow()); runInit(() => initGroupSync()); runInit(() => initGroupMembershipEndedWatch()); runInit(() => initGroupAreaContentSync()); runInit(() => initFamilyRoundSync()); runInit(() => whenCards().then(() => initNestInviteSync())); runInit(() => initSpaceLeaveSync()); runInit(() => whenCards().then(() => initCrossOwnerOutboxSync())); runInit(() => whenCards().then(() => initRewardSync())); runInit(() => whenCards().then(() => initDayLayoutSync())); runInit(() => whenCards().then(() => initPastSync())); runInit(() => initTaskPlacesSync()); runInit(() => dropFormerStores()); runInit(() => initBirthdayReminderWatch()); runInit(() => initPointsSync()); runInit(() => initRecipesSync()); runInit(() => whenCards().then(() => initMealSuggestionSync())); runInit(() => whenCards().then(() => initCookingSettingsSync())); runInit(() => initPasswordsSync()); runInit(() => initVaultCardsSync()); runInit(() => initVaultFiltersSync()); runInit(() => initPasskeysSync()); runInit(() => initAutofillSync()); runInit(() => initPasskeyCopy()); runInit(() => initVaultFeed()); runInit(() => initMealPlanSync()); runInit(() => whenCards().then(() => initShoppingListSync())); runInit(() => initCloudFileSync()); runInit(() => initCloudIndexSync()); runInit(() => initWorldSync()); runInit(() => initChildProfileSync()); runInit(() => initChildAliasMemorySync()); runInit(() => initGuardianMirrorSync()); runInit(() => initGuardianRelaySync()); runInit(() => initGuardianDeliverySync()); runInit(() => initChildResendSync()); runInit(() => initChildLinkSync()); runInit(() => initContactOutboxSync()); runInit(() => initWelcomePendingSync()); runInit(() => initGuardianAuditSync());
        // 1375h: Der Verlauf des Kindes gleicht über seine eigenen Geräte ab — wie
        // der des Verwalters, nur auf der anderen Seite.
        runInit(() => initChildGuardianAuditSync()); runInit(() => initOwnProfileSync()); runInit(() => initAccountDevices()); runInit(() => initAccountKeySync()); runInit(() => initSpaceMemberDevices()); runInit(() => initSenderKeyReaderWatch()); runInit(() => initOwnHouseMirror()); runInit(() => initHouseTaskMirror()); runInit(() => initHousePointsSync()); runInit(() => initHouseChatPosts()); runInit(() => initHouseClosed()); runInit(() => initSiblingAnchorRecheck()); runInit(() => initChatMirrorSync()); runInit(() => initChatReadSync()); runInit(() => initSiteStore()); runInit(() => initBookingDevices()); runInit(() => initMediaHolderSync()); runInit(() => whenCards().then(() => initTaskPhotoDevices())); runInit(() => initCloudAccessSync()); runInit(() => initCloudFolderSecretSync()); runInit(() => initSpaceStorageAccess()); runInit(() => initSettingsSync()); runInit(() => initAllowLinksSync()); runInit(() => initUnlockSecretSync()); runInit(() => initAccountProofFpSync()); runInit(() => initAccountProofPendingSync()); runInit(() => initRecoveryCopyDeposit()); runInit(() => initRecoveryCopyRequests()); runInit(() => initLinkSafetySync()); runInit(() => initNestPlacementSync()); runInit(() => initNestEndpointsSync()); runInit(() => initNestAttentionSync()); runInit(() => initDeviceKeepMode()); runInit(() => initSyncEngine()); runInit(() => initCloudBackupManifest()); runInit(() => initCloudBackupSources()); runInit(() => initCloudBackupScheduler()); runInit(() => initCallRingSync()); runInit(() => initDesktopCloudRelay()); runInit(() => initIdentityListSync()); runInit(() => initIdentityContactsSync()); runInit(() => initIdentityJoin()); runInit(() => initIdentityRecovery()); runInit(() => startNestByteTransport()); runInit(() => startNestSyncBridge()); runInit(() => initRelayMailbox()); runInit(() => { void whenCards().then(() => initSendWithdraw()); }); runInit(() => initNestCallRelay()); runInit(() => refreshRecoveryDepositIfStale());
        // 4237: folder sync with the Nest — only where the shell has folder hands (Windows/Linux).
        runInit(() => import("@/app/lib/nest/folder-sync-runner").then((m) => m.startFolderSync()));
        // 5524a: the line to each house's node (card 6.73) — the house's rooms, sync, keys and calls run over it alone (5530ac).
        // 5714a: the server-signed call cap ticket the node line's call join carries — kept fresh from the first line opening on.
        runInit(() => import("@/app/lib/call-cap-ticket").then((m) => m.startCallCapTickets()));
        // 5526i: the houses' browser push hangs on the line's opening — started before the lines.
        runInit(() => import("@/app/lib/house-push").then((p) => p.startHousePush())
          .catch(() => { /* best effort */ })
          // 5530y: a newcomer's first house state is asked for when the line opens — before the lines too.
          .then(() => import("@/app/lib/house-first-state")).then((f) => f.startHouseFirstState())
          .catch(() => { /* best effort */ })
          .then(() => import("@/app/lib/house-line")).then((m) => m.startHouseLines()));
        // 3301 (H5e): every profile stand into the one view — after every pot
        // is registered and the engine is wired, so what it adds is announced.
        runInit(() => import("@/app/lib/identities/one-view").then((m) => m.mergeProfileStandsIntoOneView()));
        // 2949s (7): Google sends a PKCE login back to the origin root, so the
        // start takes the return, not the provider list (which may never open in
        // time: code and verifier live only minutes). After the cloud-index pot
        // is registered, so the new account travels to the other devices.
        if (new URLSearchParams(window.location.search).has("state")) {
          runInit(() => import("@/app/lib/cloud-oauth-pkce").then((m) => m.handleGoogleOAuthReturn()));
        }
        // 7. Alles, was auf der gemeinsamen Leitung hört, steht — erst jetzt darf
        // sie aufgehen. NUR hier: ein Durchlauf, der oben abbricht, kommt nicht an.
        if (failed.length > 0) throw new Error(`init failed: ${failed.join(', ')}`);
        openListening();
      })
      .catch((err: unknown) => {
        // Halb registriert heißt: der Riegel bleibt zu. Das ist richtig — und es
        // wird gesagt, nicht verschwiegen (P14).
        reportListenSetupFailure(err);
      });
  }, [identity?.deviceId]);

  return null;
}
