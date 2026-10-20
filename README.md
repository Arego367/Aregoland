# Aregoland

Aregoland is a peer-to-peer, end-to-end encrypted app for chat, calls, spaces
(group rooms), calendar and family/child profiles. Content travels between the
users' devices; the server only helps devices find each other (signaling) and
never holds readable user data. The web app is live at `app.aregoland.eu`; the
same bundle runs inside the Windows, Linux and Android shells.

## Repository layout

| Path | What it is |
| --- | --- |
| `src/` | The web app (React + Vite) — the bundle every platform ships |
| `signaling-server/` | The signaling server (Node, runs in a container) |
| `desktop/` | Tauri shell for Windows, Linux and Android, plus the release scripts (`desktop/README.md`) |
| `native/` | Native shells in progress (Kotlin for Android, Swift for iOS) that load the same web bundle |
| `daemon/` | Self-hosted house node and the personal Nest storage device (`daemon/nest/README.md`) |
| `deploy/`, `restart-frontend.sh`, `restart-signaling.sh` | Server-side deploy (driven by `.forgejo/workflows/deploy.yml`) |
| `tests/` | Smoke tests, Playwright specs and the gate |
| `versions.json` | The one version source per shell (`android`, `windows`, `linux`) |

## Reproducible builds

What we ship can be rebuilt from this repository byte for byte, and checked
against the signed `SHA256SUMS` of every delivery. How to do that is in
[REPRODUCE.md](REPRODUCE.md). The toolchain is pinned (`.nvmrc`, `toolchain.lock`,
`rust-toolchain.toml`).

## License

Aregoland is licensed under the [Apache License 2.0](LICENSE). Third-party
components keep their own licences and notices.
