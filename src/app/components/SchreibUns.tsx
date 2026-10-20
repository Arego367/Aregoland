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
 * German only, like the whole public page (vite.public.config.ts: the page
 * carries no word list of the app). Built from the canonical blocks the page
 * already carries: `TextFieldPlain` (0.1.37), `Button` (0.1.7), `NoticeBox`
 * (0.1.12), `InlineError` (0.1.56).
 */
import { useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Send } from "lucide-react";
import Button from "./Button";
import NoticeBox from "./NoticeBox";
import InlineError from "./InlineError";
import { TextFieldPlain } from "./TextFieldCore";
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
  if (status === 0) return "Keine Verbindung zum Server. Prüf deine Verbindung und versuch es noch einmal.";
  if (error === "blocked") return "Von diesem Anschluss nehmen wir gerade keine Nachrichten an.";
  if (error === "day_full") return "Heute sind schon sehr viele Nachrichten angekommen. Versuch es bitte morgen noch einmal.";
  if (status === 429) return "Du hast gerade mehrere Nachrichten geschickt. Versuch es in einer Stunde noch einmal.";
  if (status === 503) return "Der Support ist gerade nicht erreichbar — das liegt an uns, nicht an dir. Versuch es später noch einmal.";
  return "Das kam gerade nicht bei uns an. Versuch es noch einmal.";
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
        setAbsage(absageText(c, c === 403 ? "blocked" : null));
        return;
      }
      let nonce: string;
      let sealed;
      try {
        sealed = await sealMessage(c.key, { text: text.trim(), reply: antwortAn.trim() });
        nonce = await solveWork(c.challenge, sealed, c.bits, { signal: abbruch.current.signal });
      } catch {
        setPhase({ kind: "edit" });
        setAbsage("Dein Browser kann die Nachricht nicht verschlüsseln. Versuch es mit einem aktuellen Browser noch einmal.");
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
        <NoticeBox tone="accent" icon={<CheckCircle2 size={16} />}>
          <span className="text-sm">
            <b>Angekommen. Danke!</b>{" "}
            {phase.mitAdresse
              ? "Ein Mensch aus unserem Team liest deine Nachricht und antwortet dir per E-Mail — nicht sofort, sondern nach einer Weile."
              : "Ein Mensch aus unserem Team liest deine Nachricht. Ohne E-Mail-Adresse können wir dir nicht antworten."}
          </span>
        </NoticeBox>
        <Button variant="soft" block onClick={() => setPhase({ kind: "edit" })}>Noch eine Nachricht schreiben</Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-fg-muted leading-relaxed">
        Du hast die App nicht oder kommst nicht hinein? Schreib uns hier — ohne Konto.
      </p>
      <TextFieldPlain
        form="multiline"
        rows={5}
        label="Deine Nachricht"
        placeholder="Was ist passiert? Wobei können wir helfen?"
        hint={`${text.length} / ${SUPPORT_OUTSIDE_TEXT_MAX}`}
        value={text}
        onChange={setText}
        maxLength={SUPPORT_OUTSIDE_TEXT_MAX}
        disabled={laeuft}
      />
      <TextFieldPlain
        label="Deine E-Mail für die Antwort (freiwillig)"
        hint="Nur, um dir zu antworten — danach löschen wir sie. Ohne Adresse können wir dir nicht antworten."
        value={antwortAn}
        onChange={setAntwortAn}
        inputMode="email"
        autoComplete="email"
        maxLength={SUPPORT_OUTSIDE_REPLY_MAX}
        disabled={laeuft}
        error={adresseFalsch ? "Das ist keine E-Mail-Adresse." : undefined}
      />
      {/* Die Falle (3480): für Menschen weder zu sehen noch zu erreichen. */}
      <div aria-hidden="true" className="absolute -left-[10000px] w-px h-px overflow-hidden">
        <label>
          Webseite
          <input type="text" name="website" tabIndex={-1} autoComplete="off" value={falle} onChange={(e) => setFalle(e.target.value)} />
        </label>
      </div>
      <div className="flex flex-col gap-2 pt-1">
        <Button block onClick={() => void senden()} disabled={leer || adresseFalsch || laeuft}>
          <Send size={18} aria-hidden="true" />
          {phase.kind === "rechnet" ? "Wird vorbereitet …" : phase.kind === "sendet" ? "Wird gesendet …" : "Nachricht senden"}
        </Button>
        <InlineError>{absage}</InlineError>
        <p className="text-xs text-fg-muted leading-relaxed">
          Vor dem Senden rechnet dein Gerät ein paar Sekunden. So halten wir Massen-Nachrichten fern — ohne Rätselbilder und ohne dich zu verfolgen.
        </p>
      </div>
      <div className="bg-surface border border-line rounded-xl p-4 space-y-2">
        <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">So antworten wir</p>
        <p className="text-sm text-fg-muted leading-relaxed">
          Ein Mensch aus unserem Team liest jede Nachricht. Die Antwort kommt per E-Mail an die Adresse, die du angibst — nicht sofort, sondern nach einer Weile.
        </p>
        <p className="text-sm text-fg-muted leading-relaxed">
          Dein Browser verschlüsselt die Nachricht, bevor sie losgeht. Unser Server kann sie nicht lesen und löscht sie, sobald unser Support sie abgeholt hat. Anhänge nehmen wir hier nicht an, und Links bleiben Text.
        </p>
        <a href="https://aregoland.eu/datenschutz" className={VERWEIS}>Datenschutz von Aregoland</a>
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
        <h1 className="text-2xl font-bold text-fg mb-4">Aregoland · Schreib uns</h1>
        <SchreibUns />
      </main>
      {fusszeile}
    </div>
  );
}
