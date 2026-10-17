/** Calls from the background to the engine (597av); events go back as `engine-event`. */
import type { DeviceKey } from "./sealed-store";
import type { VaultAnchor } from "@/app/lib/passwords/vault-material";

export type EngineCall =
  | { kind: "listen"; device: DeviceKey }
  | { kind: "take"; code: string }
  | { kind: "feed"; device: DeviceKey; channel: string; peers: string[] }
  | { kind: "stop" };

export type TakeAnswer = { anchor: VaultAnchor | null };
