import { useState, useEffect } from "react";
import { useTranslation } from 'react-i18next';
import {
  Search, Shield, X, UserPlus, MessageCircle, Edit2, Trash2
} from "lucide-react";
import { AddContactModal } from "./AddContactModal";
import AppHeader from "./AppHeader";
import { loadContacts } from "@/app/auth/contacts";
import { UserIdentity } from "@/app/auth/identity";
import { motion, AnimatePresence } from "motion/react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import { ContactDetailModal } from "./ContactDetailModal";
import { Contact, Tab } from "../types";
import { TabManagementModal } from "./TabManagementModal";

interface PeopleScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenChildProfile: () => void;
  tabs: Tab[];
  onUpdateTabs: (tabs: Tab[]) => void;
  identity?: UserIdentity | null;
  onStartChat?: (contact: Contact) => void;
  onStartCall?: (contact: Contact, type: 'audio' | 'video') => void;
  onlineContacts?: Set<string>;
  hiddenStatusContacts?: Set<string>;
  contactsVersion?: number;
  onRemoveContact?: (contactId: string) => void;
}

export default function PeopleScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, tabs, onUpdateTabs, identity, onStartChat, onStartCall, onlineContacts, hiddenStatusContacts, contactsVersion, onRemoveContact }: PeopleScreenProps) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<string>("all");
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [contacts, setContacts] = useState<Contact[]>(() => {
    const savedCats: Record<string, string[]> = (() => { try { return JSON.parse(localStorage.getItem('aregoland_contact_categories') ?? '{}'); } catch { return {}; } })();
    return loadContacts().map((c) => ({
      id: c.aregolandId,
      name: c.displayName,
      categories: savedCats[c.aregolandId] ?? ['friends'],
      avatar: '',
    } as Contact));
  });
  const [isTabModalOpen, setIsTabModalOpen] = useState(false);
  const [isAddContactOpen, setIsAddContactOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<Contact | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<{ aregolandId: string; displayName: string; firstName: string; lastName: string; nickname: string }[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);

  // Live-Refresh wenn ein neuer Kontakt hinzugefügt wird (contactsVersion ändert sich)
  useEffect(() => {
    const savedCats: Record<string, string[]> = (() => { try { return JSON.parse(localStorage.getItem('aregoland_contact_categories') ?? '{}'); } catch { return {}; } })();
    const stored = loadContacts().map((c) => ({
      id: c.aregolandId,
      name: c.displayName,
      categories: savedCats[c.aregolandId] ?? ['friends'],
      avatar: '',
    } as Contact));
    setContacts(stored);
  }, [contactsVersion, isAddContactOpen]);

  const filteredContacts = contacts.filter(c => {
    if (activeTab === "all") return true;
    return c.categories.includes(activeTab);
  });

  const handleUpdateContact = (updatedContact: Contact) => {
    setContacts(contacts.map(c => c.id === updatedContact.id ? updatedContact : c));
    setSelectedContact(updatedContact);
    // Kategorien in localStorage persistieren
    try {
      const savedCats: Record<string, string[]> = JSON.parse(localStorage.getItem('aregoland_contact_categories') ?? '{}');
      savedCats[updatedContact.id] = updatedContact.categories;
      localStorage.setItem('aregoland_contact_categories', JSON.stringify(savedCats));
    } catch { /* ignorieren */ }
  };

  // Öffentliche Profil-Suche
  const handleSearch = async (q: string) => {
    setSearchQuery(q);
    if (q.trim().length < 2) { setSearchResults([]); return; }
    setSearchLoading(true);
    try {
      const res = await fetch(`/directory?q=${encodeURIComponent(q.trim())}`);
      if (res.ok) {
        const data = await res.json();
        // Eigene ID und bereits vorhandene Kontakte ausfiltern
        const myId = identity?.aregolandId;
        const contactIds = new Set(contacts.map(c => c.id));
        setSearchResults((data.profiles ?? []).filter((p: any) => p.aregolandId !== myId && !contactIds.has(p.aregolandId)));
      } else {
        setSearchResults([]);
      }
    } catch { setSearchResults([]); }
    setSearchLoading(false);
  };

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans overflow-hidden" data-chapter="6.1">
      <AppHeader
        title={t('people.title')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        action={{ icon: UserPlus, label: t('people.newContact'), onClick: () => setIsAddContactOpen(true) }}
        rightExtra={
          <button onClick={() => { setSearchOpen(!searchOpen); if (!searchOpen) { setSearchQuery(""); setSearchResults([]); } }}
            className={`p-2 transition-colors rounded-full ${searchOpen ? "text-blue-400 bg-blue-500/10" : "text-gray-400 hover:text-white hover:bg-white/10"}`}>
            <Search size={20} />
          </button>
        }
      />

      {/* Suchleiste für öffentliche Profile */}
      <AnimatePresence>
        {searchOpen && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden border-b border-gray-800">
            <div className="px-4 py-2.5 space-y-2">
              <div className="relative">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => handleSearch(e.target.value)}
                  placeholder={t('people.searchProfiles')}
                  autoFocus
                  className="w-full bg-gray-800/50 border border-gray-700/50 rounded-xl pl-10 pr-10 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-all"
                />
                {searchQuery && (
                  <button onClick={() => { setSearchQuery(""); setSearchResults([]); }} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white transition-colors">
                    <X size={16} />
                  </button>
                )}
              </div>
              {/* Suchergebnisse */}
              {searchLoading && <p className="text-xs text-gray-500 text-center py-2">{t('common.loading')}</p>}
              {!searchLoading && searchQuery.length >= 2 && searchResults.length === 0 && (
                <p className="text-xs text-gray-500 text-center py-2">{t('people.noProfilesFound')}</p>
              )}
              {searchResults.length > 0 && (
                <div className="space-y-1.5 max-h-60 overflow-y-auto">
                  {searchResults.map(p => (
                    <div key={p.aregolandId} className="flex items-center justify-between p-3 bg-gray-800/50 rounded-xl border border-gray-700/50">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center text-sm font-bold text-white">
                          {((p.firstName || p.displayName || p.aregolandId)[0] ?? "?").toUpperCase()}
                        </div>
                        <div>
                          <div className="text-sm font-medium">
                            {[p.firstName, p.lastName].filter(Boolean).join(" ") || p.displayName || p.nickname || p.aregolandId}
                          </div>
                          {p.nickname && <div className="text-[10px] text-gray-500">@{p.nickname}</div>}
                          <div className="text-[10px] text-gray-600 font-mono">{p.aregolandId}</div>
                        </div>
                      </div>
                      <button
                        onClick={() => { setIsAddContactOpen(true); setSearchOpen(false); }}
                        className="p-2 text-blue-400 hover:bg-blue-500/10 rounded-lg transition-colors"
                        title={t('people.addContact')}
                      >
                        <UserPlus size={18} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Tabs */}
      <div className="px-5 py-3 flex items-center gap-2 border-b border-gray-800">
        <div className="flex-1 flex gap-2 overflow-x-auto no-scrollbar scroll-smooth">
          {tabs.filter(t => !t.hidden).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-1.5 rounded-full text-sm font-medium transition-all whitespace-nowrap ${
                activeTab === tab.id
                  ? "bg-blue-600 text-white shadow-lg shadow-blue-500/25"
                  : "bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-gray-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <button
          onClick={() => setIsTabModalOpen(true)}
          className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all shrink-0 ml-1"
          title={t('tabs.editTabs')}
        >
          <Edit2 size={18} />
        </button>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto bg-gray-900 relative">
        <motion.div
          key="list"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="p-4 space-y-2 pb-24"
        >
          {filteredContacts.length > 0 ? (
            filteredContacts.map((contact) => (
              <ContextMenu.Root key={contact.id}>
                <ContextMenu.Trigger asChild>
                  <motion.div
                    layoutId={contact.id}
                    onClick={() => setSelectedContact(contact)}
                    className="flex items-center gap-4 p-4 rounded-2xl bg-gray-800/50 border border-gray-700/50 hover:bg-gray-800 cursor-pointer transition-colors group"
                  >
                    <div className="relative">
                      <div className="w-14 h-14 rounded-full overflow-hidden border-2 border-gray-700 group-hover:border-blue-500 transition-colors">
                        <ImageWithFallback src={contact.avatar} alt={contact.name} className="w-full h-full object-cover" />
                      </div>
                      {contact.categories.includes("child") ? (
                        <div className="absolute -bottom-1 -right-1 bg-gray-900 rounded-full p-1">
                          <Shield size={12} className="text-blue-400" />
                        </div>
                      ) : onlineContacts && !hiddenStatusContacts?.has(contact.id) ? (
                        <div className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-gray-800 ${onlineContacts.has(contact.id) ? 'bg-green-500' : 'bg-gray-600'}`} />
                      ) : null}
                    </div>

                    <div className="flex-1">
                      <h3 className="text-lg font-semibold text-white">{contact.name}</h3>
                      {onlineContacts && !hiddenStatusContacts?.has(contact.id) && (
                        <div className="flex items-center gap-1.5 text-sm">
                          <span className={onlineContacts.has(contact.id) ? 'text-green-400' : 'text-gray-500'}>
                            {onlineContacts.has(contact.id) ? t('common.online') : t('common.offline')}
                          </span>
                        </div>
                      )}
                    </div>
                  </motion.div>
                </ContextMenu.Trigger>
                <ContextMenu.Portal>
                  <ContextMenu.Content className="min-w-[180px] bg-gray-800 rounded-xl shadow-xl p-1.5 border border-gray-700 z-50 animate-in fade-in zoom-in-95 duration-200">
                    <ContextMenu.Item
                      onSelect={() => onStartChat?.(contact)}
                      className="flex items-center gap-2 px-3 py-2 text-sm text-gray-200 rounded-lg hover:bg-gray-700 outline-none cursor-pointer"
                    >
                      <MessageCircle size={16} />
                      <span>{t('people.sendMessage')}</span>
                    </ContextMenu.Item>
                    {contact.id.startsWith('AC-') && (
                      <ContextMenu.Item
                        onSelect={() => setRemoveTarget(contact)}
                        className="flex items-center gap-2 px-3 py-2 text-sm text-red-400 rounded-lg hover:bg-red-500/10 outline-none cursor-pointer"
                      >
                        <Trash2 size={16} />
                        <span>{t('people.removeContact')}</span>
                      </ContextMenu.Item>
                    )}
                  </ContextMenu.Content>
                </ContextMenu.Portal>
              </ContextMenu.Root>
            ))
          ) : (
            <div className="flex flex-col items-center justify-center py-20 text-gray-500">
              <div className="bg-gray-800 p-5 rounded-full mb-4">
                <UserPlus size={36} className="text-gray-600" />
              </div>
              <p className="text-base font-medium text-gray-400 mb-1">{t('people.noContacts')}</p>
              <p className="text-sm text-gray-600 text-center px-8">{t('people.noContactsDesc')}</p>
            </div>
          )}
        </motion.div>
      </div>


      <AddContactModal
        open={isAddContactOpen}
        onClose={() => setIsAddContactOpen(false)}
        identity={identity ?? null}
        onContactAdded={(contact) => {
          setContacts((prev: Contact[]) => {
            if (prev.find((c: Contact) => c.id === contact.aregolandId)) return prev;
            return [
              ...prev,
              {
                id: contact.aregolandId,
                name: contact.displayName,
                categories: ['friends'],
                avatar: '',
                status: t('people.p2pContact'),
              } as Contact,
            ];
          });
        }}
      />

      {/* Contact Detail Modal */}
      <ContactDetailModal
        contact={selectedContact}
        onClose={() => setSelectedContact(null)}
        onUpdateContact={handleUpdateContact}
        tabs={tabs}
        onStartChat={onStartChat}
        onStartCall={onStartCall}
        onRemoveContact={onRemoveContact}
      />
      
      <TabManagementModal
        isOpen={isTabModalOpen}
        onClose={() => setIsTabModalOpen(false)}
        tabs={tabs}
        onUpdateTabs={onUpdateTabs}
      />

      {/* Kontakt entfernen — Bestätigungsdialog */}
      <AlertDialog.Root open={!!removeTarget} onOpenChange={(open) => { if (!open) setRemoveTarget(null); }}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="bg-black/50 backdrop-blur-sm fixed inset-0 z-50 animate-in fade-in duration-200" />
          <AlertDialog.Content className="fixed top-[50%] left-[50%] max-h-[85vh] w-[90vw] max-w-[400px] translate-x-[-50%] translate-y-[-50%] rounded-xl bg-gray-900 border border-gray-800 p-6 shadow-2xl focus:outline-none z-50 animate-in zoom-in-95 duration-200">
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-red-500/10 rounded-full text-red-500"><Trash2 size={24} /></div>
                <div>
                  <AlertDialog.Title className="text-lg font-semibold text-white">
                    {t('people.removeConfirmTitle', { name: removeTarget?.name })}
                  </AlertDialog.Title>
                  <AlertDialog.Description className="text-sm text-gray-400 mt-1">
                    {t('people.removeConfirmDesc')}
                  </AlertDialog.Description>
                </div>
              </div>
              <div className="flex flex-col gap-2 mt-2">
                <AlertDialog.Action
                  onClick={() => {
                    if (removeTarget) onRemoveContact?.(removeTarget.id);
                    setRemoveTarget(null);
                  }}
                  className="w-full py-3 bg-red-600 hover:bg-red-700 text-white rounded-lg font-medium transition-colors"
                >
                  {t('common.delete')}
                </AlertDialog.Action>
                <AlertDialog.Cancel className="w-full py-3 bg-transparent hover:bg-gray-800 text-gray-400 hover:text-white rounded-lg font-medium transition-colors border border-gray-700">
                  {t('common.cancel')}
                </AlertDialog.Cancel>
              </div>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  );
}