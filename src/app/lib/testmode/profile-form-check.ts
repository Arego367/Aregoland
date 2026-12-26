/**
 * 7096 (card 2 2.1.10): an open „Mein Profil" follows the stored profile. The
 * profile was changed or deleted on another own device while the page stood
 * open here: what the person has not touched takes the new stand, what they
 * typed stays. Before, the page kept its old copy and „Speichern" brought a
 * deleted profile back on every device and at the contacts.
 *
 * The page is drawn off-screen over a made-up profile. Everything happens
 * before the page draws again, and the person's own profile lies there as it
 * was afterwards. The change is told to this page alone (its own listener, not
 * the event), and „Speichern" is never pressed: nothing leaves the device.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import ProfileScreen from '@/app/components/ProfileScreen';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { PROFILE_KEY } from '@/app/lib/own-profile-sync';
import { followStoredProfile } from '@/app/lib/profile-form';
import { probeRoot } from './probe-root';

const CHANGED = 'aregoland-profile-updated';

/** An entry the person changed keeps its place in its list (made-up lists, nothing is stored). */
function editedKeepsPlace(): void {
  const list = (what: string, base: string[], form: string[], stored: string[], want: string[]) => {
    const e = (values: string[]) => ({ entries: values.map((value) => ({ type: 'mobile', label: 'Test', value })) });
    const got = followStoredProfile(e(base), e(form), e(stored)).entries.map((x) => x.value).join();
    if (got !== want.join()) throw new Error(`${what}: ${got} statt ${want.join()}`);
  };
  list('ersten Eintrag geändert', ['1', '2'], ['1a', '2'], ['1', '2'], ['1a', '2']);
  list('mittleren geändert, am anderen Gerät einer dazu', ['1', '2', '3'], ['1', '2a', '3'], ['1', '2', '3', '4'], ['1', '2a', '3', '4']);
  list('ersten geändert, am anderen Gerät der letzte weg', ['1', '2', '3'], ['1a', '2', '3'], ['1', '2'], ['1a', '2']);
  list('einen entfernt, am anderen Gerät einer dazu', ['1', '2'], ['2'], ['1', '2', '3'], ['2', '3']);
  list('einen dazu, am anderen Gerät alles gelöscht', ['1', '2'], ['1', '2', '3'], [], ['3']);
}

export function openProfileFollows(signal: AbortSignal, nonce: string): void {
  editedKeepsPlace();
  const noop = () => {};
  const before = readLocal(PROFILE_KEY);
  const old = { firstName: `Altstand${nonce}`, lastName: `Prüf${nonce}`, nickname: `Spitz${nonce}`, status: '', contactEntries: [{ type: 'mobile', label: 'Test', value: `0170 ${nonce}` }] };
  const typed = `Getippt${nonce}`;
  const heard: EventListener[] = [];
  const listen = window.addEventListener;
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden');
  const fields = () => [...host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')];
  const shows = (text: string) => fields().some((f) => f.value === text) || (host.textContent ?? '').includes(text);
  const expect = (what: string, text: string, want: boolean) => {
    if (shows(text) !== want) throw new Error(`${what}: „${text}“ ${want ? 'fehlt im' : 'steht noch im'} offenen Profil`);
  };
  const tell = () => flushSync(() => { for (const l of heard) l(new Event(CHANGED)); });
  try {
    writeLocal(PROFILE_KEY, JSON.stringify(old));
    window.addEventListener = function (this: Window, type: string, l: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) {
      if (type === CHANGED && typeof l === 'function') heard.push(l);
      Reflect.apply(listen, window, [type, l, o]);
    } as typeof window.addEventListener;
    try {
      flushSync(() => root.render(createElement(ProfileScreen, { onBack: noop, onOpenQRCode: noop, onOpenSettings: noop })));
    } finally { window.addEventListener = listen; }
    for (const v of [old.firstName, old.lastName, old.nickname, old.contactEntries[0].value]) expect('beim Öffnen', v, true);

    // The person types another last name, and has not saved it.
    const field = fields().find((f) => f.value === old.lastName) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, typed);
    flushSync(() => { field.dispatchEvent(new Event('input', { bubbles: true })); });
    expect('nach dem Tippen', typed, true);

    const newNick = `Neu${nonce}`;
    writeLocal(PROFILE_KEY, JSON.stringify({ ...old, nickname: newNick }));
    tell();
    expect('nach einer Änderung am anderen Gerät', newNick, true);
    expect('nach einer Änderung am anderen Gerät', old.nickname, false);
    expect('nach einer Änderung am anderen Gerät', typed, true);

    dropLocal(PROFILE_KEY);
    tell();
    for (const v of [old.firstName, newNick, old.contactEntries[0].value]) expect('nach dem Löschen am anderen Gerät', v, false);
    expect('nach dem Löschen am anderen Gerät', typed, true);
  } finally {
    if (before === null) dropLocal(PROFILE_KEY); else writeLocal(PROFILE_KEY, before);
    done();
  }
}
