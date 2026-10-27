/**
 * Identity signature vectors (N2, 3642o, card 2 rest part 4, 3906d): the
 * joined key's proof of a device pairing (1989y: the joining device signs
 * `joinedKeyProofData` with the key it names) and how a signature in the
 * WebAuthn hull `WA1:` is read — its DER signature in every spelling
 * (3642ag item 7: strict DER, one spelling per signature) —, written by the
 * web app's own functions `joinedKeyHolds` (`device-pairing.ts`) and
 * `verifyAnyIdentitySignature` (`crypto.ts`).
 *
 * Signatures are random, so they are made once with WebCrypto and fixed here:
 * a software key's signature, a foreign key's, and one WebAuthn assertion in
 * six DER spellings of the same value.
 *
 * Since 3906d the joined key's check runs in the core's account card (part
 * `pairing`), and the web reads a `WA1:` DER signature by the core's strict
 * rule (part `signature`, start module). The spellings the web took before
 * and no longer takes are named on card 2 („Core module", part 4); every
 * other answer is as before (`core/tests/vectors_account_signatures.rs`).
 */
const S = {"scanner": "0123456789abcdef01234567", "target": "fedcba9876543210fedcba98", "id": "c448883aa8a1d5eb36ff14e4", "key": {"kty": "EC", "crv": "P-256", "x": "9zD6PI5d5e0FOj769UnMHPOKgHVX0Z73WkE44n8Sd5w", "y": "oBOM4xNcdxwDa7MWtaTKZS2cMtNlhZwoeUpZBPIa_78", "ext": true}, "other": {"kty": "EC", "crv": "P-256", "x": "gnIGiDbRu47ij_uYbGUDMXKiS48taF3H3Eox668_9FA", "y": "g4lGnD7dlhTlf5oYLjCX8jcgq20eHu0Yiuab3s4BaE4", "ext": true}, "data": "aregoland/device-add-joined-key/v1|0123456789abcdef01234567|fedcba9876543210fedcba98|c448883aa8a1d5eb36ff14e4", "raw": "3VqoTjVu+4s29kcLDsbJPhI7hxUxCQE4ACI/7BJVBaw9ctx6G0d5kul4vc4+BiDqjVyeeoyXwSokxIVDoXz+ag==", "foreign": "PMOKr2aC6iYui5b7rL7+Hz6MTXQZv+jy/k1zqDbwC1fM8/AETQFlt/hr1xFyW/fbGkziVFAqDRO+rykDrHu43Q==", "hulls": {"minimal": "WA1:eyJzIjoiTUVVQ0lBeHVTWFpQQ3V2S2p1Y05iZWhaY1dLcFRSM04xakN5N1pMaHhUNzZmMW1HQWlFQTBOMXRPaHVHTnp0U2pqZWF5WVdSTEZJNG5BaWp0N0h3V0ExdlA1WS1Fc2siLCJhIjoiaHlBd2lESHNLYUwxbnZvN3NsenRzRExsSDNscTNEQS0wTDF4dl9IR21sd0JBQUFBQnciLCJjIjoiZXlKMGVYQmxJam9pZDJWaVlYVjBhRzR1WjJWMElpd2lZMmhoYkd4bGJtZGxJam9pT0VkSlZtNDRiRlJqU2pnNE5GVXhWM1pCVldoSlFrUTJYMFZNZUdwcE5rWTNNVWc0YkhSVFJWbERkeUlzSW05eWFXZHBiaUk2SW1oMGRIQnpPaTh2WVhKbFoyOXNZVzVrTG1WMUluMCJ9", "longFormLength": "WA1:eyJzIjoiTUlGRkFpQU1ia2wyVHdycnlvN25EVzNvV1hGaXFVMGR6ZFl3c3UyUzRjVS0tbjlaaGdJaEFORGRiVG9iaGpjN1VvNDNtc21Ga1N4U09Kd0lvN2V4OEZnTmJ6LVdQaExKIiwiYSI6Imh5QXdpREhzS2FMMW52bzdzbHp0c0RMbEgzbHEzREEtMEwxeHZfSEdtbHdCQUFBQUJ3IiwiYyI6ImV5SjBlWEJsSWpvaWQyVmlZWFYwYUc0dVoyVjBJaXdpWTJoaGJHeGxibWRsSWpvaU9FZEpWbTQ0YkZSalNqZzRORlV4VjNaQlZXaEpRa1EyWDBWTWVHcHBOa1kzTVVnNGJIUlRSVmxEZHlJc0ltOXlhV2RwYmlJNkltaDBkSEJ6T2k4dllYSmxaMjlzWVc1a0xtVjFJbjAifQ", "trailingByte": "WA1:eyJzIjoiTUVVQ0lBeHVTWFpQQ3V2S2p1Y05iZWhaY1dLcFRSM04xakN5N1pMaHhUNzZmMW1HQWlFQTBOMXRPaHVHTnp0U2pqZWF5WVdSTEZJNG5BaWp0N0h3V0ExdlA1WS1Fc2tBIiwiYSI6Imh5QXdpREhzS2FMMW52bzdzbHp0c0RMbEgzbHEzREEtMEwxeHZfSEdtbHdCQUFBQUJ3IiwiYyI6ImV5SjBlWEJsSWpvaWQyVmlZWFYwYUc0dVoyVjBJaXdpWTJoaGJHeGxibWRsSWpvaU9FZEpWbTQ0YkZSalNqZzRORlV4VjNaQlZXaEpRa1EyWDBWTWVHcHBOa1kzTVVnNGJIUlRSVmxEZHlJc0ltOXlhV2RwYmlJNkltaDBkSEJ6T2k4dllYSmxaMjlzWVc1a0xtVjFJbjAifQ", "paddedR": "WA1:eyJzIjoiTUVZQ0lRQU1ia2wyVHdycnlvN25EVzNvV1hGaXFVMGR6ZFl3c3UyUzRjVS0tbjlaaGdJaEFORGRiVG9iaGpjN1VvNDNtc21Ga1N4U09Kd0lvN2V4OEZnTmJ6LVdQaExKIiwiYSI6Imh5QXdpREhzS2FMMW52bzdzbHp0c0RMbEgzbHEzREEtMEwxeHZfSEdtbHdCQUFBQUJ3IiwiYyI6ImV5SjBlWEJsSWpvaWQyVmlZWFYwYUc0dVoyVjBJaXdpWTJoaGJHeGxibWRsSWpvaU9FZEpWbTQ0YkZSalNqZzRORlV4VjNaQlZXaEpRa1EyWDBWTWVHcHBOa1kzTVVnNGJIUlRSVmxEZHlJc0ltOXlhV2RwYmlJNkltaDBkSEJ6T2k4dllYSmxaMjlzWVc1a0xtVjFJbjAifQ", "wrongSeqLength": "WA1:eyJzIjoiTUVFQ0lBeHVTWFpQQ3V2S2p1Y05iZWhaY1dLcFRSM04xakN5N1pMaHhUNzZmMW1HQWlFQTBOMXRPaHVHTnp0U2pqZWF5WVdSTEZJNG5BaWp0N0h3V0ExdlA1WS1Fc2siLCJhIjoiaHlBd2lESHNLYUwxbnZvN3NsenRzRExsSDNscTNEQS0wTDF4dl9IR21sd0JBQUFBQnciLCJjIjoiZXlKMGVYQmxJam9pZDJWaVlYVjBhRzR1WjJWMElpd2lZMmhoYkd4bGJtZGxJam9pT0VkSlZtNDRiRlJqU2pnNE5GVXhWM1pCVldoSlFrUTJYMFZNZUdwcE5rWTNNVWc0YkhSVFJWbERkeUlzSW05eWFXZHBiaUk2SW1oMGRIQnpPaTh2WVhKbFoyOXNZVzVrTG1WMUluMCJ9", "negativeS": "WA1:eyJzIjoiTUVRQ0lBeHVTWFpQQ3V2S2p1Y05iZWhaY1dLcFRSM04xakN5N1pMaHhUNzZmMW1HQWlEUTNXMDZHNFkzTzFLT041ckpoWkVzVWppY0NLTzNzZkJZRFc4X2xqNFN5USIsImEiOiJoeUF3aURIc0thTDFudm83c2x6dHNETGxIM2xxM0RBLTBMMXh2X0hHbWx3QkFBQUFCdyIsImMiOiJleUowZVhCbElqb2lkMlZpWVhWMGFHNHVaMlYwSWl3aVkyaGhiR3hsYm1kbElqb2lPRWRKVm00NGJGUmpTamc0TkZVeFYzWkJWV2hKUWtRMlgwVk1lR3BwTmtZM01VZzRiSFJUUlZsRGR5SXNJbTl5YVdkcGJpSTZJbWgwZEhCek9pOHZZWEpsWjI5c1lXNWtMbVYxSW4wIn0"}};

type Step = Record<string, unknown> & { op: string };

const H = S.hulls as Record<string, string>;
const STEPS: Step[] = [
  { op: 'joined', scanner: S.scanner, target: S.target, joined: S.id, key: S.key, proof: S.raw },
  { op: 'joined', scanner: S.scanner, target: S.target, joined: S.id, key: S.key, proof: S.foreign },
  { op: 'joined', scanner: S.scanner, target: S.target, joined: S.id, key: S.other, proof: S.raw },
  { op: 'joined', scanner: S.target, target: S.scanner, joined: S.id, key: S.key, proof: S.raw },
  { op: 'joined', scanner: S.scanner, target: S.target, joined: S.scanner, key: S.key, proof: S.raw },
  ...Object.entries(H).map(([spelling, proof]) => ({ op: 'joined', spelling, scanner: S.scanner, target: S.target, joined: S.id, key: S.key, proof })),
  ...[undefined, null, 5, '', 'x', 'WA1:', 'WA1:e30', S.raw.slice(0, -4), `${S.raw}AAAA`, 'A'.repeat(1 << 16), ['x']].map((proof) => ({ op: 'joined', scanner: S.scanner, target: S.target, joined: S.id, key: S.key, proof })),
  ...[null, 'key', {}, { kty: 'EC', crv: 'P-256', x: S.key.x }, { ...S.key, y: S.other.y }, { ...S.key, crv: 'P-384' }].map((key) => ({ op: 'joined', scanner: S.scanner, target: S.target, joined: S.id, key, proof: S.raw })),
  ...Object.entries(H).map(([spelling, sig]) => ({ op: 'verifyAny', spelling, key: S.key, sig, data: S.data })),
  ...Object.entries(H).map(([spelling, sig]) => ({ op: 'verifyAny', spelling, key: S.key, sig, data: `${S.data}x` })),
  { op: 'verifyAny', key: S.key, sig: S.raw, data: S.data },
  { op: 'verifyAny', key: S.other, sig: H.minimal, data: S.data },
];

export async function build() {
  // The cards module first (the pairing part is there), outside the seeded stand-ins.
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const D = await import('../../../src/app/lib/device-pairing');
  const C = await import('../../../src/app/auth/crypto');
  const steps = [];
  for (const step of STEPS) {
    let ret: unknown = null;
    let error: string | null = null;
    try {
      ret = step.op === 'joined'
        ? await D.joinedKeyHolds(step.scanner as string, step.target as string, step.joined as string, step.key, step.proof)
        : await C.verifyAnyIdentitySignature(step.key as JsonWebKey, step.sig as string, step.data as string);
    } catch {
      error = 'threw';
    }
    const args = Object.fromEntries(Object.entries(step).filter(([k]) => k !== 'op'));
    steps.push({ ...step, wire: JSON.stringify(args) ?? null, ret, error });
  }
  return { about: "the joined key's proof and the WebAuthn hull's DER signature (card 2, 3906d)", steps };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!doc.steps.some((s) => s.op === 'joined' && s.ret === true)) problems.push('account-signatures: no joined key held');
  if (!doc.steps.some((s) => s.op === 'verifyAny' && s.spelling === 'minimal' && s.ret === true)) problems.push('account-signatures: the minimal DER spelling does not verify');
  return problems;
}
