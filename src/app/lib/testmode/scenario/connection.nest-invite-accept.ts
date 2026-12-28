import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { NEST_ACCEPT_MARK } from '@/app/lib/testmode/partner-half';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { nestFetch, nestSignature2 } from '@/app/lib/nest/nest-auth';
import { openV2Answer, sealV2, type Seal2Key } from '@/app/lib/nest/nest-seal2';
import { inviteToNest } from '@/app/lib/nest/nest-invite';
import { getAccountSecret } from '@/app/auth/account-secret';
import { deriveNestByteMaterial } from '@/app/lib/nest/nest-byte-crypto';
import { getEudiHash } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';
import { partnerContact } from '@/app/lib/testmode/peer';
import { wireName } from '@/app/lib/shareable-name';

/**
 * 5739 (card 10 10.82, ceo 5739d way A): a Nest invitation the partner
 * ACCEPTS, as „Annehmen" does. Removing an active place never wipes it at
 * once — it leaves for 30 days and still counts against the five places of a
 * Nest process (10.81) — so this runs at most once per 30 days per test Nest:
 * `room` reads every own Nest's guest list and skips the rest while a marked
 * test place still leaves there (green, says until when); a marked place left
 * by a red run is cleared first (invited → withdrawn, active → removal
 * started, then skipped). `offer`: a place named and sent with the owner name
 * {@link NEST_ACCEPT_MARK} — the only offer the partner half accepts.
 * `active`: the partner claimed it, the Nest lists it `active`. `removed`: the
 * owner removes it, it leaves (`leavingUntil` about 30 days on). `guest2`
 * (6116ap, 10.93, Nest 1.80+): a v2 envelope sealed to the place's own key
 * (from the invitation) opens and reaches the place — the owner's sign-in is
 * refused there (inner 401) —, one sealed to a stranger's key gets 401. `kept` (10.81):
 * removing it again keeps the first end, it stays listed `active`. No own Nest,
 * or none with room: only `partner`. A red leaves no open place behind.
 */
export default scenarioOf({
  id: 'connection.nest-invite-accept',
  texts: {
    title: 'Nest-Einladung: Kontakt nimmt an, Platz wird danach entfernt',
    steps: {
      partner: 'Partner-Gerät ist Kontakt',
      room: 'eigenes Nest: kein Test-Platz der letzten 30 Tage, der noch geht',
      offer: 'eigenes Nest öffnet einen Platz zum Annehmen',
      active: 'Kontakt nimmt an, der Platz ist im Nest aktiv',
      guest2: 'Umschlag an den eigenen Schlüssel des Gast-Platzes erreicht den Platz, an einen fremden nicht',
      removed: 'der Platz geht wieder (30 Tage nur lesbar)',
      kept: 'nochmal entfernt: das Ende bleibt, der Platz steht bis dahin in der Liste',
    },
  },
  timeoutMs: 300_000,
  async run(ctx) {
    await whenCards();
    const p = await ctx.step('partner', () => partnerContact());
    const { identity } = getTestBridge();
    const secret = getAccountSecret();
    const eudiHash = getEudiHash();
    const call = async (url: string, method: string) => {
      if (!secret || !eudiHash) throw new Error('dieses Gerät hat kein Konto-Geheimnis');
      const mat = await deriveNestByteMaterial(eudiHash, secret);
      return nestFetch(url, { method, signal: AbortSignal.timeout(15_000) }, mat.authToken);
    };
    type Row = { id?: string; name?: string; state?: string; leavingUntil?: number | null };
    const guestsOf = async (base: string): Promise<Row[]> => {
      const res = await call(`${base}/nest/guests`, 'GET');
      if (!res.ok) throw new Error(`die Gästeliste des Nests antwortet ${res.status}`);
      return ((await res.json()) as { guests?: Row[] }).guests ?? [];
    };
    const rest = ['offer', 'active', 'removed', 'kept'];
    const skip = (why: string) => { for (const s of rest) ctx.skip(s, why); };
    const own = getNestByteTransport().getEndpoints().filter((ep) => !ep.guest).map((ep) => ep.url.replace(/\/+$/, ''));
    let go = false;
    await ctx.step('room', async () => {
      let leaving: number | null = null;
      let reached = 0;
      for (const base of own) {
        let rows: Row[];
        try { rows = await guestsOf(base); } catch { continue; }
        reached++;
        for (const r of rows.filter((x) => x.name === NEST_ACCEPT_MARK && x.id)) {
          if (r.leavingUntil != null) { leaving = Math.max(leaving ?? 0, Number(r.leavingUntil)); continue; }
          // Left by a red run: withdrawn (invited) or its removal started (active) — then it leaves.
          const res = await call(`${base}/nest/places/${encodeURIComponent(r.id as string)}`, 'DELETE');
          if (r.state === 'active' && res.ok) leaving = Math.max(leaving ?? 0, Date.now() + 30 * 86_400_000);
        }
      }
      if (!reached) { skip('kein eigenes Nest erreichbar'); return; }
      if (leaving != null) { skip(`ein Test-Platz geht dort noch bis ${new Date(leaving).toISOString().slice(0, 10)} — einmal in 30 Tagen`); return; }
      go = true;
    });
    if (!go) return;
    let offered: { base: string; placeId: string; deviceId: string; jwk: JsonWebKey } | null = null;
    await ctx.step('offer', async () => {
      const r = await inviteToNest({
        contactDeviceId: p.deviceId, name: NEST_ACCEPT_MARK, child: false, share: null,
        ownerName: wireName(NEST_ACCEPT_MARK), ownerDeviceId: identity.deviceId,
      });
      if (!r.ok) {
        if (r.reason === 'no_nest' || r.reason === 'full' || r.reason === 'over_limit' || r.reason === 'no_limit' || r.reason === 'no_own_disk') {
          for (const s of ['active', 'removed', 'kept']) ctx.skip(s, `kein Platz im eigenen Nest: ${r.reason}`);
          return;
        }
        throw new Error(`das eigene Nest öffnet keinen Platz: ${r.reason}`);
      }
      if (!(typeof r.invite.share === 'number' && r.invite.share > 0)) throw new Error('die Einladung trägt keinen Platz (Größe) für den Gast');
      offered = { base: r.invite.nest.replace(/\/+$/, ''), placeId: r.invite.placeId, deviceId: r.invite.deviceId, jwk: r.invite.publicKeyJwk };
    });
    if (!offered) return;
    const { base, placeId, deviceId: placeDeviceId, jwk: placeJwk } = offered as { base: string; placeId: string; deviceId: string; jwk: JsonWebKey };
    let removed = false;
    try {
      await ctx.step('active', async () => {
        const end = Date.now() + 180_000;
        let last = '?';
        while (Date.now() < end) {
          if (ctx.signal.aborted) throw new Error('abgebrochen');
          const row = (await guestsOf(base).catch(() => [] as Row[])).find((g) => g.id === placeId);
          last = row?.state ?? 'nicht in der Liste';
          if (row?.state === 'active') return;
          await new Promise((r) => setTimeout(r, 3000));
        }
        throw new Error(`${p.role} hat die Nest-Einladung nicht angenommen (Platz: ${last}, 180 s gewartet)`);
      });
      // 6116ap (10.93): the door opens a v2 envelope sealed to the guest place's
      // OWN key and hands it to that place — the owner's own v2 sign-in inside
      // is refused there (it is not the place's account); one sealed to a
      // stranger's key does not open at all. A Nest before 1.80: skipped.
      const health = await fetch(`${base}/nest/health`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.json() as Promise<{ version?: string }>).catch(() => null);
      const [maj, min] = String(health?.version ?? '').split('.').map(Number);
      if (!(maj > 1 || (maj === 1 && min >= 80))) ctx.skip('guest2', `das Nest kann das noch nicht (Version ${String(health?.version ?? '?')})`);
      else await ctx.step('guest2', async () => {
        if (!secret || !eudiHash) throw new Error('dieses Gerät hat kein Konto-Geheimnis');
        const mat = await deriveNestByteMaterial(eudiHash, secret);
        if (typeof placeJwk?.x !== 'string' || typeof placeJwk?.y !== 'string') throw new Error('die Einladung trägt keinen Schlüssel des Platzes');
        const send = async (to: Seal2Key) => {
          const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
          const sig2 = await nestSignature2(mat.authToken, 'GET', `${base}/nest/settings`);
          const v2 = await sealV2(to, { v: 2, id, method: 'GET', path: '/nest/settings', headers: { 'x-nest-sig2': sig2 } }, new Uint8Array(0));
          const res = await fetch(`${base}/nest/sealed`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: v2.sealed as BlobPart as BodyInit, signal: AbortSignal.timeout(15_000) });
          return { res, answerKey: v2.answerKey, id };
        };
        // 6116cv (10.93): a guest device learns its place's key from the open
        // health asked by the place's device id — the same key the invitation carries.
        const [hm, hn] = String(health?.version ?? '').split('.').map(Number);
        if (hm > 1 || (hm === 1 && hn >= 97)) {
          const ph = await fetch(`${base}/nest/health?place=${encodeURIComponent(placeDeviceId)}`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.json() as Promise<{ seal2?: Partial<Seal2Key> }>).catch(() => null);
          if (ph?.seal2?.deviceId !== placeDeviceId || ph.seal2.x !== placeJwk.x || ph.seal2.y !== placeJwk.y) throw new Error('die offene Auskunft nach der Kennung des Gast-Platzes nennt nicht dessen Schlüssel');
        }
        const atPlace = await send({ deviceId: placeDeviceId, x: placeJwk.x, y: placeJwk.y });
        if (atPlace.res.status !== 200) throw new Error(`das Nest öffnete den Umschlag an den Schlüssel des Gast-Platzes nicht (${atPlace.res.status})`);
        const opened = await openV2Answer(atPlace.answerKey, new Uint8Array(await atPlace.res.arrayBuffer()));
        if (!opened || opened.head.id !== atPlace.id) throw new Error('die Antwort des Gast-Platzes öffnet nicht');
        if (Number(opened.head.status) !== 401) throw new Error(`der Gast-Platz nahm die Anmeldung des Besitzers an (${String(opened.head.status)}) — der Umschlag ging nicht an den Platz`);
        const stranger = await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])).publicKey);
        const bad = await send({ deviceId: placeDeviceId, x: String(stranger.x), y: String(stranger.y) });
        if (bad.res.status !== 401) throw new Error(`ein Umschlag an einen fremden Schlüssel kam durch (${bad.res.status})`);
      });
      await ctx.step('removed', async () => {
        const res = await call(`${base}/nest/places/${encodeURIComponent(placeId)}`, 'DELETE');
        if (!res.ok) throw new Error(`das Nest nimmt den Platz nicht heraus: ${res.status}`);
        removed = true;
        const row = (await guestsOf(base)).find((g) => g.id === placeId);
        const left = row?.leavingUntil == null ? null : Number(row.leavingUntil) - Date.now();
        if (left == null || left < 29 * 86_400_000 || left > 31 * 86_400_000) throw new Error(`der Platz geht nicht für 30 Tage (${row ? String(row.leavingUntil) : 'nicht in der Liste'})`);
      });
      // 10.81: removing again keeps the first end (no new 30 days); the place stays listed until wiped.
      await ctx.step('kept', async () => {
        const first = (await guestsOf(base)).find((g) => g.id === placeId)?.leavingUntil ?? null;
        const res = await call(`${base}/nest/places/${encodeURIComponent(placeId)}`, 'DELETE');
        if (!res.ok) throw new Error(`das Nest nimmt den Platz beim zweiten Mal nicht an: ${res.status}`);
        const row = (await guestsOf(base)).find((g) => g.id === placeId);
        if (!row) throw new Error('der gehende Platz fehlt in der Gästeliste, bevor er gelöscht ist');
        if (row.state !== 'active') throw new Error(`der gehende Platz steht als „${String(row.state)}" statt „active" in der Liste`);
        if (first == null || row.leavingUntil !== first) throw new Error(`das zweite Entfernen verschiebt das Ende (${String(first)} → ${String(row.leavingUntil)})`);
      });
    } finally {
      // Never an open test place left behind: withdrawn (invited) or its removal started (active).
      if (!removed) await call(`${base}/nest/places/${encodeURIComponent(placeId)}`, 'DELETE').catch(() => null);
    }
  },
});
