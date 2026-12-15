/**
 * 6377 — the ICE path line of the connection probe.
 *
 * Before, the probe wrote „ICE relay (TURN-Notweg)" for every LOCAL relay
 * candidate gathered — that only means TURN credentials work and a fallback
 * would be possible, not that the line runs over it (diagnose 13.12 was read
 * that way). The path a line really takes is known only from the selected
 * candidate pair; this module reads it and writes ONE line when the line
 * reaches `connected`: „ICE path direct" / „ICE path relay" with the candidate
 * types of both sides (never an address, port or server), or „ICE path
 * unknown" when no pair is selected.
 *
 * Light on purpose: only `diagnostics` — the browser extension runs the device
 * mesh and must not pull the app through this import.
 */
import { logDiag } from "@/app/lib/diagnostics";

/** Eine Seite des gewählten Paares — nur die Art, NIE Adresse, Port oder Server. */
export interface RouteCandidate {
  /** `host` | `srflx` | `prflx` | `relay` */
  type: string;
  /** `udp` | `tcp` */
  protocol: string | null;
  /** Nur bei `relay`: wie die Seite mit dem Relay spricht (`udp`/`tcp`/`tls`). */
  relayProtocol: string | null;
  /** Nur manche Plattformen: über welches Netz die Seite läuft (`wifi`, `cellular` …). */
  networkType: string | null;
}

/** Das Paar, über das die Leitung wirklich läuft. */
export interface RoutePair {
  local: RouteCandidate;
  remote: RouteCandidate;
  /** Laufzeit hin und zurück in ms, wenn die Plattform sie meldet. */
  rttMs: number | null;
}

/** Was die Sonde von einer Stats-Liste braucht — `RTCStatsReport` oder eine `Map`. */
interface StatsLike {
  forEach(cb: (value: unknown) => void): void;
}

type StatRecord = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/**
 * Das gewählte Kandidatenpaar aus einer Stats-Liste lesen.
 *
 * Gewählt heißt: das Paar, auf das der `transport` zeigt (Chrome/WebView,
 * Standard) — oder das mit `selected: true` (Firefox). EIN NOMINIERTES ODER
 * ERFOLGREICHES PAAR GENÜGT NICHT: davon kann es mehrere geben, und genau diese
 * Verwechslung wäre die zwischen „möglich" und „benutzt". Fehlt beides, ist die
 * Antwort `null` — „unbekannt", nicht „direkt".
 */
export function selectedPairFromStats(report: StatsLike): RoutePair | null { // test seam (2943l)
  const byId = new Map<string, StatRecord>();
  const all: StatRecord[] = [];
  report.forEach((v) => {
    if (!v || typeof v !== "object") return;
    const s = v as StatRecord;
    all.push(s);
    const id = str(s.id);
    if (id) byId.set(id, s);
  });

  let pair: StatRecord | undefined;
  for (const s of all) {
    const pairId = s.type === "transport" ? str(s.selectedCandidatePairId) : null;
    if (pairId && byId.get(pairId)?.type === "candidate-pair") {
      pair = byId.get(pairId);
      break;
    }
  }
  if (!pair) pair = all.find((s) => s.type === "candidate-pair" && s.selected === true);
  if (!pair) return null;

  const side = (id: unknown): RouteCandidate | null => {
    const c = byId.get(str(id) ?? "");
    const type = c ? str(c.candidateType) : null;
    if (!c || !type) return null;
    return {
      type,
      protocol: str(c.protocol),
      relayProtocol: str(c.relayProtocol),
      networkType: str(c.networkType),
    };
  };
  const local = side(pair.localCandidateId);
  const remote = side(pair.remoteCandidateId);
  if (!local || !remote) return null;
  const rtt = typeof pair.currentRoundTripTime === "number" ? Math.round(pair.currentRoundTripTime * 1000) : null;
  return { local, remote, rttMs: rtt };
}

/** Did the line run over the fallback (relay)? Only from the selected pair (**P16**). */
export function routeUsesRelay(pair: RoutePair): boolean {
  return pair.local.type === "relay" || pair.remote.type === "relay";
}

/** So long the path reading may take; then the line says „unknown". */
const PATH_TIMEOUT_MS = 3_000;

function sideText(c: RouteCandidate): string {
  const proto = c.protocol ? `/${c.protocol}` : "";
  const relay = c.type === "relay" && c.relayProtocol ? ` via ${c.relayProtocol}` : "";
  return `${c.type}${proto}${relay}`;
}

/** The text of the path line — test seam. */
export function icePathText(pair: RoutePair | null, why: string | null = null): { label: string; detail: string } {
  if (!pair) return { label: "ICE path unknown", detail: why ?? "no selected pair" };
  return {
    label: routeUsesRelay(pair) ? "ICE path relay" : "ICE path direct",
    detail: `local=${sideText(pair.local)} remote=${sideText(pair.remote)}`,
  };
}

/**
 * Write the path line of a connected line. `who` names it without content
 * (`room=…` or `peer=…`). Never throws; a stats call that hangs ends as
 * „unknown (timeout)".
 */
export async function logIcePath(pc: RTCPeerConnection, who: string): Promise<void> {
  let pair: RoutePair | null = null;
  let why: string | null = null;
  try {
    const report = await new Promise<StatsLike | "timeout">((resolve, reject) => {
      const timer = setTimeout(() => resolve("timeout"), PATH_TIMEOUT_MS);
      pc.getStats().then(
        (r) => { clearTimeout(timer); resolve(r); },
        (e: unknown) => { clearTimeout(timer); reject(e); },
      );
    });
    if (report === "timeout") why = "timeout";
    else pair = selectedPairFromStats(report);
  } catch {
    why = "stats failed";
  }
  const { label, detail } = icePathText(pair, why);
  logDiag("connection", label, `${who} ${detail}`);
}
