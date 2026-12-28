import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import type { LocalKey } from '@/app/lib/local-store';
import { MAX_RAW_CHARS, isVaultOpen, isVaultPartKey, isVaultRawKey, localStoreCost, rawStoreView } from '@/app/lib/vault/local-vault';
import { storeNotSaved } from '@/app/lib/testmode/scenario-shared';

/**
 * 5393d (card 0.88): the device vault holds every raw value at most
 * MAX_RAW_CHARS (512 dense characters = 1 KB, what Apple's WebKit keeps in
 * memory; above it every overwrite leaves a read open and the WAL grows, card
 * 4.126). The store on disk holds no value above it — the opening of this
 * start rewrote any older long entry into parts. The device's largest entry
 * is written again with its own value (nothing changes for the person): it
 * reads back the same, still lies in parts, and its parts were replaced, not
 * added to. No raw key carries a name the page uses.
 */
export default scenarioOf({
  id: 'connection.device-vault',
  texts: {
    title: 'Geräte-Tresor legt nur kurze Werte ab',
    steps: {
      open: 'Geräte-Tresor offen',
      short: 'Kein abgelegter Wert über 512 Zeichen',
      rewrite: 'Größter Eintrag wird in Teilen neu geschrieben',
      names: 'Kein Schlüsselname im Klartext',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await ctx.step('open', async () => {
      if (!isVaultOpen() || !rawStoreView()) throw new Error('der Geräte-Tresor ist in dieser Seite nicht offen');
    });
    // The raw view lists the keys as they lie when it is taken: a fresh one per look.
    const raw = () => rawStoreView()!;
    const scan = () => {
      const view = raw();
      let longest = 0, longestKey = '', parts = 0;
      for (let i = 0; i < view.length; i++) {
        const k = view.key(i);
        if (k === null) continue;
        if (isVaultPartKey(k)) parts++;
        if (!k.startsWith('av1.')) continue;
        const n = view.getItem(k)?.length ?? 0;
        if (n > longest) { longest = n; longestKey = k; }
      }
      return { longest, longestKey, parts, keys: view.length };
    };
    await ctx.step('short', async () => {
      const s = scan();
      if (s.longest > MAX_RAW_CHARS) throw new Error(`im Speicher liegt ein versiegelter Wert mit ${s.longest} Zeichen (höchstens ${MAX_RAW_CHARS}): ${s.longestKey.slice(0, 4)}…`);
    });
    await ctx.step('rewrite', async () => {
      let name = '', cost = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const v = k === null ? null : readLocal(k);
        if (k === null || v === null) continue;
        const c = localStoreCost(k, v);
        if (c > cost) { cost = c; name = k; }
      }
      if (!name || cost <= MAX_RAW_CHARS * 2) throw new Error(`kein Eintrag groß genug, um in Teilen zu liegen (größter ${cost} Zeichen)`);
      const value = readLocal(name)!;
      const before = scan();
      // An entry the app already declared and wrote: its own name, written back unchanged.
      if (!writeLocal(name as LocalKey, value)) throw storeNotSaved(`der größte Eintrag (${cost} Zeichen) noch einmal`, name);
      const after = scan();
      if (readLocal(name) !== value) throw new Error(`${name} liest nach dem Schreiben nicht dasselbe zurück`);
      if (after.longest > MAX_RAW_CHARS) throw new Error(`nach dem Schreiben liegt ein Wert mit ${after.longest} Zeichen im Speicher`);
      if (after.parts === 0) throw new Error(`${name} (${cost} Zeichen) liegt nicht in Teilen`);
      if (after.parts !== before.parts || after.keys !== before.keys) {
        throw new Error(`die alten Teile wurden nicht ersetzt: vorher ${before.parts} Teile / ${before.keys} Schlüssel, nachher ${after.parts} / ${after.keys}`);
      }
      return name;
    });
    await ctx.step('names', async () => {
      const view = raw();
      for (let i = 0; i < view.length; i++) {
        const k = view.key(i);
        if (k && !isVaultRawKey(k)) {
          throw new Error(`im Speicher liegt ein Schlüssel im Klartext: ${k.slice(0, 40)}`);
        }
      }
    });
  },
});
