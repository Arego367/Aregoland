/* tslint:disable */
/* eslint-disable */

export class AppCore {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * [`Self::act`] for a card whose answer IS a text (card 0's part
     * `delivery`, 4454u): that text as it is, not quoted once more — a large
     * answer is then parsed once by the caller, not twice.
     */
    actText(card: number, action: string): string;
    /**
     * Runs one action (JSON) of the card; its outcome as JSON.
     */
    act(card: number, action: string): string;
    /**
     * The card numbers the core carries.
     */
    cards(): Uint8Array;
    /**
     * `world`: `"real"` (live) or `"test"` (dev); `store`: the four
     * functions of the web's store door.
     */
    constructor(world: string, store: any);
    /**
     * Answers one question (JSON) of the card's rules, as JSON.
     */
    query(card: number, q: string): string;
    /**
     * The card's read model as JSON.
     */
    read(card: number): string;
    /**
     * `f(cardNumber)` after every change a module made; the number cancels it.
     */
    subscribe(f: Function): number;
    unsubscribe(id: number): void;
}

export class OlmAccount {
    free(): void;
    [Symbol.dispose](): void;
    createInboundSession(their_identity_key: string, pre_key_body: Uint8Array): OlmInbound;
    createOutboundSession(identity_key: string, fallback_key: string): OlmSession;
    curve25519Key(): string;
    ed25519Key(): string;
    fallbackKey(): string | undefined;
    static fromPickle(pickle: string, key: Uint8Array): OlmAccount;
    generateFallbackKey(): string | undefined;
    constructor();
    pickle(key: Uint8Array): string;
    sign(message: Uint8Array): string;
}

export class OlmEncrypted {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    body: Uint8Array;
    messageType: number;
}

export class OlmInbound {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * The new session; taken once.
     */
    takeSession(): OlmSession | undefined;
    plaintext: Uint8Array;
}

export class OlmSession {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    decrypt(message_type: number, body: Uint8Array): Uint8Array;
    encrypt(plaintext: Uint8Array): OlmEncrypted;
    static fromPickle(pickle: string, key: Uint8Array): OlmSession;
    matchesPreKey(pre_key_body: Uint8Array): boolean;
    pickle(key: Uint8Array): string;
    sessionId(): string;
}

/**
 * One call's state machine (`CallMachine` of `call-machine.ts`).
 */
export class P2pCallMachine {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * `act(event)`: the commands, in their order. An event of no known shape is refused.
     */
    act(event: string): string;
    constructor();
    read(): string;
    setDeviceIds(local: string, peer: string): void;
}

/**
 * One house call's state machine (`SpaceCallMachine` of `space-call-machine.ts`).
 */
export class P2pHouseCallMachine {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * `act(event)`: the commands, in their order. An event of no known shape is refused.
     */
    act(event: string): string;
    constructor();
    read(): string;
}

/**
 * Which way a frame opens (`LineFrame` of `p2p-receive.ts`); the envelope of
 * a text frame as JSON text.
 */
export class P2pLineFrame {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    body: Uint8Array;
    frameType: number;
    kind: string;
    olmType: number;
    outer: string;
    packed: boolean;
}

/**
 * A peer's `ek`, read (`importECDHPublicKey`).
 */
export class P2pPeerKey {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * From the JSON text of the `ek` JWK.
     */
    static fromJwk(jwk: string): P2pPeerKey;
}

/**
 * A line's AES-256-GCM key (`deriveSessionKey`). It never leaves the core:
 * the web held it as a non-extractable CryptoKey before, and nothing here
 * hands its bytes out.
 */
export class P2pSessionKey {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * `decryptMessage`.
     */
    decryptText(encoded: string): string;
    /**
     * From this side's ephemeral private key (JWK member `d`) and the peer's `ek`.
     */
    static derive(own_d: string, peer: P2pPeerKey): P2pSessionKey;
    /**
     * `encryptMessage`: base64(iv ‖ ct ‖ tag), a fresh IV each time.
     */
    encryptText(plaintext: string): string;
    /**
     * The ECDH frame of `encryptForRelay`: `{"t":…,"ct":…}`, `{"ct":…}` untagged.
     */
    sealFrame(app_type: string | null | undefined, plaintext: string): string;
}

export class WireFrameParts {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    body: Uint8Array;
    frameType: number;
}

export class WireUnpacked {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    get appType(): string | undefined;
    set appType(value: string | null | undefined);
    text: Uint16Array;
}

/**
 * `houseIceFrame(spaceId, targetId, sealed)`: the sealed object as JSON text
 * — there is no plain candidate (3887).
 */
export function houseIceFrame(space: string | null | undefined, target: string, sealed: string): string;

/**
 * `readHouseSignal(msg)`, the frame as JSON text: the read as JSON text in
 * the web's shape (`HouseSignal` of `p2p-signal.ts`).
 */
export function houseReadSignal(text: string): string;

/**
 * `houseSdpFrame(spaceId, targetId, sdpType, sealed)`: the sealed object as
 * JSON text — there is no plain SDP (3887).
 */
export function houseSdpFrame(space: string | null | undefined, target: string, kind: string, sealed: string): string;

/**
 * `openHouseSignal(key, sealed)`, the sealed object as JSON text.
 */
export function houseSignalOpen(key: Uint8Array, sealed: string): string;

/**
 * `sealHouseSignal(key, plaintext)`: `{v,iv,ct}` as JSON text.
 */
export function houseSignalSeal(key: Uint8Array, plaintext: string): string;

/**
 * `callSignalText(signal)`, the signal as JSON text.
 */
export function p2pCallSignalText(signal: string): string;

/**
 * `ecdhCiphertext(line, outer)`, the envelope as JSON text.
 */
export function p2pEcdhCiphertext(signal_proven: boolean, session_key: boolean, signal_session: boolean, outer: string): string;

/**
 * `iceFrame(candidate)`, the candidate as JSON text.
 */
export function p2pIceFrame(candidate: string): string;

/**
 * `idPayload(identityPayload, parts)`.
 */
export function p2pIdPayload(identity: string, signal_capable: boolean, over_signal: boolean, own: boolean, name_visible: boolean, bundle?: string | null, mls_pool?: string | null, mls_legacy?: string | null): string;

/**
 * `openedOlmText(plain)` as `{"text"?,"innerMsg"}`.
 */
export function p2pOpenedOlmText(plain: Uint8Array): string;

/**
 * `openedPacked(plain)` as `{"text","innerMsg"}`.
 */
export function p2pOpenedPacked(plain: Uint8Array): string;

/**
 * `openedSignalText(decrypted, outer)` as `{"text"?,"innerMsg"}`, the envelope as JSON text.
 */
export function p2pOpenedSignalText(decrypted: string, outer: string): string;

/**
 * `readCallSignal(text)`: the signal as JSON text, `undefined` when it is none.
 */
export function p2pReadCallSignal(text: string): string | undefined;

/**
 * `readIdCaps(text)`: the caps as JSON text.
 */
export function p2pReadIdCaps(text: string): string;

/**
 * `readLineFrame(bytes)`.
 */
export function p2pReadLineBinary(bytes: Uint8Array): P2pLineFrame;

/**
 * `readLineFrame(text)`.
 */
export function p2pReadLineText(text: string): P2pLineFrame;

/**
 * `readRoomSignal(msg)`, the frame as JSON text: the read as JSON text in
 * the web's shape (`RoomSignal` of `p2p-signal.ts`; the `ek` is not in it —
 * the adapter takes it from the frame with `P2pPeerKey.fromJwk`, which reads
 * it by the same rule).
 */
export function p2pReadRoomSignal(text: string): string;

/**
 * `relayFrame(type, payload)`.
 */
export function p2pRelayFrame(kind: string, payload: string): string;

/**
 * `reofferFrame()`.
 */
export function p2pReofferFrame(): string;

/**
 * `sdpFrame(type, sdp, ek, signalCapable)`, the `ek` as JSON text.
 */
export function p2pSdpFrame(kind: string, sdp: string, ek: string, signal_capable: boolean): string;

export function preKeyIdentityKey(body: Uint8Array): string;

export function verifyEd25519(key: string, message: Uint8Array, signature: string): boolean;

/**
 * `decodeFrame(bytes)`.
 */
export function wireDecodeFrame(bytes: Uint8Array): WireFrameParts;

/**
 * `encodeFrame(type, body)`: the type must be a whole number 0..=255.
 */
export function wireEncodeFrame(frame_type: number, body: Uint8Array): Uint8Array;

/**
 * `olmFrameType(olmType)`.
 */
export function wireOlmFrameType(olm_type: number): number;

/**
 * `olmTypeOfFrame(frameType)`: `undefined` for a Signal frame.
 */
export function wireOlmTypeOfFrame(frame_type: number): number | undefined;

/**
 * `packPlaintext(text, appType)`.
 */
export function wirePack(text: Uint16Array, app_type: Uint16Array): Uint8Array;

/**
 * `packPlaintextChecked(text, appType)`: `undefined` where the proof on the
 * whole fails.
 */
export function wirePackChecked(text: Uint16Array, app_type: Uint16Array): Uint8Array | undefined;

/**
 * `unpackPlaintext(bytes)`.
 */
export function wireUnpack(bytes: Uint8Array): WireUnpacked;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_appcore_free: (a: number, b: number) => void;
    readonly __wbg_get_olmencrypted_body: (a: number, b: number) => void;
    readonly __wbg_get_olmencrypted_messageType: (a: number) => number;
    readonly __wbg_get_olminbound_plaintext: (a: number, b: number) => void;
    readonly __wbg_get_p2plineframe_body: (a: number, b: number) => void;
    readonly __wbg_get_p2plineframe_frameType: (a: number) => number;
    readonly __wbg_get_p2plineframe_kind: (a: number, b: number) => void;
    readonly __wbg_get_p2plineframe_olmType: (a: number) => number;
    readonly __wbg_get_p2plineframe_outer: (a: number, b: number) => void;
    readonly __wbg_get_p2plineframe_packed: (a: number) => number;
    readonly __wbg_get_wireframeparts_body: (a: number, b: number) => void;
    readonly __wbg_get_wireframeparts_frameType: (a: number) => number;
    readonly __wbg_get_wireunpacked_appType: (a: number, b: number) => void;
    readonly __wbg_get_wireunpacked_text: (a: number, b: number) => void;
    readonly __wbg_olmaccount_free: (a: number, b: number) => void;
    readonly __wbg_olmencrypted_free: (a: number, b: number) => void;
    readonly __wbg_olminbound_free: (a: number, b: number) => void;
    readonly __wbg_olmsession_free: (a: number, b: number) => void;
    readonly __wbg_p2pcallmachine_free: (a: number, b: number) => void;
    readonly __wbg_p2phousecallmachine_free: (a: number, b: number) => void;
    readonly __wbg_p2plineframe_free: (a: number, b: number) => void;
    readonly __wbg_p2ppeerkey_free: (a: number, b: number) => void;
    readonly __wbg_p2psessionkey_free: (a: number, b: number) => void;
    readonly __wbg_set_olmencrypted_body: (a: number, b: number, c: number) => void;
    readonly __wbg_set_olmencrypted_messageType: (a: number, b: number) => void;
    readonly __wbg_set_olminbound_plaintext: (a: number, b: number, c: number) => void;
    readonly __wbg_set_p2plineframe_body: (a: number, b: number, c: number) => void;
    readonly __wbg_set_p2plineframe_frameType: (a: number, b: number) => void;
    readonly __wbg_set_p2plineframe_kind: (a: number, b: number, c: number) => void;
    readonly __wbg_set_p2plineframe_olmType: (a: number, b: number) => void;
    readonly __wbg_set_p2plineframe_outer: (a: number, b: number, c: number) => void;
    readonly __wbg_set_p2plineframe_packed: (a: number, b: number) => void;
    readonly __wbg_set_wireframeparts_body: (a: number, b: number, c: number) => void;
    readonly __wbg_set_wireframeparts_frameType: (a: number, b: number) => void;
    readonly __wbg_set_wireunpacked_appType: (a: number, b: number, c: number) => void;
    readonly __wbg_set_wireunpacked_text: (a: number, b: number, c: number) => void;
    readonly __wbg_wireframeparts_free: (a: number, b: number) => void;
    readonly __wbg_wireunpacked_free: (a: number, b: number) => void;
    readonly appcore_act: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly appcore_actText: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly appcore_cards: (a: number, b: number) => void;
    readonly appcore_new: (a: number, b: number, c: number, d: number) => void;
    readonly appcore_query: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly appcore_read: (a: number, b: number, c: number) => void;
    readonly appcore_subscribe: (a: number, b: number) => number;
    readonly appcore_unsubscribe: (a: number, b: number) => void;
    readonly houseIceFrame: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly houseReadSignal: (a: number, b: number, c: number) => void;
    readonly houseSdpFrame: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly houseSignalOpen: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly houseSignalSeal: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly olmaccount_createInboundSession: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly olmaccount_createOutboundSession: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly olmaccount_curve25519Key: (a: number, b: number) => void;
    readonly olmaccount_ed25519Key: (a: number, b: number) => void;
    readonly olmaccount_fallbackKey: (a: number, b: number) => void;
    readonly olmaccount_fromPickle: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly olmaccount_generateFallbackKey: (a: number, b: number) => void;
    readonly olmaccount_new: () => number;
    readonly olmaccount_pickle: (a: number, b: number, c: number, d: number) => void;
    readonly olmaccount_sign: (a: number, b: number, c: number, d: number) => void;
    readonly olminbound_takeSession: (a: number) => number;
    readonly olmsession_decrypt: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly olmsession_encrypt: (a: number, b: number, c: number, d: number) => void;
    readonly olmsession_fromPickle: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly olmsession_matchesPreKey: (a: number, b: number, c: number) => number;
    readonly olmsession_pickle: (a: number, b: number, c: number, d: number) => void;
    readonly olmsession_sessionId: (a: number, b: number) => void;
    readonly p2pCallSignalText: (a: number, b: number, c: number) => void;
    readonly p2pEcdhCiphertext: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly p2pIceFrame: (a: number, b: number, c: number) => void;
    readonly p2pIdPayload: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number) => void;
    readonly p2pOpenedOlmText: (a: number, b: number, c: number) => void;
    readonly p2pOpenedPacked: (a: number, b: number, c: number) => void;
    readonly p2pOpenedSignalText: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly p2pReadCallSignal: (a: number, b: number, c: number) => void;
    readonly p2pReadIdCaps: (a: number, b: number, c: number) => void;
    readonly p2pReadLineBinary: (a: number, b: number, c: number) => void;
    readonly p2pReadLineText: (a: number, b: number, c: number) => void;
    readonly p2pReadRoomSignal: (a: number, b: number, c: number) => void;
    readonly p2pRelayFrame: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly p2pReofferFrame: (a: number) => void;
    readonly p2pSdpFrame: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly p2pcallmachine_act: (a: number, b: number, c: number, d: number) => void;
    readonly p2pcallmachine_new: () => number;
    readonly p2pcallmachine_read: (a: number, b: number) => void;
    readonly p2pcallmachine_setDeviceIds: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly p2phousecallmachine_act: (a: number, b: number, c: number, d: number) => void;
    readonly p2phousecallmachine_new: () => number;
    readonly p2phousecallmachine_read: (a: number, b: number) => void;
    readonly p2ppeerkey_fromJwk: (a: number, b: number, c: number) => void;
    readonly p2psessionkey_decryptText: (a: number, b: number, c: number, d: number) => void;
    readonly p2psessionkey_derive: (a: number, b: number, c: number, d: number) => void;
    readonly p2psessionkey_encryptText: (a: number, b: number, c: number, d: number) => void;
    readonly p2psessionkey_sealFrame: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly preKeyIdentityKey: (a: number, b: number, c: number) => void;
    readonly verifyEd25519: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly wireDecodeFrame: (a: number, b: number, c: number) => void;
    readonly wireEncodeFrame: (a: number, b: number, c: number, d: number) => void;
    readonly wireOlmFrameType: (a: number, b: number) => void;
    readonly wireOlmTypeOfFrame: (a: number) => number;
    readonly wirePack: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly wirePackChecked: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly wireUnpack: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export: (a: number, b: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_export3: (a: number) => void;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export4: (a: number, b: number, c: number) => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
