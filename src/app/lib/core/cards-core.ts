/**
 * The core's cards module (card 0.134.5, 3642by): the module cards the first
 * screen does not need, built from the same crate with the cargo feature
 * `cards-module`. Its own chunk (`aregoland-cards`, vite.config.ts) and its
 * own .wasm, loaded right after the first paint — never part of the start
 * load. Only `app-core.ts` imports this file, and only dynamically.
 */
import init from './wasm/aregoland_cards.js';
import * as wasm from './wasm/aregoland_cards.js';
import { fetchCoreWasm } from './wasm-fetch';

export type CardsModule = typeof wasm;

let loading: Promise<CardsModule> | null = null;

/** Instantiates the cards module once per page; a failed fetch does not stick. */
export function loadCardsModule(): Promise<CardsModule> {
  loading ??= (async () => {
    await init({ module_or_path: fetchCoreWasm(new URL('./wasm/aregoland_cards_bg.wasm', import.meta.url)) });
    return wasm;
  })().catch((e: unknown) => {
    loading = null;
    throw e;
  });
  return loading;
}
