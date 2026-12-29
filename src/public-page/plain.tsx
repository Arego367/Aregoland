/**
 * 6785 — the app's building blocks on the public pages: the same cores as in
 * the app, their own words from the pages' table (words.ts) instead of the
 * app's vocabulary, which stays out of this bundle (vite.public.config.ts).
 * And `HouseText`: what the house wrote itself.
 */
import { createContext, forwardRef, useContext, type HTMLAttributes } from "react";
import InlineErrorCore, { type InlineErrorProps } from "@/app/components/InlineErrorCore";
import NoticeBoxCore, { type NoticeBoxProps } from "@/app/components/NoticeBoxCore";
import { TextFieldCore, type TextFieldElement, type TextFieldPlainProps, type TextFieldWorte } from "@/app/components/TextFieldCore";
import type { NoticeTone } from "@/app/components/notice-tone";
import { pageLanguage, pageWord, type PageWord } from "./words";

const KIND: Record<NoticeTone, PageWord> = {
  info: "kindInfo", accent: "kindHint", warning: "kindWarning", danger: "kindDanger", safe: "kindConfirmed",
};

export function NoticeBox(props: NoticeBoxProps) {
  return <NoticeBoxCore {...props} word={pageWord(KIND[props.tone ?? "info"])} />;
}

export function InlineError(props: InlineErrorProps) {
  return <InlineErrorCore {...props} word={pageWord("kindError")} />;
}

/** The words of field forms these pages do not have (password, date, suggestions). */
const UNUSED: Omit<TextFieldWorte, "errorKind"> = {
  showPassword: "", hidePassword: "", clearSearch: "", pickDate: "", pickTime: "",
  dateMaskDay: "", dateMaskMonth: "", dateMaskYear: "", timeMask: "", suggestions: "", suggestionCount: () => "",
};

/** A line or a text area, without suggestions — the forms that say nothing of their own but the error word. */
type PlainFieldProps = Extract<TextFieldPlainProps, { form?: "text" | "multiline" }> & { suggestions?: never };

export const TextField = forwardRef<TextFieldElement, PlainFieldProps>(function TextField(props, ref) {
  return <TextFieldCore ref={ref} {...props} worte={{ ...UNUSED, errorKind: pageWord("kindError") }} sprache={pageLanguage()} />;
});

/** A search line (7240, aregoland.de/wishes). */
export function SearchField({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return (
    <TextFieldCore form="search" value={value} onChange={onChange} ariaLabel={label} placeholder={label}
      worte={{ ...UNUSED, errorKind: pageWord("kindError"), clearSearch: pageWord("wishClearSearch") }} sprache={pageLanguage()} />
  );
}

/** The language the house writes in (`space.language`). */
export const HouseLanguage = createContext<string | undefined>(undefined);

/**
 * Words of the house: never translated, spoken in ITS language, and laid out
 * in their own direction (a German line on an Arabic page).
 */
export function HouseText({ as: Tag = "span", ...rest }: HTMLAttributes<HTMLElement> & { as?: "span" | "div" | "p" | "h1" | "h2" | "h3" }) {
  const lang = useContext(HouseLanguage);
  return <Tag lang={lang} dir="auto" {...rest} />;
}
