/**
 * The 1:1 line's receive rules (N2 step "P2P and calls", third part; card
 * 0.134.6): which way a frame that came over the data channel or a blind
 * relay is opened, whether an ECDH frame may be opened at all on this line,
 * and what the opened text says. `p2p-manager.ts` (`decryptForConn`) keeps
 * what needs its stores: the Olm and Signal sessions, the wait for the store,
 * the first-use grant.
 *
 * WHERE IT RUNS: in the shared core (`core/src/formats/p2p_receive.rs`,
 * WebAssembly, start module — the first frame arrives before the cards
 * module stands; card 0.134.6). This file is the adapter: an envelope
 * crosses as its JSON text. The rules were `decryptForConn`'s own;
 * `p2p-receive.json` holds what they answered before the core took them
 * over, and the core gives the same.
 *
 *   binary  [frame]  Olm types 0x10/0x11 → Olm, packed; any other → Signal, packed
 *   text    {"t":"olm","type":0|1,"body":b64}   → Olm, the opened text read
 *           {"t":"sig","type","body"}           → Signal; without a cipher → as ECDH
 *           anything else                       → ECDH {"t"?,"ct"}
 */
import { coreNow } from './core';

/** What the rule asks of a line. */
export interface LineState {
  /** 2943 (G MED 8): a Signal or Olm frame came on this channel. */
  signalProven: boolean;
  /** The ECDH layer's key stands. */
  sessionKey: boolean;
  /** A Signal or Olm session stands for the line. */
  signalSession: boolean;
}

/** Which way a frame is opened. */
export type LineFrame =
  | { kind: 'olm'; olmType: number; body: Uint8Array; packed: boolean }
  | { kind: 'signal'; frameType: number; body: Uint8Array }
  | { kind: 'signal-text'; outer: any }
  | { kind: 'ecdh'; outer: any };

/** An opened frame as the receive branches take it. */
export interface OpenedLineFrame { text: string; innerMsg: any }

function bytesOf(data: ArrayBuffer | ArrayBufferView): Uint8Array {
  return data instanceof Uint8Array ? data : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
}

/** `{text, innerMsg}` from the core; a missing `text` stays missing (`_sp` was not there). */
function opened(json: string): OpenedLineFrame {
  const o = JSON.parse(json);
  return { text: o.text, innerMsg: o.innerMsg };
}

/** Reads a frame: which way it opens. Throws where it cannot be read. */
export function readLineFrame(raw: string | ArrayBuffer | ArrayBufferView): LineFrame {
  const core = coreNow();
  const f = typeof raw === 'string' ? core.p2pReadLineText(raw) : core.p2pReadLineBinary(bytesOf(raw));
  try {
    switch (f.kind) {
      case 'olm': return { kind: 'olm', olmType: f.olmType, body: f.body, packed: f.packed };
      case 'signal': return { kind: 'signal', frameType: f.frameType, body: f.body };
      case 'signal-text': return { kind: 'signal-text', outer: JSON.parse(f.outer) };
      default: return { kind: 'ecdh', outer: JSON.parse(f.outer) };
    }
  } finally {
    f.free();
  }
}

/**
 * Whether an ECDH frame may be opened on this line; its ciphertext (as
 * `String()` gives it) if so, else throws the refusal.
 *
 * 2943 (G MED 8): once this channel carried a Signal frame, an ECDH frame on
 * it is a downgrade — the peer's side encrypts with Signal from then on.
 * 2912w: once the verified session stands, an ECDH frame (key relayed by the
 * server, MITM-able) is taken only for the id handshake — the peer may not
 * have converged yet. An honest peer with a session always seals with it, and
 * one without holds its content back (`chatFailClosed`).
 */
export function ecdhCiphertext(line: LineState, outer: any): string {
  return coreNow().p2pEcdhCiphertext(line.signalProven, line.sessionKey, line.signalSession, JSON.stringify(outer) ?? 'null');
}

/** A packed plaintext (a binary frame) opened: without an app type it is the chat envelope `sig`. */
export function openedPacked(plain: Uint8Array): OpenedLineFrame {
  return opened(coreNow().p2pOpenedPacked(plain));
}

/** An Olm text envelope's opened bytes: TextDecoder, then an embedded app type (`_st`/`_sp`). */
export function openedOlmText(plain: Uint8Array): OpenedLineFrame {
  return opened(coreNow().p2pOpenedOlmText(plain));
}

/** A Signal text envelope's opened text: an embedded app type, else the envelope itself. */
export function openedSignalText(decrypted: string, outer: any): OpenedLineFrame {
  return opened(coreNow().p2pOpenedSignalText(decrypted, JSON.stringify(outer) ?? 'null'));
}
