import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { isTauri } from '@/app/lib/tauri-bridge';
import { appStorageGet, appStorageList, isAppStorageAvailable } from '@/app/lib/native/app-storage';
import { IDB_MIRROR_PREFIX, MIRROR_PLUGIN, isMirrorSealUnavailable } from '@/app/lib/native/idb-mirror';
import { MIRROR_PREFIX } from '@/app/lib/native/storage-mirror';
import { HANDOVER_FORMAT, HANDOVER_INDEX_FILE, HANDOVER_PREFIX, checkHandover, flushHandover } from '@/app/lib/native/handover';
import { pollFor } from '@/app/lib/testmode/scenario-shared';

/** Does a stored file carry the handover's plaintext (the index's format name, a segment line)? */
function looksPlain(bytes: Uint8Array): boolean {
  const text = new TextDecoder('latin1').decode(bytes);
  return text.includes(`"${HANDOVER_FORMAT}"`) || text.includes('{"k":');
}

const NATIVE_HANDOVER_TIMEOUT_MS = 120_000;

/** Part bytes the run opens and checks; the rest only has to be there (3707). */
const HANDOVER_CHECK_PART_BYTES = 8 * 1024 * 1024;

/**
 * 3501 (cards 0.12, 0.13, 0.91, 0.132): the mirrors and the handover file in
 * the app's own store. The start brought nothing back with an error (0.12,
 * 0.13); the localStorage mirror holds files (0.12); the shell answers
 * `mirror_seal` as the contract says (0.91) — sealed bytes that do not carry
 * the probe and open back to it, or „no key store" (the test world on the
 * Kotlin shell, the Linux app); with no key store neither the IndexedDB
 * mirror nor the handover keeps a file (0.13, 0.132); with one, the handover
 * index is there, no file of it is plaintext, and it opens with every count
 * and digest holding — of the media parts the smallest 8 MB opened, the rest
 * only there (3707: reading all of them took longer than the run on an
 * emulator full of media). Browser: nothing to check.
 */
export default scenarioOf({
  id: 'connection.native-handover',
  texts: {
    title: 'Spiegel und Übergabe-Datei',
    steps: {
      boot: 'Start ohne Rückholungs-Fehler',
      mirror: 'Spiegel des Browser-Speichers liegt',
      seal: 'Hülle versiegelt oder hat keinen Schlüsselspeicher',
      files: 'Keine Datei im Klartext',
      open: 'Übergabe öffnet, Prüfsummen stimmen',
    },
  },
  timeoutMs: NATIVE_HANDOVER_TIMEOUT_MS,
  async run(ctx) {
    if (!isTauri() || !isAppStorageAvailable()) return;
    const started = Date.now();
    await ctx.step('boot', async () => {
      if (window.__aregolandRestoreFailed) throw new Error('Rückholung des Browser-Speichers beim Start fehlgeschlagen');
      if (window.__aregolandIdbRestoreFailed) throw new Error('Rückholung der Schlüssel-Datenbanken beim Start fehlgeschlagen');
    });
    await ctx.step('mirror', async () => {
      if (localStorage.length === 0) return;
      const ok = await pollFor(async () => (await appStorageList(MIRROR_PREFIX)).length > 0, 20_000, ctx.signal);
      if (!ok) throw new Error(`kein Spiegel unter ${MIRROR_PREFIX}/, obwohl der Browser-Speicher ${localStorage.length} Einträge hat`);
    });
    const sealed = await ctx.step('seal', async () => {
      const { invoke } = await import('@tauri-apps/api/core');
      const probe = `Übergabeprobe ${Date.now()}`;
      const plain = new TextEncoder().encode(probe);
      let r: { dataB64?: string } | undefined;
      try {
        r = await invoke<{ dataB64?: string }>(`plugin:${MIRROR_PLUGIN}|mirror_seal`, { dataB64: btoa(String.fromCharCode(...plain)) });
      } catch (err) {
        if (isMirrorSealUnavailable(err)) return false;
        throw new Error(`mirror_seal: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (typeof r?.dataB64 !== 'string' || !r.dataB64) throw new Error('mirror_seal gab nichts zurück');
      if (atob(r.dataB64).includes('bergabeprobe')) throw new Error('die versiegelten Bytes tragen den Klartext');
      const back = await invoke<{ dataB64?: string }>(`plugin:${MIRROR_PLUGIN}|mirror_open`, { dataB64: r.dataB64 });
      const got = typeof back?.dataB64 === 'string' ? new TextDecoder().decode(Uint8Array.from(atob(back.dataB64), (c) => c.charCodeAt(0))) : null;
      if (got !== probe) throw new Error(`mirror_open gab ${JSON.stringify(got)} statt der Probe`);
      return true;
    });
    await ctx.step('files', async () => {
      if (!sealed) {
        // No key store: no file of either may lie here (3406); the handover sweeps one from before at its first pass.
        const gone = await pollFor(async () =>
          (await appStorageList(HANDOVER_PREFIX)).length === 0 && (await appStorageList(IDB_MIRROR_PREFIX)).length === 0, 45_000, ctx.signal);
        if (!gone) {
          const left = [...await appStorageList(HANDOVER_PREFIX), ...await appStorageList(IDB_MIRROR_PREFIX)];
          throw new Error(`ohne Schlüsselspeicher liegen trotzdem ${left.length} Dateien: ${left.slice(0, 5).join(', ')}`);
        }
        return;
      }
      // The full pass runs 30 s after start.
      const there = await pollFor(async () => (await appStorageGet(HANDOVER_INDEX_FILE)) !== null, 45_000, ctx.signal);
      if (!there) throw new Error(`kein ${HANDOVER_INDEX_FILE}, obwohl die Hülle versiegeln kann`);
      const files = (await appStorageList(HANDOVER_PREFIX)).filter((f) => f === HANDOVER_INDEX_FILE || f.startsWith(`${HANDOVER_PREFIX}/s/`));
      for (const f of files) {
        const bytes = await appStorageGet(f);
        if (bytes && looksPlain(bytes)) throw new Error(`${f} liegt im Klartext`);
      }
    });
    if (!sealed) return;
    await ctx.step('open', async () => {
      // 3707: each half within what is left of the run, so a slow one names itself instead of the runner's timeout.
      const left = () => started + NATIVE_HANDOVER_TIMEOUT_MS - 5_000 - Date.now();
      const flushed = await Promise.race([
        flushHandover().then(() => true),
        new Promise<false>((r) => setTimeout(() => r(false), Math.max(0, left() / 2))),
      ]);
      if (!flushed) throw new Error(`der laufende Durchgang der Übergabe ist nach ${Math.round((Date.now() - started) / 1000)} s Lauf nicht fertig`);
      // A pass running beside the read may sweep a segment it read the index for: once more after it.
      let content: Awaited<ReturnType<typeof checkHandover>> = null;
      for (let attempt = 0; ; attempt++) {
        const check = flushHandover().then(() => checkHandover(HANDOVER_CHECK_PART_BYTES)).then((c) => ({ c }), (err: unknown) => ({ err }));
        const r = await Promise.race([check, new Promise<null>((res) => setTimeout(() => res(null), Math.max(0, left())))]);
        if (r === null) throw new Error(`das Öffnen der Übergabe ist nach ${Math.round((Date.now() - started) / 1000)} s Lauf nicht fertig`);
        if ('c' in r) {
          content = r.c;
          break;
        }
        if (attempt >= 2) throw new Error(`die Übergabe öffnet nicht: ${r.err instanceof Error ? r.err.message : String(r.err)}`);
      }
      if (!content) throw new Error('die Übergabe ist verschwunden');
      if (content.databases === 0) throw new Error('die Übergabe nennt keine Datenbank');
      if (localStorage.length > 0 && content.localStore === 0) throw new Error('die Übergabe hat den Browser-Speicher nicht');
    });
  },
});
