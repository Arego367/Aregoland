import { Phone, Globe, MessageSquare, Mail, Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { emergencyCategories, type EmergencyContact } from "@/app/data/emergencyContacts";
import AppHeader from "./AppHeader";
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
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t("help.emergency")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto p-4 pb-20">
        <div className="max-w-lg mx-auto space-y-6">
          <p className="text-sm text-gray-400">
            Externe Hilfe-Hotlines, sortiert nach Themen. Telefonnummer tippen ruft direkt an.
          </p>

          {emergencyCategories.map((cat) => (
            <section key={cat.id} className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500 px-1">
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
  const hasAlt = contact.altPhones && contact.altPhones.length > 0;
  const hasLink = Boolean(contact.websiteUrl || contact.chatUrl || contact.mailUrl);

  return (
    <SettingsCard className="space-y-3">
      <div className="space-y-1">
        <h3 className="font-semibold text-base">{contact.name}</h3>
        <p className="text-sm text-gray-300 leading-relaxed">{contact.description}</p>
        {contact.hours && (
          <div className="flex items-center gap-1.5 text-xs text-gray-400 pt-1">
            <Clock size={12} className="shrink-0" aria-hidden="true" />
            <span>{contact.hours}</span>
          </div>
        )}
      </div>

      {contact.phone && (
        <a
          href={telHref(contact.phone)}
          className="flex items-center justify-center gap-2 w-full bg-red-500/90 hover:bg-red-500 active:bg-red-600 text-white font-semibold py-3 px-4 rounded-xl transition-colors"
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
              className="flex items-center gap-1.5 bg-gray-700/60 hover:bg-gray-700 active:bg-gray-600 text-gray-100 text-sm py-2 px-3 rounded-lg transition-colors"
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
              className="flex items-center gap-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-sm py-2 px-3 rounded-lg transition-colors"
            >
              <MessageSquare size={14} className="shrink-0" aria-hidden="true" />
              <span>Chat</span>
            </a>
          )}
          {contact.websiteUrl && (
            <a
              href={contact.websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 bg-blue-500/20 hover:bg-blue-500/30 text-blue-300 text-sm py-2 px-3 rounded-lg transition-colors"
            >
              <Globe size={14} className="shrink-0" aria-hidden="true" />
              <span>Website</span>
            </a>
          )}
          {contact.mailUrl && (
            <a
              href={contact.mailUrl.startsWith("mailto:") ? contact.mailUrl : `mailto:${contact.mailUrl}`}
              className="flex items-center gap-1.5 bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 text-sm py-2 px-3 rounded-lg transition-colors"
            >
              <Mail size={14} className="shrink-0" aria-hidden="true" />
              <span>E-Mail</span>
            </a>
          )}
        </div>
      )}
    </SettingsCard>
  );
}
