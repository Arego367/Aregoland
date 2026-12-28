// 5988bv (card 4 4.72): the scenario media.clean-picked. Picked media as a
// camera writes them, built in memory, go through the door every sent file
// takes (`stripMediaMetadata`) — nothing is stored or sent.

import { MediaMetadataError, stripMediaMetadata } from '@/app/lib/media-metadata';

/** The place the samples carry; no cleaned file may still hold it. */
const PLACE = '+52.5200+013.4050/testlauf';
/** The picture, video or sound of the samples; every cleaned file keeps it. */
const CONTENT = 'testlauf-content';

const enc = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const be16 = (n: number) => new Uint8Array([(n >> 8) & 0xff, n & 0xff]);
const be32 = (n: number) => new Uint8Array([(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]);
const le32 = (n: number) => be32(n).reverse();

function cat(...parts: Array<Uint8Array | string>): Uint8Array<ArrayBuffer> {
  const all = parts.map((p) => (typeof p === 'string' ? enc(p) : p));
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

const segment = (marker: number, body: Uint8Array) => cat(new Uint8Array([0xff, marker]), be16(body.length + 2), body);
const chunk = (type: string, body: Uint8Array | string) => { const b = cat(body); return cat(be32(b.length), type, b, be32(0)); };
const box = (type: string, ...body: Array<Uint8Array | string>) => { const b = cat(...body); return cat(be32(b.length + 8), type, b); };
const riffChunk = (type: string, body: string) => cat(type, le32(body.length), body);

/** The orientation 6 („turned right"), then the place. */
const EXIF = cat('Exif\0\0MM\0*', be32(8), be16(1), be16(0x0112), be16(3), be32(1), be16(6), be16(0), be32(0), PLACE);

/** The picture lies in `mdat`; `iloc` names where the picture and its Exif item are. */
function heic(): Uint8Array<ArrayBuffer> {
  const infe = (id: number, type: string) => box('infe', new Uint8Array([2, 0, 0, 0]), be16(id), be16(0), type, '\0');
  const head = box('ftyp', 'heic', be32(0), 'mif1heic');
  const item = (id: number, at: number, length: number) => cat(be16(id), be16(0), be16(1), be32(at), be32(length));
  const meta = (at: number) => box('meta', be32(0),
    box('iinf', be32(0), be16(2), infe(1, 'hvc1'), infe(2, 'Exif')),
    box('iloc', be32(0), new Uint8Array([0x44, 0]), be16(2), item(1, at, CONTENT.length), item(2, at + CONTENT.length, PLACE.length)));
  return cat(head, meta(head.length + meta(0).length + 8), box('mdat', CONTENT, PLACE));
}

const SAMPLES: ReadonlyArray<readonly [name: string, type: string, bytes: Uint8Array<ArrayBuffer>]> = [
  ['Foto.jpg', 'image/jpeg', cat(new Uint8Array([0xff, 0xd8]), segment(0xe1, EXIF), segment(0xfe, enc(PLACE)), segment(0xda, new Uint8Array(6)), CONTENT, new Uint8Array([0xff, 0xd9]), PLACE)],
  ['Bild.png', 'image/png', cat('\x89PNG\r\n\x1a\n', chunk('tEXt', PLACE), chunk('IDAT', CONTENT), chunk('IEND', ''))],
  ['Bild.webp', 'image/webp', cat('RIFF', le32(4 + 24 + 34), 'WEBP', riffChunk('VP8 ', CONTENT), riffChunk('EXIF', PLACE))],
  ['Foto.heic', 'image/heic', heic()],
  ['Video.mp4', 'video/mp4', cat(box('ftyp', 'isom', be32(0)), box('mdat', CONTENT), box('moov', box('mvhd', new Uint8Array(100)), box('trak', box('udta', box('\xa9xyz', PLACE)))))],
  ['Lied.mp3', 'audio/mpeg', cat('ID3', new Uint8Array([4, 0, 0, 0, 0, 0, PLACE.length]), PLACE, new Uint8Array([0xff, 0xfb]), CONTENT)],
];

const latin1 = async (file: File) => new TextDecoder('latin1').decode(await file.arrayBuffer());

/** Every kind of picked medium loses its place and keeps its content, name and type; a photo stays upright. */
export async function checkPlaceGone(): Promise<void> {
  for (const [name, type, bytes] of SAMPLES) {
    const clean = await stripMediaMetadata(new File([bytes], name, { type }));
    const text = await latin1(clean);
    if (text.includes(PLACE)) throw new Error(`${name} still carries its place`);
    if (!text.includes(CONTENT)) throw new Error(`${name} lost its content`);
    if (clean.name !== name || clean.type !== type) throw new Error(`${name} (${type}) came back as ${clean.name} (${clean.type})`);
    if (name === 'Foto.jpg' && !text.includes('\x01\x12\0\x03\0\0\0\x01\0\x06')) throw new Error('the photo lost the turn it is shown with');
  }
}

/** A broken photo or video is refused, never sent with its place. */
export async function checkBrokenRefused(): Promise<void> {
  for (const [name, type, bytes] of SAMPLES.filter(([n]) => n === 'Foto.jpg' || n === 'Video.mp4')) {
    const cut = new File([bytes.slice(0, name === 'Foto.jpg' ? 40 : bytes.length - 5)], name, { type });
    const got = await stripMediaMetadata(cut).then(() => 'came through', (e: unknown) => (e instanceof MediaMetadataError ? null : String(e)));
    if (got) throw new Error(`a cut-off ${name} ${got}`);
  }
}

/** A document is no medium: the very same file goes on. */
export async function checkDocumentUntouched(): Promise<void> {
  const pdf = new File(['%PDF-1.7 testlauf'], 'Rechnung.pdf', { type: 'application/pdf' });
  if ((await stripMediaMetadata(pdf)) !== pdf) throw new Error('a PDF was changed');
}
