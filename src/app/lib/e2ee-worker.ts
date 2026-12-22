/**
 * E2EE Frame Worker — AES-GCM-256 Frame-Verschluesselung fuer Mesh-Modus
 *
 * Wird von RTCRtpScriptTransform aufgerufen.
 * Verschluesselt ausgehende und entschluesselt eingehende Media-Frames.
 *
 * Frame-Format (verschluesselt):
 *   [12 Byte IV][AES-GCM Ciphertext + 16 Byte Auth-Tag]
 */

const IV_LENGTH = 12;

let encryptKey: CryptoKey | null = null;
let decryptKey: CryptoKey | null = null;
let frameCounter = 0;
/**
 * 5133: this worker's pair runs without the frame layer — the peer's frame
 * transforms do nothing (WebKit on Linux, `frame-e2ee.ts`); its sealed SDP said
 * so. Frames pass as they are, both ways; DTLS-SRTP between the two stays.
 */
let plain = false;

/**
 * 5395: what this worker's sender transform did so far, told to the page once
 * per change — `run` (the transform started, no frame yet), `nokey` (frames
 * came and were dropped: no key), `sent` (a frame went out). The page names it
 * in the media check (`peerAudioSendState`): freund sent edge-laptop 0 B with
 * one encrypt worker standing, and nothing said whether that worker saw a frame.
 */
let told = '';
/** 5395: the worker's scope, taken once at load — a stand-in `self` (vector generation) may go after it. */
const scope = self as unknown as { postMessage?: (m: unknown) => void };
/** 6764: `opened` — a decrypt worker opened its first frame. */
function tell(state: 'run' | 'nokey' | 'sent' | 'opened'): void {
  if (told === state || told === 'sent') return;
  told = state;
  scope.postMessage?.({ type: 'state', state });
}

function generateIV(): Uint8Array {
  const iv = new Uint8Array(IV_LENGTH);
  // Deterministische IV-Basis aus Counter + Zufallskomponente
  const view = new DataView(iv.buffer);
  view.setUint32(0, frameCounter++);
  // Restliche 8 Bytes zufaellig
  crypto.getRandomValues(iv.subarray(4));
  return iv;
}

async function encryptFrame(
  frame: RTCEncodedVideoFrame | RTCEncodedAudioFrame,
  controller: TransformStreamDefaultController,
) {
  if (plain) {
    controller.enqueue(frame);
    tell('sent');
    return;
  }
  if (!encryptKey) {
    tell('nokey');
    // Fail-closed: ohne Key wird NICHT im Klartext gesendet — der Frame wird
    // verworfen, bis `setKey` den Call-Sender-Key nachschiebt (kurze
    // Schwarzblende statt stiller Krypto-Abschwaechung). Der Worker haengt
    // nur an Sendern, wenn E2EE aktiv ist (space-call-manager gated das).
    return;
  }

  try {
    const iv = generateIV();
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      encryptKey,
      frame.data,
    );

    const result = new ArrayBuffer(IV_LENGTH + encrypted.byteLength);
    const view = new Uint8Array(result);
    view.set(iv, 0);
    view.set(new Uint8Array(encrypted), IV_LENGTH);

    frame.data = result;
    controller.enqueue(frame);
    tell('sent');
  } catch (e) {
    // Fail-closed: bei Verschluesselungs-Fehler droppen, nie Klartext senden.
    console.error('[E2EE Worker] Encrypt error — Frame verworfen:', e);
  }
}

async function decryptFrame(
  frame: RTCEncodedVideoFrame | RTCEncodedAudioFrame,
  controller: TransformStreamDefaultController,
) {
  if (plain || !decryptKey) {
    controller.enqueue(frame);
    return;
  }

  const data = new Uint8Array(frame.data);
  if (data.byteLength < IV_LENGTH + 16) {
    // Zu kurz fuer IV + Auth-Tag — unverschluesselter Frame
    controller.enqueue(frame);
    return;
  }

  try {
    const iv = data.slice(0, IV_LENGTH);
    const ciphertext = data.slice(IV_LENGTH);

    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      decryptKey,
      ciphertext as BufferSource,
    );

    frame.data = decrypted;
    controller.enqueue(frame);
    tell('opened');
  } catch (e) {
    // AES-GCM Auth-Fehler — Frame droppen (manipuliert oder falsche Key)
    // Nicht weiterleiten, da Inhalt nicht verifiziert werden konnte
  }
}

// RTCRtpScriptTransform Event-Handler — Worker-Globals dafür werden lib.dom.d.ts noch nicht
// als Pflichtfeld geführt; weicher Cast über `any` reicht.
(self as unknown as { onrtctransform: (event: { transformer: { readable: ReadableStream; writable: WritableStream; options: { operation: string } } }) => void }).onrtctransform = (event) => {
  const { readable, writable, options } = event.transformer;
  const operation = options.operation;
  if (operation === 'encrypt') tell('run');

  const transform =
    operation === 'encrypt'
      ? new TransformStream({ transform: encryptFrame })
      : new TransformStream({ transform: decryptFrame });

  readable.pipeThrough(transform).pipeTo(writable);
};

// Key-Import via postMessage
self.addEventListener('message', async (event: MessageEvent) => {
  const { type, keyData } = event.data;
  if (type === 'plain') { plain = true; return; }
  if (type === 'setKey' && keyData) {
    const key = await crypto.subtle.importKey(
      'raw',
      keyData,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
    encryptKey = key;
    decryptKey = key;
    frameCounter = 0;
  }
});

/**
 * 5705: the page sets `sender.transform` / `receiver.transform` only after
 * this — the `rtctransform` event the browser fires on that worker is lost
 * when it comes before `onrtctransform` above stands (a module worker whose
 * chunk is still loading: freund's first call after a build switch sent 0 B
 * with its encrypt worker silent, „[aus q2 v1- sr]"). Last line of the
 * module: the handlers stand.
 */
scope.postMessage?.({ type: 'ready' });
