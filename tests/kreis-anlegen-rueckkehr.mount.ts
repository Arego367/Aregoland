/**
 * Test-Helfer zu `kreis-anlegen-rueckkehr.spec.ts` — der Weg
 * Kreis → „+ Termin/Aufgabe/Liste" → Alltag → zurück in den Kreis (11.29).
 *
 * Der Alltag ist auf diesem Weg nur die Durchreise: er hält die Anlege-Maske,
 * die im Kreis angestoßen wurde. Fällt sie zu, gehört der Nutzer zurück auf die
 * Gruppen-Karte, von der er kam. Gemessen wird an den ECHTEN Schirmen, jeder
 * für sich — genau an der Stelle, an der die Zusicherung hängt:
 *
 *   - `CalendarScreen` meldet das Zufallen über `onCircleCreateDone` — und nur,
 *     wenn die Maske aus dem Kreis kam und wirklich offen war.
 *   - `KreisScreen` baut sich mit `initialOpenGroupId` so wieder auf, wie der
 *     Nutzer ihn verlassen hat: diese Gruppen-Karte steht offen.
 *
 * Liegt bewusst unter tests/ (nicht src/): der Dev-Server liefert und
 * transformiert es, in den Produktions-Build geht es nicht ein.
 *
 * Die Gruppen-Kennung kommt aus `bindeGrundGruppe()` und ist GEBUNDEN — warum
 * das keine Kosmetik ist, steht dort und bei `seedGruppenChat` weiter unten.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import CalendarScreen from '@/app/components/CalendarScreen';
import KreisScreen from '@/app/components/KreisScreen';
import i18n from '@/i18n/i18n';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';
import { bindeGrundGruppe, IDENTITY, NAV, NOOP, seedStorage } from './ui-standard-audit.base';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

const HOST_ID = 'rueckkehr-host';

/** Was der Lauf von außen abfragt — der Spec liest es über `window`. */
declare global {
  interface Window {
    /** Wie oft der Alltag „Maske zu, zurück in den Kreis" gemeldet hat. */
    __rueckkehrGemeldet: number;
    /** Die Gruppe, mit der der Kreis wieder aufgebaut wurde (verbraucht). */
    __rueckkehrVerbraucht: string | null;
    /**
     * Die Kennung der Testgruppe dieses Laufs. Sie wird gewuerfelt (siehe
     * `bindeGrundGruppe`), darum kann der Lauf sie nicht mehr hinschreiben —
     * er liest sie hier ab und vergleicht `__rueckkehrVerbraucht` dagegen.
     */
    __rueckkehrGruppe: string | null;
  }
}

let root: Root | null = null;

/**
 * Der Kreis holt sich beim Aufbau den Signatur-Schlüssel und rendert ohne
 * privaten Teil GAR NICHTS (siehe `ui-standard-audit.base.ts`). Einmal je Seite
 * erzeugt — Schlüssel sind teuer.
 */
let keyPairReady: Promise<void> | null = null;
function ensureRealKeyPair(): Promise<void> {
  keyPairReady ??= (async () => {
    const pair = await generateIdentityKeyPair();
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
    IDENTITY.publicKeyJwk = publicKeyJwk;
    IDENTITY.privateKeyJwk = privateKeyJwk;
  })();
  return keyPairReady;
}

/**
 * Die Gruppen-Karte im Kreis kommt aus den CHATS, nicht aus dem Gruppen-Topf
 * des Grund-Bestands. Ohne diesen Eintrag steht im Kreis gar keine Gruppe.
 *
 * Die Kennung ist GEBUNDEN und kommt aus `bindeGrundGruppe()` — eine feste der
 * alten Sorte zoege die daneben laufende echte App beim Start um (Umzug, 1414),
 * `initialOpenGroupId` zeigte danach ins Leere und die Karte stuende zu. Genau
 * daran fiel „die Gruppen-Karte steht wieder offen" (1448/1449).
 */
function seedGruppenChat(gruppe: string): void {
  localStorage.setItem(
    'aregoland_chats',
    JSON.stringify([
      {
        id: gruppe, name: 'Wandergruppe', avatarUrl: '', isGroup: true,
        lastMessage: '', roomId: gruppe, time: '10:00',
        sortKey: 1_772_000_000_000, unreadCount: 0,
      },
    ]),
  );
}

/** Die Gruppe dieses Laufs — von `vorbereiten()` gesetzt. */
let gruppenId = '';

async function vorbereiten(): Promise<HTMLElement> {
  await ensureRealKeyPair();
  seedStorage();
  gruppenId = await bindeGrundGruppe();
  seedGruppenChat(gruppenId);
  await i18n.changeLanguage('de'); // Card 0.31: ohne Wahl gibt es keine Sprachdatei
  window.__rueckkehrGemeldet = 0;
  window.__rueckkehrVerbraucht = null;
  window.__rueckkehrGruppe = gruppenId;

  // Die laufende App im `#root` würde sonst mitmessen — sie liegt darunter und
  // bringt dieselben Beschriftungen mit.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  if (root) { root.unmount(); root = null; }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  // Dieselbe Höhen-Bindung, die die echte App ihrem `#root` gibt — ohne sie
  // löst die `h-full`-Kette der Schirme ins Leere auf.
  host.style.height = '100%';
  host.style.overflow = 'hidden';
  document.body.appendChild(host);
  return host;
}

/**
 * Der Alltag, betreten aus dem Kreis: die Anlege-Maske geht beim Aufbau von
 * selbst auf, vorbelegt mit den Mitgliedern der Gruppe.
 */
export async function mountAlltagAusKreis(kind: 'event' | 'task' | 'list'): Promise<void> {
  const host = await vorbereiten();
  root = createRoot(host);
  root.render(
    React.createElement(CalendarScreen, {
      ...NAV,
      circleCreatePreset: { kind, memberIds: ['AL-TEST-ANNA-0002'], includeSelf: true },
      onCircleCreatePresetConsumed: NOOP,
      onCircleCreateDone: () => { window.__rueckkehrGemeldet += 1; },
    } as never),
  );
  await new Promise((r) => setTimeout(r, 400));
}

/**
 * Derselbe Schirm, aber normal betreten (Alltag-Kachel). Hier ist der Alltag
 * das Ziel und keine Durchreise — eine hier geöffnete und wieder geschlossene
 * Maske darf den Nutzer NICHT in den Kreis werfen.
 */
export async function mountAlltagDirekt(): Promise<void> {
  const host = await vorbereiten();
  root = createRoot(host);
  root.render(
    React.createElement(CalendarScreen, {
      ...NAV,
      circleCreatePreset: null,
      onCircleCreateDone: () => { window.__rueckkehrGemeldet += 1; },
    } as never),
  );
  await new Promise((r) => setTimeout(r, 400));
}

/**
 * Der Kreis nach der Rückkehr: die Gruppen-Karte, aus der das Anlegen kam,
 * steht wieder offen.
 */
export async function mountKreisRueckkehr(): Promise<void> {
  const host = await vorbereiten();
  root = createRoot(host);
  root.render(
    React.createElement(KreisScreen, {
      ...NAV,
      identity: IDENTITY,
      initialOpenGroupId: gruppenId,
      onInitialOpenGroupConsumed: () => { window.__rueckkehrVerbraucht = gruppenId; },
    } as never),
  );
  await new Promise((r) => setTimeout(r, 400));
}

/** Derselbe Kreis ohne Rückkehr — der Regelfall: alle Karten zugeklappt. */
export async function mountKreisNormal(): Promise<void> {
  const host = await vorbereiten();
  root = createRoot(host);
  root.render(
    React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
  );
  await new Promise((r) => setTimeout(r, 400));
}
