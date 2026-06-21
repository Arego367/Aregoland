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
import { useTranslation } from "react-i18next";

type Section = {
  icon: React.ReactNode;
  title: string;
  body: React.ReactNode;
};

export default function PrivacyPolicy() {
  const { t } = useTranslation();

  const SECTIONS: Section[] = [
    {
      icon: <Shield size={14} className="text-emerald-400" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS1Title"),
      body: (
        <>
          <p className="text-sm text-gray-300 leading-relaxed mb-2">
            {t("spaces.officialPrivacyS1P1")}
          </p>
          <p className="text-sm text-gray-500 italic leading-relaxed mb-2">
            {t("spaces.officialPrivacyS1P2")}
          </p>
          <p className="text-sm text-gray-300 leading-relaxed">
            {t("spaces.officialPrivacyS1P3Pre")}{" "}
            <span className="text-gray-500 italic">
              {t("spaces.officialPrivacyS1P3Placeholder")}
            </span>
          </p>
        </>
      ),
    },
    {
      icon: <Server size={14} className="text-blue-400" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS2Title"),
      body: (
        <>
          <p className="text-sm text-gray-300 leading-relaxed mb-2">
            {t("spaces.officialPrivacyS2P1")}
          </p>
          <p className="text-sm text-gray-300 leading-relaxed">
            {t("spaces.officialPrivacyS2P2")}
          </p>
        </>
      ),
    },
    {
      icon: <Lock size={14} className="text-emerald-400" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS3Title"),
      body: (
        <p className="text-sm text-gray-300 leading-relaxed">
          {t("spaces.officialPrivacyS3P1")}
        </p>
      ),
    },
    {
      icon: <Smartphone size={14} className="text-purple-400" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS4Title"),
      body: (
        <>
          <p className="text-sm text-gray-300 leading-relaxed mb-2">
            {t("spaces.officialPrivacyS4P1")}
          </p>
          <p className="text-sm text-gray-300 leading-relaxed">
            {t("spaces.officialPrivacyS4P2")}
          </p>
        </>
      ),
    },
    {
      icon: <Bell size={14} className="text-amber-400" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS5Title"),
      body: (
        <>
          <p className="text-sm text-gray-300 leading-relaxed mb-2">
            {t("spaces.officialPrivacyS5P1")}
          </p>
          <p className="text-sm text-gray-300 leading-relaxed mb-2">
            {t("spaces.officialPrivacyS5P2")}
          </p>
          <p className="text-sm text-gray-300 leading-relaxed">
            {t("spaces.officialPrivacyS5P3")}
          </p>
        </>
      ),
    },
    {
      icon: <Cookie size={14} className="text-orange-400" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS6Title"),
      body: (
        <>
          <p className="text-sm text-gray-300 leading-relaxed mb-2">
            {t("spaces.officialPrivacyS6P1")}
          </p>
          <p className="text-sm text-gray-300 leading-relaxed">
            {t("spaces.officialPrivacyS6P2")}
          </p>
        </>
      ),
    },
    {
      icon: <Ban size={14} className="text-red-400" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS7Title"),
      body: (
        <p className="text-sm text-gray-300 leading-relaxed">
          {t("spaces.officialPrivacyS7P1")}
        </p>
      ),
    },
    {
      icon: <ScrollText size={14} className="text-cyan-400" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS8Title"),
      body: (
        <>
          <p className="text-sm text-gray-300 leading-relaxed mb-2">
            {t("spaces.officialPrivacyS8P1")}
          </p>
          <ul className="text-sm text-gray-300 leading-relaxed list-disc ps-5 mb-2 space-y-1">
            <li>{t("spaces.officialPrivacyS8Li1")}</li>
            <li>{t("spaces.officialPrivacyS8Li2")}</li>
            <li>{t("spaces.officialPrivacyS8Li3")}</li>
            <li>{t("spaces.officialPrivacyS8Li4")}</li>
            <li>{t("spaces.officialPrivacyS8Li5")}</li>
            <li>{t("spaces.officialPrivacyS8Li6")}</li>
            <li>{t("spaces.officialPrivacyS8Li7")}</li>
          </ul>
          <p className="text-sm text-gray-300 leading-relaxed">
            {t("spaces.officialPrivacyS8P2")}
          </p>
        </>
      ),
    },
    {
      icon: <RefreshCw size={14} className="text-indigo-400" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS9Title"),
      body: (
        <p className="text-sm text-gray-300 leading-relaxed">
          {t("spaces.officialPrivacyS9P1Pre")}{" "}
          <a
            href="https://aregoland.eu/datenschutz"
            className="text-blue-400 hover:text-blue-300 underline"
            target="_blank"
            rel="noopener noreferrer"
          >
            aregoland.eu/datenschutz
          </a>{" "}
          {t("spaces.officialPrivacyS9P1Post")}
        </p>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 flex items-start gap-3">
        <AlertTriangle size={18} className="text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-xs text-amber-200/90 leading-relaxed">
          <strong className="text-amber-300">{t("spaces.officialPrivacyNoticeLabel")}</strong>{" "}
          {t("spaces.officialPrivacyNoticeText")}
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

      <p className="text-xs text-gray-500 text-center pt-2">{t("spaces.officialPrivacyDate")}</p>
    </div>
  );
}
