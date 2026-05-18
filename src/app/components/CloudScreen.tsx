import { ArrowLeft, Cloud, Search, MoreVertical, Plus } from "lucide-react";
import { useTranslation } from 'react-i18next';

interface CloudScreenProps {
  onBack: () => void;
}

export default function CloudScreen({ onBack }: CloudScreenProps) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans overflow-hidden">
      {/* Header */}
      <header className="px-4 py-3 flex items-center justify-between bg-gray-900/95 backdrop-blur-md sticky top-0 z-20 border-b border-gray-800">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            aria-label="Zurück"
            className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
          >
            <ArrowLeft size={24} aria-hidden="true" />
          </button>
          <h2 className="text-xl font-bold text-white">{t('cloud.title')}</h2>
        </div>
        <div className="flex items-center gap-2">
            <button
              aria-label="Suchen"
              className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
            >
                <Search size={22} aria-hidden="true" />
            </button>
            <button
              aria-label="Mehr"
              className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
            >
                <MoreVertical size={22} aria-hidden="true" />
            </button>
        </div>
      </header>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4">

        {/* Empty State */}
        <div className="flex flex-col items-center justify-center py-12 text-center space-y-4">
            <div className="w-20 h-20 bg-gray-800 rounded-full flex items-center justify-center text-teal-500 mb-2">
                <Cloud size={40} aria-hidden="true" />
            </div>
            <h3 className="text-xl font-semibold text-white">{t('cloud.yourCloud')}</h3>
            <p className="text-gray-400 max-w-xs text-sm leading-relaxed">
                {t('cloud.emptyHint')}
            </p>
            <button className="mt-4 px-6 py-2.5 bg-teal-600 hover:bg-teal-500 text-white rounded-xl font-medium flex items-center gap-2 transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                <Plus size={18} aria-hidden="true" />
                <span>{t('cloud.upload')}</span>
            </button>
        </div>

        {/* Roadmap Functional Block */}
        <div className="mt-8 pt-6 border-t border-gray-800 text-gray-500 text-xs">
            <h3 className="font-semibold text-gray-400 mb-4 uppercase tracking-wider">{t('cloud.roadmap')}</h3>
            <div className="grid grid-cols-1 gap-6">

              {/* Phase 1 — Basis */}
              <div>
                <strong className="block text-gray-300 mb-1">{t('cloud.phase1')}</strong>
                <ul className="list-disc pl-4 space-y-0.5 opacity-80">
                  <li>Aregoland-Hetzner-Default-Adapter</li>
                  <li>Datei-Upload und -Download</li>
                  <li>Listen-Modus</li>
                  <li>Ordner-Verschachtelung</li>
                  <li>Berechtigungen pro Ordner</li>
                </ul>
              </div>

              {/* Phase 2 — Mehr-Provider */}
              <div>
                <strong className="block text-gray-300 mb-1">{t('cloud.phase2')}</strong>
                <ul className="list-disc pl-4 space-y-0.5 opacity-80">
                  <li>Provider-Kette pro Ordner</li>
                  <li>OneDrive-Adapter</li>
                  <li>Google-Drive-Adapter</li>
                  <li>Lesezeichen-Modus</li>
                </ul>
              </div>

              {/* Phase 3 — Eigene Infrastruktur */}
              <div>
                <strong className="block text-gray-300 mb-1">{t('cloud.phase3')}</strong>
                <ul className="list-disc pl-4 space-y-0.5 opacity-80">
                  <li>PC-Adapter (Aregoland-Desktop)</li>
                  <li>Self-Hosted-Server-App (NAS, Raspberry Pi)</li>
                  <li>WebDAV-, S3- und SFTP-Adapter</li>
                </ul>
              </div>

              {/* Phase 4 — Erweitert */}
              <div>
                <strong className="block text-gray-300 mb-1">{t('cloud.phase4')}</strong>
                <ul className="list-disc pl-4 space-y-0.5 opacity-80">
                  <li>Galerie-Modus</li>
                  <li>EUDI-Signatur (QES)</li>
                  <li>Versionierung</li>
                  <li>Office-Vorschau</li>
                  <li>OCR</li>
                  <li>Freigabe-Links</li>
                  <li>Offline-Modus</li>
                </ul>
              </div>

            </div>
          </div>

      </div>
    </div>
  );
}
