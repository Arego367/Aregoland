import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { nestRestKeys, nestRestNewSecret, nestRestOpenMeta, nestRestOpenObject, nestRestSealMeta, nestRestSealObject, nestRestUnwrap, nestRestWrap } from '@/app/lib/nest/nest-rest-crypto';
import { getAccountSecret } from '@/app/auth/account-secret';
import { forgetFolderState, newFolderId, syncFolderOnce, type FolderShell, type SyncedFolder } from '@/app/lib/nest/folder-sync';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4307h (card 10 10.64, 10.13): Nest content sealed at rest. `seal`: this
 * device's own at-rest keys seal a test file and its meta and open them again
 * — the sealed bytes hold no run of the plaintext, a meta under another
 * account's keys does not open. `round`: on a device with a Nest that keeps
 * content sealed (`rest: 1`), a file goes up in a folder round in memory (no
 * file of this device is touched), comes back whole (its hash checked) and as
 * a range across a sealed piece border, and its folder entry opens to its
 * path; deleted here it leaves the Nest. `drop`: the test folder leaves the
 * Nest. No Nest, a Nest from before (no `rest: 1`) or one not reachable now:
 * only `seal`.
 */
export default scenarioOf({
  id: 'connection.nest-at-rest',
  texts: {
    title: 'Nest legt nur Verschlossenes ab',
    steps: {
      seal: 'Datei auf diesem Gerät verschließen und öffnen',
      round: 'Datei hoch, ganz und in Stücken zurück',
      drop: 'Test-Ordner aus dem Nest entfernen',
    },
  },
  timeoutMs: 120_000,
  async run(ctx) {
    await ctx.step('seal', async () => {
      await whenCards();
      const secret = getAccountSecret();
      if (!secret) throw new Error('kein Konto-Geheimnis auf diesem Gerät');
      // 4307p: the keys come from a Nest's rest secret R, which lies on the
      // Nest wrapped under the account secret — a test R here, never laid down.
      const r = await nestRestNewSecret();
      const keys = await nestRestKeys(r);
      const w = await nestRestWrap(secret, r);
      if ((await nestRestUnwrap(secret, w.kid, w.wrapped)) !== r) throw new Error('die eigene Hülle des Ruheschlüssels öffnet nicht');
      if ((await nestRestUnwrap(`${secret}-gedreht`, w.kid, w.wrapped)) !== null) throw new Error('ein anderes Konto-Geheimnis öffnete die Hülle');
      const plain = new Uint8Array(1024 * 1024 + 4096);
      crypto.getRandomValues(plain.subarray(0, 65_536));
      for (let o = 65_536; o < plain.length; o += 65_536) plain.copyWithin(o, 0, Math.min(65_536, plain.length - o));
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', plain)), (b) => b.toString(16).padStart(2, '0')).join('');
      const { sealed } = await nestRestSealObject(keys, hash, plain);
      const probe = plain.subarray(100, 164);
      for (let i = 0; i + probe.length <= sealed.length; i += 1) {
        if (sealed[i] === probe[0] && sealed.subarray(i, i + probe.length).every((b, j) => b === probe[j])) {
          throw new Error(`versiegelte Bytes enthalten Klartext bei ${i}`);
        }
      }
      const back = await nestRestOpenObject(keys, hash, sealed);
      if (!back || back.length !== plain.length || back.some((b, i) => b !== plain[i])) throw new Error('versiegelt → geöffnet: nicht dieselben Bytes');
      const meta = await nestRestSealMeta(keys, { name: '[Testlauf] Foto.jpg', mime: 'image/jpeg' });
      if (meta.includes('Testlauf') || meta.includes('image/jpeg')) throw new Error('die Meta liegt lesbar');
      if (!(await nestRestOpenMeta(keys, meta))) throw new Error('die eigene Meta öffnet nicht');
      if (await nestRestOpenMeta(await nestRestKeys(await nestRestNewSecret()), meta)) throw new Error('eine fremde Meta öffnete');
    });
    const t = getNestByteTransport();
    const ep = t.getEndpoints()[0];
    if (!ep) return;
    const files = new Map<string, { blob: Blob; mtime: number }>();
    let clock = Date.now();
    const shell: FolderShell = {
      async list() { return [...files].map(([path, x]) => ({ path, size: x.blob.size, mtime: x.mtime })); },
      async read(_root, path) { const x = files.get(path); if (!x) throw new Error('gone'); return x.blob; },
      async write(_root, path, blob) { files.set(path, { blob, mtime: ++clock }); },
      async remove(_root, path) { files.delete(path); },
      async freeSpace() { return 1e9; },
      async pick() { return null; },
    };
    const folder: SyncedFolder = { id: newFolderId(), name: '[Testlauf] Versiegelt', root: 'testmode://memory', mode: 'keep', on: true, nestUrl: ep.url };
    const path = `Testlauf/${folder.id}.bin`;
    try {
      const reached = await ctx.step('round', async () => {
        const settings = await t.fetchNestSettings(ep.url);
        if (!settings || settings.rest !== 1) return false; // not reachable, or a Nest from before — the card says „Nest bitte aktualisieren"
        const bytes = new Uint8Array(1024 * 1024 + 50_000);
        crypto.getRandomValues(bytes.subarray(0, 65_536));
        for (let o = 65_536; o < bytes.length; o += 65_536) bytes.copyWithin(o, 0, Math.min(65_536, bytes.length - o));
        bytes.set(new TextEncoder().encode(`Testlauf ${folder.id} ${clock}`), 0);
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
        files.set(path, { blob: new Blob([bytes]), mtime: ++clock });
        const up = await syncFolderOnce(folder, shell, 'Testlauf');
        if (up.unreachable) return false;
        if (!up.ok || up.uploaded !== 1) throw new Error(`hochladen: ${JSON.stringify(up)}`);
        const listed = await t.folderEntries(ep.url, folder.id);
        if (listed?.map((e) => e.path).join('|') !== path) throw new Error(`Nest listet: ${JSON.stringify(listed)}`);
        const whole = await t.folderDownload(ep.url, hash);
        if (!whole || whole.size !== bytes.length) throw new Error('ganz zurückgeholt: nicht dieselbe Datei');
        const off = 1024 * 1024 - 300;
        const range = await t.loadNestObjectRange(hash, off, 1000, bytes.length);
        if (!range || range.length !== 1000 || range.some((b, i) => b !== bytes[off + i])) throw new Error('Bereich über die Stückgrenze: nicht dieselben Bytes');
        files.delete(path);
        const gone = await syncFolderOnce(folder, shell, 'Testlauf');
        if (!gone.ok || gone.deletedInNest !== 1) throw new Error(`hier gelöscht, im Nest: ${JSON.stringify(gone)}`);
        return true;
      });
      if (reached) {
        await ctx.step('drop', async () => {
          if (!(await t.folderDrop(ep.url, folder.id))) throw new Error('Der Test-Ordner ließ sich im Nest nicht entfernen');
        });
      }
    } finally {
      forgetFolderState(folder.id);
    }
  },
});
