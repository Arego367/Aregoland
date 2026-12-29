import { useState, useMemo, useEffect } from "react";
import { Ban, Check, UserPlus, MessageSquare, Plus, Trash2, Lock, List, Users, Eye, Phone } from "lucide-react";
import SettingsCard from "../SettingsCard";
import ListRow from "../ListRow";
import { moduleColor } from "@/app/lib/module-colors";
import { loadIdentity } from "@/app/auth/identity";
import { canSelfUnlockReachability, isChildAccount as readIsChildAccount, isChildLocked } from "@/app/lib/child-lock";
import { AddContactScreen } from "../AddContactScreen";
import { hasFskFor } from "@/app/lib/fsk-catalog";
import ChildSafeDefaultsSection from "./ChildSafeDefaultsSection";
import InlineError from "../InlineError";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import { loadBlocked, loadBlockedLabel, unblockContact, loadContacts } from "@/app/auth/contacts";
import { resolvePeerLabel, resolveContactAlId } from "@/app/lib/app-helpers";
import { loadRelayStart, setRelayStart } from "@/app/lib/call-path";
import { loadUnknownCallPolicy, loadUnknownPolicy, setUnknownCallPolicy, setUnknownPolicy, UNKNOWN_POLICY_CHANGED_EVENT, type UnknownPolicy } from "@/app/lib/menschen-unknown";
import {
  loadContactRequestPolicy,
  setContactRequestPolicy,
  fetchContactRequestPolicy,
  isContactRequestPolicyPending,
  CONTACT_LINK_POLICY_CHANGED_EVENT,
  CONTACT_REQUEST_POLICY_CHANGED_EVENT,
  type ContactRequestPolicy,
  type ContactRequestSwitch,
} from "@/app/lib/contact-request-policy";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Badge from "../Badge";
import Button from "../Button";
import TextField from "../TextField";
import { TransferPriorityBody } from "./TransferSettingsTab";
import { Group, Row, SwitchRow } from "./SettingsGroup";
import MultiSelect from "../MultiSelect";
import ChoicePills from "../ChoicePills";
import ActionRow from "../ActionRow";
import {
  loadRejectTemplates,
  addRejectTemplate,
  removeRejectTemplate,
  type RejectTemplate,
} from "@/app/lib/reject-templates";
import {
  type MenschenTab,
  type MenschenSortMode,
  DEFAULT_TAB_ID,
  loadTabs as loadMenschenTabs,
  saveTabs as saveMenschenTabs,
  loadActiveTabId,
  saveActiveTabId,
  newUserTab,
  categoryChoices,
  isOwnTabId,
} from "@/app/lib/menschen-tabs";
import { dropTabFromContacts } from "@/app/lib/contact-categories";
import {
  loadPrivacyVisibility,
  savePrivacyVisibility,
  PRIVACY_VISIBILITY_CHANGED_EVENT,
  type PrivacyVisibility,
  VISIBILITY_FIELDS_SENT,
  type VisLevel,
} from "@/app/lib/privacy-visibility";

const loadRequestPolicies = (): Record<ContactRequestSwitch, ContactRequestPolicy> => ({
  house: loadContactRequestPolicy("house"),
  link: loadContactRequestPolicy("link"),
});

/**
 * The settings pages of Menschen (5812bw, rule 0.1.61): Einstellungen ›
 * Menschen is a list of these, each row opening its page. The Menschen gear
 * opens „liste", the chat head's gear „chat"; the other three stand only here.
 */
export type MenschenSettingsPage = "liste" | "chat" | "kontakte" | "sichtbarkeit" | "anrufe";

/** The rows of Einstellungen › Menschen, in this order (sheet 5812). */
const MENSCHEN_SETTINGS_PAGES: MenschenSettingsPage[] = ["liste", "chat", "kontakte", "sichtbarkeit", "anrufe"];

const PAGE_TITLE_KEY: Record<MenschenSettingsPage, string> = {
  liste: "settings.menschenPage.pageList",
  chat: "settings.menschenPage.pageChat",
  kontakte: "settings.menschenPage.pageContacts",
  sichtbarkeit: "settings.menschenPage.pageVisibility",
  anrufe: "settings.menschenPage.pageCalls",
};

const PAGE_ICON: Record<MenschenSettingsPage, typeof List> = {
  liste: List,
  chat: MessageSquare,
  kontakte: Users,
  sichtbarkeit: Eye,
  anrufe: Phone,
};

interface MenschenSettingsTabProps {
  onBack: () => void;
  /**
   * Opened from a gear: exactly this page, its back closes it. Without it the
   * list of pages stands (Einstellungen › Menschen), each row opening its page.
   */
  page?: MenschenSettingsPage | null;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch?: () => void;
  /** 4936n: „QR-Code scannen" on the add-contact page opened here. */
  onScanQRCode?: () => void;
  /** 4936n: a contact was added from here — the lists reload. */
  onContactAdded?: () => void;
}

// 367a: Profil-Sichtbarkeit ist aus „Datenschutz & Sicherheit" (PrivacyTab)
// hierher gewandert — wer pro Datenfeld sieht, welche Kontakt-Kategorien.
// 2995 (4:P60): der Picker bietet die Kategorien, die es gibt — vorher las er
// `aregoland_tabs`, das niemand schreibt, und fiel auf eine feste Liste
// (Schule/Kinder/Häuser/Sonstige) zurück, die kein Kontakt je tragen konnte.
// Schon gewählte bleiben dabei, damit man sie abwählen kann.
function loadCategoryChoices(
  t: (key: string, opts?: Record<string, unknown>) => string,
  vis: PrivacyVisibility,
): { id: string; label: string }[] {
  const selected = [vis.personalCats, vis.addressCats, vis.contactCats, vis.socialCats].flatMap((c) => c ?? []);
  // 6084: the own tabs too, each by its label; a tab of another device is left out.
  return categoryChoices(selected, t);
}

// 4936p (sheet Menschen-Einstellungen-Fassung6-4936 #bauvorlage, Aras Q825):
// five groups built from the shared settings group (`SettingsGroup.tsx`);
// 4987h: a sixth, „Schutz", for child accounts from 12.

// 367a: Hierher (Einstellungen → Menschen) kamen die Kontakt-Anfragen
// und Profil-Sichtbarkeit — beide aus dem PrivacyTab, weil sie thematisch zu
// Menschen gehören.
export default function MenschenSettingsTab({ page = null, onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onScanQRCode, onContactAdded }: MenschenSettingsTabProps) {
  const identity = useMemo(() => loadIdentity(), []);
  // 4936n: „Kontakt hinzufügen" left the Menschen profile menu and lives here.
  // Child accounts get it disabled, as the menu entry was (4.9; the page checks again).
  const [addContactOpen, setAddContactOpen] = useState(false);
  // 5812bw: the page opened from the list (Einstellungen › Menschen).
  const [listPage, setListPage] = useState<MenschenSettingsPage | null>(null);
  const childLocked = useMemo(() => isChildLocked(), []);
  // 2943: the stricter of storage and the last server answer (child-lock.ts) —
  // a raw read of the stored identity could be edited open on the device.
  const isChildAccount = useMemo(() => readIsChildAccount(), []);
  // 2952jn (Aras 2952je): the request switch belongs to everyone who decides
  // their own contacts — from 12 (`contact:accept-unknown`, the server's level),
  // without EUDI. Below 12 a child account's requests go to the guardian; the
  // stranger switches are not shown there.
  const requestSwitchAvailable = useMemo(() => hasFskFor("contact:accept-unknown"), []);
  const strangerSwitchesShown = !isChildAccount || requestSwitchAvailable;
  // 4936aj (Aras Q836 „Zeile verschwindet"): „Anrufe von Unbekannten" stands
  // only while it can act — the self-unlock (EUDI-verified 16+ and the launch
  // lever, 550q). Otherwise the row is not rendered; the stored value stays
  // and keeps travelling (4.12).
  const callsSwitchShown = useMemo(() => canSelfUnlockReachability(), []);
  // 367a: Schutzschalter für Kontakt-Anfragen (server-seitig, 343c).
  // 6660w: two — out of a house, and by recommendation or link.
  const [requestPolicies, setRequestPolicies] = useState(loadRequestPolicies);
  const [privacyVis, setPrivacyVis] = useState<PrivacyVisibility>(loadPrivacyVisibility);
  // Read when the page opens, not on every tap: a list ticked off must not
  // vanish under the finger (2995: the lists there are, the chosen ones kept).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const categoryChoices = useMemo(() => loadCategoryChoices(t, privacyVis), [t]);
  // 4936o: messages and calls from strangers, two rules (4.12).
  const [unknownPolicy, setUnknownPolicyState] = useState<UnknownPolicy>(() => loadUnknownPolicy());
  const [unknownCallPolicy, setUnknownCallPolicyState] = useState<UnknownPolicy>(() => loadUnknownCallPolicy());
  const [blockedList, setBlockedList] = useState<string[]>(() => loadBlocked());
  // 5287 (Aras 5284 Q1107): calls start over the relay server (default) or
  // direct only — this device's switch (call-path.ts). A refused write is said
  // at the row (0.1.56) and the switch shows the stored state.
  const [relayStart, setRelayStartState] = useState<boolean>(() => loadRelayStart());
  const [relayStartNotSaved, setRelayStartNotSaved] = useState(false);
  const updateRelayStart = (on: boolean) => {
    const ok = setRelayStart(on);
    setRelayStartNotSaved(!ok);
    setRelayStartState(ok ? on : loadRelayStart());
  };
  // 4987h: the reset of a child account from 12 is the group „Schutz" (below).

  // 448t: „Ablehnen mit Nachricht"-Vorlagen (Default + selbst angelegte).
  const [rejectTemplates, setRejectTemplates] = useState<RejectTemplate[]>(() => loadRejectTemplates());
  const [newTemplate, setNewTemplate] = useState("");
  const handleAddTemplate = () => {
    const text = newTemplate.trim();
    if (!text) return;
    addRejectTemplate(text);
    setRejectTemplates(loadRejectTemplates());
    // Kein Erfolgs-Toast: die neue Vorlage steht in der Liste darunter.
    setNewTemplate("");
  };
  const handleRemoveTemplate = (id: string) => {
    removeRejectTemplate(id);
    // Kein Erfolgs-Toast: die Vorlage ist aus der Liste weg.
    setRejectTemplates(loadRejectTemplates());
  };

  // 471: Menschen-Reiter + Sortierung. Aktiver Reiter und sein Sortier-Modus
  // leben in localStorage (aregoland_menschen_tabs / _active_tab) — MenschenScreen
  // liest sie beim Öffnen frisch.
  const [menschenTabs, setMenschenTabs] = useState<MenschenTab[]>(() => loadMenschenTabs());
  const [activeMenschenTabId, setActiveMenschenTabId] = useState<string>(() => loadActiveTabId());
  // 4936p: „Neuer Reiter" turns into an inline field — name only (the tab
  // window went, Aras 4936k). A new tab has no filter and shows everyone, as
  // „Aktivität"; tabs that carry a filter from before keep it, unchanged.
  const [newTabOpen, setNewTabOpen] = useState(false);
  const [newTabName, setNewTabName] = useState("");
  const activeMenschenTab = menschenTabs.find((tb) => tb.id === activeMenschenTabId) ?? menschenTabs[0];
  const menschenTabLabel = (tab: MenschenTab) =>
    tab.id === DEFAULT_TAB_ID ? t('menschen.tabs.activity') : (tab.label.trim() || t('menschen.tabs.unnamed'));

  // 2943 (K LOW 10): the tabs are the person's own creation — a write the
  // storage refused is said where the tabs are (0.1.56), not dropped.
  const [tabsNotSaved, setTabsNotSaved] = useState(false);
  useEffect(() => { setTabsNotSaved(!saveMenschenTabs(menschenTabs)); }, [menschenTabs]);
  useEffect(() => { saveActiveTabId(activeMenschenTabId); }, [activeMenschenTabId]);
  useEffect(() => {
    if (!menschenTabs.some((tb) => tb.id === activeMenschenTabId)) setActiveMenschenTabId(DEFAULT_TAB_ID);
  }, [menschenTabs, activeMenschenTabId]);

  // 6416d (Aras Q1715 = 1, Q1716 = 0): a new tab never takes a name that is
  // already shown in „Wer es sieht" — the name of a preset list (a category
  // that is not an own tab, in this language) or of one of my tabs, „Aktivität"
  // included. Trimmed, case ignored. Existing tabs and duplicates stay as they are.
  const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
  const newTabNameTaken = (name: string): "preset" | "tab" | null => {
    if (!name.trim()) return null;
    const ownIds = new Set(menschenTabs.map((tb) => tb.id));
    if (categoryChoices.some((c) => !ownIds.has(c.id) && !isOwnTabId(c.id) && sameName(c.label, name))) return "preset";
    if (menschenTabs.some((tb) => {
      const label = tb.id === DEFAULT_TAB_ID ? t('menschen.tabs.activity') : tb.label;
      return label.trim() !== "" && sameName(label, name);
    })) return "tab";
    return null;
  };
  const newTabTaken = newTabNameTaken(newTabName);

  const handleSaveNewTab = () => {
    const name = newTabName.trim();
    if (!name || newTabNameTaken(name)) return;
    const tab = newUserTab(name);
    setMenschenTabs((prev) => [...prev, tab]);
    setActiveMenschenTabId(tab.id);
    setNewTabName("");
    setNewTabOpen(false);
  };
  // No confirm, as „Reiter löschen" in the former window; the open tab falls back to „Aktivität".
  const handleDeleteMenschenTab = (tabId: string) => {
    if (tabId === DEFAULT_TAB_ID) return;
    setMenschenTabs((prev) => prev.filter((tb) => tb.id !== tabId));
    // 6084: nobody stays sorted into a tab that is gone.
    dropTabFromContacts(tabId);
    setActiveMenschenTabId((prev) => (prev === tabId ? DEFAULT_TAB_ID : prev));
  };
  const handleMenschenSortMode = (mode: MenschenSortMode) => {
    setMenschenTabs((prev) => prev.map((tb) => (tb.id === activeMenschenTab?.id ? { ...tb, sortMode: mode } : tb)));
  };

  useEffect(() => {
    // 1685: Die Schutz-Schalter reisen zwischen den eigenen Geräten — kommt
    // eine Änderung von dort herein, muss die Seite HIER mitgehen.
    const refresh = () => {
      setRequestPolicies(loadRequestPolicies());
      setUnknownPolicyState(loadUnknownPolicy());
      setUnknownCallPolicyState(loadUnknownCallPolicy());
      setBlockedList(loadBlocked());
      setPrivacyVis(loadPrivacyVisibility());
    };
    window.addEventListener(CONTACT_REQUEST_POLICY_CHANGED_EVENT, refresh);
    window.addEventListener(CONTACT_LINK_POLICY_CHANGED_EVENT, refresh);
    window.addEventListener(UNKNOWN_POLICY_CHANGED_EVENT, refresh);
    window.addEventListener(PRIVACY_VISIBILITY_CHANGED_EVENT, refresh);
    window.addEventListener("aregoland-contacts-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(CONTACT_REQUEST_POLICY_CHANGED_EVENT, refresh);
      window.removeEventListener(CONTACT_LINK_POLICY_CHANGED_EVENT, refresh);
      window.removeEventListener(UNKNOWN_POLICY_CHANGED_EVENT, refresh);
      window.removeEventListener(PRIVACY_VISIBILITY_CHANGED_EVENT, refresh);
      window.removeEventListener("aregoland-contacts-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  // Kein Erfolgs-Toast: der Schalter zeigt den neuen Stand.
  const updateUnknownPolicy = (policy: UnknownPolicy) => { setUnknownPolicy(policy); setUnknownPolicyState(policy); };
  const updateUnknownCallPolicy = (policy: UnknownPolicy) => { setUnknownCallPolicy(policy); setUnknownCallPolicyState(policy); };

  const handleUnblock = (id: string) => {
    unblockContact(id);
    // Kein Erfolgs-Toast: der Eintrag verschwindet aus der Sperr-Liste.
    setBlockedList(loadBlocked());
  };

  // Absagen dieser Seite. Jede steht an ihrer Stelle und bleibt dort, bis der
  // nächste Versuch läuft (`0 App Module.md` 0.1.56).
  const [policyError, setPolicyError] = useState<ContactRequestSwitch | null>(null);
  const [kindResetError, setKindResetError] = useState<string | null>(null);

  // 343c: read the server's row whenever the page „Kontakte" opens — a fresh
  // device shows the real value. 6660be: the read also sends what did not reach
  // the server before, so a refusal line from an earlier visit ends with its
  // cause; still offline, it stays.
  const contactsOpen = (page ?? listPage) === "kontakte";
  useEffect(() => {
    if (!strangerSwitchesShown || !contactsOpen) return;
    let cancelled = false;
    fetchContactRequestPolicy(identity).then((p) => {
      if (!p || cancelled) return;
      setRequestPolicies(p);
      if (!isContactRequestPolicyPending()) setPolicyError(null);
    });
    return () => { cancelled = true; };
  }, [strangerSwitchesShown, identity, contactsOpen]);

  // 343c: the switch flips at once, the signed push follows. Refused or offline:
  // the line says so and the switch goes back to what is stored (4477ajq), then
  // to the server's value if it answers.
  const updateRequestPolicy = async (which: ContactRequestSwitch, policy: ContactRequestPolicy) => {
    setRequestPolicies((now) => ({ ...now, [which]: policy }));
    const ok = await setContactRequestPolicy(policy, identity, which);
    if (ok) {
      setPolicyError(null);
    } else {
      setPolicyError(which);
      setRequestPolicies(loadRequestPolicies());
      fetchContactRequestPolicy(identity).then((p) => { if (p) setRequestPolicies(p); });
    }
  };

  // 4988 (Aras Q867 „Zeilen verschwinden", Q868): a row stands only while its
  // field leaves the device — „Name, Spitzname, Status", and since 6053 the
  // address and the contact details (first phone, first e-mail). Same
  // pattern as the calls switch (Q836); the stored choices stay.
  type VisRow = { key: "personal" | "address" | "contact" | "social"; label: string };
  const visRows = ([
    { key: "personal", label: t('settings.menschenPage.visPersonal') },
    { key: "address", label: t('settings.menschenPage.visAddress') },
    { key: "contact", label: t('settings.menschenPage.visContact') },
    { key: "social", label: t('settings.menschenPage.visSocial') },
  ] as VisRow[]).filter((row) => VISIBILITY_FIELDS_SENT.includes(row.key));
  const visOptions: { value: VisLevel; label: string }[] = [
    { value: "all", label: t('settings.visAllContacts') },
    { value: "custom", label: t('settings.menschenPage.visLists') },
    { value: "none", label: t('settings.visNone') },
  ];
  const catsKeyFor = (key: keyof PrivacyVisibility) => `${key}Cats` as keyof PrivacyVisibility;
  const getSelectedCats = (key: keyof PrivacyVisibility): string[] => (privacyVis[catsKeyFor(key)] as string[] | undefined) ?? [];
  const updatePrivacyVis = (key: keyof PrivacyVisibility, value: VisLevel) => {
    const next = { ...privacyVis, [key]: value };
    setPrivacyVis(next);
    savePrivacyVisibility(next);
  };
  const setCats = (key: keyof PrivacyVisibility, cats: string[]) => {
    const next = { ...privacyVis, [catsKeyFor(key)]: cats };
    setPrivacyVis(next);
    savePrivacyVisibility(next);
  };

  // 5812bw: without a page the list of pages, one card of rows (as Alltag).
  const shown = page ?? listPage;
  if (!shown) {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans" data-menschen-settings-list="">
        <AppHeader
          title={t('dashboard.menschen')}
          onBack={onBack}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
        />
        <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
          <div className="max-w-lg mx-auto">
            <SettingsCard padding="none">
              {MENSCHEN_SETTINGS_PAGES.map((p) => {
                const Icon = PAGE_ICON[p];
                return (
                  <ListRow
                    key={p}
                    onClick={() => setListPage(p)}
                    icon={<div className={`${moduleColor('menschen').bgSoft} p-2 rounded-lg ${moduleColor('menschen').text}`}><Icon size={20} aria-hidden="true" /></div>}
                    label={t(PAGE_TITLE_KEY[p])}
                  />
                );
              })}
            </SettingsCard>
          </div>
        </div>
      </div>
    );
  }
  // A gear's page closes on back; a page from the list returns to the list.
  const shownBack = page ? onBack : () => setListPage(null);

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans" data-menschen-settings-page={shown}>
      {/* 2955cb/4936n: while the full page „Kontakt hinzufügen“ covers this
          page, the page under it is out of reach — inert for focus and clicks,
          aria-hidden for screen readers. `display: contents` keeps the layout. */}
      <div
        style={{ display: "contents" }}
        aria-hidden={addContactOpen || undefined}
        {...(addContactOpen ? ({ inert: "" } as unknown as { inert?: string }) : null)}
      >
      <AppHeader
        title={t(PAGE_TITLE_KEY[shown])}
        onBack={shownBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">

          {shown === "kontakte" && (
          <Group title={t('settings.menschenPage.groupContacts')}>
            <div className="p-3">
              <Button
                variant="secondary"
                block
                onClick={() => setAddContactOpen(true)}
                disabled={childLocked}
                data-add-contact
                // 4993b: the locked-child sentence is long (fi 66 chars) — let it
                // wrap instead of the Button's one-line default, icon stays visible.
                className="whitespace-normal h-auto text-center"
              >
                <UserPlus size={18} aria-hidden="true" className="shrink-0" />
                <span className="min-w-0">
                  {childLocked ? t("menschen.addContactDisabled") : t("menschen.addContactBtn")}
                </span>
              </Button>
            </div>
            {strangerSwitchesShown && ([
              ['house', t('settings.menschenPage.requestsSwitch')],
              ['link', t('settings.menschenPage.requestsLinkSwitch')],
            ] as const).map(([which, label]) => (
              <SwitchRow
                key={which}
                label={label}
                checked={requestPolicies[which] === "allow"}
                onChange={(on) => void updateRequestPolicy(which, on ? "allow" : "block")}
                disabled={!requestSwitchAvailable}
              >
                {/* Kam der Schalter nicht bis zum Server, steht der Grund hier (0.1.56);
                    immer da, nur der Satz ist bedingt (0.1.64). */}
                <InlineError>{policyError === which ? t('settings.contactRequestPolicySyncFailed') : null}</InlineError>
              </SwitchRow>
            ))}
            {strangerSwitchesShown && (
              <SwitchRow
                label={t('settings.menschenPage.messagesSwitch')}
                checked={unknownPolicy === "allow"}
                onChange={(on) => updateUnknownPolicy(on ? "allow" : "block")}
              />
            )}
            {strangerSwitchesShown && callsSwitchShown && (
              <SwitchRow
                label={t('settings.menschenPage.callsSwitch')}
                checked={unknownCallPolicy === "allow"}
                onChange={(on) => updateUnknownCallPolicy(on ? "allow" : "block")}
              />
            )}
            <Row label={t('settings.menschenPage.blocked')}>
              {blockedList.length === 0 ? (
                <p className="text-sm text-fg-muted">{t('settings.menschenPage.blockedNone')}</p>
              ) : (
                <div className="divide-y divide-line -mx-3">
                  {blockedList.map((id) => {
                    const contact = loadContacts().find(c => c.deviceId === id);
                    // A blocked stranger is in no other store — the name and
                    // AL-ID kept with the block stand in for the contact's.
                    const label = loadBlockedLabel(id);
                    return (
                      <ActionRow
                        key={id}
                        icon={<Ban size={16} aria-hidden="true" />}
                        iconTone="danger"
                        title={resolvePeerLabel(id, contact?.displayName ?? label?.displayName)}
                        subtitle={resolveContactAlId(id) ?? label?.alId ?? undefined}
                        actionLabel={t('settings.unblock')}
                        onAction={() => handleUnblock(id)}
                      />
                    );
                  })}
                </div>
              )}
            </Row>
          </Group>
          )}

          {shown === "sichtbarkeit" && (
          <Group title={t('settings.profileVisibility')}>
            {visRows.map(({ key, label }) => (
              <Row key={key} label={label}>
                <ChoicePills<VisLevel>
                  ariaLabel={label}
                  value={privacyVis[key] as VisLevel}
                  onChange={(v) => updatePrivacyVis(key, v)}
                  options={visOptions}
                />
                {/* With „Nur Listen" the lists stand right here to tap on and off —
                    the picker sheet and „Bearbeiten" went (4936p). */}
                {privacyVis[key] === "custom" && categoryChoices.length > 0 && (
                  <MultiSelect<string>
                    ariaLabel={t('settings.menschenPage.listsAria', { name: label })}
                    options={categoryChoices.map((c) => ({ value: c.id, label: c.label }))}
                    value={getSelectedCats(key)}
                    onChange={(next) => setCats(key, next)}
                  />
                )}
              </Row>
            ))}
          </Group>
          )}

          {shown === "anrufe" && (
          <Group title={t('settings.menschenPage.groupCalls')}>
            <SwitchRow
              label={t('settings.menschenPage.relayStartSwitch')}
              checked={relayStart}
              onChange={updateRelayStart}
            >
              {/* Immer da, nur der Satz ist bedingt (0.1.64). */}
              <InlineError>{relayStartNotSaved ? t('settings.menschenPage.relayStartNotSaved') : null}</InlineError>
            </SwitchRow>
            {/* 448t: „Ablehnen mit Nachricht" — the incoming-call banner offers a
                button that declines AND sends one of these as a chat message. */}
            <Row label={t('settings.menschenPage.rejectRow')}>
              <div className="bg-surface-2 rounded-2xl border border-line overflow-hidden divide-y divide-line">
                {rejectTemplates.map((tpl) => (
                  <div key={tpl.id} className="flex items-center gap-3 p-3">
                    <MessageSquare size={16} aria-hidden="true" className="shrink-0 text-fg-muted" />
                    <span className="flex-1 min-w-0 text-sm text-fg break-words">{tpl.text}</span>
                    {tpl.isDefault ? (
                      <Badge className="shrink-0">{t('settings.rejectTemplateDefaultBadge')}</Badge>
                    ) : (
                      <button
                        onClick={() => handleRemoveTemplate(tpl.id)}
                        className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center text-fg-muted hover:text-danger rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        aria-label={t('settings.rejectTemplateRemove')}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <TextField
                  value={newTemplate}
                  onChange={setNewTemplate}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleAddTemplate(); } }}
                  maxLength={200}
                  placeholder={t('settings.menschenPage.rejectPlaceholder')}
                  ariaLabel={t('settings.rejectTemplateAdd')}
                  className="flex-1 min-w-0"
                />
                <Button
                  onClick={handleAddTemplate}
                  disabled={!newTemplate.trim()}
                  size="icon"
                  aria-label={t('settings.rejectTemplateAdd')}
                >
                  <Plus size={20} aria-hidden="true" />
                </Button>
              </div>
            </Row>
          </Group>
          )}

          {/* 894 (0.36) — Vorrang der Chat-Medien in der Übertragungs-Schleuse;
              the shared body without its intro and with this one label (4936p). */}
          {shown === "chat" && (
          <Group title={t('settings.menschenPage.groupTransfer')}>
            <div className="p-3">
              <TransferPriorityBody kinds={["menschen"]} intro={false} labelFor={() => t('settings.menschenPage.transferRow')} />
            </div>
          </Group>
          )}

          {shown === "liste" && (
          <Group title={t('settings.menschenPage.groupList')}>
            <Row label={t('settings.menschenPage.tabsRow')}>
              <LiveRegion tone="assertive">
                {tabsNotSaved && (
                  <NoticeBox tone="warning">
                    {t('settings.menschenTabsNotSaved')}
                  </NoticeBox>
                )}
              </LiveRegion>
              <div role="radiogroup" aria-label={t('settings.menschenPage.tabsRow')} className="bg-surface-2 rounded-2xl border border-line overflow-hidden divide-y divide-line">
                {menschenTabs.map((tab) => {
                  const isActive = tab.id === activeMenschenTab?.id;
                  const isDefault = tab.id === DEFAULT_TAB_ID;
                  const label = menschenTabLabel(tab);
                  return (
                    <div key={tab.id} className="flex items-center gap-2 p-3">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={isActive}
                        onClick={() => setActiveMenschenTabId(tab.id)}
                        aria-label={t('settings.menschenTabActivate', { name: label })}
                        className="flex items-center gap-2.5 flex-1 min-w-0 min-h-[44px] text-start rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <span className={`shrink-0 w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${isActive ? "bg-accent border-accent" : "border-line-strong"}`}>
                          {isActive && <Check size={14} className="text-accent-fg" aria-hidden="true" />}
                        </span>
                        {isDefault && <Lock size={13} className="shrink-0 text-fg-muted" aria-hidden="true" />}
                        <span className="text-sm font-medium text-fg truncate">{label}</span>
                      </button>
                      {!isDefault && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleDeleteMenschenTab(tab.id)}
                          aria-label={t('settings.menschenPage.deleteTab', { name: label })}
                          className="text-danger hover:bg-danger-soft"
                        >
                          <Trash2 size={18} aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
              {newTabOpen ? (
                <div className="flex items-center gap-2">
                  <TextField
                    autoFocus
                    value={newTabName}
                    onChange={setNewTabName}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleSaveNewTab(); } }}
                    maxLength={40}
                    error={newTabTaken === "preset" ? t('settings.menschenPage.newTabTakenPreset') : newTabTaken === "tab" ? t('settings.menschenPage.newTabTakenTab') : undefined}
                    placeholder={t('settings.menschenPage.newTabName')}
                    ariaLabel={t('settings.menschenPage.newTabName')}
                    className="flex-1 min-w-0"
                  />
                  <Button
                    onClick={handleSaveNewTab}
                    disabled={!newTabName.trim() || newTabTaken !== null}
                    size="icon"
                    aria-label={t('settings.menschenPage.newTabSave')}
                    className="rounded-full"
                  >
                    <Check size={20} aria-hidden="true" />
                  </Button>
                </div>
              ) : (
                <Button variant="secondary" block onClick={() => setNewTabOpen(true)}>
                  <Plus size={18} aria-hidden="true" />
                  {t('menschen.menu.newTab')}
                </Button>
              )}
            </Row>
            <Row label={t('settings.menschenPage.sortOf', { name: activeMenschenTab ? menschenTabLabel(activeMenschenTab) : t('menschen.tabs.activity') })}>
              <ChoicePills<MenschenSortMode>
                ariaLabel={t('settings.menschenPage.sortOf', { name: activeMenschenTab ? menschenTabLabel(activeMenschenTab) : t('menschen.tabs.activity') })}
                value={activeMenschenTab?.sortMode ?? "activity"}
                onChange={handleMenschenSortMode}
                options={[
                  { value: "activity", label: t('menschen.sort.activity') },
                  { value: "calls", label: t('menschen.sort.calls') },
                  { value: "az", label: t('menschen.sort.az') },
                  { value: "za", label: t('menschen.sort.za') },
                ]}
              />
            </Row>
          </Group>
          )}

          {/* 4987h: group „Schutz" — only a child account from 12; at 0/6
              nothing unsafe can be switched on, so there is no reset.
              5812bw: on the page „Kontakte", whom a child lets in. */}
          {shown === "kontakte" && isChildAccount && !childLocked && (
            <ChildSafeDefaultsSection
              t={t}
              onResult={(msg, isError) => setKindResetError(isError ? msg : null)}
            />
          )}
          {/* Immer da, nur der Satz ist bedingt (0.1.64). */}
          {shown === "kontakte" && <InlineError>{kindResetError}</InlineError>}

        </div>
      </div>
      </div>

      <AddContactScreen
        open={addContactOpen}
        onClose={() => setAddContactOpen(false)}
        identity={identity}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onScanQRCode={onScanQRCode ? () => { setAddContactOpen(false); onScanQRCode(); } : undefined}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        onContactAdded={() => onContactAdded?.()}
      />
    </div>
  );
}
