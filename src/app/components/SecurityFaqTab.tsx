import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Shield } from "lucide-react";
import AppHeader from "./AppHeader";
import SettingsCard from "./SettingsCard";

const securityFaqItems: { q: string; a: string }[] = [
  {
    q: 'Kann Aregoland meine Chats mitlesen?',
    a: 'Nein. Nachrichten werden direkt zwischen den Geräten per WebRTC übertragen und mit AES-256-GCM Ende-zu-Ende verschlüsselt. Der Server sieht nur Signaling-Daten (SDP/ICE) — niemals Nachrichteninhalte. Es gibt keine serverseitige Nachrichtenspeicherung.',
  },
  {
    q: 'Was passiert mit meinen Nachrichten, wenn ich sie lösche?',
    a: 'Beim Löschen "Für beide" wird ein verschlüsseltes Delete-Signal an das Gerät des Empfängers gesendet. Dort wird die Nachricht aus dem lokalen Speicher entfernt. Wenn der Empfänger offline ist, kommt das Signal erst an, sobald beide Geräte gleichzeitig online sind. Bis dahin bleibt die Nachricht auf dem Empfänger-Gerät.',
  },
  {
    q: 'Was ist, wenn mein Handy geklaut wird?',
    a: 'Deine Nachrichten liegen im lokalen Speicher des Browsers (localStorage). Wer physischen Zugriff auf dein entsperrtes Gerät hat, kann sie lesen. Aregoland kann das nicht verhindern — das ist eine Grenze jeder clientseitigen App. Schütze dein Gerät mit einem starken Sperrcode.',
  },
  {
    q: 'Schützt Aregoland vor Pegasus oder staatlicher Überwachung?',
    a: 'Nein, ehrlich gesagt nicht zuverlässig. Pegasus und ähnliche Spyware operieren auf Betriebssystem-Ebene und können Bildschirminhalte mitlesen, bevor Verschlüsselung greift. Dagegen kann keine App vollständig schützen. Unsere E2E-Verschlüsselung schützt vor Mitlesen auf dem Transportweg — nicht vor kompromittierten Geräten.',
  },
  {
    q: 'Werden offline-Nachrichten irgendwo zwischengespeichert?',
    a: 'Nachrichten, die nicht sofort zugestellt werden können, landen in einer lokalen Warteschlange auf deinem Gerät. Sie werden gesendet, sobald die P2P-Verbindung wieder steht. Es gibt aktuell keinen serverseitigen Store-and-Forward — wenn beide Geräte nicht gleichzeitig online sind, wartet die Nachricht lokal.',
  },
  {
    q: 'Wie sicher ist die Verschlüsselung?',
    a: 'Jede Sitzung generiert neue ECDH-Schlüssel (P-256). Daraus wird ein AES-256-GCM Sitzungsschlüssel abgeleitet. Jede Nachricht bekommt eine eigene zufällige IV. Das bietet Forward Secrecy pro Sitzung — ein kompromittierter Schlüssel betrifft nicht vergangene Sitzungen.',
  },
  {
    q: 'Was passiert mit meinen Daten beim Konto zurücksetzen?',
    a: 'Alles, was dich auf dem Server identifiziert, wird gelöscht: dein Aregoland-Profil-Eintrag, deine Push-Tokens, deine Schlüssel-Bündel, dein Verzeichnis-Eintrag, dein Cloud-Backup auf Hetzner. Räume, in denen du Gründer warst, werden aufgelöst — Räume, in denen du nur Mitglied warst, bleiben (du fliegst nur raus). Lokal wird der ganze App-Speicher geleert. Übrig bleibt 30 Tage lang nur deine alte AL-ID als „Grabstein" (ohne Daten), damit Offline-Geräte die später online gehen erkennen „Konto existiert nicht mehr" und sich automatisch aufräumen. Nach 30 Tagen ist auch das weg.',
  },
  {
    q: 'Was bleibt erhalten, was ist endgültig weg?',
    a: 'Endgültig weg: AL-ID, dein Profil, Cloud-Backup, Push-Tokens, Schlüssel-Material, Verzeichnis-Eintrag, gegründete Räume, EUDI-zu-AL-ID-Verknüpfung. Bleibt erhalten: Nachrichten, die du in der Vergangenheit verschickt hast, liegen auf den Geräten der Empfänger weiter — Aregoland kann sie nicht zurückrufen. Wer dich als Kontakt gespeichert hat, sieht deine alten Profil-Daten, bis er sie selbst löscht. Räume, in denen du nur Mitglied warst, existieren weiter ohne dich. Dein EUDI-Hash bleibt deins — du kannst jederzeit ein neues Aregoland-Konto mit derselben EUDI-Wallet anlegen (neue ID, keine Verknüpfung zur alten).',
  },
  {
    q: 'Wie lange werden Server-Daten aufbewahrt?',
    a: 'Aregoland-Filter ist „so wenig wie möglich, so kurz wie möglich". Kategorien: Aregoland-Profil → bis zur Löschung. Profil-Cache (Verzeichnis-Suche) → 3 Tage. Schlüssel-Bündel → 30 Tage nach letztem Heartbeat. Push-Tokens → 90 Tage nach letztem Heartbeat. Räume-Mitgliedschaft → 30 Tage nach letztem Aktivitäts-Heartbeat des Raums. Einladungen (QR-Codes) → 3 Tage. Verwalter-Audit-Log → 90 Tage (DSGVO Art. 15). Cloud-Backup → bis du es ersetzt oder das Konto löschst. „Grabstein" gelöschter IDs → 30 Tage. Offline-Nachrichten → werden serverseitig gar nicht gespeichert (kein Store-and-Forward; sie warten lokal beim Absender). Nginx-Zugriffs-Logs → 28 Tage (Betriebs-Diagnostik, keine User-Profile). Keine Analytics, kein Tracking-Pixel.',
  },
  {
    q: 'Was passiert bei Geräteverlust ohne EUDI?',
    a: 'Ohne EUDI-Wallet hängt deine AL-ID nur an dem einen Gerät. Ist das Gerät weg und du hast kein lokales Backup, ist die ID weg — niemand (auch nicht das Aregoland-Team) kann sie wiederherstellen, weil der private Schlüssel nur auf dem verlorenen Gerät existierte. Du kannst das Gerät auch nicht „als geklaut melden", weil dafür ein zweiter Anker nötig wäre. Auto-Cleanup nach 90 Tagen räumt das Konto automatisch weg. Für sofortige Löschung: schreib eine E-Mail an support@aregoland.de. Lehre: Mit EUDI-Wallet hast du immer einen zweiten Wiederherstellungs-Anker — Sicherheit gegen Geräteverlust, nicht Überwachung.',
  },
  {
    q: 'Wie funktioniert die automatische Löschung bei Inaktivität?',
    a: 'Aregoland schaltet bei längerer Inaktivität still ab — ohne Warnung per Push oder Mail. Zwei feste Fristen: Tag 14 ohne App-Start (Heartbeat) → Abo-Auto-Verlängerung wird abgeschaltet. Konto bleibt; du kannst zurückkommen, das Abo ist nur abbestellt. Tag 90 ohne Heartbeat → komplette Löschung wie beim manuellen „Konto zurücksetzen". Bei mehreren Geräten unter derselben EUDI-Wallet zählt das aktivste Gerät: solange irgendein Gerät erreichbar ist, läuft kein Timer. Begründung: Server vergisst still — keine Notifikations-Server, keine Mail-Erinnerungen, kein Tracking wer wann was vergisst.',
  },
  {
    q: 'Was passiert mit meinem Abo, wenn das Konto gelöscht wird?',
    a: 'Beim manuellen Konto-Reset wird das Abo sofort gekündigt — Auto-Verlängerung aus, kein neuer Abbuchungs-Versuch. Eine bereits laufende, bezahlte Abo-Periode bleibt offen (du hast bezahlt, du hattest den Service), wird aber nach Ablauf nicht erneuert. Beim Auto-Cleanup nach Tag 14 wird nur die Auto-Verlängerung abgeschaltet — die bezahlte Periode bleibt offen, falls du in den nächsten 76 Tagen doch noch zurückkommst. Nach Tag 90 ist das Konto komplett weg, Abo damit auch — keine offenen Beträge mehr. Aregoland hat aktuell keine Google-Play-Billing-Anbindung — Abos laufen über den eigenen Server. Sobald Google Play Billing live ist, wird der Cancel zusätzlich an die Google-API gemeldet.',
  },
];

interface SecurityFaqTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function SecurityFaqTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: SecurityFaqTabProps) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const { t } = useTranslation();

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t("help.securityFaq")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto p-4 pb-20 space-y-3">
        <p className="text-sm text-gray-400 mb-4">
          Ehrliche Antworten auf häufige Sicherheitsfragen — inklusive der Grenzen.
        </p>

        {securityFaqItems.map((item, i) => (
          <SettingsCard key={i} padding="none">
            <button
              onClick={() => setOpenIdx(openIdx === i ? null : i)}
              className="w-full text-start p-4 flex items-start gap-3"
            >
              <Shield size={18} className="text-yellow-400 mt-0.5 shrink-0" aria-hidden="true" />
              <span className="font-medium text-sm flex-1">{item.q}</span>
              <ChevronRight size={18} aria-hidden="true" className={`text-gray-500 transition-transform shrink-0 ${openIdx === i ? 'rotate-90' : ''} rtl-mirror`} />
            </button>
            {openIdx === i && (
              <div className="px-4 pb-4 ps-11">
                <p className="text-sm text-gray-300 leading-relaxed">{item.a}</p>
              </div>
            )}
          </SettingsCard>
        ))}
      </div>
    </div>
  );
}
