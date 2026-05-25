/// <reference types="vite/client" />

import type { JSX as ReactJSX } from "react";

declare global {
  // Injected by vite.config.ts via `define`.
  const __APP_VERSION__: string;
  const __GIT_HASH__: string;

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
