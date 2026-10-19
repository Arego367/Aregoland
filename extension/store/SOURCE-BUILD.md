# Building the Aregoland Tresor extension from this source

For Mozilla's review (the uploaded add-on is bundled by Vite; this archive is
the exact source of that build).

Requirements: Node.js 22, pnpm 10 (`corepack enable`), Linux or macOS.

    pnpm install --frozen-lockfile
    pnpm build:extension

The Firefox package is then `dist-extension/aregoland-tresor-firefox-<version>.zip`,
its unpacked content `dist-extension/firefox/`. The build script is
`scripts/build-extension.ts`: it runs Vite three times (the extension pages,
then the two content scripts as single classic scripts) and writes the manifest
from `extension/manifest.ts`. Nothing is downloaded at build time besides the
npm packages pinned in `pnpm-lock.yaml`; no code is loaded at runtime from
elsewhere.

The extension's own code is under `extension/src/`; it imports the app's
libraries from `src/app/lib/` (the same code the Aregoland web app runs).
