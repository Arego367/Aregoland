import { Shield, AlertTriangle, Hammer } from "lucide-react";
import { useTranslation } from "@/i18n/react";

type Section = {
  icon: React.ReactNode;
  title: string;
  body: React.ReactNode;
};

export default function PrivacyPolicy() {
  const { t } = useTranslation();

  const SECTIONS: Section[] = [
    {
      icon: <Shield size={14} className="text-accent" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS1Title"),
      body: (
        <>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS1P1")}
          </p>
          {/* 1420: Hier stand bis zur Anschrift ein Platzhalter, kursiv und
              grau gesetzt. Beides ist weg — eine echte Pflichtangabe kursiv zu
              setzen liest sich wie „noch nicht endgültig". `whitespace-pre-line`,
              damit die Anschrift als Block steht wie auf `aregoland.eu/impressum`;
              beide Fassungen müssen dasselbe sagen (Card 6.66). */}
          <p className="text-sm text-fg-muted leading-relaxed mb-2 whitespace-pre-line">
            {t("spaces.officialPrivacyS1P2")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed">
            {t("spaces.officialPrivacyS1P3Pre")}{" "}
            {t("spaces.officialPrivacyS1P3Contact")}
          </p>
        </>
      ),
    },
    {
      // 3303t (Aras): during the development phase the policy is this section
      // and the controller above — no section per feature, no update per
      // change; it is rewritten as a whole when Aregoland is finished.
      icon: <Hammer size={14} className="text-accent" aria-hidden="true" />,
      title: t("spaces.officialPrivacyDevTitle"),
      body: (
        <>
          {(["officialPrivacyDevP1", "officialPrivacyDevP2"] as const).map((key) => (
            <p key={key} className="text-sm text-fg-muted leading-relaxed mb-2">
              {t(`spaces.${key}`)}
            </p>
          ))}
          <p className="text-sm text-fg-muted leading-relaxed">
            {t("spaces.officialPrivacyDevP3")}
          </p>
        </>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="bg-warning-soft border border-warning/30 rounded-xl p-4 flex items-start gap-3">
        <AlertTriangle size={18} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-xs text-warning leading-relaxed">
          <strong className="text-warning">{t("spaces.officialPrivacyNoticeLabel")}</strong>{" "}
          {t("spaces.officialPrivacyNoticeText")}
        </p>
      </div>

      {SECTIONS.map((section) => (
        <div
          key={section.title}
          className="bg-surface border border-line rounded-xl p-5"
        >
          <h3 className="text-sm font-bold mb-3 flex items-center gap-2 text-fg">
            {section.icon}
            {section.title}
          </h3>
          {section.body}
        </div>
      ))}

      <p className="text-xs text-fg-muted text-center pt-2">{t("spaces.officialPrivacyDate")}</p>
    </div>
  );
}
