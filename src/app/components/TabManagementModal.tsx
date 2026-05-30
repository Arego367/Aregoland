import { CenteredDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import { X, Trash2, Save, ArrowUp, ArrowDown, Plus, Eye, EyeOff } from "lucide-react";
import Button from "./Button";
import { useState, useEffect } from "react";
import { useTranslation } from 'react-i18next';
import { Tab } from "../types";

interface TabManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
  tabs: Tab[];
  onUpdateTabs: (tabs: Tab[]) => void;
}

export function TabManagementModal({ isOpen, onClose, tabs, onUpdateTabs }: TabManagementModalProps) {
  const { t } = useTranslation();
  const [editedTabs, setEditedTabs] = useState<Tab[]>(tabs);
  const [newName, setNewName] = useState('');

  useEffect(() => {
    setEditedTabs(tabs);
  }, [tabs]);

  const handleLabelChange = (id: string, newLabel: string) => {
    setEditedTabs(prev => prev.map(tab => tab.id === id ? { ...tab, label: newLabel } : tab));
  };

  const handleDelete = (id: string) => {
    setEditedTabs(prev => prev.filter(tab => tab.id !== id));
  };

  const handleToggleHidden = (id: string) => {
    setEditedTabs(prev => prev.map(tab => tab.id === id ? { ...tab, hidden: !tab.hidden } : tab));
  };

  const handleMoveUp = (index: number) => {
    if (index <= 1) return; // "Alle" bleibt immer oben
    setEditedTabs(prev => {
      const newTabs = [...prev];
      [newTabs[index - 1], newTabs[index]] = [newTabs[index], newTabs[index - 1]];
      return newTabs;
    });
  };

  const handleMoveDown = (index: number) => {
    if (index === 0 || index === editedTabs.length - 1) return;
    setEditedTabs(prev => {
      const newTabs = [...prev];
      [newTabs[index], newTabs[index + 1]] = [newTabs[index + 1], newTabs[index]];
      return newTabs;
    });
  };

  const handleAdd = () => {
    const name = newName.trim();
    if (!name) return;
    const id = `custom_${Date.now()}`;
    setEditedTabs(prev => [...prev, { id, label: name }]);
    setNewName('');
  };

  const handleSave = () => {
    onUpdateTabs(editedTabs.filter(t => t.label.trim()));
    onClose();
  };

  return (
    <CenteredDialog open={isOpen} onClose={onClose} size="sm" radius="3xl">
      <div className="flex justify-between items-center mb-6">
        <DialogTitle className="text-xl font-bold text-white">{t('tabModal.title')}</DialogTitle>
            <button onClick={onClose} className="min-h-[44px] min-w-[44px] flex items-center justify-center text-gray-400 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" aria-label={t('common.close')}>
              <X size={24} aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-2 max-h-[50vh] overflow-y-auto pe-1">
            {editedTabs.map((tab, index) => (
              <div key={tab.id} className={`flex items-center gap-2 p-3 rounded-xl border transition-colors ${tab.hidden ? 'bg-gray-800/30 border-gray-800 opacity-50' : 'bg-gray-800/50 border-gray-700/50'}`}>
                {/* Pfeile (nicht für "Alle") */}
                {tab.id !== 'all' ? (
                  <div className="flex flex-col gap-0.5">
                    <button
                      onClick={() => handleMoveUp(index)}
                      disabled={index <= 1}
                      className="text-gray-400 hover:text-blue-400 disabled:opacity-20 transition-colors p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      aria-label="Nach oben"
                    >
                      <ArrowUp size={14} aria-hidden="true" />
                    </button>
                    <button
                      onClick={() => handleMoveDown(index)}
                      disabled={index === editedTabs.length - 1}
                      className="text-gray-400 hover:text-blue-400 disabled:opacity-20 transition-colors p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      aria-label="Nach unten"
                    >
                      <ArrowDown size={14} aria-hidden="true" />
                    </button>
                  </div>
                ) : <div className="w-[22px]" />}

                {/* Name */}
                <input
                  type="text"
                  value={tab.label}
                  onChange={(e) => handleLabelChange(tab.id, e.target.value)}
                  className="flex-1 bg-transparent text-white text-sm outline-none placeholder-gray-500 min-w-0"
                  placeholder={t('tabModal.placeholder')}
                  disabled={tab.id === 'all'}
                />

                {/* Sichtbarkeit Toggle (nicht für "Alle") */}
                {tab.id !== 'all' && (
                  <button
                    onClick={() => handleToggleHidden(tab.id)}
                    className={`p-1.5 rounded-lg transition-colors ${tab.hidden ? 'text-gray-500 hover:text-gray-300' : 'text-blue-400 hover:text-blue-300'}`}
                    title={tab.hidden ? t('tabModal.show') : t('tabModal.hide')}
                    aria-label={tab.hidden ? t('tabModal.show') : t('tabModal.hide')}
                  >
                    {tab.hidden ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                )}

                {/* Löschen (nur custom Tabs) */}
                {tab.id !== 'all' && (
                  <Button
                    variant="ghost"
                    onClick={() => handleDelete(tab.id)}
                    className="w-11 h-11 rounded-lg px-0 text-red-400 hover:text-red-300 hover:bg-red-500/10 focus-visible:ring-red-500"
                    aria-label={t('common.delete')}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </Button>
                )}
              </div>
            ))}
          </div>

          {/* Neue Kategorie */}
          <div className="mt-4 flex items-center gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
              placeholder={t('tabModal.newCategory')}
              className="flex-1 bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 outline-none focus:border-blue-500"
            />
            <Button
              variant="secondary"
              onClick={handleAdd}
              disabled={!newName.trim()}
              className="text-gray-300 border border-gray-700 px-3"
              aria-label={t('tabModal.add')}
            >
              <Plus size={18} aria-hidden="true" />
            </Button>
          </div>

          {/* Speichern */}
          <div className="mt-6 flex justify-end">
            <Button onClick={handleSave} className="px-6 active:scale-95">
              <Save size={18} aria-hidden="true" />
              <span>{t('common.save')}</span>
            </Button>
          </div>
    </CenteredDialog>
  );
}
