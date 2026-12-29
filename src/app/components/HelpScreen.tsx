import { lazy, Suspense, useState, useEffect, useMemo, type ReactNode } from "react";
import { useTranslation } from "@/i18n/react";
import { BookOpen, ChevronRight, Lightbulb, Shield, Phone, Activity, FileText, ScrollText, Plus, Scale } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import Button from "./Button";
import FoundFeedback from "./FoundFeedback";
import ListRow from "./ListRow";
import { useReportsPresence } from "@/app/hooks/use-reports-presence";
import SettingsCard from "./SettingsCard";
import StatusDot from "./StatusDot";
import SupportRequestRow from "./SupportRequestRow";
import TextField from "./TextField";
import { newestFirst, useSupportTickets } from "@/app/hooks/use-support-tickets";
import { HELP_TARGET_EVENT, peekHelpTarget, takeHelpTarget, peekHelpSubpage, takeHelpSubpage, type HelpTarget } from "@/app/lib/help-target";
import { SUPPORT_WINDOW_SUBPAGE_EVENT, peekSupportThread, takeSupportThread, unreadSupportCount } from "@/app/lib/support-tickets";
import { checkPublicWishNews, usePublicWishNews } from "@/app/lib/public-wishes";
import { bedienungTreffer, useBedienungBodies, useBedienungIndex } from "@/app/hooks/use-bedienung";

const BedienungTab = lazy(() => import("./BedienungTab"));
const SecurityFaqTab = lazy(() => import("./SecurityFaqTab"));
const EmergencyContactsTab = lazy(() => import("./EmergencyContactsTab"));
const DiagnosticsTab = lazy(() => import("./DiagnosticsTab"));
const SupportNewRequestTab = lazy(() => import("./SupportNewRequestTab"));
const SupportRequestsTab = lazy(() => import("./SupportRequestsTab"));
const SupportThreadTab = lazy(() => import("./SupportThreadTab"));
const PrivacyPolicyTab = lazy(() => import("./PrivacyPolicyTab"));
// 3375bj — „Meine Meldungen": the reports, behind the lock (0.1.104).
const ReportsGate = lazy(() => import("./ReportsGate"));
const SavedReportsTab = lazy(() => import("./SavedReportsTab"));
const TermsOfServiceTab = lazy(() => import("./TermsOfServiceTab"));
// 3640m — the third-party list (card 2.3.11).
const LicencesTab = lazy(() => import("./LicencesTab"));

// 7240 — the wishes for Aregoland (card 2.3.13).
const PublicWishesTab = lazy(() => import("./PublicWishesTab"));

type HelpSubmenu =
  | "main" | "newRequest" | "requests" | "thread" | "usage" | "securityFaq" | "emergency" | "diagnostics" | "privacy" | "terms" | "licences"
  | "moreGate" | "moreRequests" | "wishes";

/** How many chapter hits the search card on the menu shows (design 3295, variant C). */
const MENU_HITS = 3;
/** How many requests the menu lists before „Alle Anliegen (n)". */
const MENU_REQUESTS = 2;

interface HelpScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
}

export default function HelpScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings }: HelpScreenProps) {
  // 0 App Module.md 0.1.34: Der Hilfe-Verweis auf einer Seite merkt sein Ziel und
  // wechselt dann hierher. Wir holen es beim Aufbau ab — das Ereignis unten
  // käme zu früh, denn beim Antippen gibt es diese Seite noch gar nicht.
  const [helpTarget, setHelpTarget] = useState<HelpTarget | null>(() => peekHelpTarget());
  // 2941i: Notfall-Tab und Support-Fenster kommen auf demselben Weg — ein
  // gemerktes Ziel, das beim Aufbau gelesen wird (help-target.ts).
  // 3295m: „support" opens the request a new answer belongs to, or the list.
  const [thread, setThread] = useState<{ ticket: string; from: HelpSubmenu; justSent?: boolean } | null>(() => {
    const ticket = peekHelpSubpage() === "support" ? peekSupportThread() : null;
    return ticket ? { ticket, from: "main" } : null;
  });
  const [active, setActive] = useState<HelpSubmenu>(() => {
    const sub = peekHelpSubpage();
    if (sub === "support") return peekSupportThread() ? "thread" : "requests";
    return sub ?? (helpTarget ? "usage" : "main");
  });
  // 6050p: Hilfe was entered straight onto a page (a page's help link, the
  // emergency alert, a support answer's toast) — the menu was never shown.
  // That page's back then leaves Hilfe to the screen before — one step
  // (Vision 1B.2A.3V.4A) — instead of showing the menu. Once the menu has
  // been shown, back goes to it as before.
  const [enteredDirect, setEnteredDirect] = useState(() => active !== "main");
  useEffect(() => { if (active === "main") setEnteredDirect(false); }, [active]);
  const { t } = useTranslation();

  // Die oben nur gelesenen Ziele jetzt abräumen — sie sind übernommen.
  useEffect(() => {
    takeHelpTarget();
    takeHelpSubpage();
    takeSupportThread();
  }, []);

  // Sub f (1070): Deep-Link-Event vom Intrusion-Alert öffnet direkt Notfall-Anlaufstellen
  useEffect(() => {
    const handler = () => {
      takeHelpSubpage();
      setActive("emergency");
    };
    window.addEventListener("aregoland-open-emergency", handler);
    return () => window.removeEventListener("aregoland-open-emergency", handler);
  }, []);

  // Sub f 1137f: Deep-Link-Event vom "Mehr Infos"-Link in der Gefahrenzone öffnet
  // direkt die Bedienungs-Liste; BedienungTab konsumiert den Dateinamen separat.
  // Greift nur, wenn diese Seite schon offen ist — sonst trägt das gemerkte Ziel
  // (oben). Das gemerkte Ziel wird hier mit abgeräumt, damit es nicht liegen
  // bleibt und beim nächsten Öffnen der Hilfe erneut losspringt.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<HelpTarget>).detail;
      takeHelpTarget();
      if (detail?.file) setHelpTarget(detail);
      setActive("usage");
    };
    window.addEventListener(HELP_TARGET_EVENT, handler as EventListener);
    return () => window.removeEventListener(HELP_TARGET_EVENT, handler as EventListener);
  }, []);

  // 2729x: the toast of a new support answer leads here — since 3295m into the
  // request it answers, or the list when several came.
  useEffect(() => {
    const handler = () => {
      // 3400: „Uns antworten" — a new request with the statement already in it.
      const sub = takeHelpSubpage();
      if (sub === "newRequest") {
        openNewRequest("main");
        return;
      }
      if (sub === "wishes") {
        setActive("wishes");
        return;
      }
      const ticket = takeSupportThread();
      if (ticket) {
        setThread({ ticket, from: "main" });
        setActive("thread");
      } else {
        setActive("requests");
      }
    };
    window.addEventListener(SUPPORT_WINDOW_SUBPAGE_EVENT, handler);
    return () => window.removeEventListener(SUPPORT_WINDOW_SUBPAGE_EVENT, handler);
  }, []);

  const goMain = () => setActive("main");
  /** 6050p: the one back of every Hilfe page (see `enteredDirect`). */
  const pageBack = () => { if (enteredDirect) onBack(); else goMain(); };

  const accountSlots = {
    onOpenProfile,
    onOpenQRCode,
    onOpenSettings,
    onOpenHelp: goMain,
  };

  // 6050p: the page „Neue Anfrage" was opened from — back returns there.
  const [requestFrom, setRequestFrom] = useState<HelpSubmenu>("main");
  const openNewRequest = (from: HelpSubmenu) => { setRequestFrom(from); setActive("newRequest"); };
  const openThread = (ticket: string, from: HelpSubmenu, justSent = false) => {
    setThread({ ticket, from, justSent });
    setActive("thread");
  };
  // 3295o — the search word a chapter was reached from goes with its „Hast du gefunden".
  const [chapterQuery, setChapterQuery] = useState<string | null>(null);
  const openChapter = (file: string, query: string | null = null) => {
    setHelpTarget({ file });
    setChapterQuery(query);
    setActive("usage");
  };

  if (active === "newRequest") {
    return (
      <Suspense fallback={<TabLoading />}>
        <SupportNewRequestTab
          onBack={() => { if (requestFrom === "main") pageBack(); else setActive(requestFrom); }}
          onSent={(ticket) => openThread(ticket, "main", true)}
          onOpenChapter={openChapter}
          {...accountSlots}
        />
      </Suspense>
    );
  }
  if (active === "moreGate") {
    return (
      <Suspense fallback={<TabLoading />}>
        <ReportsGate onOpen={() => setActive("moreRequests")} onCancel={pageBack} />
      </Suspense>
    );
  }
  if (active === "moreRequests") {
    return (
      <Suspense fallback={<TabLoading />}>
        <SavedReportsTab onBack={pageBack} {...accountSlots} />
      </Suspense>
    );
  }
  if (active === "wishes") {
    return (
      <Suspense fallback={<TabLoading />}>
        <PublicWishesTab onBack={pageBack} {...accountSlots} />
      </Suspense>
    );
  }
  if (active === "requests") {
    return (
      <Suspense fallback={<TabLoading />}>
        <SupportRequestsTab onBack={pageBack} onOpenRequest={(ticket) => openThread(ticket, "requests")} {...accountSlots} />
      </Suspense>
    );
  }
  if (active === "thread" && thread) {
    return (
      <Suspense fallback={<TabLoading />}>
        <SupportThreadTab
          key={thread.ticket}
          ticket={thread.ticket}
          justSent={thread.justSent}
          onBack={() => { if (thread.from === "main") pageBack(); else setActive(thread.from); }}
          onNewRequest={() => openNewRequest("thread")}
          {...accountSlots}
        />
      </Suspense>
    );
  }
  if (active === "usage") {
    return (
      <Suspense fallback={<TabLoading />}>
        <BedienungTab
          onBack={pageBack}
          initialFile={helpTarget?.file}
          initialSection={helpTarget?.section}
          initialQuery={chapterQuery}
          onInitialFileConsumed={() => setHelpTarget(null)}
          onNewRequest={() => openNewRequest("usage")}
          {...accountSlots}
        />
      </Suspense>
    );
  }
  if (active === "securityFaq") {
    return (
      <Suspense fallback={<TabLoading />}>
        <SecurityFaqTab onBack={pageBack} {...accountSlots} />
      </Suspense>
    );
  }
  if (active === "emergency") {
    return (
      <Suspense fallback={<TabLoading />}>
        <EmergencyContactsTab onBack={pageBack} {...accountSlots} />
      </Suspense>
    );
  }
  if (active === "diagnostics") {
    return (
      <Suspense fallback={<TabLoading />}>
        <DiagnosticsTab onBack={pageBack} {...accountSlots} />
      </Suspense>
    );
  }
  if (active === "privacy") {
    return (
      <Suspense fallback={<TabLoading />}>
        <PrivacyPolicyTab onBack={pageBack} {...accountSlots} />
      </Suspense>
    );
  }
  if (active === "terms") {
    return (
      <Suspense fallback={<TabLoading />}>
        <TermsOfServiceTab onBack={pageBack} {...accountSlots} />
      </Suspense>
    );
  }
  if (active === "licences") {
    return (
      <Suspense fallback={<TabLoading />}>
        <LicencesTab onBack={pageBack} {...accountSlots} />
      </Suspense>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={goMain}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">
          {/* 3295m — variant C (Aras 3295i): first look in the manual, or write. */}
          <HelpCard onOpenChapter={openChapter} onNewRequest={() => openNewRequest("main")} />

          <MyRequests onOpen={(ticket) => openThread(ticket, "main")} onAll={() => setActive("requests")} onMore={() => setActive("moreGate")} />

          <MenuGroup title={t("help.groupSelf")}>
            <MenuRow icon={<BookOpen size={20} aria-hidden="true" />} tone="bg-accent-soft text-accent" label={t("help.usage")} sub={t("help.usageSub")} onClick={() => setActive("usage")} />
            <MenuRow icon={<Shield size={20} aria-hidden="true" />} tone="bg-warning-soft text-warning" label={t("help.securityFaq")} sub={t("help.securityFaqSub")} onClick={() => setActive("securityFaq")} />
          </MenuGroup>

          <HaveYourSay onOpen={() => setActive("wishes")} />

          {/* 564b: Diagnose — geräte-lokale Sonden; seit 3295 gehen sie auf Wunsch mit einem Anliegen mit. */}
          <MenuGroup title={t("help.groupSupport")}>
            <MenuRow icon={<Activity size={20} aria-hidden="true" />} tone="bg-warning-soft text-warning" label={t("help.diagnostics")} sub={t("help.diagnosticsSub")} onClick={() => setActive("diagnostics")} />
          </MenuGroup>

          {/* 1135/1718: die Rechtstexte stehen zusammen; 3640m: die Lizenzen dazu. */}
          <MenuGroup title={t("help.groupLegal")}>
            <MenuRow icon={<FileText size={20} aria-hidden="true" />} tone="bg-icon-green-soft text-icon-green" label={t("help.privacy")} onClick={() => setActive("privacy")} />
            <MenuRow icon={<ScrollText size={20} aria-hidden="true" />} tone="bg-icon-cyan-soft text-icon-cyan" label={t("help.terms")} onClick={() => setActive("terms")} />
            <MenuRow icon={<Scale size={20} aria-hidden="true" />} tone="bg-icon-indigo-soft text-icon-indigo" label={t("help.licences")} onClick={() => setActive("licences")} />
          </MenuGroup>

          <SettingsCard padding="none">
            <MenuRow icon={<Phone size={20} aria-hidden="true" />} tone="bg-danger-soft text-danger" label={t("help.emergency")} sub={t("help.emergencySub")} onClick={() => setActive("emergency")} />
          </SettingsCard>
        </div>
      </div>
    </div>
  );
}

/** 7240: „Mitreden“ — the wishes for Aregoland, with a dot while something new waits there. Not there until Aras opens them. */
function HaveYourSay({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const { open, unread } = usePublicWishNews();
  useEffect(() => { void checkPublicWishNews(); }, []);
  if (!open) return null;
  return (
    <MenuGroup title={t("help.groupSay")}>
      <ListRow
        onClick={onOpen}
        icon={<div className="bg-accent-soft text-accent p-2 rounded-lg"><Lightbulb size={20} aria-hidden="true" /></div>}
        label={t("publicWishes.title")}
        sublabel={t("publicWishes.rowSub")}
        right={
          <span className="flex items-center gap-3">
            {unread > 0 && <span className="relative block w-3 h-3"><StatusDot size="sm" tone="bg-accent" ariaLabel={t("publicWishes.freshRow")} /></span>}
            <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />
          </span>
        }
      />
    </MenuGroup>
  );
}

function MenuGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{title}</h3>
      <SettingsCard padding="none">{children}</SettingsCard>
    </section>
  );
}

function MenuRow({ icon, tone, label, sub, onClick }: { icon: ReactNode; tone: string; label: string; sub?: string; onClick: () => void }) {
  return <ListRow onClick={onClick} icon={<div className={`${tone} p-2 rounded-lg`}>{icon}</div>} label={label} sublabel={sub} />;
}

/**
 * „Wie können wir helfen?" (3295m): the reader's own search over the manual
 * (use-bedienung.ts) with up to three chapters as links, and „Neues Anliegen".
 * „Nothing found" is said only once every chapter's text could be searched —
 * before that a miss would only mean „not loaded yet".
 */
function HelpCard({ onOpenChapter, onNewRequest }: { onOpenChapter: (file: string, query: string | null) => void; onNewRequest: () => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const index = useBedienungIndex();
  const searching = query.trim().length > 1;
  const wanted = useMemo(() => (searching ? index.map((e) => e.file) : []), [searching, index]);
  const { bodies, failed } = useBedienungBodies(index, wanted);
  const hits = searching ? bedienungTreffer(index, bodies, query, true).slice(0, MENU_HITS) : [];
  const allRead = index.every((e) => e.file in bodies || failed[e.file]);

  return (
    <SettingsCard>
      <h2 className="text-base font-semibold">{t("help.helpCardTitle")}</h2>
      <p className="mt-1 mb-3 text-sm text-fg-muted">{t("help.helpCardLine")}</p>
      <TextField
        form="search"
        value={query}
        onChange={setQuery}
        ariaLabel={t("help.bedienung.searchPlaceholder")}
        placeholder={t("help.bedienung.searchPlaceholder")}
      />
      {searching && hits.length > 0 && (
        <ul className="mt-2">
          {hits.map((e) => (
            <li key={e.file}>
              <button
                type="button"
                onClick={() => onOpenChapter(e.file, query.trim())}
                className="w-full flex items-center gap-2 min-h-[44px] text-start text-accent hover:underline"
              >
                <BookOpen size={16} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{e.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* 3295o — did the hits help? Asked anew for every search word. */}
      {searching && hits.length > 0 && (
        <div className="mt-2">
          <FoundFeedback key={query.trim().toLowerCase()} chapter={null} query={query.trim()} onNewRequest={onNewRequest} />
        </div>
      )}
      {searching && hits.length === 0 && allRead && (
        <p className="mt-2 text-sm text-fg-muted">{t("help.helpCardNothing")}</p>
      )}
      <Button variant="primary" block className="mt-3" onClick={onNewRequest}>
        <Plus size={18} aria-hidden="true" />
        {t("help.newRequest")}
      </Button>
    </SettingsCard>
  );
}

/** „Meine Anliegen" on the menu — only when this device holds a request. */
function MyRequests({ onOpen, onAll, onMore }: { onOpen: (ticket: string) => void; onAll: () => void; onMore: () => void }) {
  const { t } = useTranslation();
  const tickets = newestFirst(useSupportTickets());
  // 3375bj — the reports live behind one plain row at the end of this card:
  // no count, no name; absent with no report; the dot for an unread answer.
  const reports = useReportsPresence();
  if (tickets.length === 0 && !reports.any) return null;
  const shown = tickets.slice(0, MENU_REQUESTS);
  const restUnread = unreadSupportCount(tickets.slice(MENU_REQUESTS)) > 0;
  return (
    <section>
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{t("help.myRequests")}</h3>
      <SettingsCard padding="none">
        {shown.map((x) => <SupportRequestRow key={x.ticket} ticket={x} onOpen={() => onOpen(x.ticket)} />)}
        {tickets.length > MENU_REQUESTS && (
          <ListRow
            onClick={onAll}
            label={<span className="text-accent">{t("help.allRequests", { count: tickets.length })}</span>}
            right={
              <span className="flex items-center gap-3">
                {restUnread && (
                  <span className="relative block w-3 h-3">
                    <StatusDot size="sm" tone="bg-accent" ariaLabel={t("help.requestUnread")} />
                  </span>
                )}
                <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />
              </span>
            }
          />
        )}
        {reports.any && (
          <ListRow
            onClick={onMore}
            label={<span className="font-normal text-fg-muted">{t("help.moreRequests")}</span>}
            right={
              <span className="flex items-center gap-3">
                {reports.unread && (
                  <span className="relative block w-3 h-3">
                    <StatusDot size="sm" tone="bg-accent" ariaLabel={t("help.requestUnread")} />
                  </span>
                )}
                <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />
              </span>
            }
          />
        )}
      </SettingsCard>
    </section>
  );
}

// While a sub page's chunk loads: says so to the screen reader (R5) and marks
// itself busy — the UI-standard audit waits for `aria-busy` to clear instead of
// measuring the spinner as an empty page (2729q).
function TabLoading() {
  const { t } = useTranslation();
  return (
    <div
      className="flex flex-col h-full w-full bg-background text-fg items-center justify-center"
      role="status"
      aria-busy="true"
      aria-label={t("common.loading")}
    >
      <div className="h-6 w-6 rounded-full border-2 border-line border-t-emerald-400 animate-spin" aria-hidden="true" />
    </div>
  );
}

