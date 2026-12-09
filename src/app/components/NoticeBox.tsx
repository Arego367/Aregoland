import { useTranslation } from "@/i18n/react";
import NoticeBoxCore, { type NoticeBoxProps } from "./NoticeBoxCore";
import { NOTICE_KIND_KEY } from "./notice-tone";

// The app's shell of the notice box (0.1.12): the kind word („Warnung:") comes
// translated. Look, kinds and glyphs live in `NoticeBoxCore.tsx`; the public
// Haus page uses `NoticeBoxPlain` there.

export type { NoticeTone } from "./notice-tone";

export default function NoticeBox(props: NoticeBoxProps) {
  const { t } = useTranslation();
  return <NoticeBoxCore {...props} word={t(NOTICE_KIND_KEY[props.tone ?? "info"])} />;
}
