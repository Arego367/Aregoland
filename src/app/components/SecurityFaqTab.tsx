import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ChevronRight, Shield } from "lucide-react";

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
];

interface SecurityFaqTabProps {
  onBack: () => void;
}

export default function SecurityFaqTab({ onBack }: SecurityFaqTabProps) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const { t } = useTranslation();

  return (
    <div data-chapter="2.3.3" className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
        <button
          onClick={onBack}
          className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
        >
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold">{t("help.securityFaq")}</h1>
      </header>

      <div className="flex-1 overflow-y-auto p-4 pb-20 space-y-3">
        <p className="text-sm text-gray-400 mb-4">
          Ehrliche Antworten auf häufige Sicherheitsfragen — inklusive der Grenzen.
        </p>

        {securityFaqItems.map((item, i) => (
          <div key={i} className="bg-gray-800/50 rounded-2xl border border-gray-700/50 overflow-hidden">
            <button
              onClick={() => setOpenIdx(openIdx === i ? null : i)}
              className="w-full text-left p-4 flex items-start gap-3"
            >
              <Shield size={18} className="text-yellow-400 mt-0.5 shrink-0" />
              <span className="font-medium text-sm flex-1">{item.q}</span>
              <ChevronRight size={18} className={`text-gray-500 transition-transform shrink-0 ${openIdx === i ? 'rotate-90' : ''}`} />
            </button>
            {openIdx === i && (
              <div className="px-4 pb-4 pl-11">
                <p className="text-sm text-gray-300 leading-relaxed">{item.a}</p>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
