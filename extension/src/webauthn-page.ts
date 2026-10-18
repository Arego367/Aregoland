/**
 * Passkeys on the PC (597cv): this script runs in the PAGE's own world (MAIN)
 * of every web page, before the page's scripts, and wraps
 * `navigator.credentials.get` and `.create`. It holds nothing — no vault, no
 * key: it hands a passkey request to the extension's content script (window
 * message, same window only) and waits for the answer.
 *
 * - `get` with `publicKey`: the extension answers when the vault has a passkey
 *   for this site and the person picks it in the extension's window
 *   („Anmelden"); otherwise (none, „Anders anmelden", window closed) the
 *   request goes on to the browser exactly as the page made it.
 * - `create`: the extension only reads (597al) — its window says that new
 *   passkeys are made on the phone and offers „An den Browser geben" (the
 *   request goes on to the browser unchanged) or „Abbrechen" (refused, as a
 *   browser refuses: `NotAllowedError`).
 *
 * The answer is a credential object the page can use like the browser's own
 * (`PublicKeyCredential` prototype, ArrayBuffers, `getClientExtensionResults`,
 * `toJSON`).
 */

(() => {
  const creds = navigator.credentials;
  if (!creds || (window as unknown as { __aregolandWebauthn?: boolean }).__aregolandWebauthn) return;
  (window as unknown as { __aregolandWebauthn?: boolean }).__aregolandWebauthn = true;

  const originalGet = creds.get.bind(creds);
  const originalCreate = creds.create.bind(creds);
  const TO_EXT = "aregoland-webauthn-request";
  const FROM_EXT = "aregoland-webauthn-answer";

  const b64url = (buf: BufferSource): string => {
    const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const fromB64url = (text: string): ArrayBuffer => {
    const s = atob(text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "="));
    return Uint8Array.from(s, (c) => c.charCodeAt(0)).buffer;
  };

  let seq = 0;
  function askExtension(message: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = `${Date.now()}-${++seq}-${Math.random().toString(36).slice(2)}`;
    return new Promise((resolve) => {
      const onAnswer = (ev: MessageEvent) => {
        if (ev.source !== window || ev.data?.type !== FROM_EXT || ev.data.id !== id) return;
        window.removeEventListener("message", onAnswer);
        resolve(ev.data as Record<string, unknown>);
      };
      window.addEventListener("message", onAnswer);
      window.postMessage({ ...message, type: TO_EXT, id }, window.location.origin);
    });
  }

  function credential(a: Record<string, string>): PublicKeyCredential {
    const response = {
      clientDataJSON: fromB64url(a.clientDataJSON),
      authenticatorData: fromB64url(a.authenticatorData),
      signature: fromB64url(a.signature),
      userHandle: a.userHandle ? fromB64url(a.userHandle) : null,
    };
    if (typeof AuthenticatorAssertionResponse !== "undefined") Object.setPrototypeOf(response, AuthenticatorAssertionResponse.prototype);
    for (const [k, v] of Object.entries(response)) Object.defineProperty(response, k, { value: v, enumerable: true });
    const cred = {};
    if (typeof PublicKeyCredential !== "undefined") Object.setPrototypeOf(cred, PublicKeyCredential.prototype);
    const props: Record<string, unknown> = {
      id: a.id,
      rawId: fromB64url(a.id),
      type: "public-key",
      authenticatorAttachment: "platform",
      response,
      getClientExtensionResults: () => ({}),
      toJSON: () => ({
        id: a.id,
        rawId: a.id,
        type: "public-key",
        authenticatorAttachment: "platform",
        clientExtensionResults: {},
        response: { clientDataJSON: a.clientDataJSON, authenticatorData: a.authenticatorData, signature: a.signature, userHandle: a.userHandle || null },
      }),
    };
    for (const [k, v] of Object.entries(props)) Object.defineProperty(cred, k, { value: v, enumerable: k !== "toJSON" && k !== "getClientExtensionResults" });
    return cred as PublicKeyCredential;
  }

  creds.get = async function get(options?: CredentialRequestOptions): Promise<Credential | null> {
    const pk = options?.publicKey;
    // Only passkey requests, and not the browser's own conditional (autofill) UI.
    if (!pk || options?.mediation === "conditional") return originalGet(options);
    try {
      const answer = await askExtension({
        kind: "get",
        rpId: pk.rpId ?? window.location.hostname,
        challenge: b64url(pk.challenge),
        allow: (pk.allowCredentials ?? []).map((c) => b64url(c.id)),
        userVerification: pk.userVerification ?? "preferred",
      });
      if (answer.ok && answer.credential) return credential(answer.credential as Record<string, string>);
    } catch {
      /* the extension is gone or failed — the browser takes over */
    }
    return originalGet(options);
  };

  creds.create = async function create(options?: CredentialCreationOptions): Promise<Credential | null> {
    const pk = options?.publicKey;
    if (pk) {
      let answer: Record<string, unknown> = {};
      try {
        answer = await askExtension({ kind: "create", rpId: pk.rp?.id ?? window.location.hostname });
      } catch {
        answer = {};
      }
      if (answer.cancel) throw new DOMException("The operation either timed out or was not allowed.", "NotAllowedError");
    }
    return originalCreate(options);
  };
})();
