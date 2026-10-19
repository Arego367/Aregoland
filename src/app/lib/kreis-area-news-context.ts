import { createContext } from "react";

/**
 * 3454: whether the area card this sits in has news since the person last
 * looked — set per card by the Kreis group window, read by `AreaNewsMark`.
 */
export const KreisAreaNewsContext = createContext(false);
