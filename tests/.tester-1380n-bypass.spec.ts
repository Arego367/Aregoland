import { test, expect, type Page } from '@playwright/test';

async function freshAccount(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 20_000 });
  await page.getByText('Ich habe die Datenschutzerkl').click();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByText('Neues Konto anlegen').first().click();
  await expect(page.getByTestId('dashboard-tile-kreis')).toBeVisible({ timeout: 25_000 });
  await page.evaluate(async () => {
    const { saveFsk }: any = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 12, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
  });
}

test('Geräte-Abgleich am saveGroupMeta-Riegel vorbei', async ({ page }) => {
  await freshAccount(page);
  const r = await page.evaluate(async () => {
    const MG: any = await import('/src/app/lib/menschen-group-members.ts');
    const GFB: any = await import('/src/app/lib/group-founder-binding.ts');
    const SE: any = await import('/src/app/lib/sync-engine.ts');
    const CR: any = await import('/src/app/auth/crypto.ts');
    const ID: any = await import('/src/app/auth/identity.ts');
    const me = ID.loadIdentity();
    const F = 'GRUENDERIN';

    // Gebundene Gruppe (mein Konto ist hier die Gründerin, damit ich Nr. 2 bauen kann)
    const g = await MG.createGroup({ name: 'Kochabend',
      owner: { deviceId: F, displayName: 'Mama', role: 'owner' },
      members: [{ deviceId: 'LEA', displayName: 'Lea', role: 'member' },
                { deviceId: me.deviceId, displayName: me.displayName, role: 'member' }] });
    const GID = g.id;
    const NR1 = MG.loadGroupMeta(GID).founderProof;
    const L1 = MG.loadGroupMembers(GID).map((m: any) => ({ deviceId: m.deviceId, displayName: m.displayName, role: m.role }));
    const L2 = [...L1, { deviceId: 'MAX', displayName: 'Max', role: 'member' }];
    const kern = { group_id: GID, founder_member_id: F,
      members_digest: await GFB.membersDigest(L2), issued_at: NR1.issued_at + 60_000 };
    const konto = JSON.parse(localStorage.getItem('aregoland_account_key')!);
    const sig = await CR.signData({ keyType: 'jwk', privateKeyJwk: konto.privateKeyJwk }, GFB.groupFounderCanonical(kern));
    const NR2 = { v: 1, ...kern, founder_account_key_jwk: konto.publicKeyJwk, account_signature: sig };

    // Ich bin jetzt Empfänger: Spiegel + Nachweise wie nach zwei Ankündigungen
    const anwenden = async (liste: any, proof: any) => {
      const v = await GFB.evaluateGroupFounderBinding({ groupId: GID, members: liste, proof,
        localProofAt: MG.loadGroupMeta(GID)?.founderProofAt ?? 0 });
      if (v.kind === 'reject') return 'reject';
      if (MG.loadGroupMembers(GID).length === 0) { MG.upsertGroupMirror({ groupId: GID, members: liste, verdict: v, me }); return 'bootstrap'; }
      if (v.heals) { MG.healGroupMirror({ groupId: GID, members: liste, verdict: v, me }); return 'geheilt'; }
      return 'nichts';
    };
    await anwenden(L2, NR2);
    MG.initGroupSync();
    const stempelVor = MG.loadGroupMeta(GID).founderProofAt;
    const maxVor = MG.loadGroupMembers(GID).some((m: any) => m.deviceId === 'MAX');

    // Mein Zweitgerät mit App-Fassung VOR 1380: kennt die Felder nicht, neuerer Stempel
    await SE.applySyncState({ pots: { group: [{
      id: GID, name: 'Kochabend',
      createdAt: MG.loadGroupMeta(GID).createdAt,
      updatedAt: new Date(Date.now() + 30_000).toISOString(),
      members: MG.loadGroupMembers(GID).map((m: any) => ({ deviceId: m.deviceId, displayName: m.displayName, role: m.role })),
    }] } }, 'MEIN-ALTER-PC');

    const nach = MG.loadGroupMeta(GID);
    const rueck = await anwenden(L1, NR1);       // der ALTE Nachweis nochmal
    return {
      stempelVor, maxVor,
      proofNach: !!nach.founderProof, stempelNach: nach.founderProofAt ?? 0,
      rueckErgebnis: rueck,
      maxNach: MG.loadGroupMembers(GID).some((m: any) => m.deviceId === 'MAX'),
      wireNach: !!MG.groupWireMeta(GID)?.founderProof,
    };
  });
  console.log('BYPASS', JSON.stringify(r, null, 1));
  expect(r.maxVor, 'Ausgangslage: Max ist in der Gruppe').toBeTruthy();
  expect(r.proofNach, 'BEFUND: Nachweis überlebt den Geräte-Abgleich NICHT').toBeTruthy();
  expect(r.stempelNach, 'BEFUND: Rückspul-Stempel überlebt den Geräte-Abgleich NICHT').toBe(r.stempelVor);
  expect(r.maxNach, 'BEFUND: Max wird durch den alten Nachweis aus der Gruppe gespült').toBeTruthy();
});
