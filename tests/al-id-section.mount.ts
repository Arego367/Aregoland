/**
 * Test-Helfer zu `al-id-section.spec.ts`. Liegt wie `birthday-section.mount.ts`
 * unter tests/, wird vom Vite-Dev-Server ausgeliefert und transformiert — so
 * lösen sich die nackten Import-Namen (react, @/…) wie im echten App-Code auf.
 * Nur der Dev-Server lädt das; in den Produktions-Build geht es nicht ein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import ProfileScreen from '@/app/components/ProfileScreen';
import AppToastHost from '@/app/components/AppToast';
import { subscribeAppToast } from '@/app/lib/app-toast';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import i18n from '@/i18n/i18n';

const PROFILE_KEY = 'aregoland_profile';
const IDENTITY_KEY = 'aregoland_identity';
const AL_ID_KEY = 'aregoland_al_id';
const FSK_KEY = 'aregoland_fsk';
const SESSION_TOKEN_KEY = 'aregoland_session_token';

const EMPTY_PROFILE = {
  firstName: 'Test', lastName: 'Mensch', nickname: '', status: '',
  birthday: '', birthdayVisibility: 'none',
  birthdayParts: { day: false, month: false, year: false },
  birthdayAgeUnits: [],
  socialLinks: [], addresses: [], contactEntries: [], avatarBase64: null,
};

/**
 * Mountet den Profil-Bildschirm mit einer ECHTEN Software-Identität: frisches
 * P-256-Paar, Geräte-ID aus dem Fingerabdruck des öffentlichen Schlüssels —
 * genau wie `createIdentity`. Nur so läuft der Wechsel-Weg wirklich durch
 * (`getSigningKey` → `signData`); mit einem Attrappen-Blob bräche er schon vorm
 * Netz ab und der Test prüfte nichts.
 *
 * `alId` ist die AL-ID, die das Profil beim Öffnen zeigt (null = noch keine).
 * Der Aufrufer stubbt `/identity/change-al-id` und `/whoami/*` per `page.route`.
 *
 * 1001: `fskLevel` entscheidet, ob „AL-ID aussuchen" überhaupt erscheint (erst ab
 * 18) — ohne Angabe bleibt das Konto auf 0 wie bisher. Das `session_token` ist
 * der Ausweis für die Sofort-Auskunft beim Tippen; ohne ihn fragt die App gar
 * nicht erst.
 */
/**
 * Jeder Toast, der seit dem Mount herausging — auch der, der längst wieder
 * ausgeblendet ist.
 *
 * Warum an der Quelle und nicht im DOM: Eine Playwright-Zusicherung wiederholt,
 * bis sie zutrifft, und ein Toast blendet sich nach `durationMs` selbst aus.
 * „Der Toast-Bereich ist leer" wird also spätestens beim Verschwinden wahr und
 * geht GRÜN durch, obwohl der Toast dastand — auch mit vorgeschalteter
 * Wartezeit, denn Warten hilft dem Wiederholen nur beim Verschwinden. Wer
 * Abwesenheit prüfen will, hört darum am Kanal mit (dieselbe Bauform wie in
 * `app-lock-settings.mount.ts`).
 */
let gesehen: string[] = [];
let abo: (() => void) | null = null;

/** Was seit dem letzten Mount an Toasts kam (Reihenfolge des Auftauchens). */
export function toastsSeen(): string[] {
  return [...gesehen];
}

export async function mountAlIdSection(
  alId: string | null,
  { fskLevel = 0, sessionToken = null }: { fskLevel?: number; sessionToken?: string | null } = {},
): Promise<string> {
  // Card 0.31: Ohne gemerkte Wahl startet die App in der Sprachwahl — ganz ohne
  // Sprachdatei. Dieser Prüfstand misst deutsche Texte, also fordert er Deutsch
  // ausdrücklich an; sonst stünden hier die Notbehelfe aus den Schlüsselnamen.
  await i18n.changeLanguage('de');
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);

  localStorage.setItem(PROFILE_KEY, JSON.stringify(EMPTY_PROFILE));
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({
    deviceId,
    displayName: 'Testmensch',
    publicKeyJwk,
    privateKeyJwk,
    keyType: 'jwk',
    keyMaterial: 'software',
    createdAt: new Date().toISOString(),
  }));
  if (alId) localStorage.setItem(AL_ID_KEY, alId);
  else localStorage.removeItem(AL_ID_KEY);
  localStorage.setItem(FSK_KEY, JSON.stringify({
    level: fskLevel, verified: fskLevel > 0, verifiedAt: null, method: fskLevel > 0 ? 'eudi' : null,
  }));
  if (sessionToken) localStorage.setItem(SESSION_TOKEN_KEY, sessionToken);
  else localStorage.removeItem(SESSION_TOKEN_KEY);

  document.getElementById('al-id-host')?.remove();
  const host = document.createElement('div');
  host.id = 'al-id-host';
  // Der Host liegt UNTER den Dialog-Ebenen (z-40/z-50, siehe 0.1.8) — mit einem
  // sehr hohen z-Index deckte er das an den Dokument-Rumpf gehängte Blatt zu:
  // im Baum wäre es da, im Bild unsichtbar (und ein Screenshot behauptete, es
  // fehle). Damit der Host trotzdem oben liegt, wird die App darunter
  // ausgeblendet statt überdeckt — sie wird hier ohnehin nicht gebraucht.
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;';
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  document.body.appendChild(host);

  // „Hilfe öffnen" nur mitschreiben statt wirklich navigieren — der Test prüft,
  // DASS der Melde-Weg dorthin abbiegt, nicht die Hilfe selbst.
  const w = window as unknown as { __alIdOpenedHelp?: number; __alIdOpenSupport?: number };
  w.__alIdOpenedHelp = 0;
  w.__alIdOpenSupport = 0;
  window.addEventListener('aregoland-open-support', () => { w.__alIdOpenSupport = (w.__alIdOpenSupport ?? 0) + 1; });

  const noop = () => {};
  // Der Toast-Halter wird MITGEMOUNTET: in der echten App hängt er an `App`
  // (`#root`), und das ist hier ausgeblendet. Ohne ihn liefe jede Rückmeldung
  // des Wechsels ins Leere — der Test sähe „kein Fehler" statt „keine Antwort".
  createRoot(host).render(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(ProfileScreen, {
        onBack: noop,
        onOpenQRCode: noop,
        onOpenSettings: noop,
        onOpenHelp: () => { w.__alIdOpenedHelp = (w.__alIdOpenedHelp ?? 0) + 1; },
      }),
      React.createElement(AppToastHost),
    ),
  );

  // Mithören, was an Toasts herausgeht. Das Abo läuft neben dem Halter her; der
  // Halter zeigt sie, hier werden sie gezählt.
  abo?.();
  abo = subscribeAppToast((liste) => {
    for (const t of liste) if (!gesehen.includes(t.text)) gesehen.push(t.text);
  });

  await new Promise((r) => setTimeout(r, 250));
  // ERST JETZT auf null: was beim Hochfahren gemeldet wurde, gehört nicht dem
  // Test. Ab hier zählt nur, was die Seite selbst auslöst.
  gesehen = [];
  return deviceId;
}
