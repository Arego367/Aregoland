import { useEffect, useRef, useState } from "react";
import { Camera, Check, Pencil, Users as UsersIcon, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "@/app/components/Button";
import InlineError from "./InlineError";
import TextField from "@/app/components/TextField";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import { MEDIA_SURFACE } from "./MediaOverlay";
import {
  loadGroupMeta, saveGroupMeta, subscribeGroupMembersChanged, type GroupMeta,
} from "@/app/lib/menschen-group-members";
import { GROUP_NAME_MAX, makeGroupAvatar } from "@/app/lib/group-avatar";
import { localImageSrc } from "@/app/lib/safe-image-src";

function groupInitials(name: unknown): string {
  // 2950x: a name stored before the wire check may be anything.
  const parts = (typeof name === "string" ? name : "").trim().split(/\s+/);
  const first = (parts[0]?.[0] ?? "").toUpperCase();
  const second = (parts[1]?.[0] ?? parts[0]?.[1] ?? "").toUpperCase();
  return first + second;
}

/**
 * The group's picture and name (2950s) — the ONE place both are shown and,
 * for the owner, changed. It stands at the top of „Gruppe verwalten" and of
 * the group profile, so the two never drift apart.
 *
 * Saving writes the meta here; `onMetaUpdated` is the caller's way to the
 * members (App.tsx: chat list row + `meta_updated` fanout). A member who is
 * not the owner sees the same block without the controls.
 */
export default function GroupIdentityEditor({ groupId, canEdit, size = "lg", onMetaUpdated }: {
  groupId: string;
  /** Owner (or her signed successor, 11.41) — the same gate as before for rename. */
  canEdit: boolean;
  /** `lg` in the profile, `md` in the manage sheet. */
  size?: "lg" | "md";
  onMetaUpdated?: (meta: GroupMeta) => void;
}) {
  const { t } = useTranslation();
  const [meta, setMeta] = useState<GroupMeta | null>(() => loadGroupMeta(groupId));
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(meta?.name ?? "");
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => subscribeGroupMembersChanged((id) => {
    if (id === groupId || id === null) setMeta(loadGroupMeta(groupId));
  }), [groupId]);

  if (!meta) return null;

  const publish = (next: GroupMeta) => {
    saveGroupMeta(next);
    setMeta(next);
    onMetaUpdated?.(next);
  };

  const saveName = () => {
    const trimmed = draftName.trim().slice(0, GROUP_NAME_MAX);
    setEditingName(false);
    if (!trimmed || trimmed === meta.name) return;
    publish({ ...meta, name: trimmed });
  };

  const pickAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    const dataUrl = await makeGroupAvatar(file);
    setBusy(false);
    if (!dataUrl) {
      setAvatarError(t("groupProfile.avatarUnreadable"));
      return;
    }
    setAvatarError(null);
    publish({ ...meta, avatar: dataUrl });
  };

  const src = localImageSrc(meta.avatar);
  const circle = size === "lg" ? "w-28 h-28 border-4 text-3xl" : "w-20 h-20 border-2 text-2xl";
  const picture = (
    <div className={`${circle} rounded-full overflow-hidden bg-icon-violet-solid text-white flex items-center justify-center border-line shadow-xl`}>
      {src ? (
        <ImageWithFallback src={src} alt={meta.name} className="w-full h-full object-cover" />
      ) : (
        <span className="font-bold select-none">{groupInitials(meta.name)}</span>
      )}
    </div>
  );

  return (
    <div className="flex flex-col items-center text-center">
      {canEdit ? (
        <div className="relative">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
            aria-label={t("groupProfile.avatarChange")}
            aria-describedby="gruppenbild-absage"
            className="relative group rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {picture}
            {/* Lies ON the picture → label on media (0.1.27), as in the own profile. */}
            <span className={`absolute inset-0 ${MEDIA_SURFACE} rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity`}>
              <Camera size={size === "lg" ? 28 : 22} aria-hidden="true" />
            </span>
            <span className="absolute -bottom-1 -end-1 w-8 h-8 rounded-full bg-accent text-accent-fg border-2 border-line flex items-center justify-center">
              <Camera size={16} aria-hidden="true" />
            </span>
          </button>
          {src && (
            // Same 44 px target with a 28 px badge as the own profile picture.
            <Button
              variant="ghost"
              size="icon"
              onClick={() => { setAvatarError(null); publish({ ...meta, avatar: "" }); }}
              className="absolute -top-2 -end-2"
              aria-label={t("groupProfile.avatarRemove")}
            >
              <span className="w-7 h-7 rounded-full border-2 border-line bg-danger text-danger-fg flex items-center justify-center" aria-hidden="true">
                <X size={12} />
              </span>
            </Button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => { void pickAvatar(e); }}
          />
        </div>
      ) : (
        <div className="relative">
          {picture}
          <span className="absolute -bottom-1 -end-1 w-8 h-8 rounded-full bg-icon-violet-solid text-white border-2 border-line flex items-center justify-center">
            <UsersIcon size={16} aria-hidden="true" />
          </span>
        </div>
      )}
      {/* The refusal area always stands (1745) — mounted only on error it stays mute. */}
      <InlineError id="gruppenbild-absage" className="justify-center">{avatarError}</InlineError>

      {editingName ? (
        <div className="mt-3 flex items-center gap-2 w-full max-w-xs">
          <TextField
            autoFocus
            value={draftName}
            onChange={setDraftName}
            ariaLabel={t("groupProfile.editNameAria")}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveName();
              if (e.key === "Escape") { setEditingName(false); setDraftName(meta.name); }
            }}
            maxLength={GROUP_NAME_MAX}
            className="flex-1"
          />
          <Button size="icon" onClick={saveName} aria-label={t("common.save")}>
            <Check size={18} aria-hidden="true" />
          </Button>
          <Button variant="secondary" size="icon" onClick={() => { setEditingName(false); setDraftName(meta.name); }} aria-label={t("common.cancel")}>
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
      ) : canEdit ? (
        <button
          type="button"
          onClick={() => { setDraftName(meta.name); setEditingName(true); }}
          aria-label={t("groupProfile.renameAria", { name: meta.name })}
          className="mt-3 flex items-center gap-2 hover:bg-fg/5 px-3 py-2 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <h2 className={`${size === "lg" ? "text-2xl" : "text-xl"} font-bold`}>{meta.name}</h2>
          <Pencil size={16} className="text-fg-muted" aria-hidden="true" />
        </button>
      ) : (
        <h2 className={`mt-3 px-3 py-2 ${size === "lg" ? "text-2xl" : "text-xl"} font-bold`}>{meta.name}</h2>
      )}
    </div>
  );
}
