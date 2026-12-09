import { forwardRef, useMemo } from "react";
import { useTranslation } from "@/i18n/react";
import { DatePickerSheet, TimePickerSheet } from "./DateTimePickers";
import {
  TextFieldCore,
  type TextFieldAuswaehler,
  type TextFieldElement,
  type TextFieldProps,
  type TextFieldWorte,
} from "./TextFieldCore";

// Die App-Hülle des kanonischen Eingabefeldes (`0 App Module.md` 0.1.37).
//
// Der Baustein selbst liegt in `TextFieldCore.tsx` und kennt den Wortschatz der
// App nicht — er bekommt seine eigenen Texte und die beiden Auswähler von
// aussen. Diese Datei ist die eine Stelle, die beides aus der App holt; damit
// hängt der Kern nicht mehr am Wortschatz-Apparat und passt auch in den eigenen
// Bau der öffentlichen Haus-Seite (dort über `TextFieldPlain`).
//
// Für die rund 45 Aufrufstellen der App ändert das nichts: Name, Default-Export
// und Props sind dieselben wie vorher.

export type {
  TextFieldButton,
  TextFieldButtons,
  TextFieldElement,
  TextFieldForm,
  TextFieldProps,
  TextFieldSuggestion,
} from "./TextFieldCore";

/**
 * Die Auswähler stehen ausserhalb der Komponente: sie wechseln nie, und als
 * neues Objekt bei jedem Zeichnen wären es für React jedes Mal andere
 * Komponenten — das Blatt würde beim Tippen im Feld ab- und wieder aufgebaut.
 */
const AUSWAEHLER: TextFieldAuswaehler = { DatePickerSheet, TimePickerSheet };

const TextField = forwardRef<TextFieldElement, TextFieldProps>(function TextField(props, ref) {
  const { t, i18n } = useTranslation();

  // An `t` gemerkt, nicht am Sprachkürzel: `t` wechselt seine Kennung genau
  // dann, wenn sich am Bestand etwas ändert — Sprachwechsel wie still
  // nachgezogene Texte (siehe `src/i18n/react.tsx`).
  const worte = useMemo<TextFieldWorte>(
    () => ({
      showPassword: t("common.showPassword"),
      hidePassword: t("common.hidePassword"),
      clearSearch: t("common.clearSearch"),
      pickDate: t("common.pickDate"),
      pickTime: t("common.pickTime"),
      dateMaskDay: t("common.dateMaskDay"),
      dateMaskMonth: t("common.dateMaskMonth"),
      dateMaskYear: t("common.dateMaskYear"),
      timeMask: t("common.timeMask"),
      suggestions: t("common.suggestions"),
      suggestionCount: (count: number) => t("common.suggestionCount", { count }),
      errorKind: t("common.noticeKindError"),
    }),
    [t],
  );

  return (
    <TextFieldCore
      ref={ref}
      // Der Spread steht VOR den drei Hüll-Props: sonst könnte eine
      // Aufrufstelle Worte oder Auswähler übersteuern, und der Baustein
      // spräche je nach Seite anders (0.1.37 — der Aufrufer reicht die
      // baustein-eigenen Texte nicht durch).
      {...props}
      worte={worte}
      sprache={i18n.language}
      auswaehler={AUSWAEHLER}
    />
  );
});

export default TextField;
