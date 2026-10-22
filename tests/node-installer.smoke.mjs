// 3510bp — the house node's installer (daemon/install.sh), run for real
// against a throwaway root.
//
// `AREGOLAND_INSTALL_ROOT` puts every file the installer writes under a temp
// folder and drops the root check; every system command (systemctl, sshd, nft,
// apt-get, systemd-creds, useradd, chown, node, npm, curl) is a stub that logs
// its call. The PATH holds the stubs and a hand-picked set of real tools only,
// so nothing of this machine leaks in (its own systemd-creds, docker, …). The
// bundle is the real one, built by scripts/publish-node-installer.sh.
//
// Measured:
//   1. full run, key login present, systemd-creds there: SSH without password,
//      firewall with the SSH port read from sshd, system updates on, daily node
//      update timer, the node paired, its identity sealed and the plain file
//      gone, the service loading the sealed credential, the warning said
//   2. no key login, no systemd-creds: SSH left alone with the reason, the
//      identity stays plain and the installer says so
//   3. Docker on the server: the firewall is left to Docker, said so
//   3b. (3510bt) a key only for ANOTHER user than the installing one: SSH is
//      left as it was; the installing user's own key: locked down
//   4. a bundle that does not match its published checksum: exit 1, nothing
//      unpacked
//   5. a second run on an installed node: no new pairing, the seal unchanged
//   6. the daemon reads the sealed identity systemd hands it
//      ($CREDENTIALS_DIRECTORY) and writes no plain one
//   7. (3510cn) the daily update on a node the house removed (its mark
//      `revoked`): the sealed key is deleted, the service switched off, no new
//      program fetched
//
// Runs as:  node tests/node-installer.smoke.mjs
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync, chmodSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.error(`  ✗ ${n}`); } };

const work = mkdtempSync(path.join(tmpdir(), "node-installer-"));
try {
  // The real bundle, as the build publishes it.
  const pub = path.join(work, "pub");
  mkdirSync(pub);
  const built = spawnSync("bash", [path.join(repo, "scripts/publish-node-installer.sh"), pub], { encoding: "utf8" });
  if (built.status !== 0) throw new Error(`publish failed: ${built.stderr}`);
  const fixture = path.join(pub, "knoten");

  // Real tools the installer may use, nothing else.
  const realbin = path.join(work, "realbin");
  mkdirSync(realbin);
  for (const tool of ["bash", "cat", "rm", "mkdir", "cp", "mv", "chmod", "grep", "awk", "sed", "gzip", "sha256sum", "python3",
    "mktemp", "head", "tr", "stat", "sort", "env", "dirname", "basename", "ls", "cut", "find", "true", "false", "sleep", "tail", "wc"]) {
    const found = spawnSync("bash", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
    if (found) symlinkSync(found, path.join(realbin, tool));
  }

  function run({ name, keyLogin = true, creds = true, docker = false, badSha = false, root = null, keysFor = null, sudoUser = null, args = [], env = {} }) {
    const dir = path.join(work, name);
    mkdirSync(dir, { recursive: true });
    const R = root ?? path.join(dir, "root");
    mkdirSync(R, { recursive: true });
    const log = path.join(dir, "calls.log");
    if (!existsSync(log)) writeFileSync(log, "");
    if (keyLogin) {
      const home = keysFor ? `home/${keysFor}` : "root";
      mkdirSync(path.join(R, home, ".ssh"), { recursive: true });
      writeFileSync(path.join(R, home, ".ssh/authorized_keys"), "ssh-ed25519 AAAAC3Nza test@pc\n");
    }
    const files = path.join(dir, "files");
    mkdirSync(files, { recursive: true });
    for (const f of readdirSync(fixture)) writeFileSync(path.join(files, f), readFileSync(path.join(fixture, f)));
    if (badSha) writeFileSync(path.join(files, "knoten-bundle.tar.gz.sha256"), `${"0".repeat(64)}  knoten-bundle.tar.gz\n`);

    const stubs = path.join(dir, "stubs");
    mkdirSync(stubs, { recursive: true });
    const stub = (cmd, body) => {
      const p = path.join(stubs, cmd);
      writeFileSync(p, `#!${path.join(realbin, "bash")}\necho "${cmd} $*" >> "${log}"\n${body}\n`);
      chmodSync(p, 0o755);
    };
    stub("curl", `out=""; url=""; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift;; http*) url="$1";; esac; shift; done
src="${files}/$(basename "$url")"; [ -f "$src" ] || exit 22
if [ -n "$out" ]; then cat "$src" > "$out"; else cat "$src"; fi`);
    // Unpacking through Python's tarfile: GNU tar opens with openat2, which a
    // sandboxed seat refuses (ENOSYS) — a real server has it. Same archive,
    // same --strip-components; every other tar call is the real one.
    const realTar = spawnSync("bash", ["-c", "command -v tar"], { encoding: "utf8" }).stdout.trim();
    stub("tar", `case " $* " in *" -xzf "*) ;; *) exec ${realTar} "$@";; esac
f=""; d="."; n=0
while [ $# -gt 0 ]; do case "$1" in -xzf) f="$2"; shift;; -C) d="$2"; shift;; --strip-components=*) n="\${1#*=}";; esac; shift; done
python3 -c '
import sys, tarfile
f, d, n = sys.argv[1], sys.argv[2], int(sys.argv[3])
with tarfile.open(f, "r:gz") as t:
    for m in t.getmembers():
        parts = m.name.split("/")[n:]
        if not parts or parts == [""]: continue
        m.name = "/".join(parts)
        t.extract(m, d, filter="data")
' "$f" "$d" "$n"`);
    stub("systemctl", "exit 0");
    stub("useradd", "exit 0");
    stub("id", "exit 1");
    stub("chown", "exit 0");
    stub("hostname", "echo testhost");
    stub("sshd", `case "$1" in -T) echo "port 2222";; esac; exit 0`);
    stub("nft", "exit 0");
    stub("apt-get", "exit 0");
    stub("unattended-upgrade", "exit 0");
    stub("npm", "exit 0");
    stub("node", `if [ "$1" = "-p" ]; then echo 22; exit 0; fi
if [ "\${DAEMON_PAIR_ONLY:-}" = "1" ]; then echo pair >> "${log}"; [ -f "$DAEMON_DATA_DIR/identity.json" ] || echo '{"publicKeyJwk":{},"privateKeyJwk":{"d":"x"}}' > "$DAEMON_DATA_DIR/identity.json"; exit 0; fi
exit 0`);
    if (creds) stub("systemd-creds", `[ "$1" = encrypt ] || exit 1; { echo SEALED; cat "$3"; } > "$4"`);
    if (docker) stub("docker", "exit 0");

    const res = spawnSync(path.join(realbin, "bash"), [path.join(repo, "daemon/install.sh"), ...args], {
      encoding: "utf8",
      env: { PATH: `${stubs}:${realbin}`, AREGOLAND_INSTALL_ROOT: R, AREGOLAND_NODE_BASE_URL: "https://test.invalid/knoten", HOME: dir, ...(sudoUser ? { SUDO_USER: sudoUser } : {}), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { R, res, out: res.stdout + res.stderr, calls: readFileSync(log, "utf8") };
  }
  const read = (p) => (existsSync(p) ? readFileSync(p, "utf8") : "");

  console.log("1. full run");
  const a = run({ name: "full" });
  ok(a.res.status === 0, `exit 0 (${a.res.status}) ${a.res.status ? a.out.slice(-400) : ""}`);
  ok(/PasswordAuthentication no/.test(read(path.join(a.R, "etc/ssh/sshd_config.d/10-aregoland-node.conf"))), "SSH: password login off (a key login exists)");
  const fw = read(path.join(a.R, "etc/aregoland-node/firewall.nft"));
  ok(/policy drop/.test(fw) && /tcp dport 2222 accept/.test(fw) && /443/.test(fw) && /udp dport 7881 accept/.test(fw), "firewall: drop by default, SSH port from sshd, TLS and WebRTC open");
  ok(/Unattended-Upgrade "1"/.test(read(path.join(a.R, "etc/apt/apt.conf.d/20auto-upgrades"))), "system updates by themselves");
  ok(/OnCalendar=daily/.test(read(path.join(a.R, "etc/systemd/system/aregoland-node-update.timer"))) && /--update/.test(read(path.join(a.R, "usr/local/sbin/aregoland-node-update"))), "the node updates itself daily through the checked way");
  ok(/^pair$/m.test(a.calls), "the node was paired");
  ok(/^SEALED/.test(read(path.join(a.R, "etc/aregoland-node/identity.cred"))) && !existsSync(path.join(a.R, "var/lib/aregoland-node/identity.json")), "identity sealed, the plain file gone");
  const unit = read(path.join(a.R, "etc/systemd/system/aregoland-node.service"));
  ok(/LoadCredentialEncrypted=node-identity:\/etc\/aregoland-node\/identity\.cred/.test(unit) && /WorkingDirectory=\/opt\/aregoland-node/.test(unit) && !/__/.test(unit), "the service loads the sealed key, no placeholder left");
  ok(/systemctl enable --now aregoland-node$/m.test(a.calls), "the service is enabled and started");
  ok(a.out.includes("Wer aber den GANZEN Rechner hat (Platte samt System), kann ihn entsiegeln."), "the warning about the seal is said");
  ok(read(path.join(a.R, "etc/aregoland-node.env")).includes("NODE_KIND=main"), "a main node by default");

  ok(!/^S3_/m.test(read(path.join(a.R, "etc/aregoland-node.env"))) && a.out.includes("Ohne Haus-Speicher (S3) hält der Knoten keine Beiträge"),
    "3510df: no bucket given → none in the settings, and the installer says what that means");

  console.log("1b. the house's S3 bucket (3510df)");
  const s3env = { AREGOLAND_S3_ENDPOINT: "https://s3.example.org", AREGOLAND_S3_BUCKET: "haus", AREGOLAND_S3_ACCESS_KEY: "AK", AREGOLAND_S3_SECRET_KEY: "SK" };
  const s3 = run({ name: "s3", env: s3env });
  const s3file = read(path.join(s3.R, "etc/aregoland-node.env"));
  ok(s3.res.status === 0 && /^S3_ENDPOINT=https:\/\/s3\.example\.org$/m.test(s3file) && /^S3_BUCKET=haus$/m.test(s3file)
    && /^S3_SECRET_KEY=SK$/m.test(s3file) && /^S3_REGION=eu-central$/m.test(s3file), "a bucket given → its settings in the node's settings file");
  const s3again = run({ name: "s3", root: s3.R });
  ok(s3again.res.status === 0 && /^S3_BUCKET=haus$/m.test(read(path.join(s3.R, "etc/aregoland-node.env"))), "a second run keeps them");
  const trafficS3 = run({ name: "s3traffic", args: ["--traffic"], env: s3env });
  ok(!/^S3_/m.test(read(path.join(trafficS3.R, "etc/aregoland-node.env"))), "a traffic node gets no house store");

  console.log("2. no key login, no systemd-creds");
  const b = run({ name: "bare", keyLogin: false, creds: false });
  ok(b.res.status === 0, `exit 0 (${b.res.status})`);
  ok(!existsSync(path.join(b.R, "etc/ssh/sshd_config.d/10-aregoland-node.conf")) && b.out.includes("die Passwort-Anmeldung bleibt AN"), "SSH left as it was, and why");
  ok(existsSync(path.join(b.R, "var/lib/aregoland-node/identity.json")) && !/LoadCredentialEncrypted/.test(read(path.join(b.R, "etc/systemd/system/aregoland-node.service"))), "identity stays plain, no credential line");
  ok(b.out.includes("UNVERSIEGELT"), "and the installer says the key is not sealed");

  console.log("3. Docker on the server");
  const c = run({ name: "docker", docker: true });
  ok(c.res.status === 0 && !existsSync(path.join(c.R, "etc/aregoland-node/firewall.nft")) && c.out.includes("Docker verwaltet die Firewall selbst"), "firewall left to Docker, said so");

  console.log("3b. keys only for another user (3510bt)");
  const k1 = run({ name: "otherkey", keysFor: "anna" });
  ok(k1.res.status === 0 && !existsSync(path.join(k1.R, "etc/ssh/sshd_config.d/10-aregoland-node.conf")) && k1.out.includes("Für root ist keine Schlüssel-Anmeldung"),
    "root installs, only anna has a key: password login stays, and why");
  const k2 = run({ name: "sudokey", keysFor: "anna", sudoUser: "anna" });
  ok(k2.res.status === 0 && /PasswordAuthentication no/.test(read(path.join(k2.R, "etc/ssh/sshd_config.d/10-aregoland-node.conf"))),
    "anna installs with sudo and has a key: password login off");

  console.log("4. a bundle that does not match");
  const d = run({ name: "badsha", badSha: true });
  ok(d.res.status === 1 && !existsSync(path.join(d.R, "opt/aregoland-node")) && d.out.includes("passt NICHT"), "exit 1, nothing unpacked");

  console.log("5. second run on the installed node");
  const before = read(path.join(a.R, "etc/aregoland-node/identity.cred"));
  const e = run({ name: "full", root: a.R });
  ok(e.res.status === 0 && (e.calls.match(/^pair$/gm) ?? []).length === 1 && e.out.includes("schon gekoppelt"), "no second pairing");
  ok(read(path.join(a.R, "etc/aregoland-node/identity.cred")) === before, "the seal is unchanged");

  console.log("6. the daemon takes the sealed identity systemd hands it");
  const { loadOrCreateIdentity } = await import("../daemon/identity.js");
  const credDir = path.join(work, "creds");
  const dataDir = path.join(work, "data");
  mkdirSync(credDir);
  writeFileSync(path.join(credDir, "node-identity"), JSON.stringify({ publicKeyJwk: { x: "sealed-x" }, privateKeyJwk: { d: "sealed-d" } }));
  process.env.CREDENTIALS_DIRECTORY = credDir;
  const sealed = await loadOrCreateIdentity(dataDir);
  ok(sealed.sealed === true && sealed.publicKeyJwk.x === "sealed-x", "the sealed identity is used");
  ok(!existsSync(path.join(dataDir, "identity.json")), "and no plain identity is written beside it");
  delete process.env.CREDENTIALS_DIRECTORY;

  console.log("7. the daily update on a removed node");
  writeFileSync(path.join(a.R, "var/lib/aregoland-node/revoked"), JSON.stringify({ node_id: "node-x", revoked_at: "2026-10-22T00:00:00.000Z" }));
  const u = run({ name: "revoked", root: a.R, args: ["--update"] });
  ok(u.res.status === 0 && !existsSync(path.join(a.R, "etc/aregoland-node/identity.cred")), "the sealed key is deleted");
  ok(/systemctl disable --now aregoland-node$/m.test(u.calls) && !/knoten-bundle/.test(u.calls) && u.out.includes("aus seinem Haus entfernt"),
    "the service is switched off, no new program fetched, and it says why");
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`\n${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
