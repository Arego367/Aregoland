import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ExternalLink, Scale } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import ListRow from "./ListRow";
import LiveRegion from "./LiveRegion";
import SettingsCard from "./SettingsCard";
import TextField from "./TextField";
import {
  SOURCE_BASE,
  licenceOfFile,
  loadLicences,
  othersWithText,
  reflowParagraphs,
  rowMatches,
  type LicenceList,
  type LicenceRow,
} from "@/app/lib/licences";

declare const __BUILD_COMMIT__: string;
declare const __GIT_HASH__: string;

/** The bundle's own short commit („Stand"), never `/version` (0.1.112). */
const getGitHash = (): string => (typeof __GIT_HASH__ === "string" ? __GIT_HASH__ : "");

/**
 * „Lizenzen" (3640m; card 2.3.11, building block 0.1.112 „Applied"; sheet
 * Designer/In-Bau/Lizenzen-3640.html, decided by Aras 3640z): every
 * third-party building block the app carries with its licence, grouped by
 * origin, searchable; a tap opens the entry's own page with its licence texts.
 * The data is the bundle's own `licences.json` (`src/app/lib/licences.ts`).
 */

interface Slots {
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

type Entry = { origin: "own" } | { origin: "core" | "web"; row: LicenceRow };

const buildCommit = (): string => (typeof __BUILD_COMMIT__ === "string" && /^[0-9a-f]{7,40}$/.test(__BUILD_COMMIT__) ? __BUILD_COMMIT__ : "");

function openOutside(url: string) {
  window.open(url, "_blank", "noopener,noreferrer");
}

export default function LicencesTab({ onBack, ...slots }: { onBack: () => void } & Slots) {
  const { t } = useTranslation();
  const [list, setList] = useState<LicenceList | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [entry, setEntry] = useState<Entry | null>(null);

  useEffect(() => {
    let alive = true;
    loadLicences().then((l) => alive && setList(l), () => alive && setFailed(true));
    return () => { alive = false; };
  }, []);

  if (entry && list) return <EntryPage list={list} entry={entry} onBack={() => setEntry(null)} {...slots} />;

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader title={t("help.licences")} onBack={onBack} {...slots} />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-sm text-fg-muted leading-relaxed px-2">{t("help.licencesIntro")}</p>
          <TextField form="search" value={query} onChange={setQuery} ariaLabel={t("help.licencesSearch")} placeholder={t("help.licencesSearch")} />
          {/* The loading line stands from the start; the failure replaces it inside the same region and is announced (0.1.64). */}
          <LiveRegion tone="polite">
            {failed && <p className="text-sm text-fg-muted text-center py-6">{t("help.licencesLoadFailed")}</p>}
            {!failed && !list && <p className="text-sm text-fg-muted text-center py-6">{t("help.licencesLoading")}</p>}
          </LiveRegion>
          {list && <Groups list={list} query={query} onOpen={setEntry} />}
        </div>
      </div>
    </div>
  );
}

function Groups({ list, query, onOpen }: { list: LicenceList; query: string; onOpen: (e: Entry) => void }) {
  const { t } = useTranslation();
  const hash = getGitHash();
  const commit = buildCommit();
  const ownRows = [
    rowMatches(query, list.own.name, list.own.license) && (
      <ListRow key="own" label={list.own.name} sublabel={t("help.licencesOwnSub", { hash })} onClick={() => onOpen({ origin: "own" })} />
    ),
    commit && rowMatches(query, t("help.licencesSource"), "forgejo.aregoland.de") && (
      <ListRow
        key="source"
        label={t("help.licencesSource")}
        sublabel={t("help.licencesSourceSub", { hash })}
        right={<ExternalLink size={18} className="text-fg-muted" aria-hidden="true" />}
        onClick={() => openOutside(SOURCE_BASE + commit)}
      />
    ),
  ].filter(Boolean);
  const core = useMemo(() => list.core.filter((r) => rowMatches(query, r.name, r.license)), [list, query]);
  const web = useMemo(() => list.web.filter((r) => rowMatches(query, r.name, r.license)), [list, query]);

  if (ownRows.length + core.length + web.length === 0) {
    return <p className="text-sm text-fg-muted text-center py-6">{t("help.licencesNoHit", { query: query.trim() })}</p>;
  }
  const rows = (origin: "core" | "web", rs: LicenceRow[]) =>
    rs.map((r) => (
      <ListRow key={`${origin}:${r.name}@${r.version}`} label={r.name} sublabel={`${r.version} · ${r.license}`} onClick={() => onOpen({ origin, row: r })} />
    ));
  return (
    <>
      {ownRows.length > 0 && <Group title={t("help.licencesGroupOwn")}>{ownRows}</Group>}
      {core.length > 0 && <Group title={t("help.licencesGroupCore", { count: core.length })}>{rows("core", core)}</Group>}
      {web.length > 0 && <Group title={t("help.licencesGroupWeb", { count: web.length })}>{rows("web", web)}</Group>}
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{title}</h3>
      <SettingsCard padding="none">{children}</SettingsCard>
    </section>
  );
}

function EntryPage({ list, entry, onBack, ...slots }: { list: LicenceList; entry: Entry; onBack: () => void } & Slots) {
  const { t } = useTranslation();
  const hash = getGitHash();
  const commit = buildCommit();
  const own = entry.origin === "own";
  const name = own ? list.own.name : entry.row.name;
  const expression = own ? list.own.license : entry.row.license;
  const files = own ? [{ file: "LICENSE", text: list.own.text }] : entry.row.files;
  const project = !own && /^https:\/\//.test(entry.row.repository) ? entry.row.repository : "";
  const source = own && commit ? SOURCE_BASE + commit : "";

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader title={name} onBack={onBack} {...slots} />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="space-y-4 max-w-lg mx-auto">
          <div className="bg-surface border border-line rounded-xl p-5">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              {own ? (
                <>
                  <Line label={t("help.licencesLicence")}>{expression}</Line>
                  <Line label={t("help.licencesState")}>{hash}</Line>
                  {source && <Line label={t("help.licencesSourceLabel")}><Link url={source} text="forgejo.aregoland.de" /></Line>}
                </>
              ) : (
                <>
                  <Line label={t("help.licencesVersion")}>{entry.row.version}</Line>
                  <Line label={t("help.licencesLicence")}>{expression}</Line>
                  <Line label={t("help.licencesOrigin")}>{entry.origin === "core" ? t("help.licencesOriginCore") : t("help.licencesOriginWeb")}</Line>
                  {project && <Line label={t("help.licencesProject")}><Link url={project} text={project.replace(/^https:\/\//, "")} /></Line>}
                </>
              )}
            </dl>
          </div>
          {files.map((f) => {
            const text = list.texts[f.text] ?? "";
            const others = othersWithText(list, f.text, own ? "own" : entry.row);
            return (
              <div key={`${f.file}:${f.text}`} className="bg-surface border border-line rounded-xl p-5">
                <h3 className="text-sm font-bold mb-3 flex items-center gap-2 text-fg">
                  <Scale size={14} className="text-accent" aria-hidden="true" />
                  {t("help.licencesTextHead", { id: licenceOfFile(expression, f, text) })}
                </h3>
                <div className="space-y-2">
                  {reflowParagraphs(text).map((p, i) => (
                    <p key={i} className="text-sm text-fg-muted leading-relaxed break-words">{p}</p>
                  ))}
                </div>
                {others > 0 && <p className="text-xs text-fg-muted mt-3">{t("help.licencesSameText", { count: others })}</p>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="text-fg min-w-0 break-words">{children}</dd>
    </>
  );
}

function Link({ url, text }: { url: string; text: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent underline inline-flex items-center gap-1 break-all">
      {text}
      <ExternalLink size={14} className="shrink-0" aria-hidden="true" />
    </a>
  );
}
