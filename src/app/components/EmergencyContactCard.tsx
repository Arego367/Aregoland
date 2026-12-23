import { Phone, Globe, MessageSquare, Mail, Clock } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { EmergencyContact } from "@/app/data/emergencyContacts";
import SettingsCard from "./SettingsCard";
import { emergencyHours, emergencyName, emergencyText } from "@/app/lib/emergency-text";
import { telHref } from "@/app/lib/tel-href";

/**
 * Ein Eintrag der Notfall-Anlaufstellen (2.3.4) — Name, Beschreibung, Zeiten,
 * `tel:`-Knopf, Zweit-Nummern und externe Wege (Chat/Website/Mail).
 *
 * Liegt seit 1033b in einer eigenen Datei, weil ihn ZWEI Flächen zeigen: der
 * Hilfe-Bereich (`EmergencyContactsTab`) und jede Vollbild-Sperre über
 * `LockEmergencyPanel` (0 App Module.md 0.27). Eine zweite, nachgebaute Karte
 * wäre genau der Fehler, den die Konvention verbietet — im Notfall läse jemand
 * die ältere der beiden Listen.
 *
 * Netz: braucht keins. Die Daten liegen lokal (`emergencyContacts.ts`); `tel:`
 * und die externen Links verlassen die App. Darum trägt diese Karte auch unter
 * dem Netz-Riegel der Geräte-Sperre.
 */

export default function EmergencyContactCard({ contact }: { contact: EmergencyContact }) {
  const { t } = useTranslation();
  const name = emergencyName(t, contact);
  const hours = emergencyHours(t, contact);
  const hasAlt = contact.altPhones && contact.altPhones.length > 0;
  const hasLink = Boolean(contact.websiteUrl || contact.chatUrl || contact.mailUrl);

  return (
    <SettingsCard className="space-y-3">
      <div className="space-y-1">
        <h3 className="font-semibold text-base">{name}</h3>
        <p className="text-sm text-fg-muted leading-relaxed">{emergencyText(t, contact.descriptionKey)}</p>
        {hours && (
          <div className="flex items-center gap-1.5 text-xs text-fg-muted pt-1">
            <Clock size={12} className="shrink-0" aria-hidden="true" />
            <span>{hours}</span>
          </div>
        )}
      </div>

      {contact.phone && (
        <a
          href={telHref(contact.phone) ?? undefined}
          aria-label={t("help.emergencyCallAria", { name, number: contact.phone })}
          className="flex items-center justify-center gap-2 w-full bg-danger hover:bg-danger active:bg-danger text-danger-fg font-semibold py-3 px-4 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Phone size={18} className="shrink-0" aria-hidden="true" />
          <span>{contact.phone}</span>
        </a>
      )}

      {/* `min-h-[44px]` an den Nebenwegen (1033b): mit `py-2` und `text-sm` maßen
          die Chips 36 px und lagen damit unter dem Tap-Ziel (R5). In einer Sperre
          ist das die Zweit-Nummer einer Hotline — die darf nicht die sein, die
          man nicht trifft. */}
      {hasAlt && (
        <div className="flex flex-wrap gap-2">
          {contact.altPhones!.map((p) => (
            <a
              key={p}
              href={telHref(p) ?? undefined}
              aria-label={t("help.emergencyCallAria", { name, number: p })}
              className="flex items-center gap-1.5 min-h-[44px] bg-surface-2 hover:bg-surface-2 active:bg-surface-2 text-fg text-sm py-2 px-3 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
              aria-label={t("help.emergencyChatAria", { name })}
              className="flex items-center gap-1.5 min-h-[44px] bg-accent-soft hover:bg-accent-soft text-accent text-sm py-2 px-3 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
              aria-label={t("help.emergencyWebsiteAria", { name })}
              className="flex items-center gap-1.5 min-h-[44px] bg-accent-soft hover:bg-accent-soft text-accent text-sm py-2 px-3 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Globe size={14} className="shrink-0" aria-hidden="true" />
              <span>{t("help.emergencyLinkWebsite")}</span>
            </a>
          )}
          {contact.mailUrl && (
            <a
              href={contact.mailUrl.startsWith("mailto:") ? contact.mailUrl : `mailto:${contact.mailUrl}`}
              aria-label={t("help.emergencyMailAria", { name })}
              className="flex items-center gap-1.5 min-h-[44px] bg-icon-violet-soft hover:bg-icon-violet-soft text-icon-violet text-sm py-2 px-3 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
