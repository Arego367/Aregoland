/**
 * The shape every native shared-asset generator has (Native-Umbau.md sheet N3,
 * cover 3500). A generator is a build tool: it reads the web app's one source
 * and writes what the four native apps read under `native/shared/generated/`.
 * The runner (`run.ts`) writes the outputs or checks them.
 */

export interface Output {
  /** Path relative to `native/shared/generated/`, always inside the part's `dir`. */
  path: string;
  data: string | Uint8Array;
}

export interface Part {
  /** Name on the command line and in messages. */
  name: string;
  /** Sub-folder of `native/shared/generated/` this part owns alone. */
  dir: string;
  /**
   * Committed outputs are compared byte for byte with the files on disk, and a
   * file in `dir` no output names is stale. Uncommitted outputs (gitignored)
   * are only generated and verified — see strings.ts for why.
   */
  committed: boolean;
  /** Deterministic: the same sources give the same bytes on every machine. */
  generate(root: string): Promise<Output[]>;
  /** Checks beyond „matches the source"; each failure is one sentence. */
  verify(root: string, outputs: Output[]): Promise<string[]>;
}
