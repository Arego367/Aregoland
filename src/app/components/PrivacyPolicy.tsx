import {
  Shield,
  AlertTriangle,
  Server,
  Lock,
  Smartphone,
  Bell,
  Cookie,
  Ban,
  ScrollText,
  RefreshCw,
} from "lucide-react";

type Section = {
  icon: React.ReactNode;
  title: string;
  body: React.ReactNode;
};

const SECTIONS: Section[] = [
  {
    icon: <Shield size={14} className="text-emerald-400" />,
    title: "1. Verantwortlicher",
    body: (
      <>
        <p className="text-sm text-gray-300 leading-relaxed mb-2">
          Verantwortlich für die Datenverarbeitung ist das Aregoland-Projekt. Aregoland wird derzeit privat
          betrieben. Eine Überführung in eine GmbH ist geplant.
        </p>
        <p className="text-sm text-gray-500 italic leading-relaxed mb-2">
          [Name und Anschrift werden vor dem öffentlichen Launch ergänzt.]
        </p>
        <p className="text-sm text-gray-300 leading-relaxed">
          Kontakt für Datenschutzanfragen:{" "}
          <span className="text-gray-500 italic">
            [E-Mail-Adresse wird vor dem öffentlichen Launch ergänzt.]
          </span>
        </p>
      </>
    ),
  },
  {
    icon: <Server size={14} className="text-blue-400" />,
    title: "2. Hosting",
    body: (
      <>
        <p className="text-sm text-gray-300 leading-relaxed mb-2">
          Aregoland wird auf Servern der Hetzner Online GmbH in Nürnberg, Deutschland (EU) gehostet. Hetzner
          verarbeitet Daten ausschließlich auf Weisung im Rahmen eines Auftragsverarbeitungsvertrags.
        </p>
        <p className="text-sm text-gray-300 leading-relaxed">
          Aus betrieblichen und sicherheitstechnischen Gründen werden Server-Logs (z. B. IP-Adresse,
          Zeitstempel, abgerufene Ressource, User-Agent) temporär gespeichert und nach kurzer Zeit
          automatisch gelöscht.
        </p>
      </>
    ),
  },
  {
    icon: <Lock size={14} className="text-emerald-400" />,
    title: "3. Verschlüsselte Übertragung",
    body: (
      <p className="text-sm text-gray-300 leading-relaxed">
        Die Verbindung zwischen deinem Gerät und unseren Servern erfolgt ausschließlich über HTTPS (TLS).
      </p>
    ),
  },
  {
    icon: <Smartphone size={14} className="text-purple-400" />,
    title: "4. App-Daten und Ende-zu-Ende-Verschlüsselung",
    body: (
      <>
        <p className="text-sm text-gray-300 leading-relaxed mb-2">
          Inhalte, die du in Aregoland erstellst — Nachrichten, Profilangaben, Kontakte und Mediendateien —
          werden lokal auf deinem Gerät verschlüsselt (Ende-zu-Ende-Verschlüsselung). Die Server von Aregoland
          sehen diese Inhalte zu keinem Zeitpunkt im Klartext.
        </p>
        <p className="text-sm text-gray-300 leading-relaxed">
          Verschlüsselungsverfahren: ECDSA P-256 für Identität und Authentifizierung, Signal-Protokoll für die
          Messenger-E2E-Verschlüsselung, AES-GCM-256 für Mediendateien und Anrufe.
        </p>
      </>
    ),
  },
  {
    icon: <Bell size={14} className="text-amber-400" />,
    title: "5. Push-Benachrichtigungen",
    body: (
      <>
        <p className="text-sm text-gray-300 leading-relaxed mb-2">
          Damit du Nachrichten und Anrufe auch dann empfängst, wenn die App nicht geöffnet ist, nutzen wir die
          Push-Dienste der jeweiligen Plattform:
        </p>
        <ul className="text-sm text-gray-300 leading-relaxed list-disc pl-5 mb-2 space-y-1">
          <li>
            <strong className="text-white">Android:</strong> Firebase Cloud Messaging (FCM, Google Ireland
            Limited).
          </li>
          <li>
            <strong className="text-white">iOS</strong> (geplant): Apple Push Notification Service (APNs,
            Apple Distribution International Ltd.).
          </li>
        </ul>
        <p className="text-sm text-gray-300 leading-relaxed">
          An diese Dienste werden ausschließlich die für die Zustellung notwendigen Metadaten übertragen
          (z. B. Geräte-Token, Zustell-Zeitstempel). Inhalte von Nachrichten oder Anrufen werden nicht
          übertragen.
        </p>
      </>
    ),
  },
  {
    icon: <Cookie size={14} className="text-orange-400" />,
    title: "6. Cookies und lokaler Speicher",
    body: (
      <>
        <p className="text-sm text-gray-300 leading-relaxed mb-2">
          Aregoland nutzt ausschließlich technisch notwendigen lokalen Speicher (LocalStorage, IndexedDB,
          ggf. Cookies) zur Aufrechterhaltung der App-Funktion — z. B. zum Speichern deiner Schlüssel,
          deines Logins und deiner Einstellungen auf deinem eigenen Gerät.
        </p>
        <p className="text-sm text-gray-300 leading-relaxed">
          Es findet kein Tracking, kein Profiling und keine Reichweitenmessung statt.
        </p>
      </>
    ),
  },
  {
    icon: <Ban size={14} className="text-red-400" />,
    title: "7. Keine Werbung, kein Tracking, keine Weitergabe",
    body: (
      <p className="text-sm text-gray-300 leading-relaxed">
        Aregoland enthält keine Werbung, keine Tracking-Pixel und keine Drittanbieter-Analyse-Tools.
        Personenbezogene Daten werden nicht zu Werbezwecken verarbeitet und nicht an Dritte weitergegeben —
        abgesehen von den unter „Hosting" und „Push-Benachrichtigungen" genannten technisch notwendigen
        Dienstleistern.
      </p>
    ),
  },
  {
    icon: <ScrollText size={14} className="text-cyan-400" />,
    title: "8. Deine Rechte",
    body: (
      <>
        <p className="text-sm text-gray-300 leading-relaxed mb-2">
          Du hast nach DSGVO insbesondere folgende Rechte:
        </p>
        <ul className="text-sm text-gray-300 leading-relaxed list-disc pl-5 mb-2 space-y-1">
          <li>Recht auf Auskunft (Art. 15 DSGVO)</li>
          <li>Recht auf Berichtigung (Art. 16 DSGVO)</li>
          <li>Recht auf Löschung (Art. 17 DSGVO)</li>
          <li>Recht auf Einschränkung der Verarbeitung (Art. 18 DSGVO)</li>
          <li>Recht auf Datenübertragbarkeit (Art. 20 DSGVO)</li>
          <li>Recht auf Widerspruch (Art. 21 DSGVO)</li>
          <li>Recht auf Beschwerde bei einer Aufsichtsbehörde (Art. 77 DSGVO)</li>
        </ul>
        <p className="text-sm text-gray-300 leading-relaxed">
          Anfragen richte bitte an die unter „Verantwortlicher" angegebene Kontakt-E-Mail-Adresse.
        </p>
      </>
    ),
  },
  {
    icon: <RefreshCw size={14} className="text-indigo-400" />,
    title: "9. Änderungen dieser Erklärung",
    body: (
      <p className="text-sm text-gray-300 leading-relaxed">
        Diese Datenschutzerklärung kann angepasst werden, wenn sich rechtliche Vorgaben oder die
        Funktionsweise von Aregoland ändern. Die jeweils aktuelle Fassung ist immer unter{" "}
        <a
          href="https://aregoland.eu/datenschutz"
          className="text-blue-400 hover:text-blue-300 underline"
          target="_blank"
          rel="noopener noreferrer"
        >
          aregoland.eu/datenschutz
        </a>{" "}
        abrufbar.
      </p>
    ),
  },
];

export default function PrivacyPolicy() {
  return (
    <div className="space-y-4">
      <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 flex items-start gap-3">
        <AlertTriangle size={18} className="text-amber-400 shrink-0 mt-0.5" />
        <p className="text-xs text-amber-200/90 leading-relaxed">
          <strong className="text-amber-300">Hinweis:</strong> Dies ist eine vorläufige Datenschutzerklärung
          im Rahmen der Internal-Testing-Phase. Sobald Aregoland produktiv betrieben wird, ersetzt eine
          juristisch geprüfte Fassung diesen Text.
        </p>
      </div>

      {SECTIONS.map((section) => (
        <div
          key={section.title}
          className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-5"
        >
          <h3 className="text-sm font-bold mb-3 flex items-center gap-2 text-white">
            {section.icon}
            {section.title}
          </h3>
          {section.body}
        </div>
      ))}

      <p className="text-xs text-gray-500 text-center pt-2">Stand: 8. Mai 2026</p>
    </div>
  );
}
