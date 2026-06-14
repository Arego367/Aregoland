/**
 * Signal-Konvergenz im 1:1-Anruf — 449d (Punkt 1 aus 449)
 *
 * Belegt, dass nach dem Handshake BEIDE Seiten eine offene Signal-Session haben
 * — nicht nur der Anrufer (WebRTC-Initiator), während der Angerufene
 * (Responder) auf dem schwächeren ECDH-Pfad hängen bleibt.
 *
 * Architektur-Hintergrund: X3DH ist asymmetrisch — genau EINE Seite ist der
 * Initiator (processPreKey → PreKeyWhisperMessage), die andere leitet ihre
 * Session aus genau dieser ersten Nachricht ab. Der Responder darf KEINE eigene
 * Session via processPreKey bauen (sonst zwei divergente Sessions). Er konvergiert
 * also nur, wenn er vom Initiator tatsächlich eine `{t:'sig'}`-Nachricht empfängt.
 *
 * Der Fix (p2p-manager `sendIdHandshake`): Sobald der Initiator seine Session aus
 * dem im Handshake gelernten Live-Bundle aufgebaut hat, sendet er das id ERNEUT —
 * diesmal über Signal (PreKeyWhisperMessage). Damit leitet der Responder seine
 * Session ab und beide reden durchgängig Signal. Genau diesen Nachrichten-Ablauf
 * bildet der Test über die echten session-manager-Funktionen nach.
 */
import { test, expect } from '@playwright/test';

test.describe('449d — Signal-Session beidseitig nach 1:1-Anruf', () => {
  test('Responder konvergiert auf Signal, sobald der Initiator das id über Signal nachsendet', async ({ page }) => {
    await page.goto('/');

    const result = await page.evaluate(async () => {
      const helpers = await import('/src/app/lib/signal/test-helpers.ts');
      const sm = await import('/src/app/lib/signal/session-manager.ts');
      const { KeyHelper, SessionBuilder, SignalProtocolAddress, createMemoryStore } = helpers;

      // Anrufer = WebRTC-Initiator (Alice), Angerufener = Responder (Bob)
      const aliceStore = createMemoryStore();
      aliceStore._identity = await KeyHelper.generateIdentityKeyPair();
      aliceStore._regId = KeyHelper.generateRegistrationId();
      const bobStore = createMemoryStore();
      bobStore._identity = await KeyHelper.generateIdentityKeyPair();
      bobStore._regId = KeyHelper.generateRegistrationId();

      // Bob hat nur einen Signed-Pre-Key (Signed-Pre-Key-only-X3DH wie 379e)
      const bobSignedPreKey = await KeyHelper.generateSignedPreKey(bobStore._identity, 1);
      await bobStore.storeSignedPreKey(1, bobSignedPreKey.keyPair);

      // Vor dem Handshake: keine Session auf beiden Seiten
      const aliceBefore = await sm.hasSignalSession(aliceStore as any, 'bob');
      const bobBefore = await sm.hasSignalSession(bobStore as any, 'alice');

      // Initiator (Alice) lernt Bobs Bundle (spät, im id-Handshake) und baut X3DH
      const bobAddr = new SignalProtocolAddress('bob', 1);
      const aliceBuilder = new SessionBuilder(aliceStore as any, bobAddr);
      await aliceBuilder.processPreKey({
        identityKey: bobStore._identity.pubKey,
        registrationId: bobStore._regId,
        signedPreKey: {
          keyId: 1,
          publicKey: bobSignedPreKey.keyPair.pubKey,
          signature: bobSignedPreKey.signature,
        },
      });
      const aliceSession = sm.getSessionCipher(aliceStore as any, 'bob');

      // 449d-Kern: Alice sendet das id JETZT erneut über die frische Signal-Session.
      // (Der eingebettete App-Typ `_st` entspricht dem encryptForConn-Wrapper.)
      const reSentId = await sm.signalEncrypt(
        aliceSession,
        JSON.stringify({ _st: 'id', _sp: JSON.stringify({ deviceId: 'alice' }) }),
      );
      const idWire = JSON.parse(sm.serializeSignalMessage(reSentId));

      // Responder (Bob) baut NICHT selbst processPreKey — er leitet seine Session
      // lazy aus genau dieser eingehenden Nachricht ab (decryptForConn-Race-Handler).
      const bobSession = sm.getSessionCipher(bobStore as any, 'alice');
      const idPlain = await sm.signalDecrypt(bobSession, { type: idWire.type, body: idWire.body });

      // Nach dem Empfang: BEIDE Seiten haben eine offene Signal-Session
      const aliceAfter = await sm.hasSignalSession(aliceStore as any, 'bob');
      const bobAfter = await sm.hasSignalSession(bobStore as any, 'alice');

      // Anruf-Simulation: Der Angerufene (Bob) sendet nun seinerseits ein
      // Anruf-Signal — es muss über Signal gehen und vom Anrufer lesbar sein.
      const callAnswer = await sm.signalEncrypt(
        bobSession,
        JSON.stringify({ _st: 'call', _sp: JSON.stringify({ action: 'answer' }) }),
      );
      const callWire = JSON.parse(sm.serializeSignalMessage(callAnswer));
      const callPlain = await sm.signalDecrypt(aliceSession, { type: callWire.type, body: callWire.body });

      return {
        aliceBefore, bobBefore, aliceAfter, bobAfter,
        idWireType: idWire.type,
        idTag: JSON.parse(idPlain)._st,
        callWireIsSig: callWire.t === 'sig',
        callTag: JSON.parse(callPlain)._st,
        callAction: JSON.parse(JSON.parse(callPlain)._sp).action,
      };
    });

    // Vor dem Handshake hat keine Seite eine Signal-Session
    expect(result.aliceBefore).toBe(false);
    expect(result.bobBefore).toBe(false);

    // Das nachgesendete id ist eine PreKeyWhisperMessage (type 3)
    expect(result.idWireType).toBe(3);
    expect(result.idTag).toBe('id');

    // KERN: nach dem Empfang haben BEIDE Seiten eine offene Signal-Session
    expect(result.aliceAfter).toBe(true);
    expect(result.bobAfter).toBe(true);

    // Der Angerufene sendet sein Anruf-Signal nun über Signal (nicht ECDH)
    expect(result.callWireIsSig).toBe(true);
    expect(result.callTag).toBe('call');
    expect(result.callAction).toBe('answer');
  });
});
