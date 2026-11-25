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
  Scale,
  LifeBuoy,
  Hammer,
} from "lucide-react";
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
      icon: <Server size={14} className="text-accent" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS2Title"),
      body: (
        <>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS2P1Eu")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS2P2")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS2P2Relay")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed">
            {t("spaces.officialPrivacyS2P3")}
          </p>
        </>
      ),
    },
    {
      icon: <Lock size={14} className="text-accent" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS3Title"),
      body: (
        <>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS3P1")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed">
            {t("spaces.officialPrivacyS3P2")}
          </p>
        </>
      ),
    },
    {
      icon: <Smartphone size={14} className="text-icon-violet" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS4Title"),
      body: (
        <>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS4P1")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS4P1b")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS4P1c")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS4P1d")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS4P1e")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS4P2")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS4P3")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS4P4")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed">
            {t("spaces.officialPrivacyS4P5")}
          </p>
        </>
      ),
    },
    {
      icon: <Bell size={14} className="text-warning" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS5Title"),
      body: (
        <>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS5P1")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS5P2")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed">
            {t("spaces.officialPrivacyS5P3")}
          </p>
        </>
      ),
    },
    {
      icon: <Cookie size={14} className="text-warning" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS6Title"),
      body: (
        <>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS6P1")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS6P2")}
          </p>
          {/* 3978: rewards — computed from own tasks, weeks on own devices only, guardians see none. */}
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS6P2b")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-3">
            {t("spaces.officialPrivacyS6P3")}
          </p>
          {/* 597ey: the browser extension, sentence by sentence what its package does. */}
          <p className="text-sm font-medium text-fg mb-1">{t("spaces.officialPrivacyS6ExtTitle")}</p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">{t("spaces.officialPrivacyS6ExtP1")}</p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">{t("spaces.officialPrivacyS6ExtP2")}</p>
          <p className="text-sm text-fg-muted leading-relaxed">{t("spaces.officialPrivacyS6ExtP3")}</p>
        </>
      ),
    },
    {
      icon: <Ban size={14} className="text-danger" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS7Title"),
      body: (
        <>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS7P1")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS7P2")}
          </p>
          <ul className="text-sm text-fg-muted leading-relaxed list-disc ps-5 space-y-1">
            <li>{t("spaces.officialPrivacyS7Li1")}</li>
            <li>{t("spaces.officialPrivacyS7Li3")}</li>
            <li>{t("spaces.officialPrivacyS7Li4")}</li>
            <li>{t("spaces.officialPrivacyS7Li5")}</li>
            <li>{t("spaces.officialPrivacyS7Li6")}</li>
            <li>{t("spaces.officialPrivacyS7Li7")}</li>
            <li>{t("spaces.officialPrivacyS7Li8")}</li>
          </ul>
          <p className="text-sm text-fg-muted leading-relaxed mt-2 mb-3">
            {t("spaces.officialPrivacyS7P3")}
          </p>
          {/* 3631: our own presences on the platforms, Meta's joint controllership for the insights. */}
          <p className="text-sm font-medium text-fg mb-1">{t("spaces.officialPrivacyS7SocialTitle")}</p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">{t("spaces.officialPrivacyS7SocialP1")}</p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">{t("spaces.officialPrivacyS7SocialP2")}</p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">{t("spaces.officialPrivacyS7SocialP3")}</p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">{t("spaces.officialPrivacyS7SocialP4")}</p>
          <ul className="text-sm text-fg-muted leading-relaxed list-disc ps-5 space-y-1 break-words">
            <li>{t("spaces.officialPrivacyS7SocialLi1")}</li>
            <li>{t("spaces.officialPrivacyS7SocialLi2")}</li>
            <li>{t("spaces.officialPrivacyS7SocialLi3")}</li>
            <li>{t("spaces.officialPrivacyS7SocialLi4")}</li>
            <li>{t("spaces.officialPrivacyS7SocialLi5")}</li>
            <li>{t("spaces.officialPrivacyS7SocialLi6")}</li>
          </ul>
        </>
      ),
    },
    {
      icon: <ScrollText size={14} className="text-icon-cyan" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS8Title"),
      body: (
        <>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS8P1")}
          </p>
          <ul className="text-sm text-fg-muted leading-relaxed list-disc ps-5 mb-2 space-y-1">
            <li>{t("spaces.officialPrivacyS8Li1")}</li>
            <li>{t("spaces.officialPrivacyS8Li2")}</li>
            <li>{t("spaces.officialPrivacyS8Li3")}</li>
            <li>{t("spaces.officialPrivacyS8Li4")}</li>
            <li>{t("spaces.officialPrivacyS8Li5")}</li>
            <li>{t("spaces.officialPrivacyS8Li6")}</li>
            <li>{t("spaces.officialPrivacyS8Li7")}</li>
          </ul>
          <p className="text-sm text-fg-muted leading-relaxed">
            {t("spaces.officialPrivacyS8P2")}
          </p>
        </>
      ),
    },
    {
      icon: <RefreshCw size={14} className="text-icon-indigo" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS9Title"),
      body: (
        <p className="text-sm text-fg-muted leading-relaxed">
          {t("spaces.officialPrivacyS9P1Pre")}{" "}
          <a
            href="https://aregoland.eu/datenschutz"
            className="text-accent hover:text-accent underline"
            target="_blank"
            rel="noopener noreferrer"
          >
            aregoland.eu/datenschutz
          </a>{" "}
          {t("spaces.officialPrivacyS9P1Post")}
        </p>
      ),
    },
    {
      icon: <Scale size={14} className="text-icon-teal" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS10Title"),
      body: (
        <>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS10P1")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS10P2")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed mb-2">
            {t("spaces.officialPrivacyS10P3")}
          </p>
          <p className="text-sm text-fg-muted leading-relaxed">
            {t("spaces.officialPrivacyS10P4")}
          </p>
        </>
      ),
    },
    {
      // 2729bg — the support window (Aras 2729av/2729bj): what is kept, with
      // the AL-ID and the attachments, and when it is finally gone. 3295x — P4b:
      // a rough line on the diagnostics switch, the follow-up and „Hast du
      // gefunden" (Aras: in now, made precise at the rewrite). 3395 — P4 names
      // the drafting model (Claude, Anthropic PBC, USA) and what it gets; P4c
      // says a report never goes to it.
      icon: <LifeBuoy size={14} className="text-icon-teal" aria-hidden="true" />,
      title: t("spaces.officialPrivacyS11Title"),
      body: (
        <>
          {(["officialPrivacyS11P1", "officialPrivacyS11P2", "officialPrivacyS11P3", "officialPrivacyS11P4", "officialPrivacyS11P4b", "officialPrivacyS11P4c", "officialPrivacyS11P4d", "officialPrivacyS11P4e", "officialPrivacyS11P4f", "officialPrivacyS11P4g"] as const).map((key) => (
            <p key={key} className="text-sm text-fg-muted leading-relaxed mb-2">
              {t(`spaces.${key}`)}
            </p>
          ))}
          <p className="text-sm text-fg-muted leading-relaxed">
            {t("spaces.officialPrivacyS11P5")}
          </p>
        </>
      ),
    },
    {
      // 3303t (Aras): we are still building, much of it with AI. 3375ak: the
      // full statement is back (Apple reads it), this stays as its last section.
      icon: <Hammer size={14} className="text-accent" aria-hidden="true" />,
      title: t("spaces.officialPrivacyDevTitle"),
      body: (
        <>
          {(["officialPrivacyDevP1", "officialPrivacyDevP2", "officialPrivacyDevP3"] as const).map((key) => (
            <p key={key} className="text-sm text-fg-muted leading-relaxed mb-2">
              {t(`spaces.${key}`)}
            </p>
          ))}
          <p className="text-sm text-fg-muted leading-relaxed">
            {t("spaces.officialPrivacyDevP4")}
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
