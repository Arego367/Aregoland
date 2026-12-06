/**
 * aregoland.eu/echtheit — „Echtheit prüfen" (3400, card 0.1.104 ⑥, Aras Q256 A).
 *
 * Anyone checks a saved report here: a lawyer, a court, the person themself,
 * with or without an account, a year later. The file stays in the browser —
 * only its FINGERPRINT goes to us (`POST /evidence/check`), and we answer what
 * we hold for it: the app's confirmation (time and AL-ID) or the time stamp of
 * a copy saved without an account. Never content.
 *
 * What it reads: the ZIP of a saved report (or the JSON inside it).
 *   * A page report (`meldung.json`): the fingerprint is built again from the
 *     copy (page-report.ts) and the node's signature over the page is checked.
 *   * A chat report (`pruefwert.json`, report-share.ts): the canonical form's
 *     SHA-256, and every medium it names against the originals in the ZIP.
 * Three answers: „Echt und unverändert", „Weicht ab.", „Uns unbekannt."
 *
 * German only, in the frame of our public page; its bundle carries no word list.
 */
import { useRef, useState } from "react";
import { FileUp, CheckCircle2, TriangleAlert } from "lucide-react";
import NoticeBox from "./NoticeBox";
import LiveRegion from "./LiveRegion";
import InlineError from "./InlineError";
import { pageReportFingerprint, verifyNodeProof, type PageReport } from "@/app/lib/page-report";
import { aregolandApiBase, evidenceCheck } from "@/app/lib/page-report-net";
import { readStoredZip } from "@/app/lib/report-zip";
import { AregolandFusszeile } from "./PublicSpace";

type Result =
  | { kind: "ok"; since: number; host: string | null; nodeOk: boolean | null; alId: string | null }
  | { kind: "changed"; since: number | null }
  | { kind: "unknown" };

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

function utcDay(ms: number): string {
  return new Date(ms).toLocaleDateString("de-DE", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
}
function utcTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("de-DE", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** What we hold for a fingerprint — the earliest time, and the AL-ID if the app confirmed it. */
async function askUs(fingerprint: string): Promise<{ since: number; alId: string | null } | null | "offline"> {
  const a = await evidenceCheck(aregolandApiBase(), fingerprint);
  if (!a) return "offline";
  const times = [a.proof?.confirmedAt, a.stampedAt].filter((x): x is number => typeof x === "number");
  if (!times.length) return null;
  return { since: Math.min(...times), alId: a.proof?.alId ?? null };
}

/** Checks one file; throws "offline" when we could not be asked, "unreadable" when it is no saved report. */
async function check(file: File): Promise<Result> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const files = bytes[0] === 0x50 && bytes[1] === 0x4b ? readStoredZip(bytes) : new Map([["meldung.json", bytes]]);
  const dec = new TextDecoder();
  const pageJson = files.get("meldung.json");
  const chatJson = files.get("pruefwert.json");
  if (pageJson) {
    let j: { kind?: unknown; report?: PageReport; fingerprint?: unknown };
    try { j = JSON.parse(dec.decode(pageJson)); } catch { throw new Error("unreadable"); }
    if (j.kind !== "aregoland-page-report" || !j.report?.snapshot?.data) throw new Error("unreadable");
    const claimed = typeof j.fingerprint === "string" ? j.fingerprint : "";
    const now = await pageReportFingerprint(j.report);
    if (claimed && now !== claimed) {
      const was = await askUs(claimed);
      if (was === "offline") throw new Error("offline");
      return { kind: "changed", since: was?.since ?? null };
    }
    const held = await askUs(now);
    if (held === "offline") throw new Error("offline");
    if (!held) return { kind: "unknown" };
    return { kind: "ok", since: held.since, host: j.report.snapshot.host || null, nodeOk: await verifyNodeProof(j.report.snapshot.data), alId: held.alId };
  }
  if (chatJson) {
    let j: { kind?: unknown; canonical?: unknown; fingerprint?: unknown };
    try { j = JSON.parse(dec.decode(chatJson)); } catch { throw new Error("unreadable"); }
    if (j.kind !== "aregoland-chat-report" || typeof j.canonical !== "string") throw new Error("unreadable");
    const now = await sha256Hex(new TextEncoder().encode(j.canonical));
    // Every medium the canonical form names must lie in the ZIP, byte for byte.
    let canon: { messages?: Array<{ media?: unknown }> };
    try { canon = JSON.parse(j.canonical); } catch { throw new Error("unreadable"); }
    const named = (canon.messages ?? []).map((m) => m.media).filter((x): x is string => typeof x === "string");
    const held = new Set<string>();
    for (const [name, b] of files) if (name.startsWith("medien/")) held.add(await sha256Hex(b));
    const claimed = typeof j.fingerprint === "string" ? j.fingerprint : "";
    if ((claimed && now !== claimed) || named.some((h) => !held.has(h))) {
      const was = claimed ? await askUs(claimed) : null;
      if (was === "offline") throw new Error("offline");
      return { kind: "changed", since: was?.since ?? null };
    }
    const us = await askUs(now);
    if (us === "offline") throw new Error("offline");
    return us ? { kind: "ok", since: us.since, host: null, nodeOk: null, alId: us.alId } : { kind: "unknown" };
  }
  throw new Error("unreadable");
}

export default function EchtheitSeite() {
  const [result, setResult] = useState<Result | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const take = async (file: File | undefined) => {
    if (!file || busy) return;
    setName(file.name);
    setResult(null);
    setRefusal(null);
    setBusy(true);
    try {
      setResult(await check(file));
    } catch (err) {
      setRefusal((err as Error).message === "offline"
        ? "Server nicht erreichbar. Bitte versuche es später."
        : "Das ist keine gespeicherte Meldung aus Aregoland.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-fg font-sans">
      <div className="mx-auto max-w-[960px] px-4 py-8 space-y-5">
        <h1 className="text-2xl font-bold text-fg">Echtheit prüfen</h1>
        <p className="text-sm text-fg-muted">
          Hier prüfst du eine gespeicherte Meldung aus Aregoland. Die Datei bleibt in deinem Browser. Zu uns geht nur ihr Prüfwert.
        </p>
        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files?.[0]); }}
          className={`w-full flex flex-col items-center justify-center gap-2 min-h-[160px] px-4 py-6 rounded-2xl border-2 border-dashed text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${over ? "border-accent bg-accent-soft" : "border-line-strong bg-surface"}`}
        >
          <FileUp size={28} className="text-fg-muted" aria-hidden="true" />
          <span className="text-sm text-fg">
            Datei hier ablegen oder <span className="text-accent underline underline-offset-2">auswählen</span>
          </span>
          {name && <span className="text-xs font-mono text-fg-muted break-all">{busy ? `${name} …` : name}</span>}
        </button>
        <input
          ref={input}
          type="file"
          accept=".zip,.json,application/zip,application/json"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }}
        />
        <InlineError>{refusal}</InlineError>
        <LiveRegion tone="polite">
          {result?.kind === "ok" && (
            <>
              <NoticeBox tone="accent" icon={<CheckCircle2 size={16} aria-hidden="true" />}>
                <span className="text-sm">
                  <b>Echt und unverändert</b> seit {utcDay(result.since)}, {utcTime(result.since)} (UTC).
                  {result.host && (result.nodeOk === null
                    ? ` Die Seite kam von ${result.host} ohne Unterschrift eines Knotens.`
                    : result.nodeOk
                    ? ` Die Seite hat der Knoten ${result.host} ausgeliefert, seine Unterschrift stimmt.`
                    : ` Die Seite kam vom Knoten ${result.host}, seine Unterschrift stimmt nicht.`)}
                </span>
              </NoticeBox>
              <p className="text-sm text-fg-muted">
                {result.alId ? `Gespeichert in der App: unterschrieben für AL-ID ${result.alId}.` : "Als Datei ohne Konto: ohne AL-ID."}
              </p>
            </>
          )}
          {result?.kind === "changed" && (
            <NoticeBox tone="danger" icon={<TriangleAlert size={16} aria-hidden="true" />}>
              <span className="text-sm">
                <b>Weicht ab.</b>{" "}
                {result.since !== null
                  ? `Diese Datei ist nicht mehr die, die am ${utcDay(result.since)} um ${utcTime(result.since)} (UTC) bestätigt wurde.`
                  : "Diese Datei ist nicht mehr die, die gespeichert wurde."}
              </span>
            </NoticeBox>
          )}
          {result?.kind === "unknown" && (
            <NoticeBox tone="warning" icon={<TriangleAlert size={16} aria-hidden="true" />}>
              <span className="text-sm"><b>Uns unbekannt.</b> Zu dieser Datei liegt bei uns kein Prüfwert.</span>
            </NoticeBox>
          )}
        </LiveRegion>
      </div>
      <div className="mx-auto max-w-[960px]"><AregolandFusszeile /></div>
    </div>
  );
}
