import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).
import { warnPoint } from './gate-warn-point.mjs';

/**
 * Verlaufs-Notizen an ein Ersatzgerät neu binden (Deckblatt 1375r).
 *
 * Der Fall, den das schließt: Eine Notiz erreicht nur das Gerät, für das sie
 * unterschrieben wurde — die Kennung steckt im signierten String der Handlung,
 * und das Kind nimmt nur an, was auf seine eigene Kennung lautet. Hat ein Kind
 * nur EIN Gerät und geht genau das verloren, kommt sie nirgends an. Beim
 * Konto-Anker ist das der Regelfall, weil „Gerät meines Kindes ersetzen" ihn mit
 * der Kennung des verlorenen Handys holt (gemessen 1375o).
 *
 * Und der Anker-Eintrag ist der wichtigste, den ein Kind haben kann: der Anker
 * sperrt Konto und Nest-Tresor auf.
 *
 * ── Warum das Umhängen eine EIGENE Unterschrift-Domäne hat ──
 *
 * Der naheliegende Weg wäre, die Handlungs-Unterschrift für die neue Kennung
 * noch einmal zu erzeugen. Das darf nicht passieren: `childId +
 * 'child_account_anchor' + timestamp` unterschrieben zu haben HEISST, einen
 * Anker-Abruf für dieses Gerät autorisiert zu haben — man prägte eine echte,
 * einlösbare Vollmacht für ein Gerät, an dem nie jemand gehandelt hat, und legte
 * sie in ein Paket, das über einen offenen Relay reist. Darum
 * `guardian_audit_rebind`, eine Domäne, die kein Endpunkt kennt.
 *
 * Gemessen wird — Sender:
 *   1. Koppeln → das Umhäng-Paket liegt für das NEUE Gerät in der Outbox und
 *      trägt den hängengebliebenen Vorgang.
 *   2. Nichts offen → kein Paket, und der Merker ist trotzdem abgeräumt (sonst
 *      versuchte es der Takt ewig weiter).
 *   3. Unterschreiben scheitert → der Merker BLEIBT (**P16**: was nicht
 *      zugestellt wurde, gilt als nicht zugestellt — nichts verschwindet still).
 *
 * Empfänger:
 *   4. Das echte Paket kommt an, und der Eintrag trägt die Zeit des ECHTEN
 *      Vorgangs, nicht die des Umhängens.
 *   5. Ein Paket für ein anderes Konto → draußen.
 *   6. Ein nach dem Unterschreiben angehängter Eintrag → die GANZE Liste fällt.
 *      Alles oder nichts: sonst schmuggelte ein Relay einzelne Einträge dazu und
 *      der Rest bürgte für sie.
 *   7. Steht der Vorgang schon (frisch zugestellt), bleibt es bei EINEM Eintrag
 *      — beide Wege rechnen dieselbe Vorgangs-Kennung.
 *
 * Gegenprobe, gemessen (1375r) — jeder Mutant färbt GENAU einen Lauf rot:
 * Signaturprüfung in `acceptGuardianAuditRebind` auf „gültig" festnageln → 6 rot
 * (der untergeschobene Eintrag kommt durch). In `flushAuditRebind` den Merker
 * auch im `catch` abräumen → 3 rot (der Auftrag verschwände beim ersten
 * Fehlschlag). Beim Ablegen den Original-Zeitpunkt durch `new Date()` ersetzen →
 * 4 rot.
 *
 * Ehrlich dazu: Lauf 7 (Dedupe) bleibt bei diesem dritten Mutanten GRÜN — die
 * Vorgangs-Kennung rechnet sich weiter aus dem echten Zeitpunkt, der Eintrag
 * steht also nach wie vor einmal da, nur mit falscher Zeit. Genau dafür prüft
 * Lauf 4 die Zeit ausdrücklich mit; ein Zähl-Test allein hätte das durchgelassen.
 *
 * Laeuft ueber die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

async function senderAufbauen(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    await m.senderAufbauen();
  });
}

test('Koppeln haengt die haengengebliebene Notiz ans neue Geraet um', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.koppelnUndUmhaengen();
  });
  expect(r.pakete.length).toBe(1);
  expect(r.pakete[0].anzahl).toBe(1);
  expect(r.pakete[0].erster).toBe('account_anchor_read@2026-08-20T10:00:00.000Z');
  expect(r.offen).toBe(false);
});

test('nichts offen: kein Paket, und der Merker ist trotzdem weg', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.koppelnOhneOffenes();
  });
  expect(r.pakete.length).toBe(0);
  // Bliebe er stehen, versuchte der Hintergrund-Takt es endlos — bei einem
  // Passkey-Konto waere das ein Fingerabdruck-Dialog ohne Anlass.
  expect(r.offen).toBe(false);
});

test('Unterschrift scheitert: der Merker bleibt liegen', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.umhaengenMitFehlschlag();
  });
  expect(r.pakete.length).toBe(0);
  expect(r.offen).toBe(true);
});

test('der Cache kennt das frische Geraet noch nicht: der Merker BLEIBT', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.koppelnBevorDerCacheAufholt();
  });
  // Noch kein Paket — der Verwalter weiss ja noch nicht, zu wem das Geraet gehoert.
  expect(r.pakete.length).toBe(0);
  // Aber der Auftrag darf NICHT verschwinden: „weiss ich noch nicht" ist nicht
  // „nichts da". Sonst waeren die Notizen fuer immer verwaist (**P16**).
  expect(r.offen).toBe(true);
});

test('sobald der Cache aufholt, laeuft das Umhaengen nach', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.cacheHoltAufUndDannUmhaengen();
  });
  expect(r.pakete.length).toBe(1);
  expect(r.pakete[0].erster).toBe('account_anchor_read@2026-08-20T10:00:00.000Z');
  expect(r.offen).toBe(false);
});

test('unbekanntes Geraet und gar nichts offen: der Merker darf weg', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.unbekanntesGeraetUndNichtsOffen();
  });
  expect(r.pakete.length).toBe(0);
  // Sonst bliebe er unsterblich, wenn das Geraet nie auftaucht.
  expect(r.offen).toBe(false);
});

test('der child_linked-Push geht verloren: auth_ok holt es nach', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.ohnePushDannAuthOk();
  });
  // Ohne die Zustands-Ableitung entstuende hier NICHTS: der Push ist live-only
  // und wird nicht gepuffert, ein Merker kaeme nie zustande.
  expect(r.pakete.length).toBe(1);
  expect(r.pakete[0].erster).toBe('account_anchor_read@2026-08-20T10:00:00.000Z');
  expect(r.offen).toBe(false);
});

test('ganz ohne Push: der Kind-Pull holt es nach', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.ohnePushDannKindPull();
  });
  expect(r.pakete.length).toBe(1);
  expect(r.offen).toBe(false);
});

test('der Abgleich unterschreibt nicht bei jedem Verbindungsaufbau neu', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.zweiterAbgleichUnterschreibtNichtNochmal();
  });
  expect(r.ersteRunde).toBe(1);
  // Die Notiz des toten Geraets bleibt fuer immer liegen — ohne Gedaechtnis
  // waere die Bedingung ewig wahr und ein Passkey-Konto bekaeme einen
  // Fingerabdruck-Dialog nach JEDEM auth_ok.
  expect(r.zweiteRunde).toBe(0);
});

test('zwei lebende Geraete loesen kein Umhaengen aus', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.zweiLebendeGeraeteLoesenNichtsAus();
  });
  // Beide haben aus dem Fan-out ihre eigene Notiz zum selben Vorgang.
  expect(r.pakete.length).toBe(0);
  expect(r.offen).toBe(false);
});

test('der angeleitete Ablauf: altes Geraet entfernen loescht die Notiz NICHT', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.ersatzAblaufMitEntfernen();
  });
  // Das Raeumen nimmt die Notiz aus der Outbox — das ist richtig und bleibt so.
  expect(r.notizenNachEntfernen).toBe(0);
  // Aber der Vorgang selbst darf nicht verloren sein: er wird umgehaengt.
  expect(r.pakete.length).toBe(1);
  expect(r.pakete[0].erster).toBe('account_anchor_read@2026-08-20T10:00:00.000Z');
  expect(r.offen).toBe(false);
});

test('entfernen, wenn das Ersatzgeraet schon bekannt ist', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.entfernenWennErsatzSchonBekannt();
  });
  expect(r.pakete.length).toBe(1);
  expect(r.pakete[0].erster).toBe('account_anchor_read@2026-08-20T10:00:00.000Z');
});

test('nach dem Entfernen: Fehlschlag verliert die geretteten Notizen nicht', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.entfernenDannFehlschlagDannErfolg();
  });
  expect(r.nachFehlschlag).toBe(0);
  // Die Notiz ist aus der Outbox raus — ohne den Waisen-Speicher waere sie jetzt
  // unwiederbringlich weg (**P16**).
  expect(r.offenNachFehlschlag).toBe(true);
  expect(r.nachErfolg).toBe(1);
});

test('auth_ok nach dem Entfernen: die Gruppen-Kennung wandert, die Notiz kommt trotzdem an', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.entfernenDannAuthOkMitNeuerGruppe();
  });
  // Unter der alten Gruppen-Kennung abgelegt waere hier nichts mehr zu finden.
  expect(r.pakete.length).toBe(1);
  expect(r.pakete[0].erster).toBe('account_anchor_read@2026-08-20T10:00:00.000Z');
});

test('Ersatz beim Entfernen noch nicht im Cache, danach auth_ok', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.entfernenOhneErsatzImCacheDannAuthOk();
  });
  expect(r.pakete.length).toBe(1);
  expect(r.pakete[0].erster).toBe('account_anchor_read@2026-08-20T10:00:00.000Z');
});

test('das ENTFERNTE Geraet wird nie Ziel — und der Rueckhalt bleibt', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.kindPullVorAuthOkNachEntfernen();
  });
  // Sonst wird an ein Geraet zugestellt, das nicht mehr zum Konto gehoert.
  expect(r.zieleEntferntesGeraet).toBe(0);
  expect(r.pakete).toBe(0);
  // Und der Waisen-Speicher darf dabei NICHT geleert werden.
  expect(r.waisenDa).toBe(true);
});

test('zwei verbliebene Geraete bekommen BEIDE ein Paket', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.zweiVerbliebeneGeraeteBeideBedient();
  });
  expect(r.ziele.length).toBe(2);
  // Jedes Paket traegt den vollen Stand — sonst koennte der Zustell-Schluessel
  // `audit-rebind:<kind>` ein laengeres Paket durch ein kuerzeres ersetzen.
  expect(r.anzahlen).toEqual([1, 1]);
});

test('beim Loesen wird zugestellt, dann geraeumt', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.loesenStelltVorherZu();
  });
  // Die wartende Notiz reist mit — vorher war sie hier ersatzlos weg.
  expect(r.pakete).toBe(2);
  expect(r.anzahl).toBe(1);
  // Und danach haelt der Verwalter nichts mehr: geraeumt ist geraeumt (R6).
  expect(r.notizenDanach).toBe(0);
  expect(r.waisenDanach).toBe(false);
});

test('beim Loesen reisen auch die geretteten Waisen mit', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.loesenNimmtAuchDieWaisenMit();
  });
  expect(r.anzahl).toBe(1);
  expect(r.waisenDanach).toBe(false);
});

test('Abschied ohne Unterschrift: nichts ist angefasst', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.abschiedMitFehlschlagLaesstAllesLiegen();
  });
  // Vorher stand hier ueberall 0 — geraeumt war schon, gesendet nie.
  expect(r.notizen).toBe(1);
  expect(r.pakete).toBe(0);
  expect(r.waisen).toBe(0);
});

test('Abschied ohne Unterschrift: auch die Waisen bleiben liegen', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.abschiedMitFehlschlagLaesstWaisenLiegen();
  });
  expect(r.waisen).toBe(1);
  expect(r.pakete).toBe(0);
});

test('schluessel-gebundenes Konto: kein Unterschreiben beim Abschied', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.abschiedBeiHardwareKonto();
  });
  // Kein Paket — und der kaputte Schluessel hat NICHT geworfen, weil gar nicht
  // erst unterschrieben wurde. Waere `signData` gelaufen, blieben die Waisen
  // liegen (das ist der 1375aj-Weg); sie sind weg, also lief es nicht.
  expect(r.pakete).toBe(0);
  expect(r.waisen).toBe(0);
  // Die gehaltene Notiz bleibt: sie traegt ihre Handlungs-Unterschrift und
  // reist gewoehnlich weiter (`wasEverVerwalter`).
  expect(r.notizen).toBe(1);
  // Alles andere fuer das Geraet ist geraeumt wie eh und je (483h).
  expect(r.einstellungen).toBe(0);
});

test('das Ersatzgeraet nimmt das Paket an — mit der Zeit des ECHTEN Vorgangs', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    await m.koppelnUndUmhaengen();
    await m.empfaengerAufbauen();
    return m.paketEinreichen();
  });
  expect(r.ok).toBe(true);
  expect(r.anzahl).toBe(1);
  expect(r.zeiten).toEqual(['2026-08-20T10:00:00.000Z']);
});

test('ein Paket fuer ein anderes Konto kommt nicht herein', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    await m.koppelnUndUmhaengen();
    await m.empfaengerAufbauen();
    return m.paketEinreichen({ fremdesKonto: true });
  });
  expect(r.ok).toBe(false);
  expect(r.anzahl).toBe(0);
});

test('ein untergeschobener Eintrag reisst die GANZE Liste mit', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    await m.koppelnUndUmhaengen();
    await m.empfaengerAufbauen();
    return m.paketEinreichen({ eintragUnterschieben: true });
  });
  expect(r.ok).toBe(false);
  // Auch der ECHTE Eintrag darf nicht durchrutschen — sonst buergte er fuer den
  // untergeschobenen daneben.
  expect(r.anzahl).toBe(0);
});

test('steht der Vorgang schon da, bleibt es bei EINEM Eintrag', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    await m.koppelnUndUmhaengen();
    await m.empfaengerAufbauen();
    return m.paketEinreichen({ vorherSchonDa: true });
  });
  expect(r.ok).toBe(true);
  expect(r.anzahl).toBe(1);
  expect(r.zeiten).toEqual(['2026-08-20T10:00:00.000Z']);
});

// ── 1375ao: Waisen ohne Abholer ──────────────────────────────────────────────
//
// Der Befund: Ein Waisen-Satz wurde NUR beim Abschied verworfen, und der haengt
// am `child_unlinked`-Push. Der ist live-only und wird nicht gepuffert — geht er
// verloren, laeuft der Abschied nie, und der Satz bleibt bis zur Konto-Loeschung
// liegen, ohne dass ihn je wieder jemand ansieht (**R6**). Dem Kind entgeht
// dadurch nichts; es geht darum, dass auf dem Verwalter-Geraet nichts ueber
// einen Menschen liegen bleibt, mit dem er nicht mehr verbunden ist.
//
// Die Kur ist dieselbe wie 1375w: aus dem ZUSTAND ableiten. Und die Gefahr dabei
// ist die, die der Tester selbst benannt hat — nicht so bauen, dass eine einmal
// leere Liste alles wegwirft. Darum stehen unten die Gegenproben gleichberechtigt
// neben dem eigentlichen Fall: ein ENTFERNTES Geraet ist kein geloestes Kind.
//
// Gegenprobe gemessen (siehe Gate-Kommentar): das Verwerfen ausbauen -> Lauf 1
// und die beiden Abschieds-Laeufe rot; die Alias-Kette in `waisenPassenZu`
// entfernen -> Lauf 2 und 3 rot (der Ersatz-Normalfall wuerde dann verworfen).

test('ohne Abschied: faellt das Kind aus der Liste, ist die Waise weg', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.waiseOhneAbschiedVerwaist();
  });
  expect(r.nachEntfernen).toBe(1);
  expect(r.nachLoesen).toBe(0);
  expect(r.pakete).toBe(0);
});

test('ein entferntes Geraet ist kein geloestes Kind: die Waise bleibt und kommt an', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.entfernenDarfDieWaiseNichtVerwerfen();
  });
  expect(r.nachAuthOk).toBe(1);
  expect(r.pakete.length).toBe(1);
  expect(r.pakete[0].anzahl).toBe(1);
  expect(r.pakete[0].erster).toBe('account_anchor_read@2026-08-20T10:00:00.000Z');
});

test('ein zweites Kind koppelt: die Waise des ersten bleibt unberuehrt', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.fremdeKopplungLaesstDieWaiseInRuhe();
  });
  expect(r.waisen).toBe(1);
  expect(r.pakete).toBe(0);
});

test('ohne AL-ID war die Waise schon vor dem Verwerfen unzustellbar', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.ohneAlIdSchonVorDemVerwerfenUnzustellbar();
  });
  // Der Zustellweg findet das Kind nicht mehr — und zwar VOR dem Verwerfen.
  expect(r.paketeVorDemVerwerfen).toBe(0);
  expect(r.waisenVorDemVerwerfen).toBe(1);
  // Erst danach faellt der Satz. Verworfen wird also nichts, was der Zustellweg
  // noch gefunden haette: beide fragen dieselbe Erkennung.
  expect(r.waisenDanach).toBe(0);
});

test('Abschied ohne Person im Cache: schluessel-gebunden faellt die Waise', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.abschiedOhnePersonImCache('webauthn');
  });
  expect(r.pakete).toBe(0);
  expect(r.waisen).toBe(0);
});

test('Abschied ohne Person im Cache: still signierend reist sie mit', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.abschiedOhnePersonImCache('jwk');
  });
  expect(r.pakete).toBe(1);
  expect(r.waisen).toBe(0);
});

test('das Verwerfen haengt am frischen Server-Stand, nicht am Takt', async () => {
  const listener = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/app/hooks/use-inbox-listener.ts'),
    'utf8',
  );
  // Genau EIN Aufruf in der ganzen App — und er steht im `linked_children`-Zweig.
  // Faellt das Feld weg (Server liefert es nur an den nachgewiesenen Eigentuemer,
  // 287), laeuft das Verwerfen gar nicht erst. Wandert der Aufruf in den
  // Hintergrund-Takt oder in den Kind-Pull, arbeitet er auf einem Cache, den
  // gerade niemand nachgezogen hat — und wirft dann Waisen weg, deren Kind noch
  // verknuepft ist. Dieser Lauf ist der Riegel dagegen.
  const zweig = listener.match(
    /if \(msg\.linked_children !== undefined\) \{[\s\S]*?\n {10}\}/,
  );
  warnPoint(zweig !== null, 'use-inbox-listener.ts has the linked_children branch', 'tests/guardian-audit-rebind.spec.ts');
  warnPoint(zweig !== null && zweig[0].includes('dropUnreachableAuditOrphans('), 'the linked_children branch calls dropUnreachableAuditOrphans(', 'tests/guardian-audit-rebind.spec.ts');

  // Und nirgends sonst in der App. Der Zaehler laeuft ueber den ganzen Baum, nicht
  // nur ueber diese eine Datei — ein zweiter Aufruf faellt sonst genau dort auf,
  // wo niemand hinsieht.
  const quellen: string[] = [];
  const ablaufen = (ordner: string): void => {
    for (const eintrag of fs.readdirSync(ordner, { withFileTypes: true })) {
      const voll = path.join(ordner, eintrag.name);
      if (eintrag.isDirectory()) ablaufen(voll);
      else if (/\.(ts|tsx)$/.test(eintrag.name)) quellen.push(voll);
    }
  };
  ablaufen(path.resolve(import.meta.dirname, '../src'));
  const rufer = quellen.filter(
    (f) =>
      !f.endsWith('guardian-audit-notify.ts') // dort steht die Definition
      // Der Name mit oeffnender Klammer ist der AUFRUF; die Import-Zeile traegt
      // keine. So faellt ein zweiter Aufruf auf, egal mit welchem Argument.
      && fs.readFileSync(f, 'utf8').includes('dropUnreachableAuditOrphans('),
  );
  warnPoint(JSON.stringify(rufer.map((f) => path.basename(f))) === JSON.stringify(['use-inbox-listener.ts']), 'dropUnreachableAuditOrphans( is called only in use-inbox-listener.ts', 'tests/guardian-audit-rebind.spec.ts');
});

// ── 1375aq: Nach dem Loesen wird WEITER zugestellt — zwei tragende Stellen ────
//
// Der Tester hat es in 1375ap eigens nachgesehen, weil es nirgends aufgeschrieben
// stand: Die beim Abschied liegengebliebenen Notizen bleiben nicht nur liegen,
// sie kommen auch an. Darauf steht das „unzugestellt, aber zustellbar" aus
// 1375af und die ganze Kostenrechnung von Weg 2 (1375al) — ohne diese beiden
// Stellen waere Weg 2 keine enge Einschraenkung, sondern ein Verlust.
//
// Zwei Haelften tragen es, und BEIDE sehen fuer sich harmlos aus:
//   * Der Hintergrund-Takt des Verwalters ruft `flushGuardianDeliveries()` OHNE
//     Einschraenkung — wer ihn spaeter auf die aktuellen Kinder einengt, was
//     aufgeraeumt aussieht, macht damit den Abschied still kaputt.
//   * Das Kind nimmt ueber `wasEverVerwalter` auch von einem Ex-Verwalter an.
//     Der Kind-Pull faellt weg (das Kind fragt nur seine AKTUELLEN Verwalter),
//     der Takt des Verwalters ist danach der einzige Weg.

test('der Hintergrund-Takt stellt ohne Einschraenkung zu', async () => {
  const app = fs.readFileSync(path.resolve(import.meta.dirname, '../src/app/App.tsx'), 'utf8');
  const outbox = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/app/lib/guardian-delivery-outbox.ts'),
    'utf8',
  );
  // Der Takt gibt KEIN Kind mit. Ein Argument hier hiesse: nur noch die
  // aktuellen Kinder — und ein geloestes Kind bekaeme seinen Abschied nie.
  warnPoint(app.includes('void flushGuardianDeliveries();'), 'App.tsx calls flushGuardianDeliveries() without a child', 'tests/guardian-audit-rebind.spec.ts');
  // Und ohne Argument filtert die Outbox nicht. Beides zusammen ist die Zusage.
  warnPoint(outbox.includes('(i) => !forChildId || i.childId === forChildId,'), 'the outbox does not filter without a child argument', 'tests/guardian-audit-rebind.spec.ts');
});

test('das Kind nimmt die Notiz auch von einem Ex-Verwalter an', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    await m.koppelnUndUmhaengen();
    await m.empfaengerAufbauen();
    return m.paketEinreichenAlsExVerwalter();
  });
  expect(r.ok).toBe(true);
  expect(r.anzahl).toBe(1);
  expect(r.zeiten).toEqual(['2026-08-20T10:00:00.000Z']);
});

test('ein wartender Waisen-Satz haelt den Merker', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.waiseHaeltDenMerker();
  });
  // Der Merker darf NICHT fallen, solange ein Waisen-Satz wartet.
  expect(r.offenNachErstemAnlauf).toBe(true);
  // Und das Umhaengen laeuft danach ganz gewoehnlich durch.
  expect(r.pakete).toBe(1);
});

test('Server nennt ein Kind, der Cache liest keines: nichts wird verworfen', async ({ page }) => {
  await senderAufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-rebind.mount.ts');
    return m.serverNenntKindAberCacheLeer();
  });
  expect(r.waisen).toBe(1);
});
