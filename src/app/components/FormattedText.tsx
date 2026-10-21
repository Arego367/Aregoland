import { useMemo } from "react";
import { useTranslation } from "@/i18n/react";
import ContentLink from "@/app/components/ContentLink";
import FormattedTextCore, { type FormattedTextEnv, type FormattedTextVariant } from "@/app/components/FormattedTextCore";
import type { ParseOptions } from "@/app/lib/text-format";

// 0 App Module.md 0.1.28: Die EINE Anzeige für formatierten Text — in der App.
// Die Hülle um den Kern (`FormattedTextCore.tsx`, 3400da): sie reicht ihm die
// Texte aus dem Wortschatz und den geprüften Link (ContentLink, 0.1.43) herein.

export type { FormattedTextVariant } from "@/app/components/FormattedTextCore";

interface FormattedTextProps {
  /** Der Quelltext in der vertrauten Schreibweise. */
  text: string;
  /** `reader` = langer Text auf eigenem Bildschirm, `compact` = Text in einer Karte. */
  variant?: FormattedTextVariant;
  /**
   * Überschriften bekommen Sprungmarken (`sectionAnchor`), damit der
   * Hilfe-Verweis (0.1.34) in ein Kapitel springen kann. Nur für Texte
   * einschalten, von denen genau einer auf der Seite steht — die Anleitung.
   */
  anchors?: boolean;
  /** 3400da: see {@link ParseOptions}. */
  parse?: ParseOptions;
  className?: string;
}

export default function FormattedText({ text, variant = "reader", anchors, parse, className }: FormattedTextProps) {
  const { t } = useTranslation();
  const env = useMemo<FormattedTextEnv>(() => ({
    labels: { codeBlock: t("format.codeBlockAria"), table: t("format.tableAria") },
    // Das Ziel ist bereits geprüft (`safeHref`) — nur echte Web-Adressen kommen
    // hier an. ContentLink entscheidet beides: klickbar (838b) und geprüft (866b).
    renderLink: (href, children, key) => (
      <ContentLink key={key} href={href} className="text-accent underline">{children}</ContentLink>
    ),
  }), [t]);
  return <FormattedTextCore text={text} variant={variant} anchors={anchors} parse={parse} env={env} className={className} />;
}
