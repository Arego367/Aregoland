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
 * Texts are German only and stand here, as everywhere on this page — its
 * bundle carries no word list (vite.public.config.ts).
 */
import { usePageCore } from "@/app/hooks/use-page-core";
import { useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, CheckCircle2, ChevronRight, Download, Lock, Send, Smartphone } from "lucide-react";
import Button from "./Button";
import { NoticeBoxPlain as NoticeBox } from "./NoticeBoxCore";
import LiveRegion from "./LiveRegion";
import { InlineErrorPlain as InlineError } from "./InlineErrorCore";
import ReportCheckRow from "./ReportCheckRow";
import { TextFieldPlain } from "./TextFieldCore";
import {
  PAGE_REPORT_LIMITS, PAGE_REPORT_REASONS, PAGE_REPORT_REASON_WORD, cleanContact, encodeHandover,
  nodeReportBody, pageReportFingerprint, pageReportLines, platformPagePart, verifyNodeProof,
  type PageData, type PageReport, type PageReportReason, type PageReportTarget,
} from "@/app/lib/page-report";
import { buildPdf, handOverFiles } from "@/app/lib/report-pdf";
import { aregolandApiBase, aregolandAppAddress, sendPublicReport, sendReportToNode, stampEvidence } from "@/app/lib/page-report-net";
import { buildZip } from "@/app/lib/report-zip";

/** The app, where a copy is signed with the person's AL-ID. */

export interface PageReportWindowProps {
  /** The page's answer as it came — with the node's signature. */
  data: PageData;
  /** When the page was loaded — „die Zeit auf die Sekunde". */
  seenAt: number;
  slug: string;
  houseName: string;
  /** The page's Bereiche in their order: one of them can be reported. */
  bereiche: ReadonlyArray<{ id: string; titel: string }>;
  /** Back out of the window. */
  onZurueck: () => void;
}

type Phase =
  | { kind: "form" }
  | { kind: "sending" }
  | { kind: "sent"; founder: boolean; us: boolean }
  | { kind: "beweis" }
  | { kind: "datei"; busy: boolean; done: boolean; stampedAt: number | null };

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
    return b ? { kind: "block", id: b.id, title: b.titel } : { kind: "house", id: null, title: null };
  }, [bereiche, ziel]);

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
      setRefusal("Für diese Seite kamen gerade sehr viele Meldungen. Bitte versuche es in einer Stunde wieder.");
      setPhase({ kind: "form" });
      return;
    }
    if (results.some((s) => s < 200 || s >= 300)) {
      setRefusal("Server nicht erreichbar. Bitte versuche es später. Speichern geht trotzdem.");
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
      const lines = pageReportLines(r, { fingerprint, stampedAt, nodeOk });
      const stamp = new Date(r.snapshot.seenAt).toISOString().slice(0, 19).replace(/[:T]/g, "-");
      const pdf = await buildPdf(lines.map((l, i) => (i === 0 ? { kind: "text" as const, text: l, size: 36, bold: true } : l ? { kind: "text" as const, text: l } : { kind: "gap" as const, height: 16 })), `Meldung: ${houseName}`);
      const enc = new TextEncoder();
      const zip = buildZip([
        { name: `Meldung-${stamp}.pdf`, bytes: pdf },
        { name: "meldung.txt", bytes: enc.encode(lines.join("\n") + "\n") },
        { name: "meldung.json", bytes: enc.encode(JSON.stringify({ kind: "aregoland-page-report", v: 1, report: r, fingerprint, stamped_at: stampedAt }, null, 1)) },
      ]);
      await handOverFiles([
        new File([pdf as BlobPart], `Meldung-${stamp}.pdf`, { type: "application/pdf" }),
        new File([zip as BlobPart], `Meldung-${stamp}.zip`, { type: "application/zip" }),
      ], `Meldung: ${houseName}`);
      setPhase({ kind: "datei", busy: false, done: true, stampedAt });
    } catch {
      setFileRefusal("Die Dateien ließen sich nicht bauen. Bitte versuche es noch einmal.");
      setPhase({ kind: "datei", busy: false, done: false, stampedAt: null });
    }
  };

  const zielWort = (founder: boolean, us: boolean) =>
    founder && us ? "den Gründer und Aregoland" : founder ? "den Gründer" : "Aregoland";
  const host = typeof location === "undefined" ? "" : location.host;
  const utcTag = (ms: number) => new Date(ms).toLocaleDateString("de-DE", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
  const utcZeit = (ms: number) => new Date(ms).toLocaleTimeString("de-DE", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit" });

  // The window's head — the same as a Bereich window of the page (PublicSpace.tsx).
  const fenster = (titel: string, zurueck: () => void, inhalt: ReactNode) => (
    <>
      <div className="sticky top-0 z-10 bg-background border-b border-line flex items-center gap-1 px-1.5 py-1">
        <button
          type="button"
          onClick={zurueck}
          aria-label="Zurück"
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
    return fenster("Inhalt melden", onZurueck, bestaetigung(
      "Danke. Deine Meldung ist unterwegs.",
      <>
        <p className="text-sm text-fg-muted">Sie geht an {zielWort(phase.founder, phase.us)}.</p>
        <p className="text-sm text-fg-muted">Eine Antwort kommt nur, wenn du eine E-Mail angegeben hast.</p>
      </>,
      <>
        <Button variant="soft" tone="warning" block onClick={() => setPhase({ kind: "beweis" })}>
          <Lock size={18} aria-hidden="true" />Auch als Beweis speichern
        </Button>
        <Button block onClick={onZurueck}>Zurück zur Seite</Button>
      </>,
    ));
  }

  if (phase.kind === "datei" && phase.done) {
    const stamp = new Date(seenAt).toISOString().slice(0, 19).replace(/[:T]/g, "-");
    return fenster("Als Beweis speichern", () => setPhase({ kind: "beweis" }), bestaetigung(
      "Geladen. Noch nichts ging weg.",
      <>
        <p className="text-sm text-fg-muted">
          In deinen Downloads liegen <span className="font-mono break-all">Meldung-{stamp}.pdf</span> (zum Lesen) und{" "}
          <span className="font-mono break-all">Meldung-{stamp}.zip</span> (mit dem Original und der Unterschrift des Knotens).
        </p>
        <p className="text-sm text-fg-muted">
          {phase.stampedAt !== null
            ? `Aregoland hat bestätigt: Diesen Prüfwert gab es am ${utcTag(phase.stampedAt)} um ${utcZeit(phase.stampedAt)} (UTC). Bei uns liegt nur der Prüfwert mit der Zeit, kein Inhalt und kein Name.`
            : "Aregoland war gerade nicht erreichbar. Der Prüfwert ist noch nicht bestätigt."}
        </p>
        <p className="text-sm text-fg-muted">Prüfen kann es jeder auf aregoland.eu/echtheit.</p>
      </>,
      <Button block onClick={onZurueck}>Zurück zur Seite</Button>,
    ));
  }

  if (phase.kind === "beweis" || phase.kind === "datei") {
    const bereich = target.kind === "house" ? "das ganze Haus" : `der Bereich „${target.title}“`;
    // The switch row of the app's report window („Für mich speichern“), as a row that opens.
    const zeile = "w-full flex items-center gap-3 min-h-[56px] px-3 py-2 rounded-xl border border-line bg-surface text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60";
    return fenster("Als Beweis speichern", () => { setPhase({ kind: "form" }); setFileRefusal(null); }, (
      <div className="space-y-4">
        <p className="text-sm text-fg-muted">
          Gespeichert wird genau, was du siehst: {bereich}, die Adresse {host}, die Zeit auf die Sekunde und deine Angaben. Der Knoten des Hauses unterschreibt, dass er die Seite so ausgeliefert hat.
        </p>
        <button type="button" className={zeile} onClick={() => void inDieApp()}>
          <span className="shrink-0 w-9 h-9 rounded-lg bg-accent-soft text-accent flex items-center justify-center" aria-hidden="true"><Smartphone size={18} /></span>
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-semibold text-fg">In der App öffnen</span>
            <span className="block text-xs text-fg-muted">Dort unterschreibt dein Gerät mit deiner AL-ID. Die Meldung liegt dann unter Hilfe › Meine Anliegen › Weitere Anliegen.</span>
          </span>
          <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
        </button>
        <button type="button" className={zeile} onClick={() => void alsDatei()} disabled={phase.kind === "datei" && phase.busy}>
          <span className="shrink-0 w-9 h-9 rounded-lg bg-warning-soft text-warning flex items-center justify-center" aria-hidden="true"><Download size={18} /></span>
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-semibold text-fg">Als Datei laden, ohne Konto</span>
            <span className="block text-xs text-fg-muted">Eine PDF zum Lesen und eine ZIP mit dem Original. Wir bestätigen nur, dass es diesen Prüfwert zu dieser Zeit gab – nicht wer du bist.</span>
          </span>
          <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
        </button>
        <InlineError>{fileRefusal}</InlineError>
        <p className="text-xs text-fg-muted">Nichts davon geht an den Gründer oder an uns, solange du es nicht sendest oder zeigst.</p>
      </div>
    ));
  }

  return fenster("Inhalt melden", onZurueck, (
    <div className="space-y-5">
      <p className="text-sm text-fg-muted">Du brauchst kein Konto. Alles unten ist freiwillig.</p>

      <section>
        <p className="text-sm font-semibold text-fg mb-2">Was meldest du?</p>
        <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Was meldest du?">
          {[{ id: "haus", text: "Das ganze Haus" }, ...bereiche.map((b) => ({ id: b.id, text: `Bereich „${b.titel}“` }))].map((o) => (
            <ReportCheckRow key={o.id} on={ziel === o.id} onToggle={() => setZiel(o.id)}>{o.text}</ReportCheckRow>
          ))}
        </div>
      </section>

      <section>
        <p className="text-sm font-semibold text-fg mb-2">
          Warum meldest du? <span className="font-normal text-fg-muted">(freiwillig, mehrere möglich)</span>
        </p>
        <div className="flex flex-col gap-1.5" role="group" aria-label="Warum meldest du?">
          {PAGE_REPORT_REASONS.map((r) => (
            <ReportCheckRow key={r} on={reasons.has(r)} onToggle={() => toggle(r)}>
              {PAGE_REPORT_REASON_WORD[r]}
            </ReportCheckRow>
          ))}
        </div>
        <LiveRegion tone="polite">
          {reasons.has("threat") && (
            <NoticeBox tone="danger" className="mt-2">
              <span className="text-sm"><b>Ist jemand gerade in Gefahr?</b> Ruf sofort 110 (Polizei) oder 112. Die Meldung liest niemand sofort.</span>
            </NoticeBox>
          )}
        </LiveRegion>
        {reasons.has("copyright") && (
          <div className="mt-3 space-y-2">
            <p className="text-xs text-fg-muted">Sag, welches Werk es ist und wem es gehört. Mit deinem Namen lässt sich die Meldung später vor Gericht verwenden.</p>
            <TextFieldPlain label="Dein Name (freiwillig)" value={name} onChange={setName} maxLength={PAGE_REPORT_LIMITS.name} autoComplete="name" />
            <ReportCheckRow on={goodFaith} onToggle={() => setGoodFaith((g) => !g)}>
              Ich bin überzeugt, dass meine Angaben richtig und vollständig sind.
            </ReportCheckRow>
          </div>
        )}
      </section>

      <section>
        <p className="text-sm font-semibold text-fg mb-2">Wer soll sie bekommen?</p>
        <div className="flex flex-col gap-1.5" role="group" aria-label="Wer soll sie bekommen?">
          {vomKnoten && (
            <ReportCheckRow on={toFounder} onToggle={() => setToFounder((v) => !v)}>
              <span className="block">Der Gründer von {houseName}</span>
              <span className="block text-xs text-fg-muted">Er kann die Seite ändern oder etwas entfernen.</span>
            </ReportCheckRow>
          )}
          <ReportCheckRow on={toUs} onToggle={() => setToUs((v) => !v)}>
            <span className="block">Aregoland</span>
            <span className="block text-xs text-fg-muted">Wenn das Haus für ein zu junges Alter freigegeben ist. Wir können die Altersstufe hochsetzen, aber nichts von der Seite nehmen.</span>
          </ReportCheckRow>
        </div>
      </section>

      <TextFieldPlain
        form="multiline"
        rows={3}
        label="Was genau ist das Problem? (freiwillig)"
        value={note}
        onChange={setNote}
        maxLength={PAGE_REPORT_LIMITS.note}
      />

      <TextFieldPlain
        label="Deine E-Mail, falls man dir antworten soll (freiwillig)"
        hint="Wer die Meldung bekommt, sieht sie und kann dir schreiben."
        value={contact}
        onChange={setContact}
        inputMode="email"
        autoComplete="email"
        maxLength={200}
        error={contactBad ? "Das ist keine E-Mail-Adresse." : undefined}
      />

      <div className="flex flex-col gap-2 pt-1">
        <Button block onClick={() => void send()} disabled={phase.kind === "sending" || keinEmpfaenger || contactBad}>
          <Send size={18} aria-hidden="true" />
          {phase.kind === "sending" ? "Wird gesendet …" : "Meldung senden"}
        </Button>
        {keinEmpfaenger && (
          <p className="text-xs text-fg-muted">Wähle oben, wer sie bekommt – oder speichere sie nur als Beweis.</p>
        )}
        <InlineError>{refusal}</InlineError>
        <Button variant="soft" tone="warning" block onClick={() => setPhase({ kind: "beweis" })} disabled={phase.kind === "sending"}>
          <Lock size={18} aria-hidden="true" />
          Als Beweis speichern
        </Button>
        <p className="text-xs text-fg-muted">Speichern schickt nichts weg. Du kannst die Meldung später noch senden oder zeigen.</p>
      </div>
    </div>
  ));
}
