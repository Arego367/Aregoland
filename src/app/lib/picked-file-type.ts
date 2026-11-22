// The MIME type of a file the user picked, with a fallback to its extension.
//
// The Android system picker hands over content:// URIs whose MIME the WebView
// sometimes does not resolve (`File.type === ""`). A check like
// `startsWith('video/')` then takes the medium for something else — measured at
// Support #101 (support attach) and at 2067 (group chat, Momente).

const VIDEO_EXT: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  mkv: "video/x-matroska", avi: "video/x-msvideo", "3gp": "video/3gpp", "3gpp": "video/3gpp",
  ogv: "video/ogg", mpg: "video/mpeg", mpeg: "video/mpeg",
};

const IMAGE_EXT: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif",
  webp: "image/webp", heic: "image/heic", heif: "image/heif", bmp: "image/bmp",
  avif: "image/avif",
};

/** MIME of a picked file: `file.type` if set, otherwise derived from the extension; "" if neither says. */
export function pickedFileMime(file: Pick<File, "type" | "name">): string {
  if (file.type) return file.type;
  const ext = /\.([a-z0-9]+)$/i.exec(file.name || "")?.[1]?.toLowerCase() ?? "";
  return VIDEO_EXT[ext] ?? IMAGE_EXT[ext] ?? "";
}

/** The same file, carrying the resolved MIME — so `readAsDataURL` yields `data:video/…` instead of octet-stream. */
export function withPickedFileMime(file: File): File {
  const mime = pickedFileMime(file);
  if (!mime || mime === file.type) return file;
  return new File([file], file.name, { type: mime, lastModified: file.lastModified });
}
