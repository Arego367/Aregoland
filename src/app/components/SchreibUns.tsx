/**
 * 3480 — „Schreib uns“ on Aregoland's own public page (card 2.3.10):
 * aregoland.eu/support and aregoland.eu/hilfe show our house's page with this
 * section open on top; on aregoland.eu it stands as a tile.
 *
 * A person without the app writes to our support. The message and the
 * optional reply address are sealed in this browser for our support intake
 * before anything leaves (`sealMessage`); then the browser solves a small task
 * (`solveWork`, a few seconds — no captcha, nothing that follows anyone), and
 * only then it goes (`sendOutsideMessage`). A field only robots fill rides
 * along hidden; the server drops what fills it.
 *
 * It speaks the visitor's language, like the whole public page (6785,
 * `pageWord`, src/public-page/words.ts). Built from the canonical blocks the
 * page already carries: `TextField` (0.1.37), `Button` (0.1.7), `NoticeBox`
 * (0.1.12), `InlineError` (0.1.56).
 */
import { useRef, useState, type ReactNode } from "react";
import { Send } from "lucide-react";
import Button from "./Button";
import { InlineError, NoticeBox, TextField } from "@/public-page/plain";
import { pageWord } from "@/public-page/words";
import {
  SUPPORT_OUTSIDE_REPLY_MAX, SUPPORT_OUTSIDE_TEXT_MAX, replyAddressOk, sealMessage, solveWork,
} from "@/app/lib/support-outside";
import { fetchOutsideChallenge, sendOutsideMessage } from "@/app/lib/support-outside-net";
import { aregolandApiBase } from "@/app/lib/page-report-net";

type Phase =
  | { kind: "edit" }
  | { kind: "rechnet" }
  | { kind: "sendet" }
  | { kind: "angekommen"; mitAdresse: boolean };

const VERWEIS = "text-sm text-fg-muted underline underline-offset-2";

/** The refusal's sentence for a status and code (0.1.56) — each its own. */
function absageText(status: number, error: string | null): string {
  if (status === 0) return pageWord("noConnection");
  if (error === "day_full") return pageWord("dayFull");
  if (status === 429) return pageWord("tooMany");
  if (status === 503) return pageWord("supportDown");
  return pageWord("notArrived");
}

export default function SchreibUns() {
  const [text, setText] = useState("");
  const [antwortAn, setAntwortAn] = useState("");
  // The trap: people never see or reach this field.
  const [falle, setFalle] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "edit" });
  const [absage, setAbsage] = useState<string | null>(null);
  const abbruch = useRef<AbortController | null>(null);

  const adresseFalsch = antwortAn.trim().length > 0 && !replyAddressOk(antwortAn);
  const leer = text.trim().length === 0;
  const laeuft = phase.kind === "rechnet" || phase.kind === "sendet";

  async function senden() {
    if (leer || adresseFalsch || laeuft) return;
    setAbsage(null);
    const api = aregolandApiBase();
    abbruch.current = new AbortController();
    // A challenge that ran out while the person wrote is fetched once more.
    for (let versuch = 0; versuch < 2; versuch++) {
      setPhase({ kind: "rechnet" });
      const c = await fetchOutsideChallenge(api);
      if (typeof c === "number") {
        setPhase({ kind: "edit" });
        setAbsage(absageText(c, null));
        return;
      }
      let nonce: string;
      let sealed;
      try {
        sealed = await sealMessage(c.key, { text: text.trim(), reply: antwortAn.trim() });
        nonce = await solveWork(c.challenge, sealed, c.bits, { signal: abbruch.current.signal });
      } catch {
        setPhase({ kind: "edit" });
        setAbsage(pageWord("cannotEncrypt"));
        return;
      }
      setPhase({ kind: "sendet" });
      const r = await sendOutsideMessage(api, { challenge: c.challenge, nonce, sealed, website: falle });
      if (r.status === 202) {
        setPhase({ kind: "angekommen", mitAdresse: antwortAn.trim().length > 0 });
        setText("");
        setAntwortAn("");
        return;
      }
      if (r.error === "challenge_expired" || r.error === "challenge_used") continue;
      setPhase({ kind: "edit" });
      setAbsage(absageText(r.status, r.error));
      return;
    }
    setPhase({ kind: "edit" });
    setAbsage(absageText(400, null));
  }

  if (phase.kind === "angekommen") {
    return (
      <div className="space-y-3">
        <NoticeBox tone="safe">
          <span className="text-sm">
            <b>{pageWord("arrived")}</b>{" "}
            {phase.mitAdresse
              ? pageWord("arrivedMail")
              : pageWord("arrivedNoMail")}
          </span>
        </NoticeBox>
        <Button variant="soft" block onClick={() => setPhase({ kind: "edit" })}>{pageWord("writeAnother")}</Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-fg-muted leading-relaxed">
        {pageWord("writeIntro")}
      </p>
      <TextField
        form="multiline"
        rows={5}
        label={pageWord("yourMessage")}
        placeholder={pageWord("messagePlaceholder")}
        hint={`${text.length} / ${SUPPORT_OUTSIDE_TEXT_MAX}`}
        value={text}
        onChange={setText}
        maxLength={SUPPORT_OUTSIDE_TEXT_MAX}
        disabled={laeuft}
      />
      <TextField
        label={pageWord("answerEmail")}
        hint={pageWord("answerEmailHint")}
        value={antwortAn}
        onChange={setAntwortAn}
        inputMode="email"
        autoComplete="email"
        maxLength={SUPPORT_OUTSIDE_REPLY_MAX}
        disabled={laeuft}
        error={adresseFalsch ? pageWord("notAnEmail") : undefined}
      />
      {/* Die Falle (3480): für Menschen weder zu sehen noch zu erreichen. */}
      <div aria-hidden="true" className="absolute -start-[10000px] w-px h-px overflow-hidden">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" value={falle} onChange={(e) => setFalle(e.target.value)} />
        </label>
      </div>
      <div className="flex flex-col gap-2 pt-1">
        <Button block onClick={() => void senden()} disabled={leer || adresseFalsch || laeuft}>
          <Send size={18} aria-hidden="true" />
          {phase.kind === "rechnet" ? pageWord("preparing") : phase.kind === "sendet" ? pageWord("sending") : pageWord("sendMessage")}
        </Button>
        <InlineError>{absage}</InlineError>
        <p className="text-xs text-fg-muted leading-relaxed">
          {pageWord("whyWait")}
        </p>
      </div>
      <div className="bg-surface border border-line rounded-xl p-4 space-y-2">
        <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">{pageWord("howWeAnswer")}</p>
        <p className="text-sm text-fg-muted leading-relaxed">
          {pageWord("howWeAnswer1")}
        </p>
        <p className="text-sm text-fg-muted leading-relaxed">
          {pageWord("howWeAnswer2")}
        </p>
        <a href="https://aregoland.eu/datenschutz" className={VERWEIS}>{pageWord("privacyOf")}</a>
      </div>
    </div>
  );
}

/**
 * The page alone — when no house stands on our root (`/public-root` empty or
 * not carrying), `/support` still has to take a message.
 */
export function SchreibUnsSeite({ fusszeile }: { fusszeile: ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-fg font-sans">
      <main className="mx-auto max-w-[960px] px-4 py-8">
        <h1 className="text-2xl font-bold text-fg mb-4">Aregoland · {pageWord("writeUs")}</h1>
        <SchreibUns />
      </main>
      {fusszeile}
    </div>
  );
}
