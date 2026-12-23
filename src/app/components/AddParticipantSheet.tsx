/**
 * AddParticipantSheet — Bottom-Sheet Kontaktliste zum Hinzufügen von
 * Teilnehmern während eines laufenden Anrufs.
 *
 * 2956 (`0 App Module.md` 0.1.93): invites a GUEST into a running house call —
 * into the call, never into the house. One row per person (11.30: my own
 * devices drop out, the others fold on `personIdOf`), blocked people do not
 * appear, and a person is gone from the list as soon as any of their devices
 * (or a house member's) is excluded. Choosing a person hands it to
 * `onInvite`; a refusal stays in the sheet as a 0.1.56 line.
 *
 * Container über AppDialog/BottomSheet (Welle 4b, 1358). `layer="stacked"`,
 * weil das Sheet über dem Call-Overlay (z-[60]) liegen muss.
 */

import { useState, useMemo, useEffect } from 'react';
import { X, UserPlus } from 'lucide-react';
import { useTranslation } from "@/i18n/react";
import { BottomSheet, DialogTitle } from '@/app/components/ui/AppDialog';
import { SCREEN_EDGE } from './AppHeader';
import { loadBlocked, type StoredContact } from '@/app/auth/contacts';
import { resolvePeerLabel } from '@/app/lib/app-helpers';
import { contactPersonRows } from '@/app/lib/person-picker';
import { loadIdentity } from '@/app/auth/identity';
import TextField from './TextField';
import InlineError from './InlineError';

interface AddParticipantSheetProps {
  open: boolean;
  onClose: () => void;
  /**
   * Invite the chosen person (its representative device). Resolves `null`
   * when the invitation went out (the sheet closes), else the refusal
   * sentence, which stays in the sheet.
   */
  onInvite: (contact: StoredContact) => Promise<string | null>;
  /**
   * Devices whose PERSON is not offered: everyone in the call and every house
   * member — a person counts as in when any of their devices is.
   */
  excludeIds?: string[];
}

export default function AddParticipantSheet({
  open, onClose, onInvite, excludeIds = [],
}: AddParticipantSheetProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setRefusal(null); setBusy(false); } }, [open]);

  // 732 (Forgejo #70): Angezeigt und gesucht wird mit meinem eigenen lokalen
  // Spitznamen, sofern gesetzt.
  //
  // The nickname stays display-only: `onInvite` gets the UNCHANGED contact.
  // A local nickname is strictly local (`contact-notes.ts`) and must never go
  // on the wire.
  const contacts = useMemo(() => {
    const { rows, samePerson } = contactPersonRows();
    const me = loadIdentity()?.deviceId ?? '';
    const out = [...excludeIds, ...loadBlocked(), ...(me ? [me] : [])];
    return rows
      .filter(c => !out.some(id => samePerson(id, c.deviceId)))
      // 1187: der gespeicherte Kontakt-Name war der letzte Rückfall — war er
      // leer oder trug er die Geräte-Kennung, stand genau das hier als Name.
      // `resolvePeerLabel` hält den Spitznamen vorn und endet bei AL-ID bzw.
      // Platzhalter; `onInvite` bekommt weiter den UNVERÄNDERTEN Kontakt.
      .map(c => ({ contact: c, name: resolvePeerLabel(c.deviceId, c.displayName) }));
  }, [excludeIds, open]); // reload when sheet opens

  const filtered = useMemo(() => {
    if (!search.trim()) return contacts;
    const q = search.toLowerCase();
    return contacts.filter(c => c.name.toLowerCase().includes(q));
  }, [contacts, search]);

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      layer="stacked"
      className="max-w-lg mx-auto [--sheet-max:70vh]"
    >
      <DialogTitle className="sr-only">{t('call.addParticipant')}</DialogTitle>
      <div className="flex flex-col h-full">
        {/* Header */}
        <div className="flex items-center justify-between px-4 pt-2 pb-2">
          <div className="min-w-0">
            <h3 className="text-fg font-bold text-base">{t('call.addParticipant')}</h3>
            <p className="text-fg-muted text-xs">{t('call.guestOnlyHint')}</p>
          </div>
          <button
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] p-2 rounded-full text-fg-muted hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={t('common.close')}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <InlineError className="px-4">{refusal}</InlineError>

        {/* Suchfeld */}
        <div className="px-4 pb-3">
          <TextField
            form="search"
            value={search}
            onChange={setSearch}
            placeholder={t('call.searchContacts')}
            ariaLabel={t('call.searchContacts')}
            autoFocus
            size="sm"
          />
        </div>

        {/* Kontaktliste */}
        <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-6`}>
          {filtered.length === 0 ? (
            <p className="text-center text-fg-muted text-sm py-8">
              {search.trim() ? t('call.noContactsFound') : t('call.noContacts')}
            </p>
          ) : (
            filtered.map(({ contact, name }) => (
              <button
                key={contact.deviceId}
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  setRefusal(null);
                  void onInvite(contact).then((reason) => {
                    setBusy(false);
                    if (reason === null) onClose();
                    else setRefusal(reason);
                  });
                }}
                className="w-full min-h-[44px] flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-surface transition-colors text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {/* Avatar: Initialen */}
                <div className="w-10 h-10 rounded-full bg-icon-blue-solid text-white flex items-center justify-center font-bold text-sm shrink-0">
                  {name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-fg text-sm font-medium truncate">{name}</p>
                  {/* 1101a: Hier stand der Anfang der Geräte-ID („a3f9c2…"). Die
                      ist intern und steht nirgends mehr in der Oberfläche —
                      sichtbar ist allein die AL-ID. Kennt der Kontakt-Eintrag
                      keine (Bestandskontakt vor 359), entfällt die Zeile. */}
                  {contact.alId && <p className="text-fg-muted text-xs truncate">{contact.alId}</p>}
                </div>
                <UserPlus size={18} className="text-fg-muted shrink-0" aria-hidden="true" />
              </button>
            ))
          )}
        </div>
      </div>
    </BottomSheet>
  );
}
