/// <reference types="vite/client" />

import type { JSX as ReactJSX } from "react";

interface ImportMetaEnv {
  // 449c: VITE_TURN_SECRET/VITE_TURN_HOST entfernt — TURN-Zugangsdaten kommen
  // jetzt server-seitig vom /turn-credentials-Endpoint (Geheimnis nie im Bundle).
  readonly VITE_SIGNALING_URL?: string;
  readonly VITE_SIGNALING_HTTP_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare global {
  // Injected by vite.config.ts via `define`.
  const __APP_VERSION__: string;
  const __GIT_HASH__: string;

  interface Window {
    __AREGO_FORGEJO_TOKEN?: string;
    __APP_VERSION?: string;
  }

  // React 19 removed the global JSX namespace; restore it here so legacy
  // `JSX.Element` return-type annotations keep working.
  namespace JSX {
    type Element = ReactJSX.Element;
    type ElementType = ReactJSX.ElementType;
    type ElementClass = ReactJSX.ElementClass;
    type IntrinsicElements = ReactJSX.IntrinsicElements;
    type IntrinsicAttributes = ReactJSX.IntrinsicAttributes;
  }
}

export {};
