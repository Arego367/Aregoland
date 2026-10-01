/**
 * Test helper for `banner-row-count.spec.ts` (Deckblatt 1966, finding 1966au).
 * Lies under `tests/` on purpose but is served and transformed by the Vite dev
 * server, so the bare imports (`react`, `@/…`) resolve exactly as in app code.
 * Model: `restore-choice-dialog.mount.ts`.
 *
 * WHY A MOUNT AND NOT ONLY THE REAL APP. The row's promise — every standing
 * state is findable — must hold at ANY number of states, and the app cannot
 * produce all six in a browser (the PC-shell update needs Tauri, the account
 * certification a fingerprint account with a second device). A count the check
 * cannot reach is a count the check does not cover, so the states come from here
 * instead: the REAL `BannerRow` and the REAL `BannerEntry`, with the real ids of
 * `BANNER_ORDER` and texts as long as the real ones. What the real app adds —
 * the row inside the shell, with real states — `banner-row-count.spec.ts`
 * measures separately on top of this.
 */
// Die Stile der App — die Mess-Seite ist leer (`/e2e-blank`), damit der Start
// der App sie nicht unter sich wegzieht (ein Neuladen des Stücks räumt jeden
// von Hand eingehängten Knoten weg). Ohne diese zwei Zeilen stünde die Zeile
// ohne Tailwind da und jede Messung wäre eine andere.
import '@/styles/index.css';
import '@/styles/app-lock.css';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import BannerRow, { BannerEntry, BANNER_ORDER, type BannerId } from '@/app/components/BannerRow';
import Button from '@/app/components/Button';
import LiveRegion from '@/app/components/LiveRegion';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'banner-row-host';

/** Titles and texts in the length of the real ones (measured 155–360 px at 330 px wide). */
const TEXTS: Record<BannerId, { title: string; body: string; action: string }> = {
  'playground': {
    title: 'Spielwiese – nicht die echte App',
    body: 'Hier kannst du alles ausprobieren. Alles hier wird jede Nacht um 3 Uhr gelöscht: Konten, Kontakte und Chats. Nichts davon kommt in der echten App an.',
    action: 'Zur echten App',
  },
  'listen-latch': {
    title: 'Nachrichten kommen gerade nicht an',
    body: 'Der Empfang ließ sich beim Start nicht einrichten – bis dahin erreichen dich keine Nachrichten und Anrufe. Neu laden hilft meistens. Hilft es nicht, liegt der Fehler bei uns: bitte über die Hilfe melden.',
    action: 'Neu laden',
  },
  'proof-missing': {
    title: 'Dieses Gerät ist nicht ausgewiesen',
    body: 'Beim Anmelden konnte sich dieses Gerät nicht ausweisen — meistens, weil die Bestätigung abgebrochen wurde. Solange das so ist, kommen Nachrichten und Kontakt-Anfragen nicht bei dir an.',
    action: 'Jetzt ausweisen',
  },
  'line-elsewhere': {
    title: 'Aregoland ist in einem anderen Fenster offen',
    body: 'Nachrichten und Anrufe laufen gerade dort, nicht hier. Willst du hier weitermachen, hol die Verbindung in dieses Fenster — das andere ruht dann.',
    action: 'Hier verwenden',
  },
  'device-unlisted': {
    title: 'Dieses Gerät steht nicht in der Geräte-Liste',
    body: 'Die Geräte-Liste deines Kontos kommt seit über einem Tag ohne dieses Gerät zurück. Der Abgleich mit deinen anderen Geräten läuft dadurch nicht mehr. Du kannst dieses Gerät wieder verbinden: seinen Code zeigen und mit einem anderen Gerät deines Kontos scannen.',
    action: 'Geräte ansehen',
  },
  'guardian-cert': {
    title: 'Gerät für dein Kind bestätigen',
    body: 'Bestätige jedes deiner Geräte einmal — auch die anderen, nicht nur dieses. Dann erkennt dein Kind sie sicher und Nachrichten von dort kommen an.',
    action: 'Gerät bestätigen',
  },
  'guardian-setting-too-old': {
    title: 'Etwas von deinem Verwalter wartet',
    body: 'Dein Verwalter hat etwas eingestellt, das diese Fassung noch nicht anzeigen kann. Sobald du die App aktualisierst, wird es übernommen.',
    action: 'Im Play Store öffnen',
  },
  'update-native': {
    title: 'Neue App-Version im Play Store',
    body: 'Bitte die Aregoland-App im Play Store aktualisieren.',
    action: 'Im Play Store öffnen',
  },
  'update-desktop': {
    title: 'Neue Version für den PC',
    body: 'Eine neue Fassung der PC-App steht bereit.',
    action: 'Installieren',
  },
};

let root: Root | null = null;

/**
 * Eine Aufschrift, die länger ist als die Spalte — der Fall aus 1966az: unter
 * dem Text bleiben der Aktion 224 px, die längste im Haus gebaute Aufschrift
 * misst 233. In der Zeile ist heute keine so lang; die Form muss trotzdem
 * halten, sonst hält der Wortlaut und nicht die Form.
 */
export const LANGE_AUFSCHRIFT = 'Jetzt ausweisen und die Bestätigung wiederholen';

function entry(id: BannerId, longLabel = false) {
  const text = TEXTS[id];
  return React.createElement(
    LiveRegion,
    { key: id, tone: 'polite' as const },
    React.createElement(BannerEntry, {
      id,
      tone: id.startsWith('update-') ? ('accent' as const) : ('warning' as const),
      icon: React.createElement('span', { 'data-probe-icon': id }, '!'),
      title: text.title,
      description: text.body,
      actions: React.createElement(
        Button,
        { size: 'sm' as const, variant: 'secondary' as const, onClick: () => {} },
        longLabel ? LANGE_AUFSCHRIFT : text.action,
      ),
    }),
  );
}

/** Mount the real row with `count` standing states, inside a shell like App's. */
export async function mountBannerRow(opts: { count: number; language?: string; longLabel?: boolean }): Promise<void> {
  await i18n.changeLanguage(opts.language ?? 'de');

  // The real app out of the way, if this is its page — hidden, not removed.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  // The shell of `App.tsx`: the row on top, the screen area below it.
  host.className = 'fixed inset-0 flex flex-col bg-background text-fg';
  document.body.appendChild(host);

  root = createRoot(host);
  root.render(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(BannerRow, null,
        BANNER_ORDER.slice(0, opts.count).map((id) => entry(id, opts.longLabel === true))),
      React.createElement(
        'div',
        { className: 'flex-1 min-h-0 relative overflow-y-clip', 'data-fake-screen': '' },
        React.createElement('div', { style: { height: '200vh' }, 'data-fake-screen-body': '' }, 'Bildschirm'),
      ),
    ),
  );
  await new Promise((resolve) => setTimeout(resolve, 120));
}

export function unmountBannerRow(): void {
  root?.unmount();
  root = null;
  document.getElementById(HOST_ID)?.remove();
}
