import { useState, useMemo, useEffect } from "react";
import { Shield, Check, Ban, Users, MapPin, Phone, Link as LinkIcon, UserPlus, UserX, X, DoorOpen, MessageSquareOff, MessageSquare, Plus, Trash2, List, ArrowDownAZ, Lock, Pencil, AlertTriangle } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import { areChildCallsBlocked, isChildAccount as readIsChildAccount } from "@/app/lib/child-lock";
import { hasFskFor } from "@/app/lib/fsk-catalog";
import ChildSafeDefaultsSection from "./ChildSafeDefaultsSection";
import InlineError from "../InlineError";
import NoticeBox from "../NoticeBox";
import { loadBlocked, loadBlockedLabel, unblockContact, loadContacts } from "@/app/auth/contacts";
import { resolvePeerLabel, resolveContactAlId } from "@/app/lib/app-helpers";
import { loadUnknownPolicy, setUnknownPolicy, type UnknownPolicy } from "@/app/lib/menschen-unknown";
import CollapsibleSection from "../CollapsibleSection";
import {
  loadContactRequestPolicy,
  setContactRequestPolicy,
  fetchContactRequestPolicy,
  type ContactRequestPolicy,
} from "@/app/lib/contact-request-policy";
import { BottomSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Toggle from "../Toggle";
import SettingsCard from "../SettingsCard";
import Badge from "../Badge";
import Button from "../Button";
import TextField from "../TextField";
import SectionTile from "../SectionTile";
import { TransferPrioritySection } from "./TransferSettingsTab";
import GuardianLockNotice from "../GuardianLockNotice";
import { useGuardianLock } from "@/app/hooks/use-guardian-lock";
import RadioCardGroup from "../RadioCardGroup";
import ChoicePills from "../ChoicePills";
import ActionRow from "../ActionRow";
import SettingRow from "../SettingRow";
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
} from "@/app/lib/menschen-tabs";
import { MenschenTabEditor } from "../MenschenTabEditor";
import { knownContactCategoryIds } from "@/app/lib/contact-categories";
import {
  loadPrivacyVisibility,
  savePrivacyVisibility,
  PRIVACY_VISIBILITY_CHANGED_EVENT,
  type PrivacyVisibility,
  type VisLevel,
} from "@/app/lib/privacy-visibility";

interface MenschenSettingsTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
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
  return knownContactCategoryIds(selected).map((id) => ({ id, label: t(`menschen.categories.${id}`, { defaultValue: id }) }));
}

// 434d: Die frühere lokale SectionTile (Gradient) ist durch den kanonischen
// SectionTile-Baustein (Icon-Palette, Auto-Kontrast) ersetzt — pro Sektion EIN
// Palette-Ton, Glyph bleibt fest.

// 430: Akkordeon-Schlüssel — nur eine Sektion gleichzeitig offen.
// 469: „Online-Status" (Schalter) entfernt — die Funktion gibt es nicht mehr.
// 470: „contactRequest" als eigene Sektion entfernt — der Schalter sitzt in der
// „contactRequests"-Box (bis zum Wegfall des öffentlichen Verzeichnisses zusammen
// mit „In der Suche auffindbar").
type SectionKey = "transferPriority" | "menschenTabs" | "menschenSort" | "childSafeReset" | "contactRequests" | "unknownPolicy" | "profileVisibility" | "blockedUsers" | "rejectTemplates" | "guardianCalls";

// 367a: Hierher (Einstellungen → Menschen) kamen Kontakt-Anfragen von Unbekannten
// und Profil-Sichtbarkeit — beide aus dem PrivacyTab, weil sie thematisch zu
// Menschen gehören.
export default function MenschenSettingsTab({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: MenschenSettingsTabProps) {
  const identity = useMemo(() => loadIdentity(), []);
  // 2943: the stricter of storage and the last server answer (child-lock.ts) —
  // a raw read of the stored identity could be edited open on the device.
  const isChildAccount = useMemo(() => readIsChildAccount(), []);
  // 2952jn (Aras 2952je): „Anfragen erlauben" hängt NICHT am Live-Gang-Riegel
  // der Selbst-Freischaltung (`canSelfUnlockReachability`). Es ist der Schalter
  // für Anfragen von Nicht-Kontakten (z. B. über eine Empfehlung) und gehört
  // jedem, der seine Kontakte selbst bestimmt — ab 12 (`contact:accept-unknown`,
  // dieselbe Stufe wie am Server), ohne EUDI. Unter 12 gehen die Anfragen eines
  // Kind-Kontos an den Verwalter; dort bleibt der Schalter ausgeblendet.
  const requestSwitchAvailable = useMemo(() => hasFskFor("contact:accept-unknown"), []);
  // 367a: Schutzschalter „Kontakt-Anfragen von Unbekannten" (server-seitig, 343c).
  const [contactRequestPolicy, setContactRequestPolicyState] = useState<ContactRequestPolicy>(() => loadContactRequestPolicy());
  const [privacyVis, setPrivacyVis] = useState<PrivacyVisibility>(loadPrivacyVisibility);
  const [catPickerKey, setCatPickerKey] = useState<keyof PrivacyVisibility | null>(null);
  // Beim Öffnen des Pickers neu lesen, nicht bei jedem Haken: eine Wahl, die
  // im offenen Picker abgewählt wird, darf nicht unter dem Finger verschwinden.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const availableTabs = useMemo(() => loadCategoryChoices(t, privacyVis), [t, catPickerKey]);
  // 430: aus „Datenschutz & Sicherheit" (PrivacyTab) hierher gewandert —
  // „Nachrichten und Anrufe von Unbekannten" + die Blockier-Liste.
  const [unknownPolicy, setUnknownPolicyState] = useState<UnknownPolicy>(() => loadUnknownPolicy());
  const [blockedList, setBlockedList] = useState<string[]>(() => loadBlocked());
  // 430: Akkordeon — nur eine Sektion gleichzeitig offen. Klick auf eine offene
  // Sektion klappt sie wieder zu; Klick auf eine andere schließt die vorige.
  const [openSection, setOpenSection] = useState<SectionKey | null>(null);
  const toggleSection = (key: SectionKey) => setOpenSection((cur) => (cur === key ? null : key));

  // 989: Verwalter-Hauptschalter „Anrufe" sichtbar machen (gesperrt + Hinweis).
  const callsLock = useGuardianLock("calls");
  const [callsBlocked, setCallsBlocked] = useState(() => areChildCallsBlocked());
  useEffect(() => {
    const sync = () => setCallsBlocked(areChildCallsBlocked());
    window.addEventListener("aregoland-child-settings-update", sync);
    window.addEventListener("aregoland-fsk-updated", sync);
    return () => {
      window.removeEventListener("aregoland-child-settings-update", sync);
      window.removeEventListener("aregoland-fsk-updated", sync);
    };
  }, []);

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

  // 471: Menschen-Reiter + Sortierung sind aus dem Drei-Punkte-Menü der
  // Menschen-Liste hierher gewandert. Aktiver Reiter und sein Sortier-Modus
  // leben weiter in localStorage (aregoland_menschen_tabs / _active_tab) —
  // MenschenScreen liest sie beim Öffnen frisch, also wirkt eine Änderung hier
  // beim nächsten Aufruf der Liste.
  const [menschenTabs, setMenschenTabs] = useState<MenschenTab[]>(() => loadMenschenTabs());
  const [activeMenschenTabId, setActiveMenschenTabId] = useState<string>(() => loadActiveTabId());
  const [tabEditorOpen, setTabEditorOpen] = useState(false);
  const [tabEditorEditing, setTabEditorEditing] = useState<MenschenTab | null>(null);
  const activeMenschenTab = menschenTabs.find((tb) => tb.id === activeMenschenTabId) ?? menschenTabs[0];
  const menschenTabLabel = (tab: MenschenTab) =>
    tab.id === DEFAULT_TAB_ID ? t('menschen.tabs.activity') : (tab.label.trim() || t('menschen.tabs.unnamed'));

  // 2943 (K LOW 10): the tabs are the person's own creation — a write the
  // storage refused is said where the tabs are (0.1.56), not dropped. Held for
  // this session by the catch-up shelf, gone after a restart.
  const [tabsNotSaved, setTabsNotSaved] = useState(false);
  useEffect(() => { setTabsNotSaved(!saveMenschenTabs(menschenTabs)); }, [menschenTabs]);
  useEffect(() => { saveActiveTabId(activeMenschenTabId); }, [activeMenschenTabId]);
  useEffect(() => {
    if (!menschenTabs.some((tb) => tb.id === activeMenschenTabId)) setActiveMenschenTabId(DEFAULT_TAB_ID);
  }, [menschenTabs, activeMenschenTabId]);

  const handleSaveMenschenTab = (tab: MenschenTab) => {
    // 2943: only a NEW tab becomes the active one — editing another tab must
    // not switch the People list away from the tab the person chose.
    const isNew = !menschenTabs.some((tb) => tb.id === tab.id);
    setMenschenTabs((prev) => {
      const idx = prev.findIndex((tb) => tb.id === tab.id);
      if (idx >= 0) { const copy = prev.slice(); copy[idx] = tab; return copy; }
      return [...prev, tab];
    });
    if (isNew) setActiveMenschenTabId(tab.id);
  };
  const handleDeleteMenschenTab = (tabId: string) => {
    if (tabId === DEFAULT_TAB_ID) return;
    setMenschenTabs((prev) => prev.filter((tb) => tb.id !== tabId));
    setActiveMenschenTabId((prev) => (prev === tabId ? DEFAULT_TAB_ID : prev));
  };
  const handleMenschenSortMode = (mode: MenschenSortMode) => {
    setMenschenTabs((prev) => prev.map((tb) => (tb.id === activeMenschenTabId ? { ...tb, sortMode: mode } : tb)));
  };
  const openTabEditor = (tab: MenschenTab | null) => { setTabEditorEditing(tab); setTabEditorOpen(true); };

  useEffect(() => {
    // 1685: Die Schutz-Schalter reisen zwischen den eigenen Geräten — kommt
    // eine Änderung von dort herein, muss die Seite HIER mitgehen, sonst zeigte
    // sie einen Stand, den es nicht mehr gibt.
    const refresh = () => {
      setContactRequestPolicyState(loadContactRequestPolicy());
      setUnknownPolicyState(loadUnknownPolicy());
      setBlockedList(loadBlocked());
      setPrivacyVis(loadPrivacyVisibility());
    };
    window.addEventListener("aregoland-contact-request-policy-changed", refresh);
    window.addEventListener("aregoland-unknown-policy-changed", refresh);
    window.addEventListener(PRIVACY_VISIBILITY_CHANGED_EVENT, refresh);
    window.addEventListener("aregoland-contacts-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("aregoland-contact-request-policy-changed", refresh);
      window.removeEventListener("aregoland-unknown-policy-changed", refresh);
      window.removeEventListener(PRIVACY_VISIBILITY_CHANGED_EVENT, refresh);
      window.removeEventListener("aregoland-contacts-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const updateUnknownPolicy = (policy: UnknownPolicy) => {
    setUnknownPolicy(policy);
    // Kein Erfolgs-Toast: die gewählte Regel steht sichtbar in der Auswahl.
    setUnknownPolicyState(policy);
  };

  const handleUnblock = (id: string) => {
    unblockContact(id);
    // Kein Erfolgs-Toast: der Eintrag verschwindet aus der Sperr-Liste.
    setBlockedList(loadBlocked());
  };

  // 343c: Beim Öffnen den server-seitigen Stand holen (Quelle der Wahrheit),
  // damit der Schalter auch auf einem frischen Gerät den echten Wert zeigt.
  useEffect(() => {
    if (isChildAccount && !requestSwitchAvailable) return;
    let cancelled = false;
    fetchContactRequestPolicy(identity).then((p) => {
      if (p && !cancelled) setContactRequestPolicyState(p);
    });
    return () => { cancelled = true; };
  }, [isChildAccount, requestSwitchAvailable, identity]);

  // Absagen dieser Seite. Jede steht an ihrer Stelle und bleibt dort, bis der
  // nächste Versuch läuft (`0 App Module.md` 0.1.56) — der frühere `showToast`-
  // Helfer machte aus jeder Rückmeldung eine Einblendung, auch aus dem reinen
  // „gespeichert", das der umgelegte Schalter ohnehin zeigt.
  const [policyError, setPolicyError] = useState<string | null>(null);
  const [kindResetError, setKindResetError] = useState<string | null>(null);

  const requestsAllowed = contactRequestPolicy === "allow";

  // 343c: lokal sofort umschalten + signiert an den Server schieben. Schlägt der
  // Server-Push fehl, offen melden (der Schalter haftet sonst nur lokal).
  const updateContactRequestPolicy = async (policy: ContactRequestPolicy) => {
    setContactRequestPolicyState(policy);
    const ok = await setContactRequestPolicy(policy, identity);
    if (ok) {
      // Kein Erfolgs-Toast: der Schalter zeigt den neuen Stand.
      setPolicyError(null);
    } else {
      setPolicyError(t('settings.contactRequestPolicySyncFailed'));
      // Auf den echten Server-Stand zurückspiegeln.
      fetchContactRequestPolicy(identity).then((p) => { if (p) setContactRequestPolicyState(p); });
    }
  };

  const visCategories: { key: keyof PrivacyVisibility; label: string; desc: string; icon: typeof Users }[] = [
    { key: "personal", label: t('settings.visibilityPersonal'), desc: t('settings.visibilityPersonalDesc'), icon: Users },
    { key: "address", label: t('settings.visibilityAddress'), desc: t('settings.visibilityAddressDesc'), icon: MapPin },
    { key: "contact", label: t('settings.visibilityContact'), desc: t('settings.visibilityContactDesc'), icon: Phone },
    { key: "social", label: t('settings.visibilitySocial'), desc: t('settings.visibilitySocialDesc'), icon: LinkIcon },
  ];
  const visOptions: { value: VisLevel; label: string }[] = [
    { value: "all", label: t('settings.visAllContacts') },
    { value: "custom", label: t('settings.visCustomList') },
    { value: "none", label: t('settings.visNone') },
  ];
  const updatePrivacyVis = (key: keyof PrivacyVisibility, value: VisLevel) => {
    const next = { ...privacyVis, [key]: value };
    setPrivacyVis(next);
    savePrivacyVisibility(next);
    if (value === "custom") setCatPickerKey(key);
  };
  const catsKeyFor = (key: keyof PrivacyVisibility) => `${key}Cats` as keyof PrivacyVisibility;
  const getSelectedCats = (key: keyof PrivacyVisibility): string[] => (privacyVis[catsKeyFor(key)] as string[] | undefined) ?? [];
  const toggleCat = (key: keyof PrivacyVisibility, catId: string) => {
    const cats = getSelectedCats(key);
    const next = cats.includes(catId) ? cats.filter(c => c !== catId) : [...cats, catId];
    const updated = { ...privacyVis, [catsKeyFor(key)]: next };
    setPrivacyVis(updated);
    savePrivacyVisibility(updated);
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('dashboard.menschen')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">

          {/* 989: Der Verwalter-Hauptschalter „Anrufe" (aus = weder anrufen noch
                angerufen werden) wirkte bisher unsichtbar — der Anruf-Knopf war
                einfach weg. Jetzt steht er sichtbar hier, gesperrt, mit Hinweis
                wer ihn gesetzt hat. Nur wenn der Verwalter ihn wirklich gesetzt
                hat; sonst sieht die Seite aus wie bisher. */}
          {callsLock.locked && (
            <CollapsibleSection
              variant="card"
              title={t('settings.guardianLock.callsRow')}
              leading={<SectionTile icon={Phone} tone="amber" />}
              isOpen={openSection === "guardianCalls"}
              onToggle={() => toggleSection("guardianCalls")}
            >
              <div className="p-3 space-y-3">
                <SettingRow
                  title={t('settings.guardianLock.callsRow')}
                  description={t('settings.guardianLock.callsRowDesc')}
                  checked={!callsBlocked}
                  onChange={() => {}}
                  disabled
                />
                {/* Kein Ansage-Rahmen nötig (1745u): dieser Abschnitt erscheint nur mit
                    der Sperre und ist zugeklappt — der Hinweis wird beim Aufklappen
                    gelesen, nicht mitten in der Sitzung eingeblendet. */}
                <GuardianLockNotice kategorie="calls" />
              </div>
            </CollapsibleSection>
          )}

          {/* 471: „Reiter" + „Sortieren" sind aus dem Drei-Punkte-Menü der
                Menschen-Liste hierher gewandert. Oben platziert, weil sie die
                Listen-Ansicht steuern (welcher Reiter filtert, wie sortiert wird). */}
          <CollapsibleSection
            variant="card"
            title={t('settings.menschenTabs')}
            leading={<SectionTile icon={List} tone="blue" />}
            isOpen={openSection === "menschenTabs"}
            onToggle={() => toggleSection("menschenTabs")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t('settings.menschenTabsDesc')}</p>
              {tabsNotSaved && (
                <NoticeBox tone="warning" icon={<AlertTriangle size={13} aria-hidden="true" />}>
                  {t('settings.menschenTabsNotSaved')}
                </NoticeBox>
              )}
              <div role="radiogroup" aria-label={t('settings.menschenTabsActiveLabel')}>
                <SettingsCard padding="none" className="divide-y divide-line">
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
                          <span className={`shrink-0 w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${isActive ? "bg-accent border-accent" : "border-fg-muted"}`}>
                            {isActive && <Check size={12} className="text-accent-fg" aria-hidden="true" />}
                          </span>
                          {isDefault && <Lock size={13} className="shrink-0 text-fg-muted" aria-hidden="true" />}
                          <span className="text-sm font-medium text-fg truncate">{label}</span>
                        </button>
                        {!isDefault && (
                          <button
                            type="button"
                            onClick={() => openTabEditor(tab)}
                            aria-label={t('menschen.menu.editTab', { name: label })}
                            className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center text-fg-muted hover:text-fg rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            <Pencil size={16} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </SettingsCard>
              </div>
              <Button variant="secondary" block onClick={() => openTabEditor(null)}>
                <Plus size={18} aria-hidden="true" />
                {t('menschen.menu.newTab')}
              </Button>
            </div>
          </CollapsibleSection>

          {/* 471: Sortier-Modus des aktiven Reiters. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.menschenSort')}
            leading={<SectionTile icon={ArrowDownAZ} tone="teal" />}
            isOpen={openSection === "menschenSort"}
            onToggle={() => toggleSection("menschenSort")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">
                {t('settings.menschenSortDesc', { name: activeMenschenTab ? menschenTabLabel(activeMenschenTab) : t('menschen.tabs.activity') })}
              </p>
              <ChoicePills<MenschenSortMode>
                ariaLabel={t('settings.menschenSort')}
                value={activeMenschenTab?.sortMode ?? "activity"}
                onChange={handleMenschenSortMode}
                options={[
                  { value: "activity", label: t('menschen.sort.activity') },
                  { value: "calls", label: t('menschen.sort.calls') },
                  { value: "az", label: t('menschen.sort.az') },
                  { value: "za", label: t('menschen.sort.za') },
                ]}
              />
            </div>
          </CollapsibleSection>

          {/* 576a (DSA 6.3.1.18): „Auf sichere Einstellungen zurücksetzen" aus dem
                aufgelösten Eintrag „Datenschutz & Sicherheit" hierher gezogen — die
                Werte, die es zurücksetzt (nicht auffindbar, keine Anfragen/Nachrichten
                von Unbekannten), leben in diesem Tab. Nur für Kind-Konten sichtbar. */}
          {isChildAccount && (
            <ChildSafeDefaultsSection
              t={t}
              isOpen={openSection === "childSafeReset"}
              onToggle={() => toggleSection("childSafeReset")}
              onResult={(msg, isError) => setKindResetError(isError ? msg : null)}
            />
          )}
          {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
          <InlineError>{kindResetError}</InlineError>

          {/* 894 (0.36) — Vorrang der Chat-Medien in der Übertragungs-Schleuse.
              Steht hier, weil Menschen seine Einstellungen hier hat; Tempo für
              alles zusammen liegt in den App-Einstellungen. */}
          <TransferPrioritySection
            kinds={["menschen"]}
            openSection={openSection}
            onToggle={(key) => toggleSection(key as SectionKey)}
          />

          {/* 430: Jede Sektion ist eine aufklappbare Karte (Akkordeon) — nur eine
                gleichzeitig offen. Inhalte unverändert, nur die frühere h3-Überschrift
                ist jetzt der Karten-Titel und die Beschreibung wandert in den Body. */}

          {/* 469: Die Sektion „Online-Status" ist entfernt — die Funktion gibt es
                nicht mehr (kein Schalter, kein grüner Punkt im Chat). */}

          {/* 470/343c: „Kontakt-Anfragen" — der Schalter „Anfragen erlauben" (ob
                Menschen, die nicht in deinen Kontakten sind, dich anfragen dürfen;
                server-seitig). Bis zum Wegfall des öffentlichen Verzeichnisses stand
                hier zusätzlich „In der Suche auffindbar". Auf Kind-Konten unter 12
                ausgeblendet (4.9-Hardlock / 343d: dort entscheidet der Verwalter) —
                ohne den Schalter bliebe die Karte leer. 2952jn: ab 12 bedienbar und
                zeigt den echten Stand. */}
          {(!isChildAccount || requestSwitchAvailable) && (
          <CollapsibleSection
            variant="card"
            title={t('settings.contactRequestsTitle')}
            leading={<SectionTile icon={UserPlus} tone="green" />}
            isOpen={openSection === "contactRequests"}
            onToggle={() => toggleSection("contactRequests")}
          >
            <div className="p-3">
            <SettingsCard className="space-y-3">
              <p className="text-xs text-fg-muted">{t('settings.contactRequestsDesc')}</p>

              <div className={`flex items-center justify-between gap-4 ${!requestSwitchAvailable ? "opacity-60" : ""}`}>
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`p-2 rounded-lg shrink-0 ${requestsAllowed ? "bg-accent-soft text-accent" : "bg-surface-2 text-fg-muted"}`}>
                    {requestsAllowed ? <UserPlus size={18} aria-hidden="true" /> : <UserX size={18} aria-hidden="true" />}
                  </div>
                  <div className="min-w-0">
                    <div className="font-medium text-sm text-fg">{t('settings.contactRequestPolicyAllow')}</div>
                    <div className="text-[11px] text-fg-muted mt-0.5">{t('settings.allowRequestsShort')}</div>
                  </div>
                </div>
                <Toggle
                  checked={requestsAllowed}
                  onChange={() => updateContactRequestPolicy(requestsAllowed ? "block" : "allow")}
                  disabled={!requestSwitchAvailable}
                  aria-label={t('settings.contactRequestPolicyAllow')}
                />
              </div>
              {/* Kam der Schalter nicht bis zum Server, steht der Grund hier —
                  unter dem Schalter, der zurückgesprungen ist (0.1.56). */}
              {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
              <InlineError>{policyError}</InlineError>
            </SettingsCard>
            </div>
          </CollapsibleSection>
          )}

          {/* 430: „Nachrichten und Anrufe von Unbekannten" — aus „Datenschutz &
                Sicherheit" (PrivacyTab) hierher gewandert. Blockieren/Erlauben,
                Default Blockieren ab 12 (2943bv). Auf Kind-Konten unter 12
                ausgeblendet (4.9-Hardlock: der Fremde geht an den Verwalter);
                ab 12 entscheidet das Kind selbst — dieselbe Grenze wie beim
                Schalter „Anfragen erlauben" darüber. */}
          {(!isChildAccount || requestSwitchAvailable) && (
            <CollapsibleSection
              variant="card"
              title={t('settings.unknownPolicy')}
              leading={<SectionTile icon={MessageSquareOff} tone="amber" />}
              isOpen={openSection === "unknownPolicy"}
              onToggle={() => toggleSection("unknownPolicy")}
            >
              <div className="p-3 space-y-3">
                <p className="text-xs text-fg-muted">{t('settings.unknownPolicyDesc')}</p>
                <RadioCardGroup<UnknownPolicy>
                  ariaLabel={t('settings.unknownPolicy')}
                  value={unknownPolicy}
                  onChange={updateUnknownPolicy}
                  options={[
                    { value: "block", label: t('settings.unknownPolicyBlock'), description: t('settings.unknownPolicyBlockDesc'), icon: <Ban size={18} aria-hidden="true" /> },
                    { value: "allow", label: t('settings.unknownPolicyAllow'), description: t('settings.unknownPolicyAllowDesc'), icon: <DoorOpen size={18} aria-hidden="true" /> },
                  ]}
                />
              </div>
            </CollapsibleSection>
          )}

          {/* 470: „Kontakt-Anfragen von Unbekannten" ist nicht mehr eine eigene
                Box — der Schalter „Anfragen erlauben" sitzt oben in der Box
                „Kontakt-Anfragen". */}

          {/* 367a: Profil-Sichtbarkeit — aus PrivacyTab hierher gewandert. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.profileVisibility')}
            leading={<SectionTile icon={Shield} tone="indigo" />}
            isOpen={openSection === "profileVisibility"}
            onToggle={() => toggleSection("profileVisibility")}
          >
            <div className="p-3 space-y-3">
            <p className="text-xs text-fg-muted">{t('settings.profileVisibilityDesc')}</p>
            <SettingsCard padding="none">
              {visCategories.map(({ key, label, desc, icon: Icon }) => {
                const selectedCats = getSelectedCats(key);
                return (
                  <div key={key} className="p-4 border-b border-line last:border-0">
                    <div className="flex items-center gap-3 mb-3">
                      <div className="p-1.5 rounded-lg bg-surface-2 text-fg-muted"><Icon size={16} aria-hidden="true" /></div>
                      <div>
                        <div className="text-sm font-medium text-fg">{label}</div>
                        <div className="text-xs text-fg-muted">{desc}</div>
                      </div>
                    </div>
                    {/* 434d: „Alle / Eigene Liste / Niemand" über die kanonischen
                        Auswahl-Pillen — ausgewählt trägt jetzt überall die EINE
                        Akzent-Rolle (kein Sonder-Rot mehr für „Niemand"). */}
                    <ChoicePills<VisLevel>
                      ariaLabel={label}
                      value={privacyVis[key] as VisLevel}
                      onChange={(v) => updatePrivacyVis(key, v)}
                      options={visOptions}
                    />
                    {privacyVis[key] === "custom" && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {selectedCats.length === 0 ? (
                          <Button variant="soft" tone="warning" size="sm" onClick={() => setCatPickerKey(key)} className="text-xs">{t('settings.visSelectCategories')}</Button>
                        ) : (
                          <>
                            {selectedCats.map(catId => {
                              const tab = availableTabs.find(t => t.id === catId);
                              return tab ? (
                                <span key={catId} className="text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-md">{tab.label}</span>
                              ) : null;
                            })}
                            <Button variant="ghost" size="sm" onClick={() => setCatPickerKey(key)} className="ms-1">{t('common.edit')}</Button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </SettingsCard>
            </div>
          </CollapsibleSection>

          {/* 430: „Blockierte Nutzer" — aus „Datenschutz & Sicherheit" (PrivacyTab)
                hierher gewandert. Entsperren pro Eintrag. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.blockedUsers')}
            leading={<SectionTile icon={Ban} tone="pink" />}
            isOpen={openSection === "blockedUsers"}
            onToggle={() => toggleSection("blockedUsers")}
          >
            <div className="p-3">
              {blockedList.length === 0 ? (
                <SettingsCard className="text-center">
                  <p className="text-sm text-fg-muted">{t('settings.noBlockedUsers')}</p>
                </SettingsCard>
              ) : (
                <SettingsCard padding="none" className="divide-y divide-line">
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
                        // 732 (Forgejo #70): eigener lokaler Spitzname vor dem
                        // gespeicherten Kontakt-Namen. 1187: als letzte Stufe
                        // stand hier die rohe Geräte-Kennung als Name eines
                        // Menschen — jetzt die Kaskade bis AL-ID/Platzhalter.
                        title={resolvePeerLabel(id, contact?.displayName ?? label?.displayName)}
                        // 1101a: sichtbar ist allein die AL-ID; kennt sie hier
                        // niemand (gesperrter Fremder), entfällt die Zeile.
                        subtitle={resolveContactAlId(id) ?? label?.alId ?? undefined}
                        actionLabel={t('settings.unblock')}
                        onAction={() => handleUnblock(id)}
                      />
                    );
                  })}
                </SettingsCard>
              )}
            </div>
          </CollapsibleSection>

          {/* 448t: „Ablehnen mit Nachricht" — Vorlagen verwalten. Beim eingehenden
                Anruf bietet das Banner einen dritten Knopf, der ablehnt UND eine
                dieser Vorlagen als Chat-Nachricht an den Anrufer sendet. Eine feste
                Default-Vorlage plus selbst angelegte. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.rejectTemplates')}
            leading={<SectionTile icon={MessageSquare} tone="violet" />}
            isOpen={openSection === "rejectTemplates"}
            onToggle={() => toggleSection("rejectTemplates")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t('settings.rejectTemplatesDesc')}</p>
              <SettingsCard padding="none" className="divide-y divide-line">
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
              </SettingsCard>
              <div className="flex items-center gap-2">
                <TextField
                  value={newTemplate}
                  onChange={setNewTemplate}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleAddTemplate(); } }}
                  maxLength={200}
                  placeholder={t('settings.rejectTemplatePlaceholder')}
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
            </div>
          </CollapsibleSection>

          {/* Category Picker Modal — Welle 4b (1358) auf BottomSheet umgezogen. */}
          <BottomSheet open={catPickerKey != null} onClose={() => setCatPickerKey(null)} className="max-w-lg mx-auto">
            <div className="px-5 pt-2 pb-8">
              <div className="flex items-center justify-between mb-4">
                <DialogTitle className="font-bold text-lg">{t('settings.visSelectCategories')}</DialogTitle>
                <button
                  onClick={() => setCatPickerKey(null)}
                  className="min-h-[44px] min-w-[44px] p-1 text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-full"
                  aria-label={t('common.close')}
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>
              <div className="space-y-2">
                {catPickerKey && availableTabs.map((tab) => {
                  const checked = getSelectedCats(catPickerKey).includes(tab.id);
                  return (
                    <button
                      key={tab.id}
                      onClick={() => toggleCat(catPickerKey, tab.id)}
                      className={`w-full min-h-[44px] flex items-center justify-between p-3 rounded-xl transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${checked ? "bg-accent-soft border border-accent/30" : "bg-surface-2 border border-line hover:brightness-110"}`}
                    >
                      <span className={`text-sm font-medium ${checked ? "text-accent" : "text-fg"}`}>{tab.label}</span>
                      <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${checked ? "bg-accent border-accent" : "border-fg-muted"}`}>
                        {checked && <Check size={12} className="text-accent-fg" aria-hidden="true" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </BottomSheet>

          {/* 471: Reiter-Editor — Anlegen + Bearbeiten der Menschen-Reiter. */}
          <MenschenTabEditor
            open={tabEditorOpen}
            editing={tabEditorEditing}
            onClose={() => setTabEditorOpen(false)}
            onSave={handleSaveMenschenTab}
            onDelete={handleDeleteMenschenTab}
          />

        </div>
      </div>
    </div>
  );
}
