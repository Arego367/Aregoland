/**
 * „Inhalt melden" on a house's public page (3400, card 0.1.104 ② and ③). A
 * window of the page (`#melden`), reachable without an account.
 *
 * The page lies on the house's node (3400q). A report goes to whom the person
 * ticks: „Der Gründer von <Haus>" (ticked) — through the node, which seals it
 * to the founder's devices; and/or „Aregoland" (unticked) — to us, for the one
 * thing we can do: raise the age rating. Nothing is required (3375au).
 *
 * „Als Beweis speichern" sends nothing: it opens the report in the app (signed
 * there with the person's AL-ID) or builds a PDF and a ZIP without an account,
 * whose fingerprint alone we stamp with a time.
 *
 * The window speaks the visitor's language (6785, `pageWord`,
 * src/public-page/words.ts). What a report carries keeps its fixed values: the
 * reasons' ids and the fixed German name of a Bereich (`gespeichert`), so the
 * founder and we read the same whatever the visitor speaks. The files of „Als
 * Datei" are the visitor's own: they speak their language (src/report-file).
 */
import { usePageCore } from "@/app/hooks/use-page-core";
import { useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, CheckCircle2, ChevronRight, Download, Lock, Send, Smartphone } from "lucide-react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import ReportCheckRow from "./ReportCheckRow";
import { HouseText, InlineError, NoticeBox, TextField } from "@/public-page/plain";
import { pageLanguage, pageWord, pageWordParts, utcDay, utcTime, type PageWord } from "@/public-page/words";
import {
  PAGE_REPORT_LIMITS, PAGE_REPORT_REASONS, cleanContact, encodeHandover,
  nodeReportBody, pageReportFingerprint, pageReportLines, platformPagePart, verifyNodeProof,
  type PageData, type PageReport, type PageReportReason, type PageReportTarget,
} from "@/app/lib/page-report";
import { buildPdf, handOverFiles } from "@/app/lib/report-pdf";
import { aregolandApiBase, aregolandAppAddress, sendPublicReport, sendReportToNode, stampEvidence } from "@/app/lib/page-report-net";
import { buildZip } from "@/app/lib/report-zip";
import { loadReportFileWords } from "@/report-file/words";

/** The app, where a copy is signed with the person's AL-ID. */

export interface PageReportWindowProps {
  /** The page's answer as it came — with the node's signature. */
  data: PageData;
  /** When the page was loaded — „die Zeit auf die Sekunde". */
  seenAt: number;
  slug: string;
  houseName: string;
  /** The page's Bereiche in their order: one of them can be reported. `gespeichert`: the name the report carries. */
  bereiche: ReadonlyArray<{ id: string; titel: string; gespeichert: string }>;
  /** Back out of the window. */
  onZurueck: () => void;
}

const REASON_WORD: Record<PageReportReason, PageWord> = {
  insult: "reason_insult", spam: "reason_spam", inappropriate: "reason_inappropriate", threat: "reason_threat",
  mobbing: "reason_mobbing", copyright: "reason_copyright", other: "reason_else",
};

type Phase =
  | { kind: "form" }
  | { kind: "sending" }
  | { kind: "sent"; founder: boolean; us: boolean }
  | { kind: "beweis" }
  | { kind: "datei"; busy: boolean; done: boolean; stampedAt: number | null; files?: { pdf: string; zip: string } };

/** 4457ab: shows once the page module (its rules) stands — loaded when „Melden" opens. */
export default function PageReportWindow(props: PageReportWindowProps) {
  const ready = usePageCore();
  return ready ? <PageReportWindowBody {...props} /> : null;
}

function PageReportWindowBody({ data, seenAt, slug, houseName, bereiche, onZurueck }: PageReportWindowProps) {
  // A page from a node can reach its founder; until all pages lie on nodes
  // (3400v), one still served by us has no founder line here.
  const vomKnoten = !!data.node_proof;
  const [ziel, setZiel] = useState("haus");
  const [reasons, setReasons] = useState<Set<PageReportReason>>(new Set());
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const [goodFaith, setGoodFaith] = useState(false);
  const [toFounder, setToFounder] = useState(vomKnoten);
  const [toUs, setToUs] = useState(false);
  const [contact, setContact] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  const [refusal, setRefusal] = useState<string | null>(null);
  const [fileRefusal, setFileRefusal] = useState<string | null>(null);

  const target: PageReportTarget = useMemo(() => {
    const b = bereiche.find((x) => x.id === ziel);
    return b ? { kind: "block", id: b.id, title: b.gespeichert } : { kind: "house", id: null, title: null };
  }, [bereiche, ziel]);
  /** The reported Bereich as the visitor reads it. */
  const zielTitel = bereiche.find((x) => x.id === ziel)?.titel ?? "";

  const report = (): PageReport => ({
    snapshot: {
      url: typeof location === "undefined" ? "" : location.origin + location.pathname,
      host: typeof location === "undefined" ? "" : location.host,
      slug, house: houseName, seenAt, data,
    },
    target, reasons: PAGE_REPORT_REASONS.filter((r) => reasons.has(r)), note, name, goodFaith, contact,
  });

  const toggle = (r: PageReportReason) => setReasons((s) => {
    const next = new Set(s);
    if (next.has(r)) next.delete(r); else next.add(r);
    return next;
  });

  const contactBad = contact.trim() !== "" && !cleanContact(contact);
  const keinEmpfaenger = !toFounder && !toUs;

  const send = async () => {
    if (phase.kind === "sending" || keinEmpfaenger || contactBad) return;
    setRefusal(null);
    setPhase({ kind: "sending" });
    const r = report();
    const results: number[] = [];
    if (toFounder) results.push(await sendReportToNode("", nodeReportBody(r)));
    if (toUs) {
      results.push(await sendPublicReport(aregolandApiBase(), {
        page: platformPagePart(r), ...nodeReportBody(r), fingerprint: await pageReportFingerprint(r),
      }));
    }
    if (results.some((s) => s === 429)) {
      setRefusal(pageWord("reportTooMany"));
      setPhase({ kind: "form" });
      return;
    }
    if (results.some((s) => s < 200 || s >= 300)) {
      setRefusal(pageWord("reportOffline"));
      setPhase({ kind: "form" });
      return;
    }
    setPhase({ kind: "sent", founder: toFounder, us: toUs });
  };

  const inDieApp = async () => {
    window.location.href = `${aregolandAppAddress()}/#${await encodeHandover(report())}`;
  };

  const alsDatei = async () => {
    setFileRefusal(null);
    setPhase({ kind: "datei", busy: true, done: false, stampedAt: null });
    try {
      const r = report();
      const fingerprint = await pageReportFingerprint(r);
      // Only the fingerprint goes to us, and only for a time: no name, no content.
      const stampedAt = await stampEvidence(aregolandApiBase(), fingerprint);
      const nodeOk = await verifyNodeProof(data);
      const words = await loadReportFileWords(pageLanguage());
      const lines = pageReportLines(r, words, { fingerprint, stampedAt, nodeOk });
      const stamp = new Date(r.snapshot.seenAt).toISOString().slice(0, 19).replace(/[:T]/g, "-");
      const files = { pdf: `${words.word("name")}-${stamp}.pdf`, zip: `${words.word("name")}-${stamp}.zip` };
      const title = `${words.word("name")}: ${houseName}`;
      const pdf = await buildPdf(lines.map((l, i) => (i === 0 ? { kind: "text" as const, text: l, size: 36, bold: true } : l ? { kind: "text" as const, text: l } : { kind: "gap" as const, height: 16 })), title, words.rtl);
      const enc = new TextEncoder();
      const zip = buildZip([
        { name: files.pdf, bytes: pdf },
        { name: "meldung.txt", bytes: enc.encode(lines.join("\n") + "\n") },
        { name: "meldung.json", bytes: enc.encode(JSON.stringify({ kind: "aregoland-page-report", v: 1, report: r, fingerprint, stamped_at: stampedAt }, null, 1)) },
      ]);
      await handOverFiles([
        new File([pdf as BlobPart], files.pdf, { type: "application/pdf" }),
        new File([zip as BlobPart], files.zip, { type: "application/zip" }),
      ], title);
      setPhase({ kind: "datei", busy: false, done: true, stampedAt, files });
    } catch {
      setFileRefusal(pageWord("filesFailed"));
      setPhase({ kind: "datei", busy: false, done: false, stampedAt: null });
    }
  };

  const host = typeof location === "undefined" ? "" : location.host;

  // The window's head — the same as a Bereich window of the page (PublicSpace.tsx).
  const fenster = (titel: string, zurueck: () => void, inhalt: ReactNode) => (
    <>
      <div className="sticky top-0 z-10 bg-background border-b border-line flex items-center gap-1 px-1.5 py-1">
        <button
          type="button"
          onClick={zurueck}
          aria-label={pageWord("back")}
          data-device-back
          className="w-11 h-11 rounded-full flex items-center justify-center text-fg hover:bg-fg/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ArrowLeft size={20} className="rtl-mirror" aria-hidden="true" />
        </button>
        <h1 tabIndex={-1} className="text-lg font-bold text-fg truncate focus:outline-none">{titel}</h1>
      </div>
      <div className="px-4 py-6">{inhalt}</div>
    </>
  );

  /** The confirmation, in the form of the app's („Gespeichert. Noch nichts ging an uns.“). */
  const bestaetigung = (titel: string, zeilen: ReactNode, knoepfe: ReactNode) => (
    <div className="flex flex-col items-center text-center gap-3 py-6">
      <span className="w-14 h-14 rounded-full bg-safe-soft text-safe flex items-center justify-center" aria-hidden="true">
        <CheckCircle2 size={28} />
      </span>
      <h2 className="text-lg font-bold text-fg">{titel}</h2>
      {zeilen}
      <div className="w-full flex flex-col gap-2 mt-2">{knoepfe}</div>
    </div>
  );

  if (phase.kind === "sent") {
    return fenster(pageWord("reportContent"), onZurueck, bestaetigung(
      pageWord("reportThanks"),
      <>
        <p className="text-sm text-fg-muted">{pageWord(phase.founder && phase.us ? "reportToBoth" : phase.founder ? "reportToFounder" : "reportToUs")}</p>
        <p className="text-sm text-fg-muted">{pageWord("reportAnswer")}</p>
      </>,
      <>
        <Button variant="soft" tone="warning" block onClick={() => setPhase({ kind: "beweis" })}>
          <Lock size={18} aria-hidden="true" />{pageWord("alsoProof")}
        </Button>
        <Button block onClick={onZurueck}>{pageWord("backToPage")}</Button>
      </>,
    ));
  }

  if (phase.kind === "datei" && phase.done) {
    return fenster(pageWord("saveProof"), () => setPhase({ kind: "beweis" }), bestaetigung(
      pageWord("savedTitle"),
      <>
        <p className="text-sm text-fg-muted">
          {pageWordParts("savedFiles", {
            pdf: <span className="font-mono break-all" dir="auto">{phase.files?.pdf}</span>,
            zip: <span className="font-mono break-all" dir="auto">{phase.files?.zip}</span>,
          })}
        </p>
        <p className="text-sm text-fg-muted">
          {phase.stampedAt !== null
            ? pageWord("stamped", { day: utcDay(phase.stampedAt), time: utcTime(phase.stampedAt) })
            : pageWord("notStamped")}
        </p>
        <p className="text-sm text-fg-muted">{pageWord("anyoneChecks")}</p>
      </>,
      <Button block onClick={onZurueck}>{pageWord("backToPage")}</Button>,
    ));
  }

  if (phase.kind === "beweis" || phase.kind === "datei") {
    // The switch row of the app's report window („Für mich speichern“), as a row that opens.
    const zeile = "w-full flex items-center gap-3 min-h-[56px] px-3 py-2 rounded-xl border border-line bg-surface text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60";
    return fenster(pageWord("saveProof"), () => { setPhase({ kind: "form" }); setFileRefusal(null); }, (
      <div className="space-y-4">
        <p className="text-sm text-fg-muted">
          {target.kind === "house" ? pageWord("proofHouse", { host }) : pageWord("proofBlock", { title: zielTitel, host })}
        </p>
        <button type="button" className={zeile} onClick={() => void inDieApp()}>
          <span className="shrink-0 w-9 h-9 rounded-lg bg-accent-soft text-accent flex items-center justify-center" aria-hidden="true"><Smartphone size={18} /></span>
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-semibold text-fg">{pageWord("openInApp")}</span>
            <span className="block text-xs text-fg-muted">{pageWord("openInAppText")}</span>
          </span>
          <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
        </button>
        <button type="button" className={zeile} onClick={() => void alsDatei()} disabled={phase.kind === "datei" && phase.busy}>
          <span className="shrink-0 w-9 h-9 rounded-lg bg-warning-soft text-warning flex items-center justify-center" aria-hidden="true"><Download size={18} /></span>
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-semibold text-fg">{pageWord("asFile")}</span>
            <span className="block text-xs text-fg-muted">{pageWord("asFileText")}</span>
          </span>
          <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
        </button>
        <InlineError>{fileRefusal}</InlineError>
        <p className="text-xs text-fg-muted">{pageWord("nothingSent")}</p>
      </div>
    ));
  }

  return fenster(pageWord("reportContent"), onZurueck, (
    <div className="space-y-5">
      <p className="text-sm text-fg-muted">{pageWord("reportIntro")}</p>

      <section>
        <p className="text-sm font-semibold text-fg mb-2">{pageWord("reportWhat")}</p>
        <div className="flex flex-col gap-1.5" role="radiogroup" aria-label={pageWord("reportWhat")}>
          {[{ id: "haus", text: pageWord("wholeHouse") }, ...bereiche.map((b) => ({ id: b.id, text: pageWord("sectionNamed", { title: b.titel }) }))].map((o) => (
            <ReportCheckRow key={o.id} on={ziel === o.id} onToggle={() => setZiel(o.id)}>{o.text}</ReportCheckRow>
          ))}
        </div>
      </section>

      <section>
        <p className="text-sm font-semibold text-fg mb-2">
          {pageWord("reportWhy")} <span className="font-normal text-fg-muted">{pageWord("optionalSeveral")}</span>
        </p>
        <div className="flex flex-col gap-1.5" role="group" aria-label={pageWord("reportWhy")}>
          {PAGE_REPORT_REASONS.map((r) => (
            <ReportCheckRow key={r} on={reasons.has(r)} onToggle={() => toggle(r)}>
              {pageWord(REASON_WORD[r])}
            </ReportCheckRow>
          ))}
        </div>
        <LiveRegion tone="polite">
          {reasons.has("threat") && (
            <NoticeBox tone="danger" className="mt-2">
              <span className="text-sm"><b>{pageWord("dangerTitle")}</b> {pageWord("dangerText")}</span>
            </NoticeBox>
          )}
        </LiveRegion>
        {reasons.has("copyright") && (
          <div className="mt-3 space-y-2">
            <p className="text-xs text-fg-muted">{pageWord("copyrightText")}</p>
            <TextField label={pageWord("yourName")} value={name} onChange={setName} maxLength={PAGE_REPORT_LIMITS.name} autoComplete="name" />
            <ReportCheckRow on={goodFaith} onToggle={() => setGoodFaith((g) => !g)}>
              {pageWord("goodFaith")}
            </ReportCheckRow>
          </div>
        )}
      </section>

      <section>
        <p className="text-sm font-semibold text-fg mb-2">{pageWord("reportWho")}</p>
        <div className="flex flex-col gap-1.5" role="group" aria-label={pageWord("reportWho")}>
          {vomKnoten && (
            <ReportCheckRow on={toFounder} onToggle={() => setToFounder((v) => !v)}>
              <span className="block">{pageWordParts("founderOf", { house: <HouseText>{houseName}</HouseText> })}</span>
              <span className="block text-xs text-fg-muted">{pageWord("founderCan")}</span>
            </ReportCheckRow>
          )}
          <ReportCheckRow on={toUs} onToggle={() => setToUs((v) => !v)}>
            <span className="block">Aregoland</span>
            <span className="block text-xs text-fg-muted">{pageWord("weCan")}</span>
          </ReportCheckRow>
        </div>
      </section>

      <TextField
        form="multiline"
        rows={3}
        label={pageWord("whatProblem")}
        value={note}
        onChange={setNote}
        maxLength={PAGE_REPORT_LIMITS.note}
      />

      <TextField
        label={pageWord("yourEmail")}
        hint={pageWord("yourEmailHint")}
        value={contact}
        onChange={setContact}
        inputMode="email"
        autoComplete="email"
        maxLength={200}
        error={contactBad ? pageWord("notAnEmail") : undefined}
      />

      <div className="flex flex-col gap-2 pt-1">
        <Button block onClick={() => void send()} disabled={phase.kind === "sending" || keinEmpfaenger || contactBad}>
          <Send size={18} aria-hidden="true" />
          {phase.kind === "sending" ? pageWord("sending") : pageWord("sendReport")}
        </Button>
        {keinEmpfaenger && (
          <p className="text-xs text-fg-muted">{pageWord("chooseWho")}</p>
        )}
        <InlineError>{refusal}</InlineError>
        <Button variant="soft" tone="warning" block onClick={() => setPhase({ kind: "beweis" })} disabled={phase.kind === "sending"}>
          <Lock size={18} aria-hidden="true" />
          {pageWord("saveProof")}
        </Button>
        <p className="text-xs text-fg-muted">{pageWord("savingSendsNothing")}</p>
      </div>
    </div>
  ));
}
