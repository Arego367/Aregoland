import {
  AlertTriangle,
  Mail,
  Construction,
  EyeOff,
  CircleCheck,
  Ban,
  Clock,
  House,
  Users,
  Flag,
  MessageCircle,
  RefreshCw,
} from "lucide-react";
import { Trans, useTranslation } from "@/i18n/react";
import {
  TERMS_DATE_KEY,
  TERMS_EMAIL_KEY,
  TERMS_NOTICE_LABEL_KEY,
  TERMS_NOTICE_TEXT_KEY,
  TERMS_SECTIONS,
  type TermsBlock,
} from "@/app/lib/terms-of-service";

/**
 * Die Nutzungsbedingungen (DSA Art. 14) — reiner Inhalt, gleiche Machart wie
 * `PrivacyPolicy.tsx`: Hinweis-Kasten oben, nummerierte Abschnitte als Karten,
 * Stand-Datum unten. Was in welchem Abschnitt steht, sagt
 * `terms-of-service.ts`; dieselbe Liste baut auch die öffentliche Seite.
 */
const SECTION_ICONS: Record<string, React.ReactNode> = {
  s1: <Mail size={14} className="text-accent" aria-hidden="true" />,
  s2: <Construction size={14} className="text-warning" aria-hidden="true" />,
  s3: <EyeOff size={14} className="text-accent" aria-hidden="true" />,
  s4: <CircleCheck size={14} className="text-icon-green" aria-hidden="true" />,
  s5: <Ban size={14} className="text-danger" aria-hidden="true" />,
  s6: <Clock size={14} className="text-icon-indigo" aria-hidden="true" />,
  s7: <House size={14} className="text-icon-violet" aria-hidden="true" />,
  s8: <Users size={14} className="text-icon-cyan" aria-hidden="true" />,
  s9: <Flag size={14} className="text-warning" aria-hidden="true" />,
  s10: <MessageCircle size={14} className="text-icon-teal" aria-hidden="true" />,
  s11: <RefreshCw size={14} className="text-icon-indigo" aria-hidden="true" />,
};

const TEXT = "text-sm text-fg-muted leading-relaxed";
const BOLD = { b: <strong className="font-semibold text-fg" /> };

function Block({ block, email }: { block: TermsBlock; email: string }) {
  const { t } = useTranslation();
  switch (block.kind) {
    case "p":
      return (
        <p className={TEXT}>
          <Trans i18nKey={block.key} components={BOLD} values={{ email }} />
        </p>
      );
    case "address":
      return <p className={`${TEXT} whitespace-pre-line`}>{t(block.key)}</p>;
    case "contact":
      return (
        <p className={TEXT}>
          <strong className="font-semibold text-fg">{t(block.labelKey)}</strong>{" "}
          <a href={`mailto:${email}`} className="text-accent underline">
            {email}
          </a>
        </p>
      );
    case "sub":
      return <h4 className="text-sm font-semibold text-fg pt-1">{t(block.key)}</h4>;
    case "ul":
      return (
        <ul className={`${TEXT} list-disc ps-5 space-y-1`}>
          {block.keys.map((key) => (
            <li key={key}>
              <Trans i18nKey={key} components={BOLD} values={{ email }} />
            </li>
          ))}
        </ul>
      );
  }
}

export default function TermsOfService() {
  const { t } = useTranslation();
  const email = t(TERMS_EMAIL_KEY);

  return (
    <div className="space-y-4">
      <div className="bg-warning-soft border border-warning/30 rounded-xl p-4 flex items-start gap-3">
        <AlertTriangle size={18} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-xs text-warning leading-relaxed">
          <strong className="text-warning">{t(TERMS_NOTICE_LABEL_KEY)}</strong>{" "}
          {t(TERMS_NOTICE_TEXT_KEY)}
        </p>
      </div>

      {TERMS_SECTIONS.map((section) => (
        <div key={section.id} className="bg-surface border border-line rounded-xl p-5">
          <h3 className="text-sm font-bold mb-3 flex items-center gap-2 text-fg">
            {SECTION_ICONS[section.id]}
            {t(section.titleKey)}
          </h3>
          <div className="space-y-2">
            {section.blocks.map((block, i) => (
              <Block key={i} block={block} email={email} />
            ))}
          </div>
        </div>
      ))}

      <p className="text-xs text-fg-muted text-center pt-2">{t(TERMS_DATE_KEY)}</p>
    </div>
  );
}
