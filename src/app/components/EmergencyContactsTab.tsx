import { Phone, Globe, MessageSquare, Mail, Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { getEmergencyCategories, type EmergencyContact } from "@/app/data/emergencyContacts";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import SettingsCard from "./SettingsCard";

interface EmergencyContactsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

export default function EmergencyContactsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: EmergencyContactsTabProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.emergency")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="max-w-lg mx-auto space-y-6">
          <p className="text-sm text-fg-muted">
            {t("help.emergencyIntro")}
          </p>

          {/* Country is fixed to DE today; at Live-Gang pass the user's region here. */}
          {getEmergencyCategories().map((cat) => (
            <section key={cat.id} className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-fg-muted px-1">
                {cat.title}
              </h2>
              <div className="space-y-3">
                {cat.contacts.map((c) => (
                  <ContactCard key={c.id} contact={c} />
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

function ContactCard({ contact }: { contact: EmergencyContact }) {
  const { t } = useTranslation();
  const hasAlt = contact.altPhones && contact.altPhones.length > 0;
  const hasLink = Boolean(contact.websiteUrl || contact.chatUrl || contact.mailUrl);

  return (
    <SettingsCard className="space-y-3">
      <div className="space-y-1">
        <h3 className="font-semibold text-base">{contact.name}</h3>
        <p className="text-sm text-fg-muted leading-relaxed">{contact.description}</p>
        {contact.hours && (
          <div className="flex items-center gap-1.5 text-xs text-fg-muted pt-1">
            <Clock size={12} className="shrink-0" aria-hidden="true" />
            <span>{contact.hours}</span>
          </div>
        )}
      </div>

      {contact.phone && (
        <a
          href={telHref(contact.phone)}
          aria-label={t("help.emergencyCallAria", { name: contact.name, number: contact.phone })}
          className="flex items-center justify-center gap-2 w-full bg-danger hover:bg-danger active:bg-danger text-danger-fg font-semibold py-3 px-4 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Phone size={18} className="shrink-0" aria-hidden="true" />
          <span>{contact.phone}</span>
        </a>
      )}

      {hasAlt && (
        <div className="flex flex-wrap gap-2">
          {contact.altPhones!.map((p) => (
            <a
              key={p}
              href={telHref(p)}
              aria-label={t("help.emergencyCallAria", { name: contact.name, number: p })}
              className="flex items-center gap-1.5 bg-surface-2 hover:bg-surface-2 active:bg-surface-2 text-fg text-sm py-2 px-3 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Phone size={14} className="shrink-0" aria-hidden="true" />
              <span>{p}</span>
            </a>
          ))}
        </div>
      )}

      {hasLink && (
        <div className="flex flex-wrap gap-2">
          {contact.chatUrl && (
            <a
              href={contact.chatUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("help.emergencyChatAria", { name: contact.name })}
              className="flex items-center gap-1.5 bg-accent-soft hover:bg-accent-soft text-accent text-sm py-2 px-3 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <MessageSquare size={14} className="shrink-0" aria-hidden="true" />
              <span>{t("help.emergencyLinkChat")}</span>
            </a>
          )}
          {contact.websiteUrl && (
            <a
              href={contact.websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("help.emergencyWebsiteAria", { name: contact.name })}
              className="flex items-center gap-1.5 bg-accent-soft hover:bg-accent-soft text-accent text-sm py-2 px-3 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Globe size={14} className="shrink-0" aria-hidden="true" />
              <span>{t("help.emergencyLinkWebsite")}</span>
            </a>
          )}
          {contact.mailUrl && (
            <a
              href={contact.mailUrl.startsWith("mailto:") ? contact.mailUrl : `mailto:${contact.mailUrl}`}
              aria-label={t("help.emergencyMailAria", { name: contact.name })}
              className="flex items-center gap-1.5 bg-icon-violet-soft hover:bg-icon-violet-soft text-icon-violet text-sm py-2 px-3 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Mail size={14} className="shrink-0" aria-hidden="true" />
              <span>{t("help.emergencyLinkMail")}</span>
            </a>
          )}
        </div>
      )}
    </SettingsCard>
  );
}
