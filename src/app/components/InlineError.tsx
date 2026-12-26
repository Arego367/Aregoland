import { useTranslation } from "@/i18n/react";
import InlineErrorCore, { type InlineErrorProps } from "./InlineErrorCore";
import { ERROR_KIND_KEY } from "./notice-tone";

// The app's shell of the refusal line (0.1.56): the kind word „Fehler:" comes
// translated. Everything else — form, announcement, rules — lives in
// `InlineErrorCore.tsx`; the public Haus page uses `InlineErrorPlain` there.

/**
 * 7092: a bare internal code („space_cloud_folder_key_missing", „load_failed",
 * „unsupported_provider:x"). A screen that knows no sentence for an error hands
 * on the error's own text; a person must never read such a code.
 */
const INTERNAL_CODE = /^[a-z][a-z0-9]*(_[a-z0-9]+)+(:\S*)?$/;

export default function InlineError({ children, ...props }: InlineErrorProps) {
  const { t } = useTranslation();
  const code = typeof children === "string" && INTERNAL_CODE.test(children);
  return <InlineErrorCore {...props} word={t(ERROR_KIND_KEY)}>{code ? t("common.didNotWork") : children}</InlineErrorCore>;
}
