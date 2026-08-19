/**
 * Test-Helfer zu `support-attach-settings.spec.ts` und `support-attach.spec.ts`
 * (beide rendern denselben Support-Chat, nur mit unterschiedlichem Prüfziel —
 * Beilegen-Schalter dort, Anhang ohne MIME-Typ hier). Liegt bewusst unter tests/
 * (nicht src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so
 * lösen sich die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Nur
 * der Dev-Server lädt das; in den Produktions-Build geht es nicht ein.
 *
 * Vorbild: `app-lock-settings.mount.ts` (derselbe Aufbau).
 *
 * Gerendert wird der echte `SupportChatTab` — der Beilegen-Bereich lässt sich nicht
 * sinnvoll herauslösen: Schalter, Werte-Liste und Vorschau hängen an demselben
 * Zustand, und genau ihr Zusammenspiel ist das Prüfziel.
 */
import React from "react";
import { createRoot } from "react-dom/client";
import SupportChatTab from "@/app/components/SupportChatTab";
import i18n from "@/i18n/i18n";

export const HOST_ID = "support-attach-host";

export interface MountOptions {
  /** Sprache, in der die Seite gerendert wird. */
  language: string;
  /** Vorbelegung des localStorage (Einstellungen, die der Sammler liest). */
  storage?: Record<string, string>;
  /**
   * 1189: Anliegen, das der Chat öffnen soll — wie beim Antippen in „Meine
   * Anliegen" (2.3.1.1). Ohne diese Angabe beginnt der Chat ein NEUES, leeres
   * Anliegen; ein im Speicher liegender Faden wird dann bewusst nicht gezeigt.
   * Wer einen vorbelegten Verlauf prüfen will, muss die Nummer also mitgeben.
   */
  initialIssueNumber?: number;
}

export async function mount(opts: MountOptions): Promise<void> {
  for (const [k, v] of Object.entries(opts.storage ?? {})) localStorage.setItem(k, v);
  await i18n.changeLanguage(opts.language);

  // Die echte App ausblenden — sie rendert bildschirmfuellend und schoebe den
  // Mount-Host sonst aus dem Sichtfeld (dann sind die Bedienelemente nicht
  // anklickbar und die Tap-Ziel-Messung liefe ins Leere). Vorbild:
  // app-lock-settings.mount.ts.
  for (const id of ["root", "boot-splash"]) {
    const el = document.getElementById(id);
    if (el) el.style.display = "none";
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement("div");
  host.id = HOST_ID;
  // Der Chat ist `h-full` mit einem eigenen Scroll-Bereich darin. Ohne feste
  // Hoehe am Host loeste `h-full` auf 0 auf, der Scroll-Bereich bekaeme keine
  // Hoehe — die Bedienelemente lägen ausserhalb des Sichtfelds und waeren nicht
  // anklickbar. Volle Fensterhoehe gibt dem Layout denselben Rahmen wie in der App.
  host.style.height = "100vh";
  document.body.appendChild(host);

  const identity = {
    deviceId: "dev-test-1",
    displayName: "Test",
    publicKey: "",
  } as unknown as Parameters<typeof SupportChatTab>[0]["identity"];

  createRoot(host).render(
    React.createElement(SupportChatTab, {
      onBack: () => {},
      identity,
      ...(opts.initialIssueNumber ? { initialIssueNumber: opts.initialIssueNumber } : {}),
      // Weg in die Anliegen-Übersicht: hier gibt es keine Hilfe-Seite drumherum, also
      // zählt der Helfer die Klicks mit — so kann eine Spec prüfen, dass der Knopf
      // „Meine Anliegen" wirklich dorthin führt und nicht nur dasteht.
      onOpenTickets: () => {
        window.__supportTicketsOpened = (window.__supportTicketsOpened ?? 0) + 1;
      },
      onOpenProfile: () => {},
      onOpenQRCode: () => {},
      onOpenSettings: () => {},
    }),
  );
}

declare global {
  interface Window {
    __mountSupportAttach: typeof mount;
    /** Wie oft der Knopf „Meine Anliegen" den Weg in die Übersicht angestoßen hat. */
    __supportTicketsOpened?: number;
  }
}
window.__mountSupportAttach = mount;
