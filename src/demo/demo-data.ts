/**
 * Die erfundenen Inhalte des Demo-Modus — Familie Wilkat (Deckblatt 1703).
 *
 * QUELLE IST EIN DATENBLATT, KEIN EINFALL: `Doku/Designer/Familie-Wilkat.md`.
 * Was dort steht, steht hier; was dort nicht steht, steht hier auch nicht.
 * Diese Datei füllt den (bereits abgetrennten) Speicher, BEVOR der App-Rumpf
 * geladen wird — die App findet danach ein eingerichtetes Konto vor und
 * verhält sich wie immer. Nachgebaut wird nichts: die Bausteine, Bildschirme
 * und Abläufe sind die echten (Aras, 06.09.2026: „nie etwas ausdenken, nur
 * alles was belegt ist zeigen").
 *
 * DIESER SCHRITT: die vier Personen und die vier Geräte. Die Inhalte des
 * Kreises (Gruppen, Termine, Aufgaben, Listen, Taschengeld, Pinnwand,
 * Abstimmung, Kosten teilen) kommen im nächsten.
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
import { generateEudiHashCandidate } from "@/app/auth/identity";
import { writeLocal, writeLocalList } from "@/app/lib/local-store";
import { seedDemoKreis } from "./demo-kreis";

/** Ein frisches Schlüsselpaar samt abgeleiteter Kennung. */
interface DemoKeys {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
}

async function createKeys(): Promise<DemoKeys> {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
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

/** Die vier Menschen aus dem Datenblatt, Abschnitt „Die Personen". */
const ARAS = {
  firstName: "Aras",
  lastName: "Wilkat",
  birthday: "1988-03-14",
  alId: "AL-10024",
  mobile: "0171 3920042",
  landline: "030 23125447",
  email: "aras.wilkat@example.com",
} as const;

/**
 * Die drei anderen. `child` heißt: eigenes Kind-Konto, das Aras verwaltet —
 * dafür braucht es sowohl einen Kontakt als auch eine Zeile im
 * Verwalter-Verzeichnis (`guardian-children.ts`, eine Zeile je GERÄT).
 *
 * `fskLevel` ist aus dem Geburtsdatum abgeleitet, nicht gewählt: die Stufen
 * sind 0, 6, 12, 16, 18 und nennen jeweils die Mindeststufe
 * (`Agenten/FSK-Stufen.md`). Emma ist 12 und liegt damit auf 12, Mia ist 7 und
 * liegt auf 6 — zwei Stufen an genau der Grenze, an der etwas umschlägt. Bis
 * zur Berichtigung des Datenblatts war Emma 11, also lagen beide auf 6.
 */
const OTHERS = [
  {
    firstName: "Karin",
    lastName: "Wilkat",
    birthday: "1958-02-02",
    alId: "AL-1017M",
    mobile: "0176 04069017",
    email: "karin.wilkat@example.com",
    child: null,
  },
  {
    firstName: "Emma",
    lastName: "Wilkat",
    birthday: "2014-06-22",
    alId: "AL-102J8",
    mobile: "0172 9925904",
    email: "emma.wilkat@example.com",
    child: { deviceName: "Emmas Handy", fskLevel: 12 },
  },
  {
    firstName: "Mia",
    lastName: "Wilkat",
    birthday: "2018-11-09",
    alId: "AL-103RQ",
    // Mia hat keine Nummer — sie ist 7 und nutzt ein Tablet (Datenblatt).
    mobile: null,
    email: null,
    child: { deviceName: "Familien-Tablet", fskLevel: 6 },
  },
] as const;

/** Die beiden eigenen Geräte aus dem Datenblatt, Abschnitt „Geräte". */
const OWN_DEVICES = [
  { name: "Aras' Handy", kind: "android", shell: "app", isMain: true, lastSeenDaysAgo: 0 },
  { name: "Aras' Tablet", kind: "android", shell: "app", isMain: false, lastSeenDaysAgo: 1 },
] as const;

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
 * Den abgetrennten Speicher mit dem Demo-Konto füllen.
 *
 * Geschrieben wird über `writeLocal`/`writeLocalList` — den ehrlichen Weg der
 * App (1409), nicht am Riegel vorbei. Er meldet zurück, ob wirklich abgelegt
 * wurde; hier kann er das nur bejahen, weil der Speicher im Arbeitsspeicher
 * liegt und keine Grenze kennt.
 */
export async function seedDemoAccount(): Promise<void> {
  const now = new Date().toISOString();

  // ── Aras selbst ────────────────────────────────────────────────────────────
  const ownDeviceKeys = await Promise.all(OWN_DEVICES.map(() => createKeys()));
  const self = ownDeviceKeys[0];

  writeLocal(
    "aregoland_identity",
    JSON.stringify({
      deviceId: self.deviceId,
      displayName: `${ARAS.firstName} ${ARAS.lastName}`,
      publicKeyJwk: self.publicKeyJwk,
      privateKeyJwk: self.privateKeyJwk,
      createdAt: daysAgo(400),
      keyMaterial: "software",
      keyType: "jwk",
    }),
  );
  writeLocal("aregoland_elected_main_device", self.deviceId);
  writeLocal("aregoland_own_device_name", OWN_DEVICES[0].name);
  // Die AL-ID. Sie ist nicht ausgedacht, sondern aus dem Vorrat freigehalten
  // (`signaling-server/al-id-reserved-vorrat.js`) — dieselbe Vorsorge wie bei
  // den Rufnummern: was im Video steht, bekommt nie ein echter Mensch. Ohne sie
  // steht in der Profil-Karte dauerhaft „Wird geladen …", denn den Wert holte
  // die App sonst vom Server.
  writeLocal("aregoland_al_id", ARAS.alId);

  // Bestätigtes Erwachsenen-Konto. Ohne das legt sich der Erst-Start-Bildschirm
  // über alles (`App.tsx`: `!isOnboardingDone() && !fsk.verified`), und die
  // Demo zeigte statt der App ihre Einrichtung.
  // Der Konto-Anker. Er wird NICHT ausgedacht, sondern mit dem Generator der
  // App selbst gewürfelt — genau so, wie sie es bis zum echten EUDI-Rundlauf
  // auch im Betrieb tut (`generateEudiHashCandidate`, Testphase). Ohne ihn
  // sagt die Geräte-Seite „Deinem Konto fehlt noch sein Anker" und zeigt gar
  // nichts (gemessen).
  const eudiHash = generateEudiHashCandidate();
  writeLocal("aregoland_eudi_hash", eudiHash);
  writeLocal(
    "aregoland_fsk",
    JSON.stringify({ level: 18, verified: true, verifiedAt: daysAgo(400), method: "eudi", eudiHash }),
  );
  writeLocal("aregoland_onboarding_done", "1");

  // Eigenes Profil: Name, Geburtstag und die Kontaktwege aus dem Datenblatt.
  // Die Nummern stammen aus den Drama Numbers der Bundesnetzagentur
  // (Mitteilung 148/2021), die Adresse aus `example.com` (RFC 2606) — beides
  // ist dauerhaft reserviert und erreicht niemanden.
  writeLocal(
    "aregoland_profile",
    JSON.stringify({
      firstName: ARAS.firstName,
      lastName: ARAS.lastName,
      nickname: "",
      status: "",
      birthday: ARAS.birthday,
      birthdayVisibility: "contacts",
      birthdayParts: { day: true, month: true, year: true },
      birthdayAgeUnits: ["years"],
      socialLinks: [],
      addresses: [],
      contactEntries: [
        { type: "mobile", label: "Privat", value: ARAS.mobile },
        { type: "phone", label: "Festnetz", value: ARAS.landline },
        { type: "email", label: "Privat", value: ARAS.email },
      ],
      avatarBase64: null,
    }),
  );
  writeLocal("aregoland_profile_updated_at", now);

  // ── Die eigenen Geräte ─────────────────────────────────────────────────────
  // Ein Steckbrief ohne `profileAt` ist keiner: `sanitizeDeviceProfile` wirft
  // ihn dann ganz weg, und die Liste zeigte „Gerät 1", „Gerät 2".
  const roster: Record<string, unknown> = {};
  const lastSeen: Record<string, string> = {};
  OWN_DEVICES.forEach((device, index) => {
    const keys = ownDeviceKeys[index];
    roster[keys.deviceId] = {
      deviceId: keys.deviceId,
      publicKeyJwk: keys.publicKeyJwk,
      isMain: device.isMain,
      updatedAt: daysAgo(400 - index * 100),
      name: device.name,
      kind: device.kind,
      shell: device.shell,
      profileAt: daysAgo(400 - index * 100),
    };
    lastSeen[keys.deviceId] = daysAgo(device.lastSeenDaysAgo);
  });
  writeLocal("aregoland_account_devices", JSON.stringify(roster));
  writeLocal("aregoland_account_devices_share_at", now);
  // Der Steckbrief DIESES Geräts liegt zusätzlich einzeln — `ensureSelf()` baut
  // den eigenen Eintrag beim Start daraus neu. Steht hier etwas anderes als im
  // Verzeichnis, kippt der Name des eigenen Geräts beim ersten Start zurück.
  writeLocal(
    "aregoland_own_device_profile",
    JSON.stringify({
      name: OWN_DEVICES[0].name,
      kind: OWN_DEVICES[0].kind,
      shell: OWN_DEVICES[0].shell,
      profileAt: daysAgo(400),
    }),
  );

  // ── Die drei anderen Menschen ──────────────────────────────────────────────
  const contacts: unknown[] = [];
  const sharedProfiles: Record<string, unknown> = {};
  const notes: Record<string, unknown> = {};
  const linkedChildren: unknown[] = [];
  const childProfiles: Record<string, unknown> = {};
  const peerDeviceNames: Record<string, unknown> = {};
  // Die Kreis-Inhalte brauchen dieselben Kennungen — eine Gruppe ordnet ihre
  // Termine und Aufgaben über die Geräte ihrer Mitglieder zu, nicht über ein
  // Feld. Darum werden sie hier eingesammelt statt ein zweites Mal erzeugt.
  const byFirstName: Record<string, string> = {};

  for (const person of OTHERS) {
    const keys = await createKeys();
    const fullName = `${person.firstName} ${person.lastName}`;
    byFirstName[person.firstName] = keys.deviceId;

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

    // Was Aras selbst dazu notiert hat: Telefon und E-Mail.
    const note: Record<string, string> = { birthday: germanDate(person.birthday) };
    if (person.mobile) note.phone = person.mobile;
    if (person.email) note.email = person.email;
    notes[keys.deviceId] = note;

    if (person.child) {
      // Eine Zeile je Gerät des Kindes; `groupId` fasst die Geräte einer Person
      // zusammen. Emma und Mia haben je eins, also zeigt die Zeile auf sich
      // selbst.
      linkedChildren.push({
        childId: keys.deviceId,
        displayName: fullName,
        firstName: person.firstName,
        lastName: person.lastName,
        alId: person.alId,
        fsk_stufe: person.child.fskLevel,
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
      peerDeviceNames[keys.deviceId] = {
        deviceId: keys.deviceId,
        name: person.child.deviceName,
        profileAt: daysAgo(300),
      };
    }
  }

  writeLocalList("aregoland_contacts", contacts);
  writeLocal("aregoland_shared_contact_profiles", JSON.stringify(sharedProfiles));
  writeLocal("aregoland_contact_notes", JSON.stringify(notes));
  writeLocalList("aregoland_linked_children", linkedChildren);
  writeLocal("aregoland_child_profiles", JSON.stringify(childProfiles));
  writeLocal("aregoland_peer_device_names", JSON.stringify(peerDeviceNames));
  writeLocal("aregoland_device_last_seen", JSON.stringify(lastSeen));

  // ── Der Kreis ─────────────────────────────────────────────────────────────
  await seedDemoKreis({
    aras: self.deviceId,
    karin: byFirstName.Karin,
    emma: byFirstName.Emma,
    mia: byFirstName.Mia,
  });
}
