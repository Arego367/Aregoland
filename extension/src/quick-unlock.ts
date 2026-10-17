/**
 * Windows Hello / Touch ID for the extension (597au, Aras 597as F3 = A) —
 * WebAuthn with the PRF extension, run in the extension's own page (the
 * window), never in a foreign page. The authenticator returns a secret only it
 * can make again; `sealed-store.ts` turns it into the second wrap of the data
 * key. Where the browser or the device has no PRF, quick unlock is simply not
 * offered and the PIN is the way (said in the window).
 */

const PRF_SALT = new TextEncoder().encode("aregoland-extension-quick-unlock/v1");

function b64url(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(text: string): Uint8Array {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "="));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/** Does this browser offer a platform authenticator with PRF at all? */
export async function quickUnlockAvailable(): Promise<boolean> {
  const PKC = (globalThis as { PublicKeyCredential?: typeof PublicKeyCredential }).PublicKeyCredential;
  if (!PKC?.isUserVerifyingPlatformAuthenticatorAvailable) return false;
  try {
    if (!(await PKC.isUserVerifyingPlatformAuthenticatorAvailable())) return false;
    const caps = await (PKC as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> }).getClientCapabilities?.();
    return caps ? caps["extension:prf"] !== false : true;
  } catch {
    return false;
  }
}

function prfResult(cred: PublicKeyCredential | null): Uint8Array | null {
  const ext = cred?.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } } | undefined;
  const first = ext?.prf?.results?.first;
  return first ? new Uint8Array(first) : null;
}

/** Register Windows Hello / Touch ID; returns the credential id and its PRF output, or null. */
export async function registerQuickUnlock(userId: string): Promise<{ credentialId: string; prf: Uint8Array } | null> {
  try {
    const cred = (await navigator.credentials.create({
      publicKey: {
        rp: { name: "Aregoland" },
        user: { id: new TextEncoder().encode(userId), name: "Aregoland", displayName: "Aregoland" },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
        extensions: { prf: { eval: { first: PRF_SALT } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    if (!cred) return null;
    // Some authenticators give the PRF result only on `get`, not on `create`.
    const prf = prfResult(cred) ?? (await assertQuickUnlock(b64url(cred.rawId)));
    return prf ? { credentialId: b64url(cred.rawId), prf } : null;
  } catch {
    return null;
  }
}

/** Ask Windows Hello / Touch ID; returns the PRF output, or null (cancelled, unavailable). */
export async function assertQuickUnlock(credentialId: string): Promise<Uint8Array | null> {
  try {
    const cred = (await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: "public-key", id: unb64url(credentialId) as BufferSource }],
        userVerification: "required",
        extensions: { prf: { eval: { first: PRF_SALT } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    return prfResult(cred);
  } catch {
    return null;
  }
}
