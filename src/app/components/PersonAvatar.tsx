import { localImageSrc } from "@/app/lib/safe-image-src";

const AVATAR_TONES = [
  "bg-icon-amber-soft text-icon-amber",
  "bg-icon-green-soft text-icon-green",
  "bg-icon-teal-soft text-icon-teal",
  "bg-icon-cyan-soft text-icon-cyan",
  "bg-icon-blue-soft text-icon-blue",
  "bg-icon-indigo-soft text-icon-indigo",
  "bg-icon-violet-soft text-icon-violet",
  "bg-icon-pink-soft text-icon-pink",
] as const;

/** The fixed palette tone of somebody without a picture. */
export function toneForId(id: string): string {
  let sum = 0;
  for (let i = 0; i < id.length; i++) sum = (sum + id.charCodeAt(i)) % 997;
  return AVATAR_TONES[sum % AVATAR_TONES.length];
}

export interface AvatarPerson { id: string; name: string; avatar?: string }

/** The picture of a person, else the initial on their tone. */
export function PersonAvatar({ entry, size = "md", ring = false }: { entry: AvatarPerson; size?: "sm" | "md"; ring?: boolean }) {
  const cls = size === "sm" ? "w-6 h-6 text-[10px]" : "w-9 h-9 text-sm";
  const ringCls = ring ? " ring-2 ring-surface" : "";
  // 2950f: only a picture the device holds (data:image/, blob:) — never a host a stranger chose.
  const src = localImageSrc(entry.avatar);
  if (src) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        className={`${cls}${ringCls} rounded-full object-cover shrink-0`}
      />
    );
  }
  return (
    <span aria-hidden="true" className={`${cls}${ringCls} rounded-full flex items-center justify-center font-bold shrink-0 ${toneForId(entry.id)}`}>
      {entry.name.charAt(0).toUpperCase()}
    </span>
  );
}
