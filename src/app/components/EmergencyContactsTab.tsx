import { ArrowLeft, Phone, Globe, MessageSquare, Mail, Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { emergencyCategories, type EmergencyContact } from "@/app/data/emergencyContacts";

interface EmergencyContactsTabProps {
  onBack: () => void;
}

const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

export default function EmergencyContactsTab({ onBack }: EmergencyContactsTabProps) {
  const { t } = useTranslation();

  return (
    <div data-chapter="2.3.4" className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
        <button
          onClick={onBack}
          className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
        >
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold">{t("help.emergency")}</h1>
      </header>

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
    <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 p-4 space-y-3">
      <div className="space-y-1">
        <h3 className="font-semibold text-base">{contact.name}</h3>
        <p className="text-sm text-gray-300 leading-relaxed">{contact.description}</p>
        {contact.hours && (
          <div className="flex items-center gap-1.5 text-xs text-gray-400 pt-1">
            <Clock size={12} className="shrink-0" />
            <span>{contact.hours}</span>
          </div>
        )}
      </div>

      {contact.phone && (
        <a
          href={telHref(contact.phone)}
          className="flex items-center justify-center gap-2 w-full bg-red-500/90 hover:bg-red-500 active:bg-red-600 text-white font-semibold py-3 px-4 rounded-xl transition-colors"
        >
          <Phone size={18} className="shrink-0" />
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
              <Phone size={14} className="shrink-0" />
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
              <MessageSquare size={14} className="shrink-0" />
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
              <Globe size={14} className="shrink-0" />
              <span>Website</span>
            </a>
          )}
          {contact.mailUrl && (
            <a
              href={contact.mailUrl.startsWith("mailto:") ? contact.mailUrl : `mailto:${contact.mailUrl}`}
              className="flex items-center gap-1.5 bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 text-sm py-2 px-3 rounded-lg transition-colors"
            >
              <Mail size={14} className="shrink-0" />
              <span>E-Mail</span>
            </a>
          )}
        </div>
      )}
    </div>
  );
}
