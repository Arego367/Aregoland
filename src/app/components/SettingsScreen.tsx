import { useState, useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "@/i18n/react";
import { Search, Bell, Shield, ShieldAlert, Smartphone, MonitorSmartphone, Users, LifeBuoy, Calendar, LayoutGrid, Globe, HeartHandshake, Euro, FileText, Palette, CookingPot } from "lucide-react";
import AppHeader, { SCREEN_EDGE } from "./AppHeader";
import ColumnFrame from "./ColumnFrame";
import SettingsCard from "./SettingsCard";
import ListRow from "./ListRow";
import { loadFsk, isGuardianFskLocked } from "@/app/auth/fsk";
import { getVerwalter } from "@/app/auth/identity";
import { hasFskFor, FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";
import { moduleColor } from "@/app/lib/module-colors";

import AppSettingsTab from "./settings/AppSettingsTab";
import AppearanceTab from "./settings/AppearanceTab";
import NotificationsTab from "./settings/NotificationsTab";
import FskTab from "./settings/FskTab";
import ModulePlaceholderTab, { type ModuleSettingsId } from "./settings/ModulePlaceholderTab";
import type { SettingsPageSpot } from "@/app/lib/screen-trail";
import CalendarSettingsTab, { type AlltagSettingsPage } from "./settings/CalendarSettingsTab";
import CookingSettingsTab from "./settings/CookingSettingsTab";
import CloudSettingsTab from "./settings/CloudSettingsTab";
import HausSettingsTab from "./settings/HausSettingsTab";
import WorldSettingsTab from "./settings/WorldSettingsTab";
import DiscoverSettingsTab from "./settings/DiscoverSettingsTab";
import MenschenSettingsTab, { type MenschenSettingsPage } from "./settings/MenschenSettingsTab";
import KreisSettingsTab from "./settings/KreisSettingsTab";
import CircleOfPeople from "./icons/CircleOfPeople";
import SecuritySettingsTab from "./settings/SecuritySettingsTab";
import AccountRescueTab from "./settings/AccountRescueTab";
import TextField from "./TextField";
import { isAppleApp } from "@/app/lib/apple-app";


declare const __GIT_HASH__: string;
declare const __BUILD_DATE__: string;

interface SettingsScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenHelp?: () => void;
  // 607d: Führt in die Wolke-Geräteverwaltung („Geräte & Sicherung"). Nur ein
  // zweiter Einstieg auf denselben Screen — keine zweite Geräte-Liste hier.
  onOpenDevices?: () => void;
  /**
   * Tap auf eine Benachrichtigung, die in ein Einstellungs-Untermenü führt —
   * heute die Test-Benachrichtigung („Benachrichtigungen"). `nonce` macht jeden
   * Tap eindeutig, damit ein zweiter Sprung auch dann greift, wenn die Seite
   * schon offen war.
   */
  notificationDeepLink?: { submenu: "notifications" | "security" | "app" | "cloud" | "cloud-backup" | "kreis-keep" | "discover-categories" | "menschen" | GearSettingsSubmenu; nonce: number } | null;
  onNotificationDeepLinkConsumed?: () => void;
  /**
   * 6050s: back onto Settings from a screen opened out of one of its pages
   * (Hilfe, Profil, a Wolke page) — the page that was open opens again, with
   * the same back (`direct`). Once per `nonce`.
   */
  reopenPage?: (SettingsPageSpot & { nonce: number }) | null;
  onReopenPageConsumed?: () => void;
  /** 6050s: the open page (null on the list), so App can note it on the trail when Settings is left. */
  onOpenPageChange?: (open: SettingsPageSpot | null) => void;
  /** 4936n: „QR-Code scannen" on the add-contact page opened from Einstellungen › Menschen. */
  onScanQRCode?: () => void;
  /** 7048: „Vergangenes ansehen" in Einstellungen › Alltag — the page stands in Alltag. */
  onOpenPast?: () => void;
  /** 4936n: a contact was added from Einstellungen › Menschen — the lists reload. */
  onContactAdded?: () => void;
}

/** 4953f: the module gears (0.1.1 exception 8) — each opens its module page, and back leaves Settings to the module. */
export type GearSettingsSubmenu = "gear-kreis" | "gear-spaces" | "gear-world" | "gear-cloud";
const GEAR_MODULE: Record<GearSettingsSubmenu, ModuleSettingsId> = {
  "gear-kreis": "kreis",
  "gear-spaces": "spaces",
  "gear-world": "world",
  "gear-cloud": "cloud",
};
const isGearSubmenu = (s: string): s is GearSettingsSubmenu => Object.prototype.hasOwnProperty.call(GEAR_MODULE, s);

/** The settings pages (the list is "main"). */
type SettingsSubmenu = "main" | "app" | "appearance" | "notifications" | "fsk" | "module" | "security" | "rescue";
const PAGE_SUBMENUS: readonly string[] = ["app", "appearance", "notifications", "fsk", "module", "security", "rescue"];
const MODULE_IDS: readonly string[] = ["menschen", "calendar", "kreis", "spaces", "world", "discover", "money", "cloud", "cooking"] satisfies readonly ModuleSettingsId[];

export default function SettingsScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenHelp, onOpenDevices, notificationDeepLink = null, onNotificationDeepLinkConsumed, reopenPage = null, onReopenPageConsumed, onOpenPageChange, onOpenPast, onScanQRCode, onContactAdded }: SettingsScreenProps) {
  const [activeSubmenu, setActiveSubmenu] = useState<SettingsSubmenu>("main");
  const [moduleSubmenuId, setModuleSubmenuId] = useState<ModuleSettingsId | null>(null);
  // Tief-Einstieg in eine Unterseite der Wolke-Einstellung; `nonce` als Schlüssel,
  // damit ein zweiter Sprung die Seite auch dann öffnet, wenn sie schon offen war.
  const [cloudInitialView, setCloudInitialView] = useState<{ view: "main" | "cloud-scope"; nonce: number } | null>(null);
  // 1490bq: Kreis opened from the gear in „Alle Momente" — „Momente aufbewahren" open; `nonce` as key like above.
  const [kreisInitial, setKreisInitial] = useState<{ section: "keep"; nonce: number } | null>(null);
  // 385j: Entdecken opened from its own gear, „Kategorien" open (4951f: the
  // page has no closed section left to open).
  const [discoverInitial, setDiscoverInitial] = useState<{ section: "categories"; nonce: number } | null>(null);
  // 6050g: the open page was entered DIRECTLY — by a gear (4936n Menschen,
  // 4953f the module gears, 385j Entdecken), a notice or a toast — not from
  // the settings list. Its back then leaves Settings to the screen before
  // (one step, Vision 1B.2A.3V.4A) instead of showing the list the person
  // never saw. One flag for every way in; it used to be three, and the
  // notices' pages (security, notifications, storage, backup, moments) had none.
  const [enteredDirect, setEnteredDirect] = useState(false);
  // 5812bw: the page the Menschen gear opened; it stands only while the
  // settings were entered directly — from the list a row opens its own.
  const [menschenGearPage, setMenschenGearPage] = useState<MenschenSettingsPage | null>(null);
  // 7048: the open page of Einstellungen › Alltag, and the one to open again after leaving over it.
  const [alltagPage, setAlltagPage] = useState<AlltagSettingsPage | null>(null);
  const [alltagStart, setAlltagStart] = useState<AlltagSettingsPage | null>(null);
  const [reopenedCount, setReopenedCount] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const { t } = useTranslation();

  // Deep-Link aus einer Benachrichtigung (Test-Benachrichtigung → hierher
  // zurück). Einmal je `nonce` ausführen und sofort abmelden, sonst spränge ein
  // erneutes Rendern immer wieder ins selbe Untermenü.
  const consumedDeepLinkRef = useRef<number | null>(null);
  useEffect(() => {
    if (!notificationDeepLink) return;
    if (consumedDeepLinkRef.current === notificationDeepLink.nonce) return;
    consumedDeepLinkRef.current = notificationDeepLink.nonce;
    // 1772: Die Sicherungs-Seite liegt eine Ebene tiefer, in der Wolke-Einstellung.
    if (notificationDeepLink.submenu === "cloud-backup") {
      setActiveSubmenu("module");
      setModuleSubmenuId("cloud");
      setCloudInitialView({ view: "cloud-scope", nonce: notificationDeepLink.nonce });
    } else if (notificationDeepLink.submenu === "cloud") {
      // 4937l: Speicher and Übertragen live in Einstellungen › Wolke now.
      setActiveSubmenu("module");
      setModuleSubmenuId("cloud");
      setCloudInitialView({ view: "main", nonce: notificationDeepLink.nonce });
    } else if (notificationDeepLink.submenu === "kreis-keep") {
      setActiveSubmenu("module");
      setModuleSubmenuId("kreis");
      setKreisInitial({ section: "keep", nonce: notificationDeepLink.nonce });
    } else if (notificationDeepLink.submenu === "menschen") {
      setActiveSubmenu("module");
      setModuleSubmenuId("menschen");
      // 5812bw: the Menschen gear opens its page „Liste" (0.1.61).
      setMenschenGearPage("liste");
    } else if (isGearSubmenu(notificationDeepLink.submenu)) {
      const id = GEAR_MODULE[notificationDeepLink.submenu];
      setActiveSubmenu("module");
      setModuleSubmenuId(id);
    } else if (notificationDeepLink.submenu === "discover-categories") {
      setActiveSubmenu("module");
      setModuleSubmenuId("discover");
      setDiscoverInitial({ section: "categories", nonce: notificationDeepLink.nonce });
    } else {
      setActiveSubmenu(notificationDeepLink.submenu);
      setModuleSubmenuId(null);
    }
    setEnteredDirect(true);
    onNotificationDeepLinkConsumed?.();
  }, [notificationDeepLink, onNotificationDeepLinkConsumed]);

  // 6050s: back onto Settings — the page that was open when it was left opens
  // again (Vision 1B.2A.3V.4A: one step back), with its own back kept. A name
  // this build does not know (an older stored trail) leaves the list standing.
  const consumedReopenRef = useRef<number | null>(null);
  useEffect(() => {
    if (!reopenPage || consumedReopenRef.current === reopenPage.nonce) return;
    consumedReopenRef.current = reopenPage.nonce;
    onReopenPageConsumed?.();
    if (!PAGE_SUBMENUS.includes(reopenPage.submenu)) return;
    if (reopenPage.submenu === "module") {
      if (!reopenPage.moduleId || !MODULE_IDS.includes(reopenPage.moduleId)) return;
      setModuleSubmenuId(reopenPage.moduleId as ModuleSettingsId);
      setAlltagStart(reopenPage.page === "past" ? "past" : null);
      setReopenedCount((n) => n + 1);
    } else {
      setModuleSubmenuId(null);
    }
    setActiveSubmenu(reopenPage.submenu as SettingsSubmenu);
    setEnteredDirect(reopenPage.direct);
  }, [reopenPage, onReopenPageConsumed]);
  // 6050s: tell App which page is open, so leaving Settings notes it on the trail.
  useEffect(() => {
    onOpenPageChange?.(activeSubmenu === "main" ? null : { submenu: activeSubmenu, moduleId: moduleSubmenuId, direct: enteredDirect, ...(moduleSubmenuId === "calendar" && alltagPage ? { page: alltagPage } : {}) });
  }, [activeSubmenu, moduleSubmenuId, enteredDirect, alltagPage, onOpenPageChange]);

  const goMain = () => { setAlltagStart(null); setActiveSubmenu("main"); setModuleSubmenuId(null); setCloudInitialView(null); setKreisInitial(null); setDiscoverInitial(null); setEnteredDirect(false); };

  const openModuleSettings = (id: ModuleSettingsId) => { setModuleSubmenuId(id); setActiveSubmenu("module"); setEnteredDirect(false); };
  /** A page opened from the list: its back returns to the list. */
  const openSubmenu = (submenu: "app" | "appearance" | "notifications" | "fsk" | "security" | "rescue") => { setActiveSubmenu(submenu); setModuleSubmenuId(null); setEnteredDirect(false); };

  // 2941ah: Katalog-Regel 1 gilt auch hier — die Einstellungs-Zeile eines
  // Moduls über der Stufe steht gar nicht da (heute trifft das „Entdecken",
  // 18), auch nicht in der Suche, und eine offene Modul-Seite schließt sich,
  // wenn die Stufe wegfällt. Das Merkmal ist das der Kachel, dieselbe Quelle wie
  // die Startseite. Der Zähler ist der Draht für `FSK_UPDATED_EVENT`.
  const [, setFskTick] = useState(0);
  useEffect(() => {
    const apply = () => setFskTick((n) => n + 1);
    window.addEventListener(FSK_UPDATED_EVENT, apply);
    window.addEventListener("storage", apply);
    return () => {
      window.removeEventListener(FSK_UPDATED_EVENT, apply);
      window.removeEventListener("storage", apply);
    };
  }, []);
  const MODULE_TILE: Record<ModuleSettingsId, string> = {
    menschen: "tile:menschen",
    calendar: "tile:calendar",
    kreis: "tile:kreis",
    spaces: "tile:community",
    world: "tile:world",
    discover: "tile:discover",
    money: "tile:money",
    cloud: "tile:cloud",
    cooking: "tile:cooking",
  };
  // 3375cj: the Apple app has no Geld (it is the donation, App Review 3.1.1).
  const moduleAllowed = (id: ModuleSettingsId) => hasFskFor(MODULE_TILE[id]) && !(id === "money" && isAppleApp());

  // Sub-Tabs koennen die Settings-Suche oeffnen — sie navigieren zurueck zum
  // Hauptmenue und aktivieren dort den Suche-Toggle.
  const openSearchFromSub = () => { goMain(); setSearchOpen(true); };

  // Einfache Substring-Suche durch die Top-Level-Sektionen des Hauptmenues.
  // Ueber Group-Header und Buttons wird beim Render mit `rowVisible`/`groupVisible`
  // gefiltert (siehe unten).
  const q = searchOpen ? searchQuery.trim().toLowerCase() : "";
  // 2947b: „Entdecken" has no entry at all below its age level — not even here
  // (moduleAllowed("discover") above, the same tile mark).
  const rowVisible = (label: string) => !q || label.toLowerCase().includes(q);
  const groupVisible = (labels: string[]) => !q || labels.some(l => l.toLowerCase().includes(q));
  const moduleRows: Array<[ModuleSettingsId, string]> = [
    ["menschen", t('dashboard.menschen')], ["calendar", t('dashboard.calendar')], ["cooking", t('dashboard.cooking')], ["kreis", t('dashboard.kreis')], ["spaces", t('dashboard.spacesLabel')],
    ["world", t('dashboard.world')], ["discover", t('dashboard.discover')], ["money", t('dashboard.pay')], ["cloud", t('dashboard.cloud')],
  ];


  // ── Extracted tab components ──
  // Sub-Tabs tragen alle denselben AppHeader (1309). „Suche" in einem Sub-Tab
  // navigiert via `openSearchFromSub` zurueck zum Hauptmenue und aktiviert dort
  // die Suche — der Index lebt nur am Top-Level. „Mein Konto → Einstellungen"
  // im Avatar-Dropdown landet ueber `goMain` wieder im Hauptmenue.
  const subHeaderProps = {
    onOpenProfile,
    onOpenQRCode,
    onOpenSettings: goMain,
    onOpenHelp,
    onOpenSearch: openSearchFromSub,
  };
  // 4873 (0.1.120): level 2 of the column frame — the opened settings page.
  // On a wide window it stands beside the list; on the phone it replaces it.
  // 6050g: the one back of every page (see `enteredDirect`).
  const pageBack = enteredDirect ? onBack : goMain;
  let page: ReactNode = null;
  if (activeSubmenu === "app") page = <AppSettingsTab onBack={pageBack} {...subHeaderProps} />;
  else if (activeSubmenu === "appearance") page = <AppearanceTab onBack={pageBack} {...subHeaderProps} />;
  else if (activeSubmenu === "notifications") page = <NotificationsTab onBack={pageBack} t={t} {...subHeaderProps} />;
  else if (activeSubmenu === "security") page = <SecuritySettingsTab onBack={pageBack} t={t} {...subHeaderProps} />;
  else if (activeSubmenu === "rescue") page = <AccountRescueTab onBack={pageBack} t={t} {...subHeaderProps} />;
  else if (activeSubmenu === "fsk") page = <FskTab onBack={pageBack} t={t} {...subHeaderProps} />;
  const moduleOpen = activeSubmenu === "module" && moduleSubmenuId !== null && moduleAllowed(moduleSubmenuId);
  if (moduleOpen && moduleSubmenuId === "menschen") page = <MenschenSettingsTab page={enteredDirect ? menschenGearPage : null} onBack={pageBack} t={t} onScanQRCode={onScanQRCode} onContactAdded={onContactAdded} {...subHeaderProps} />;
  else if (moduleOpen && moduleSubmenuId === "calendar") page = <CalendarSettingsTab key={reopenedCount} startPage={alltagStart} onListPageChange={setAlltagPage} onOpenPast={onOpenPast} onBack={pageBack} {...subHeaderProps} />;
  else if (moduleOpen && moduleSubmenuId === "cooking") page = <CookingSettingsTab onBack={pageBack} {...subHeaderProps} />;
  else if (moduleOpen && moduleSubmenuId === "kreis") page = <KreisSettingsTab key={kreisInitial?.nonce ?? "kreis"} initialSection={kreisInitial?.section} onBack={pageBack} {...subHeaderProps} />;
  else if (moduleOpen && moduleSubmenuId === "cloud") page = <CloudSettingsTab key={cloudInitialView?.nonce ?? "cloud"} initialView={cloudInitialView?.view} onBack={pageBack} {...subHeaderProps} />;
  else if (moduleOpen && moduleSubmenuId === "spaces") page = <HausSettingsTab onBack={pageBack} {...subHeaderProps} />;
  else if (moduleOpen && moduleSubmenuId === "world") page = <WorldSettingsTab onBack={pageBack} {...subHeaderProps} />;
  else if (moduleOpen && moduleSubmenuId === "discover") page = <DiscoverSettingsTab key={discoverInitial?.nonce ?? "discover"} onBack={pageBack} {...subHeaderProps} />;
  else if (moduleOpen && moduleSubmenuId) page = <ModulePlaceholderTab moduleId={moduleSubmenuId} onBack={pageBack} t={t} {...subHeaderProps} />;

  // The row whose page stands open in the column beside the list (0.1.120).
  const isOpen = (submenu: typeof activeSubmenu, moduleId?: ModuleSettingsId) =>
    page !== null && activeSubmenu === submenu && (moduleId === undefined || moduleSubmenuId === moduleId);
  const SUBMENU_TITLE: Record<Exclude<typeof activeSubmenu, "main" | "module">, string> = {
    app: t('settings.appSettings'),
    appearance: t('settings.appearanceSection'),
    notifications: t('settings.notifications'),
    security: t('settings.securityLockTitle'),
    rescue: t('settings.nestRecoveryTitle'),
    fsk: t('settings.fskSection'),
  };
  const pageTitle = activeSubmenu === "module"
    ? moduleRows.find(([id]) => id === moduleSubmenuId)?.[1] ?? t('settings.title')
    : activeSubmenu === "main" ? t('settings.title') : SUBMENU_TITLE[activeSubmenu];

  // ── Main Settings Menu ──
  const list = (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.title')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={goMain}
        onOpenHelp={onOpenHelp}
        actions={[
          {
            id: 'search',
            label: t('settings.searchToggle'),
            icon: Search,
            active: searchOpen,
            onClick: () => setSearchOpen(prev => {
              const next = !prev;
              if (!next) setSearchQuery("");
              return next;
            }),
          },
        ]}
      />

      {searchOpen && (
        <div className={`${SCREEN_EDGE} py-2 bg-background border-b border-line`}>
          {/* Lupe und Leeren-Kreuz bringt die Such-Form des Bausteins selbst mit
              (0.1.37) — samt Fokus-Rueckgabe ins Feld nach dem Leeren. */}
          <div className="max-w-lg mx-auto">
            <TextField
              form="search"
              value={searchQuery}
              onChange={setSearchQuery}
              ariaLabel={t('settings.searchPlaceholder')}
              placeholder={t('settings.searchPlaceholder')}
              size="sm"
              autoFocus
            />
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          {/* Aktive Sperren (1176/1208) sind ins Menschen-Drei-Punkte-Menü
              gewandert (ActiveBlocksSheet in MenschenScreen.tsx). */}

          {/* Gruppe 1: Konto */}
          {groupVisible([t('settings.fskSection'), t('settings.profilesTitle'), t('settings.devicesEntry'), t('settings.securityLockTitle'), t('settings.nestRecoveryTitle')]) && (
          <div>
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{t('settings.groupAccount')}</h3>
            <SettingsCard padding="none">
              {rowVisible(t('settings.fskSection')) && (
                <ListRow
                  onClick={() => openSubmenu("fsk")}
                  current={isOpen("fsk")}
                  /* 1714hl: EINE feste Farbe. Hier wechselte das Symbol seine
                      Farbe mit `loadFsk()?.verified` — gruen (money) wenn eine
                      Stufe steht, amber (community) wenn nicht. Das ist dieselbe
                      Aussage „verifiziert / nicht verifiziert" wie das Wort auf der
                      Karte dahinter, nur in Farbe statt in Schrift; wer nur den
                      Text aendert, laesst sie stehen. Und es war die einzige Zeile
                      der Liste, die das tat — Profile, Geraete und Sicherheit
                      tragen je EINE feste Farbe. Eine Modul-Farbe kennzeichnet ein
                      Modul, keinen Zustand (Befund des Designers, 1714hl).

                      Die Bedingung ist der Ausschluss, nicht die Wahl: nicht Gruen
                      und nicht Amber, denn das sind die zwei Urteile, die diese
                      Zeile gerade abgelegt hat — und Amber gehoert daneben schon
                      der Sicherheits-Zeile, zwei gleich aussehende Schild-Symbole
                      untereinander waeren ihr eigener Fehler. Welche der uebrigen
                      es wird, ist frei: die Liste vergibt ihre Farben ohnehin
                      mehrfach, „noch unbenutzt" ist dort kein Massstab. */
                  icon={<div className={`${moduleColor('discover').bgSoft} p-2 rounded-lg ${moduleColor('discover').text}`}><Shield size={20} aria-hidden="true" /></div>}
                  label={t('settings.fskSection')}
                  /* 1714gz: Hier stand „Nicht verifiziert" in Warnfarbe. Beides
                      war falsch. Eine ABSICHTLICH gewaehlte 0 ist von „nie
                      gewaehlt" nicht zu unterscheiden — `applySelfChosenFsk(0)`
                      liefert `verified: false, method: null`, genau wie ein
                      frisches Konto (gemessen vom Pruefer, 1714ee: Wahl „Ab 0"
                      ergibt `{"level":0,"verified":false}`). Eine legitime Wahl
                      rot als Mangel zu kennzeichnen ist derselbe Fehler wie das
                      Wort „verifiziert" auf der Karte dahinter: die App behauptet
                      etwas ueber den Menschen, das sie nicht weiss.

                      Ohne `<span>` erbt die Zeile den ruhigen Ton von ListRow
                      (`text-xs text-fg-muted`) — kein neuer Farbwert. */
                  sublabel={!loadFsk()?.verified
                    // Same display rule as the FSK page (2958ep): a supervised
                    // child's level without a written origin is its guardians'.
                    ? (!loadFsk()?.method && getVerwalter().length > 0 && !isGuardianFskLocked(loadFsk())
                      ? t('settings.fskMethodParent')
                      : t('settings.fskMethodNone'))
                    : null}
                />
              )}

              {rowVisible(t('settings.profilesTitle')) && (
                // 3301 (U1): the profiles stand on Mein Profil („Deine Profile").
                <ListRow
                  onClick={onOpenProfile}
                  icon={<div className={`${moduleColor('calendar').bgSoft} p-2 rounded-lg ${moduleColor('calendar').text}`}><Users size={20} aria-hidden="true" /></div>}
                  label={t('settings.profilesTitle')}
                />
              )}

              {/* 607d: Wieder-Einstieg in die Geräteverwaltung. Führt in die
                  Wolke → „Geräte & Sicherung" (CloudDeviceBackupTab) — derselbe
                  eine Screen, keine zweite Liste. In 505a war der Direkt-Eintrag
                  gelöscht worden. Nur rendern, wenn der Deep-Link verdrahtet ist.
                  607n: kein Untertitel — Struktur A nutzt das ListRow-sublabel nur
                  für Warn-/Status-Hinweise (wie FSK „nicht verifiziert"), nicht für
                  statische Beschreibungen; Schwester-Zeilen (Profile, Sicherheit)
                  tragen ebenfalls keinen. */}
              {onOpenDevices && rowVisible(t('settings.devicesEntry')) && (
                <ListRow
                  onClick={onOpenDevices}
                  icon={<div className={`${moduleColor('cloud').bgSoft} p-2 rounded-lg ${moduleColor('cloud').text}`}><MonitorSmartphone size={20} aria-hidden="true" /></div>}
                  label={t('settings.devicesEntry')}
                />
              )}

              {/* Sicherheit (574e): der EINE Ort für alle Schlösser — PIN,
                  Biometrie, Sperre bei Untätigkeit (1011b von den App-
                  Einstellungen hierher), die beiden Verbindungs-Sperren und die
                  Selbst-Sperre. 608e: aus der aufgelösten Gruppe „Privatsphäre &
                  Sicherheit" nach „Konto" gewandert — schützt das Gerät/Konto,
                  und die Geräte sitzen schon hier. */}
              {rowVisible(t('settings.securityLockTitle')) && (
                <ListRow
                  onClick={() => openSubmenu("security")}
                  current={isOpen("security")}
                  ariaLabel={t('settings.securityLockTitle')}
                  icon={<div className="bg-icon-amber-soft p-2 rounded-lg text-icon-amber"><ShieldAlert size={20} aria-hidden="true" /></div>}
                  label={t('settings.securityLockTitle')}
                />
              )}

              {/* 5895 (Aras Q1375/Q1381): Konto-Rettung for every account, with
                  or without a Nest — the same page as from the Nest page. */}
              {rowVisible(t('settings.nestRecoveryTitle')) && (
                <ListRow
                  onClick={() => openSubmenu("rescue")}
                  current={isOpen("rescue")}
                  ariaLabel={t('settings.nestRecoveryTitle')}
                  icon={<div className="bg-icon-amber-soft p-2 rounded-lg text-icon-amber"><LifeBuoy size={20} aria-hidden="true" /></div>}
                  label={t('settings.nestRecoveryTitle')}
                />
              )}
            </SettingsCard>
          </div>
          )}

          {/* Gruppe 2: App
              608e: Die Modul-Kacheln sind raus in die eigene Gruppe „Module"
              gewandert (Aras' Anliegen) — „App" trägt nur noch die App-weiten
              Einstellungen + Benachrichtigungen. Die frühere Gruppe „Privatsphäre
              & Sicherheit" ist aufgelöst: ihr einziger Eintrag „Sicherheit" sitzt
              jetzt unter „Konto".
              App-Sperre (514a) lebt seit 1011b als Kartengruppe im Sicherheits-
              Bereich (Gruppe „Konto"), nicht mehr in „App-Einstellungen";
              Datenschutz-Sachen (Daten löschen, DSGVO-Export) liegen in der
              Wolke, Profil-Sichtbarkeit in Menschen. */}
          {groupVisible([t('settings.appSettings'), t('settings.appearanceSection'), t('settings.notifications')]) && (
          <div>
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{t('settings.groupApp')}</h3>
            <SettingsCard padding="none">
              {rowVisible(t('settings.appSettings')) && (
                <ListRow
                  onClick={() => openSubmenu("app")}
                  current={isOpen("app")}
                  icon={<div className="bg-icon-blue-soft p-2 rounded-lg text-icon-blue"><Smartphone size={20} aria-hidden="true" /></div>}
                  label={t('settings.appSettings')}
                />
              )}

              {/* Erscheinungsbild (643a) — eigener Eintrag unter „App", NICHT mehr
                  eine Unter-Seite von „App-Einstellungen" (Aras, Ticket #33). Kein
                  Untertitel (Struktur A: sublabel nur für Warn-/Status-Hinweise). */}
              {rowVisible(t('settings.appearanceSection')) && (
                <ListRow
                  onClick={() => openSubmenu("appearance")}
                  current={isOpen("appearance")}
                  icon={<div className="bg-icon-violet-soft p-2 rounded-lg text-icon-violet"><Palette size={20} aria-hidden="true" /></div>}
                  label={t('settings.appearanceSection')}
                />
              )}

              {rowVisible(t('settings.notifications')) && (
                <ListRow
                  onClick={() => openSubmenu("notifications")}
                  current={isOpen("notifications")}
                  icon={<div className={`${moduleColor('calendar').bgSoft} p-2 rounded-lg ${moduleColor('calendar').text}`}><Bell size={20} aria-hidden="true" /></div>}
                  label={t('settings.notifications')}
                />
              )}

              {/* Startseite (516c): keine eigene Top-Level-Zeile mehr — die
                  Startseiten-Konfiguration (inkl. Dashboard-Kachel-Auswahl) lebt
                  als Kartenliste in „App-Einstellungen" (AppSettingsTab). Sie ist
                  App-weit, NICHT modul-spezifisch — bleibt darum unter „App". */}
            </SettingsCard>
          </div>
          )}

          {/* Gruppe 3: Module
              608e: Pro Modul seine Einstellungen, raus aus „App". Reihenfolge wie
              Dashboard. */}
          {groupVisible(moduleRows.filter(([id]) => moduleAllowed(id)).map(([, label]) => label)) && (
          <div>
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{t('settings.groupModules')}</h3>
            <SettingsCard padding="none">
              {/* Modul-Platzhalter: pro Kachel ein Eintrag, Reihenfolge wie Dashboard. */}
              {moduleAllowed("menschen") && rowVisible(t('dashboard.menschen')) && (
                <ListRow
                  onClick={() => openModuleSettings("menschen")}
                  current={isOpen("module", "menschen")}
                  icon={<div className={`${moduleColor('menschen').bgSoft} p-2 rounded-lg ${moduleColor('menschen').text}`}><Users size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.menschen')}
                />
              )}

              {moduleAllowed("calendar") && rowVisible(t('dashboard.calendar')) && (
                <ListRow
                  onClick={() => openModuleSettings("calendar")}
                  current={isOpen("module", "calendar")}
                  icon={<div className={`${moduleColor('calendar').bgSoft} p-2 rounded-lg ${moduleColor('calendar').text}`}><Calendar size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.calendar')}
                />
              )}

              {moduleAllowed("cooking") && rowVisible(t('dashboard.cooking')) && (
                <ListRow
                  onClick={() => openModuleSettings("cooking")}
                  current={isOpen("module", "cooking")}
                  icon={<div className={`${moduleColor('cooking').bgSoft} p-2 rounded-lg ${moduleColor('cooking').text}`}><CookingPot size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.cooking')}
                />
              )}

              {/* 1490bf: Kreis — die Momente dieses Geräts (Originale, Teilen). */}
              {moduleAllowed("kreis") && rowVisible(t('dashboard.kreis')) && (
                <ListRow
                  onClick={() => openModuleSettings("kreis")}
                  current={isOpen("module", "kreis")}
                  icon={<div className={`${moduleColor('kreis').bgSoft} p-2 rounded-lg ${moduleColor('kreis').text}`}><CircleOfPeople size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.kreis')}
                />
              )}

              {moduleAllowed("spaces") && rowVisible(t('dashboard.spacesLabel')) && (
                <ListRow
                  onClick={() => openModuleSettings("spaces")}
                  current={isOpen("module", "spaces")}
                  icon={<div className={`${moduleColor('community').bgSoft} p-2 rounded-lg ${moduleColor('community').text}`}><LayoutGrid size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.spacesLabel')}
                />
              )}

              {moduleAllowed("world") && rowVisible(t('dashboard.world')) && (
                <ListRow
                  onClick={() => openModuleSettings("world")}
                  current={isOpen("module", "world")}
                  icon={<div className={`${moduleColor('world').bgSoft} p-2 rounded-lg ${moduleColor('world').text}`}><Globe size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.world')}
                />
              )}

              {moduleAllowed("discover") && rowVisible(t('dashboard.discover')) && (
                <ListRow
                  onClick={() => openModuleSettings("discover")}
                  current={isOpen("module", "discover")}
                  icon={<div className={`${moduleColor('discover').bgSoft} p-2 rounded-lg ${moduleColor('discover').text}`}><HeartHandshake size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.discover')}
                />
              )}

              {moduleAllowed("money") && rowVisible(t('dashboard.pay')) && (
                <ListRow
                  onClick={() => openModuleSettings("money")}
                  current={isOpen("module", "money")}
                  icon={<div className={`${moduleColor('money').bgSoft} p-2 rounded-lg ${moduleColor('money').text}`}><Euro size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.pay')}
                />
              )}

              {moduleAllowed("cloud") && rowVisible(t('dashboard.cloud')) && (
                <ListRow
                  onClick={() => openModuleSettings("cloud")}
                  current={isOpen("module", "cloud")}
                  icon={<div className={`${moduleColor('cloud').bgSoft} p-2 rounded-lg ${moduleColor('cloud').text}`}><FileText size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.cloud')}
                />
              )}
            </SettingsCard>
          </div>
          )}


          {/* Gefahrenzone ist nach „Datenschutz & Sicherheit" gewandert (1352). */}

          {!q && (
          <p className="text-center text-xs text-fg-muted mt-4">Version: {__GIT_HASH__} — {__BUILD_DATE__}</p>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <ColumnFrame
      module="settings"
      levels={[
        { id: "list", title: t('settings.title'), node: list },
        ...(page ? [{ id: "page", title: pageTitle, node: page }] : []),
      ]}
    />
  );
}
