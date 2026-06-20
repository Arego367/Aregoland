/**
 * AddParticipantSheet — Bottom-Sheet Kontaktliste zum Hinzufügen von
 * Teilnehmern während eines laufenden Anrufs.
 *
 * Zeigt alle gespeicherten Kontakte (ohne bereits im Call befindliche),
 * mit Suchfilter. Bei Auswahl wird onSelect(contact) aufgerufen.
 *
 * Container über AppDialog/BottomSheet (Welle 4b, 1358). `layer="stacked"`,
 * weil das Sheet über dem Call-Overlay (z-[60]) liegen muss.
 */

import { useState, useMemo } from 'react';
import { X, Search, UserPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BottomSheet, DialogTitle } from '@/app/components/ui/AppDialog';
import { loadContacts, type StoredContact } from '@/app/auth/contacts';

interface AddParticipantSheetProps {
  open: boolean;
  onClose: () => void;
  onSelect: (contact: StoredContact) => void;
  /** AregolandIDs der bereits im Call befindlichen Teilnehmer (werden ausgeblendet) */
  excludeIds?: string[];
}

export default function AddParticipantSheet({
  open, onClose, onSelect, excludeIds = [],
}: AddParticipantSheetProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');

  const contacts = useMemo(() => {
    const all = loadContacts();
    const excluded = new Set(excludeIds);
    return all.filter(c => !excluded.has(c.deviceId));
  }, [excludeIds, open]); // reload when sheet opens

  const filtered = useMemo(() => {
    if (!search.trim()) return contacts;
    const q = search.toLowerCase();
    return contacts.filter(c => c.displayName.toLowerCase().includes(q));
  }, [contacts, search]);

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      layer="stacked"
      className="max-w-lg mx-auto max-h-[70vh]"
    >
      <DialogTitle className="sr-only">{t('call.addParticipant')}</DialogTitle>
      <div className="flex flex-col h-full">
        {/* Header */}
        <div className="flex items-center justify-between px-4 pt-2 pb-2">
          <h3 className="text-white font-bold text-base">{t('call.addParticipant')}</h3>
          <button
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] p-2 rounded-full text-gray-400 hover:bg-gray-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            aria-label={t('common.close')}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {/* Suchfeld */}
        <div className="px-4 pb-3">
          <div className="relative">
            <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-500" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('call.searchContacts')}
              aria-label={t('call.searchContacts')}
              className="w-full ps-9 pe-3 py-2.5 bg-gray-800 border border-gray-700 rounded-xl text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-blue-500 transition-colors"
              autoFocus
            />
          </div>
        </div>

        {/* Kontaktliste */}
        <div className="flex-1 overflow-y-auto px-2 pb-6">
          {filtered.length === 0 ? (
            <p className="text-center text-gray-500 text-sm py-8">
              {search.trim() ? t('call.noContactsFound') : t('call.noContacts')}
            </p>
          ) : (
            filtered.map(contact => (
              <button
                key={contact.deviceId}
                onClick={() => {
                  onSelect(contact);
                  onClose();
                }}
                className="w-full min-h-[44px] flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-gray-800 transition-colors text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {/* Avatar: Initialen */}
                <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-600 to-violet-600 flex items-center justify-center text-white font-bold text-sm shrink-0">
                  {contact.displayName.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-white text-sm font-medium truncate">{contact.displayName}</p>
                  <p className="text-gray-500 text-xs truncate">{contact.deviceId.slice(0, 12)}...</p>
                </div>
                <UserPlus size={18} className="text-gray-500 shrink-0" aria-hidden="true" />
              </button>
            ))
          )}
        </div>
      </div>
    </BottomSheet>
  );
}
