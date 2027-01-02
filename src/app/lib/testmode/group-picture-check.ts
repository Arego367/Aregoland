/**
 * 7300: does the partner device's picture arrive whole in a group call? Part of
 * `calls.group-accept`, on both devices.
 *
 * A picture that arrives at all may still be broken: with the frame layer the
 * receiving engine once took every picture for a key picture (`e2ee-worker.ts`,
 * `generateIV`), so after the first lost packet only blocks or black came, for
 * the whole call. Two calls inside one page lose no packet and look clean then.
 * The engine's own count shows it on every line: only few of the pictures of a
 * running camera are key pictures.
 */
import type { TestGroupCall } from '@/app/lib/testmode/app-bridge';
import { cameraIs } from '@/app/lib/testmode/cameraless-call-check';
import { drawnPicture } from '@/app/lib/testmode/drawn-picture';

/** So many decoded pictures make a verdict. */
const PICTURES_ENOUGH = 20;

/** Turns this device's camera on in the running group call, with a drawn picture in its place; gives back what ends it, null when it did not go on. */
export async function showDrawnPicture(group: Pick<TestGroupCall, 'camera'>): Promise<(() => void) | null> {
  const picture = drawnPicture();
  const on = await cameraIs(picture, () => group.camera(true)).catch(() => false);
  if (on) return picture.stop;
  picture.stop();
  return null;
}

/** `ok` is null while too few pictures came for a verdict; `coming`: at least one came. */
export async function groupPictureCheck(group: Pick<TestGroupCall, 'pictures'>, peer: string): Promise<{ ok: boolean | null; coming: boolean; text: string }> {
  const seen = await group.pictures(peer);
  if (!seen) return { ok: null, coming: false, text: 'keine Leitung' };
  const { decoded, keys } = seen;
  const count = `${decoded} Bilder, davon ${keys ?? '?'} ganze`;
  if (decoded < PICTURES_ENOUGH) return { ok: null, coming: decoded > 0, text: `zu wenige Bilder (${count})` };
  // An engine that does not count its key pictures shows at least that pictures come.
  if (keys !== null && keys * 2 > decoded) return { ok: false, coming: true, text: `Bild bleibt nach einem verlorenen Paket kaputt: die Gegenseite schickt jedes Bild als ganzes gekennzeichnet (${count})` };
  return { ok: true, coming: true, text: `Bild kommt an (${count})` };
}
