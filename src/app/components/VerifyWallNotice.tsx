import { ShieldQuestion } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { loadAlId, loadIdentity } from "@/app/auth/identity";
import { isAccountUnverified } from "@/app/lib/child-lock";
import NoticeBox from "./NoticeBox";
import Button from "./Button";

/**
 * 1056n — der Hinweis an der FSK-0-Mauer.
 *
 * Seit 1056m kommt jeder in die App, aber auf FSK 0: Kontakte hinzufügen, suchen
 * und Häusern beitreten bleiben zu (`isAccountUnverified`, P1). Ohne diesen
 * Hinweis wäre das nur die alte Sackgasse an einer späteren Stelle — Aras' Wort
 * zum abgeschafften Warte-Bildschirm war „warten auf NICHTS, weil keiner bekommt
 * Info das da einer online ist".
 *
 * Also drei Dinge, mehr nicht: **ein Satz**, was fehlt und wie es kommt; **die
 * Nummer**, die der Mensch uns dabei nennen muss; **ein Knopf**, der ihn in den
 * Support-Chat bringt. Der ist die Gegenstelle, die vorher fehlte — was dort
 * geschrieben wird, landet als Ticket bei uns.
 *
 * Bewusst KEIN eigener Bildschirm und kein Text-Berg (Aras: „ich hasse so viel
 * Text das ich durchlesen oder durchklicken muss").
 *
 * Rendert nichts, solange das Konto eine Stufe hat — die Box darf nur dort
 * stehen, wo gerade wirklich eine Mauer ist.
 */
export default function VerifyWallNotice({ onOpenHelp }: { onOpenHelp?: () => void }) {
  const { t } = useTranslation();
  if (!isAccountUnverified()) return null;

  // Die AL-ID („AL-10000") ist das, was der Mensch uns nennt. Sie kommt vom
  // Server (`auth_ok` → saveAlId); solange sie fehlt (frisch, noch nie online),
  // tut es die Aregoland-ID — die Hand-Freischaltung nimmt beides (Card 2.4.13b).
  const kennung = loadAlId() ?? loadIdentity()?.deviceId ?? null;

  // Kein Ansage-Bereich nötig (1745): beim Rendern gelesen, kein Abo — der Kasten steht schon da, wenn die Ansicht aufgeht.
  return (
    <NoticeBox tone="info" icon={<ShieldQuestion size={20} aria-hidden="true" />}>
      <p>{t("verifyWall.socialBlocked")}</p>
      {kennung && (
        <p className="mt-1">
          {t("verifyWall.yourId")} <span className="font-mono font-semibold text-fg">{kennung}</span>
        </p>
      )}
      {onOpenHelp && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-2"
          onClick={() => {
            // Gleiche Deep-Link-Mechanik wie „AL-ID melden" im Profil (997b):
            // erst auf die Hilfe wechseln, dann das Ereignis — sonst gibt es die
            // Seite, die zuhört, im Moment des Feuerns noch gar nicht.
            onOpenHelp();
            setTimeout(() => window.dispatchEvent(new CustomEvent("aregoland-open-support")), 100);
          }}
        >
          {t("verifyWall.askUs")}
        </Button>
      )}
    </NoticeBox>
  );
}
