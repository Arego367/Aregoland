/**
 * Die erfundenen Inhalte des Demo-Modus — Familie Mustermann (Deckblatt 1703).
 *
 * QUELLE IST EIN DATENBLATT, KEIN EINFALL: das Datenblatt der Demo-Familie (früher `Doku/Designer`, 6247 gelöscht).
 * Was dort steht, steht hier; was dort nicht steht, steht hier auch nicht.
 * Diese Datei füllt den (bereits abgetrennten) Speicher, BEVOR der App-Rumpf
 * geladen wird — die App findet danach ein eingerichtetes Konto vor und
 * verhält sich wie immer. Nachgebaut wird nichts: die Bausteine, Bildschirme
 * und Abläufe sind die echten (Aras, 06.09.2026: „nie etwas ausdenken, nur
 * alles was belegt ist zeigen").
 *
 * AUS WESSEN SICHT (1703ap): Dieselbe Welt hat vier Seiten. Wer „ich" ist,
 * entscheidet die Sicht; alles andere folgt daraus und wird NICHT je Sicht
 * entschieden — meine Kontakte sind die anderen drei, ich verwalte, wer mich
 * als Verwalter nennt, und ich bin in den Gruppen, die mich nennen. Die Welt
 * selbst steht einmal in `demo-menschen.ts`.
 *
 * WAS HIER NICHT ERFUNDEN WIRD, obwohl die Oberfläche es zeigt: AL-IDs. Das
 * Datenblatt nennt keine, und eine ausgedachte AL-ID wäre genau der Schritt,
 * den die Regel oben verbietet. Sie fehlen darum — gemeldet an den Designer,
 * nicht heimlich gefüllt. Dasselbe gilt für die Anschrift: keine im Datenblatt,
 * also keine hier.
 *
 * ZWEI FALLSTRICKE, die den Speicher still verbiegen (beide am Code
 * nachgesehen):
 *   * Eine Geräte-Kennung ist der SHA-256-Fingerabdruck des öffentlichen
 *     Schlüssels und wird nachgerechnet (`account-devices.ts`, `mergeDevice`).
 *     Darum wird hier zu JEDEM Menschen und JEDEM Gerät ein echtes
 *     ECDSA-P-256-Paar erzeugt und die Kennung mit `deriveDeviceIdFromJwk`
 *     abgeleitet — nicht ausgedacht.
 *   * Eine Kennung darf nicht gleichzeitig Kontakt und eigenes Gerät sein:
 *     `saveContact` weist eine Kennung aus dem eigenen Geräte-Verzeichnis ab,
 *     und die Menschen-Liste streicht sie wieder heraus. Eigene Geräte und
 *     fremde Menschen bekommen darum getrennte Paare.
 */

import { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair } from "@/app/auth/crypto";
import { MENSCHEN, voll, type DemoPerson, type SichtId } from "./demo-menschen";
import { generateEudiHashCandidate, writeDemoGuardianIds } from "@/app/auth/identity";
import { writeLocal, writeLocalList } from "@/app/lib/local-store";
import { AL_ID_KEY, EUDI_HASH_KEY, ELECTED_MAIN_DEVICE_KEY, IDENTITY_STORAGE_KEY, OWN_DEVICE_NAME_KEY } from "@/app/auth/identity";
import { ONBOARDING_DONE_KEY, STORAGE_KEY as FSK_KEY } from "@/app/auth/fsk";
import { CONTACTS_KEY } from "@/app/auth/contacts";
import { PROFILE_KEY as OWN_PROFILE_KEY } from "@/app/lib/own-profile-sync";
import { MY_UPDATED_AT_KEY as PROFILE_UPDATED_AT_KEY, SHARED_KEY as SHARED_CONTACT_PROFILES_KEY } from "@/app/lib/shared-contact-profiles";
import { OWN_PROFILE_KEY as OWN_DEVICE_PROFILE_KEY, ROSTER_KEY as ACCOUNT_DEVICES_KEY, SHARE_AT_KEY as ACCOUNT_DEVICES_SHARE_AT_KEY } from "@/app/lib/account-devices";
import { APPROVED_KEY as GUARDIAN_APPROVED_KEY } from "@/app/lib/child-lock";
import { NOTES_KEY as CONTACT_NOTES_KEY } from "@/app/lib/contact-notes";
import { CHILD_PROFILES_KEY, LINKED_CHILDREN_KEY } from "@/app/lib/guardian-children";
import { STORE_KEY as PEER_DEVICE_NAMES_KEY } from "@/app/lib/peer-device-names";
import { STORE_KEY as DEVICE_LAST_SEEN_KEY } from "@/app/lib/device-last-seen";
import { seedDemoKreis } from "./demo-kreis";

/** Ein frisches Schlüsselpaar samt abgeleiteter Kennung. */
export interface DemoKeys {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
}

/**
 * 5527ce: every pair made here, by its device id — in memory only, for this
 * load. The invented house's messages are signed with their authors' own keys
 * (`demo-haus.ts`), so they read as signed, not „unsigniert“. Nothing of it is
 * stored; the tab's end takes it.
 */
const madeKeys = new Map<string, DemoKeys>();

/** The pair this load made for `deviceId`, if any (5527ce). */
export function demoKeysOf(deviceId: string): DemoKeys | undefined {
  return madeKeys.get(deviceId);
}

export async function createKeys(): Promise<DemoKeys> {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const keys = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
  madeKeys.set(keys.deviceId, keys);
  return keys;
}

/**
 * Ein Zeitpunkt, der zur Demo passt: so viele Tage zurück wie angegeben.
 *
 * Feste Daten würden die Demo altern lassen — in vier Wochen stünde überall
 * ein Vorjahr. Dieselbe Überlegung wie bei den Terminen im Datenblatt, die
 * bewusst als Wochentage notiert sind.
 */
function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

/** `YYYY-MM-DD` → die Teile, in denen ein geteilter Geburtstag abgelegt wird. */
function birthdayParts(iso: string): { year: number; month: number; day: number } {
  const [year, month, day] = iso.split("-").map((part) => Number(part));
  return { year, month, day };
}

/** `YYYY-MM-DD` → `dd.mm.yyyy`, die Form der eigenen Kontakt-Notiz. */
function germanDate(iso: string): string {
  const { year, month, day } = birthdayParts(iso);
  return `${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}.${year}`;
}

/**
 * Den abgetrennten Speicher mit dem Demo-Konto füllen — aus der gewählten SICHT.
 *
 * Geschrieben wird über `writeLocal`/`writeLocalList` — den ehrlichen Weg der
 * App (1409), nicht am Riegel vorbei. Er meldet zurück, ob wirklich abgelegt
 * wurde; hier kann er das nur bejahen, weil der Speicher im Arbeitsspeicher
 * liegt und keine Grenze kennt.
 */
export async function seedDemoAccount(sicht: SichtId): Promise<void> {
  const ich = MENSCHEN.find((m) => m.id === sicht);
  if (!ich) throw new Error(`demo_unbekannte_sicht:${sicht}`);
  const andere = MENSCHEN.filter((m) => m.id !== ich.id);
  const kennung = await seedKontakte(ich, andere, await seedIch(ich));

  // ── Der Kreis ─────────────────────────────────────────────────────────────
  await seedDemoKreis({
    sicht: ich.id,
    max: kennung.max,
    maria: kennung.maria,
    lea: kennung.lea,
    lina: kennung.lina,
  });

  // 5527ce/5527cr: on dev the ?demo=1 visitor sits in the invented house of
  // the demo-stadt people as a plain member. None of them is Max's contact:
  // each gets a fresh real device id, as anyone in an entry who is not mine.
  if (ich.id === "max") {
    const { planDemoHaus } = await import("./demo-haus");
    const { STADT_MENSCHEN } = await import("./demo-stadt");
    await planDemoHaus({
      me: null,
      myDeviceId: kennung.max,
      visitor: { deviceId: kennung.max, displayName: voll(ich) },
      idOf: async (pid) => {
        const mensch = STADT_MENSCHEN.find((m) => m.id === pid);
        if (!mensch) throw new Error(`demo_stadt_mensch:${pid}`);
        return { deviceId: (await createKeys()).deviceId, displayName: voll(mensch) };
      },
    });
  }
}

/**
 * MICH SELBST anlegen — Identität, Stufe, Profil, Geräte — und die Kennung
 * dieses Geräts zurückgeben.
 *
 * Eine eigene Funktion, weil zwei Welten sie brauchen (2736an): Familie Mustermann
 * und die Leute aus `demo-stadt.ts`. Ein Mensch wird nur auf EINE Art angelegt;
 * eine zweite Fassung liefe beim nächsten Speicher-Schlüssel daneben.
 */
export async function seedIch(ich: DemoPerson): Promise<string> {
  const now = new Date().toISOString();

  // ── Ich selbst ─────────────────────────────────────────────────────────────
  //
  // Ein Schlüsselpaar je Gerät — und mindestens EINS, auch wenn das Datenblatt
  // für diesen Menschen kein Gerät nennt (Maria). Das Gerät, auf dem die Demo
  // läuft, gibt es ja; unbenannt zu sein ist etwas anderes als nicht zu
  // existieren.
  const geraeteZahl = Math.max(1, ich.geraete.length);
  const ownDeviceKeys = await Promise.all(Array.from({ length: geraeteZahl }, () => createKeys()));
  const self = ownDeviceKeys[0];

  const binKind = ich.verwalter.length > 0;

  const identitaet: Record<string, unknown> = {
    deviceId: self.deviceId,
    displayName: voll(ich),
    publicKeyJwk: self.publicKeyJwk,
    privateKeyJwk: self.privateKeyJwk,
    createdAt: daysAgo(400),
    keyMaterial: "software",
    keyType: "jwk",
  };
  // Ein Kind-Konto ist kein Erwachsenen-Konto mit kleinerer Zahl: `isChildAccount()`
  // liest `is_child`, und `getVerwalter()` liest `guardians` aus DERSELBEN
  // Identität (`auth/identity.ts`). Ohne beides gäbe es die Kind-Sicht im Kreis
  // gar nicht — die Demo zeigte ein Erwachsenen-Konto mit FSK 6.
  if (binKind) {
    identitaet.is_child = true;
    identitaet.guardians = [];
  }
  writeLocal(IDENTITY_STORAGE_KEY, JSON.stringify(identitaet));
  writeLocal(ELECTED_MAIN_DEVICE_KEY, self.deviceId);
  if (ich.geraete[0]) writeLocal(OWN_DEVICE_NAME_KEY, ich.geraete[0].name);
  // Die AL-ID. Sie ist nicht ausgedacht, sondern aus dem Vorrat freigehalten
  // (`signaling-server/al-id-reserved-vorrat.js`) — dieselbe Vorsorge wie bei
  // den Rufnummern: was im Video steht, bekommt nie ein echter Mensch. Ohne sie
  // steht in der Profil-Karte dauerhaft „Wird geladen …", denn den Wert holte
  // die App sonst vom Server.
  writeLocal(AL_ID_KEY, ich.alId);

  // Der Konto-Anker. Er wird NICHT ausgedacht, sondern mit dem Generator der
  // App selbst gewürfelt — genau so, wie sie es bis zum echten EUDI-Rundlauf
  // auch im Betrieb tut (`generateEudiHashCandidate`, Testphase). Ohne ihn
  // sagt die Geräte-Seite „Deinem Konto fehlt noch sein Anker" und zeigt gar
  // nichts (gemessen).
  //
  // Die STUFE kommt aus dem Menschen, nicht aus dieser Zeile. `verified: true`
  // muss stehen, sonst legt sich der Erst-Start-Bildschirm über alles
  // (`App.tsx`: `!isOnboardingDone() && !fsk.verified`) und die Demo zeigte
  // statt der App ihre Einrichtung — was sie für die Sicht „neu" ja auch soll,
  // aber eben nur dort.
  const eudiHash = generateEudiHashCandidate();
  writeLocal(EUDI_HASH_KEY, eudiHash);
  writeLocal(FSK_KEY,
    JSON.stringify({
      level: ich.fskLevel,
      verified: true,
      verifiedAt: daysAgo(400),
      method: "eudi",
      eudiHash,
    }),
  );
  writeLocal(ONBOARDING_DONE_KEY, "1");

  // Eigenes Profil: Name, Geburtstag und die Kontaktwege aus dem Datenblatt.
  // Die Nummern stammen aus den Drama Numbers der Bundesnetzagentur
  // (Mitteilung 148/2021), die Adresse aus `example.com` (RFC 2606) — beides
  // ist dauerhaft reserviert und erreicht niemanden. Was das Datenblatt für
  // diesen Menschen nicht nennt, steht auch nicht da (Lina hat keine Nummer).
  const eigeneWege: { type: string; label: string; value: string }[] = [];
  if (ich.mobile) eigeneWege.push({ type: "mobile", label: "Privat", value: ich.mobile });
  if (ich.landline) eigeneWege.push({ type: "phone", label: "Festnetz", value: ich.landline });
  if (ich.email) eigeneWege.push({ type: "email", label: "Privat", value: ich.email });
  writeLocal(OWN_PROFILE_KEY,
    JSON.stringify({
      firstName: ich.firstName,
      lastName: ich.lastName,
      nickname: "",
      status: "",
      birthday: ich.birthday,
      birthdayVisibility: "contacts",
      birthdayParts: { day: true, month: true, year: true },
      birthdayAgeUnits: ["years"],
      socialLinks: [],
      addresses: [],
      contactEntries: eigeneWege,
      avatarBase64: null,
    }),
  );
  writeLocal(PROFILE_UPDATED_AT_KEY, now);

  // ── Die eigenen Geräte ─────────────────────────────────────────────────────
  // Ein Steckbrief ohne `profileAt` ist keiner: `sanitizeDeviceProfile` wirft
  // ihn dann ganz weg, und die Liste zeigte „Gerät 1", „Gerät 2".
  const roster: Record<string, unknown> = {};
  const lastSeen: Record<string, string> = {};
  ownDeviceKeys.forEach((keys, index) => {
    const geraet = ich.geraete[index];
    const eintrag: Record<string, unknown> = {
      deviceId: keys.deviceId,
      publicKeyJwk: keys.publicKeyJwk,
      isMain: geraet ? geraet.isMain : index === 0,
      updatedAt: daysAgo(400 - index * 100),
    };
    // Namenlos, wenn das Datenblatt keinen nennt — die Liste zeigt dann ihren
    // eigenen Rückfall. Ein hier erfundener Name wäre genau der Schritt, den
    // die Regel dieses Deckblatts verbietet.
    if (geraet) {
      eintrag.name = geraet.name;
      eintrag.kind = geraet.kind;
      eintrag.shell = geraet.shell;
      eintrag.profileAt = daysAgo(400 - index * 100);
    }
    roster[keys.deviceId] = eintrag;
    lastSeen[keys.deviceId] = daysAgo(geraet ? geraet.lastSeenDaysAgo : 0);
  });
  writeLocal(ACCOUNT_DEVICES_KEY, JSON.stringify(roster));
  writeLocal(ACCOUNT_DEVICES_SHARE_AT_KEY, now);
  // Der Steckbrief DIESES Geräts liegt zusätzlich einzeln — `ensureSelf()` baut
  // den eigenen Eintrag beim Start daraus neu. Steht hier etwas anderes als im
  // Verzeichnis, kippt der Name des eigenen Geräts beim ersten Start zurück.
  if (ich.geraete[0]) {
    writeLocal(OWN_DEVICE_PROFILE_KEY,
      JSON.stringify({
        name: ich.geraete[0].name,
        kind: ich.geraete[0].kind,
        shell: ich.geraete[0].shell,
        profileAt: daysAgo(400),
      }),
    );
  }

  writeLocal(DEVICE_LAST_SEEN_KEY, JSON.stringify(lastSeen));
  return self.deviceId;
}

/**
 * Meine Kontakte anlegen — wer verwaltet wen, wer im Kind-Verzeichnis steht,
 * die Freigabe-Liste eines Kindes — und die Kennung jedes Menschen zurückgeben,
 * meine eingeschlossen. Wer `andere` sind, entscheidet die Welt: bei Familie
 * Mustermann die anderen drei, in `demo-stadt.ts` die, mit denen ich etwas teile.
 */
export async function seedKontakte(
  ich: DemoPerson,
  andere: DemoPerson[],
  selfId: string,
): Promise<Record<string, string>> {
  const binKind = ich.verwalter.length > 0;

  // ── Die anderen ────────────────────────────────────────────────────────────
  const contacts: unknown[] = [];
  const sharedProfiles: Record<string, unknown> = {};
  const notes: Record<string, unknown> = {};
  const linkedChildren: unknown[] = [];
  const childProfiles: Record<string, unknown> = {};
  const peerDeviceNames: Record<string, unknown> = {};
  // Die Kreis-Inhalte brauchen dieselben Kennungen — eine Gruppe ordnet ihre
  // Termine und Aufgaben über die Geräte ihrer Mitglieder zu, nicht über ein
  // Feld. Darum werden sie hier eingesammelt statt ein zweites Mal erzeugt.
  const kennung: Record<string, string> = { [ich.id]: selfId };

  for (const person of andere) {
    const keys = await createKeys();
    kennung[person.id] = keys.deviceId;
    const fullName = voll(person);

    contacts.push({
      deviceId: keys.deviceId,
      displayName: fullName,
      publicKeyJwk: keys.publicKeyJwk,
      addedAt: daysAgo(300),
      alId: person.alId,
    });

    // Was der Mensch selbst über sich geteilt hat — daraus baut die
    // Menschen-Liste Name und Geburtstag.
    sharedProfiles[keys.deviceId] = {
      displayName: fullName,
      firstName: person.firstName,
      lastName: person.lastName,
      alId: person.alId,
      birthday: { ...birthdayParts(person.birthday), ageUnits: ["years"] },
      updatedAt: daysAgo(300),
      avatarBase64: null,
    };

    // Was ich mir selbst dazu notiert habe: Telefon und E-Mail.
    const note: Record<string, string> = { birthday: germanDate(person.birthday) };
    if (person.mobile) note.phone = person.mobile;
    if (person.email) note.email = person.email;
    notes[keys.deviceId] = note;

    // Verwalte ICH diesen Menschen? Dann steht er in meinem Kind-Verzeichnis.
    // Aus Marias Sicht ist die Liste leer — nicht weil etwas fehlt, sondern
    // weil das Datenblatt Max als Verwalter nennt und sie nicht.
    if (person.verwalter.includes(ich.id)) {
      linkedChildren.push({
        childId: keys.deviceId,
        displayName: fullName,
        firstName: person.firstName,
        lastName: person.lastName,
        alId: person.alId,
        fsk_stufe: person.fskLevel,
        groupId: keys.deviceId,
      });
      childProfiles[keys.deviceId] = {
        firstName: person.firstName,
        lastName: person.lastName,
        updatedAt: daysAgo(300),
      };
      // Der Name, den der Verwalter dem Gerät des Kindes gegeben hat. Die Art
      // (Handy/Tablet, App/Browser) steht bewusst NICHT dabei: sie kann nur das
      // Gerät selbst mitteilen, und das Datenblatt nennt sie nicht.
      if (person.geraete[0]) {
        peerDeviceNames[keys.deviceId] = {
          deviceId: keys.deviceId,
          name: person.geraete[0].name,
          profileAt: daysAgo(300),
        };
      }
    }
  }

  // Bin ICH ein Kind, tragen meine Verwalter jetzt ihre Kennung — die gab es
  // erst, nachdem die Schleife oben sie erzeugt hat.
  if (binKind) {
    writeDemoGuardians(ich.verwalter.map((v) => kennung[v]).filter(Boolean));

    // FSK 0/6 + Kind heißt HARDLOCK: sichtbar sind nur Kontakte, die in
    // `aregoland_guardian_approved` stehen (`child-lock.ts`). Ohne diesen
    // Schlüssel stünde Linas Menschen-Liste leer da — nicht als Fehler, sondern
    // als der Schutz, den die App an dieser Stelle vorsieht.
    //
    // WER hineinkommt, ist nicht gewählt: dieselbe Datei nennt die Quelle
    // („family_contacts-Sync … Verwalter+Geschwister"). Also die Verwalter und
    // die Kinder derselben Verwalter — sonst niemand. Maria steht damit nicht
    // in Linas Liste; das ist die gebaute Regel, keine Auslassung.
    if (ich.fskLevel < 12) {
      const geschwister = andere
        .filter((m) => m.verwalter.some((v) => ich.verwalter.includes(v)))
        .map((m) => kennung[m.id]);
      const freigegeben = [...ich.verwalter.map((v) => kennung[v]), ...geschwister].filter(Boolean);
      writeLocal(GUARDIAN_APPROVED_KEY, JSON.stringify(freigegeben));
    }
  }

  writeLocalList(CONTACTS_KEY, contacts);
  writeLocal(SHARED_CONTACT_PROFILES_KEY, JSON.stringify(sharedProfiles));
  writeLocal(CONTACT_NOTES_KEY, JSON.stringify(notes));
  writeLocalList(LINKED_CHILDREN_KEY, linkedChildren);
  writeLocal(CHILD_PROFILES_KEY, JSON.stringify(childProfiles));
  writeLocal(PEER_DEVICE_NAMES_KEY, JSON.stringify(peerDeviceNames));
  return kennung;
}

/** The demo child's guardians into its stored identity (the rule: the core's account card, 3906a). */
export function writeDemoGuardians(ids: string[]): void {
  writeDemoGuardianIds(ids);
}
