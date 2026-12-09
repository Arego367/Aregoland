import { useTranslation } from "@/i18n/react";
import InlineErrorCore, { type InlineErrorProps } from "./InlineErrorCore";
import { ERROR_KIND_KEY } from "./notice-tone";

// The app's shell of the refusal line (0.1.56): the kind word „Fehler:" comes
// translated. Everything else — form, announcement, rules — lives in
// `InlineErrorCore.tsx`; the public Haus page uses `InlineErrorPlain` there.

export default function InlineError(props: InlineErrorProps) {
  const { t } = useTranslation();
  return <InlineErrorCore {...props} word={t(ERROR_KIND_KEY)} />;
}
