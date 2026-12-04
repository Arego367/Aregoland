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
//   8. (3510fx) video: a name given that points here → the certificate asked
//      of Actalis (5760) without an e-mail address, the pinned video server
//      checked and set up (its output nowhere), its API on this machine only,
//      the name's address announced, the TLS front on 443, the capacity from
//      the cores, the forwarder of this machine's kind next to index.js, the
//      secret on no command line, both services on, the libraries named; a
//      second run keeps it all and asks nothing anew; the daily update keeps
//      the forwarder and restarts the video server
//   8b. a name that points elsewhere → no video, the address to set said,
//      no certificate asked; a video server not matching its pinned checksum
//      → no video; no name → said that video is off
//   8c. a bundle built without Go carries no forwarder, and the installer
//      says so
//   9. (3741) a test rig: AREGOLAND_NODE_SERVER points the node at the test
//      world (kept on a second run, live by default, a non-https value
//      refused); a certificate brought along is set in without the CA,
//      no renewal hook, and the installer says it does not renew itself; only
//      half of it given → no video
//  10. (5566) the house line: no name → off and said so, no port opened;
//      with video and no own name → the video name, its certificate, its
//      renewal hook also telling the node (main process only), port 8443 in
//      the firewall and the four HOUSE_LINE_ settings the node accepts
//      (houseLineConfig), the door asked under its name; an own name → checked,
//      its own Actalis certificate and hook, kept on a second run; a
//      name pointing elsewhere, a traffic node, half a brought-along
//      certificate → no house line; a brought-along one → set in, no
//      renewal, said so; a port on another door → 8443, said so; a door
//      not answering → said so
//  11. (5660) the house's own call relay: beside a house line with coturn
//      there → the HOUSE_RELAY_ settings the node accepts (houseRelayConfig,
//      the line's name), coturn's config (secret, realm, no log, no TCP relay,
//      the denied ranges, the name's address announced), its own unit
//      reading config and the line's certificate as credentials, the
//      renewal hook restarting it, the distro's coturn off, its ports in the
//      firewall, said so; a second run keeps the secret; coturn not
//      installable → no relay settings, said so; no house line → no relay;
//      the house line never on a relay port
//  12. (5760) the EU CA: a CA wanting an account (EAB) and none given → no
//      certificate, said where the pair stands; the pair given → handed to
//      certbot in a file, never on a command line; a certificate the
//      installer got from Let's Encrypt before moves to Actalis on the daily
//      update (forced, through its own hook), one not ours stays; a failed
//      move keeps the old one and says so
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
  // 3510fx: a stand-in Go (the build server may have none): `go build -o X`
  // writes a small program X; the bundle then carries lk-forward-amd64/-arm64.
  const gostub = path.join(work, "gostub");
  mkdirSync(gostub);
  writeFileSync(path.join(gostub, "go"), `#!/usr/bin/env bash\nwhile [ $# -gt 0 ]; do [ "$1" = -o ] && { printf '#!/bin/sh\\necho forwarder-%s\\n' "$GOARCH" > "$2"; chmod 755 "$2"; }; shift; done\n`);
  chmodSync(path.join(gostub, "go"), 0o755);
  const built = spawnSync("bash", [path.join(repo, "scripts/publish-node-installer.sh"), pub], { encoding: "utf8", env: { ...process.env, PATH: `${gostub}:${process.env.PATH}` } });
  if (built.status !== 0) throw new Error(`publish failed: ${built.stderr}`);
  const fixture = path.join(pub, "knoten");
  // … and one built where there is no Go at all.
  const pubNoGo = path.join(work, "pubnogo");
  mkdirSync(pubNoGo);
  const pathNoGo = (process.env.PATH ?? "").split(":").filter((d) => !existsSync(path.join(d, "go"))).join(":");
  const builtNoGo = spawnSync("bash", [path.join(repo, "scripts/publish-node-installer.sh"), pubNoGo], { encoding: "utf8", env: { ...process.env, PATH: pathNoGo } });
  if (builtNoGo.status !== 0) throw new Error(`publish without Go failed: ${builtNoGo.stderr}`);

  // 3510fx: a stand-in release of the video server, and its checksum.
  const lkStage = path.join(work, "lkstage");
  mkdirSync(lkStage);
  const lkTar = path.join(work, "livekit_1.13.10_linux_amd64.tar.gz");
  writeFileSync(path.join(lkStage, "livekit-server"), "#!/bin/sh\nexit 0\n");
  writeFileSync(path.join(lkStage, "LICENSE"), "Apache-2.0\n");
  spawnSync("python3", ["-c", "import sys,tarfile\nwith tarfile.open(sys.argv[1],'w:gz') as t:\n  t.add(sys.argv[2]+'/livekit-server','livekit-server'); t.add(sys.argv[2]+'/LICENSE','LICENSE')", lkTar, lkStage]);
  const lkSha = spawnSync("sha256sum", [lkTar], { encoding: "utf8" }).stdout.split(" ")[0];

  // Real tools the installer may use, nothing else.
  const realbin = path.join(work, "realbin");
  mkdirSync(realbin);
  for (const tool of ["bash", "cat", "rm", "mkdir", "cp", "mv", "chmod", "grep", "awk", "sed", "gzip", "sha256sum", "python3",
    "mktemp", "head", "tr", "stat", "sort", "env", "dirname", "basename", "ls", "cut", "find", "true", "false", "sleep", "tail", "wc", "ln"]) {
    const found = spawnSync("bash", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
    if (found) symlinkSync(found, path.join(realbin, tool));
  }

  function run({ turn = false, lineAnswers = true, name, keyLogin = true, creds = true, docker = false, badSha = false, root = null, keysFor = null, sudoUser = null, args = [], env = {}, from = fixture, nameCheck = "OK 198.51.100.7" }) {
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
    for (const f of readdirSync(from)) writeFileSync(path.join(files, f), readFileSync(path.join(from, f)));
    writeFileSync(path.join(files, path.basename(lkTar)), readFileSync(lkTar));
    // 5566: the house line's answer to the installer's question (GET /house-line).
    if (lineAnswers) writeFileSync(path.join(files, "house-line"), '{"service":"aregoland-house-line","v":1}');
    else rmSync(path.join(files, "house-line"), { force: true });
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
    stub("uname", "echo x86_64");
    stub("nproc", "echo 2");
    stub("sleep", "exit 0");
    // certbot: the certificate as the CA leaves it, for the -d name, and the
    // renewal file certbot writes (server, hook). 5760: STUB_CERTBOT_EAB=1 —
    // a CA that wants an account (EAB): without --config it refuses as
    // certbot words it; the --config file it got is copied next to the log.
    stub("certbot", `d=""; srv=""; hook=""; ini=""; while [ $# -gt 0 ]; do case "$1" in -d) d="$2";; --server) srv="$2";; --deploy-hook) hook="$2";; --config) ini="$2";; esac; shift; done
if [ "\${STUB_CERTBOT_EAB:-}" = 1 ]; then
  if [ -z "$ini" ]; then echo "An unexpected error occurred: urn:ietf:params:acme:error:externalAccountRequired" >&2; exit 1; fi
  cat "$ini" > "${dir}/eab.seen"
fi
mkdir -p "$AREGOLAND_INSTALL_ROOT/etc/letsencrypt/live/$d" "$AREGOLAND_INSTALL_ROOT/etc/letsencrypt/renewal"; echo CERT > "$AREGOLAND_INSTALL_ROOT/etc/letsencrypt/live/$d/fullchain.pem"; echo KEY > "$AREGOLAND_INSTALL_ROOT/etc/letsencrypt/live/$d/privkey.pem"
printf '[renewalparams]\nserver = %s\nrenew_hook = %s\n' "$srv" "$hook" > "$AREGOLAND_INSTALL_ROOT/etc/letsencrypt/renewal/$d.conf"`);
    stub("node", `if [ "$1" = "-p" ]; then echo 22; exit 0; fi
if [ "$1" = "name-check.js" ]; then echo "${nameCheck}"; exit 0; fi
if [ "\${DAEMON_PAIR_ONLY:-}" = "1" ]; then echo pair >> "${log}"; [ -f "$DAEMON_DATA_DIR/identity.json" ] || echo '{"publicKeyJwk":{},"privateKeyJwk":{"d":"x"}}' > "$DAEMON_DATA_DIR/identity.json"; exit 0; fi
exit 0`);
    if (creds) stub("systemd-creds", `[ "$1" = encrypt ] || exit 1; { echo SEALED; cat "$3"; } > "$4"`);
    if (docker) stub("docker", "exit 0");
    // 5660: coturn as the package manager leaves it (`turnserver` on the PATH).
    if (turn) stub("turnserver", "exit 0");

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

  console.log("8. video (3510fx)");
  const venv = { AREGOLAND_VIDEO_DOMAIN: "Video.Example.org", AREGOLAND_TEST_LIVEKIT_SHA256: lkSha };
  const v = run({ name: "video", env: venv });
  const venvFile = read(path.join(v.R, "etc/aregoland-node.env"));
  const secret = (venvFile.match(/^LIVEKIT_API_SECRET=([0-9a-f]{64})$/m) ?? [])[1];
  ok(v.res.status === 0 && /^LIVEKIT_URL=wss:\/\/video\.example\.org$/m.test(venvFile) && /^LIVEKIT_API_URL=http:\/\/127\.0\.0\.1:7880$/m.test(venvFile)
    && /^LIVEKIT_API_KEY=aregoland$/m.test(venvFile) && !!secret && /^LIVEKIT_CAPACITY=24$/m.test(venvFile), `the node's settings: wss address, local API, a fresh secret, capacity 2 cores × 12 ${v.res.status ? v.out.slice(-600) : ""}`);
  ok(/^certbot certonly --standalone --non-interactive --agree-tos --register-unsafely-without-email --server https:\/\/acme-api\.actalis\.com\/acme\/directory --preferred-challenges http --cert-name video\.example\.org -d video\.example\.org --deploy-hook \/usr\/local\/sbin\/aregoland-node-cert$/m.test(v.calls),
    "the certificate asked of Actalis (EU CA, 5760) for the name, without an e-mail address, renewed through the hook");
  ok(v.out.includes("hole das Zertifikat bei Actalis (EU), ohne E-Mail-Adresse") && v.out.includes("Zertifikat: Anbieter ist Actalis.")
    && read(path.join(v.R, "etc/aregoland-node/acme-server")) === "https://acme-api.actalis.com/acme/directory\n", "said: Actalis, the default kept for later runs");
  const listAt = v.out.indexOf("Bekannte Anbieter:"), outside = v.out.indexOf("Außerhalb der EU");
  ok(listAt > 0 && v.out.indexOf("Actalis (Italien)", listAt) < outside && v.out.indexOf("Let's Encrypt (USA)", listAt) > outside
    && v.out.includes("gehen dann aus der EU") && v.out.includes("für ihn") && (v.out.match(/Bekannte Anbieter:/g) ?? []).length === 1,
    "the provider list shown once before the first certificate: EU ones first, outside the EU said plainly, the owner's responsibility");
  ok(read(path.join(v.R, "etc/aregoland-node/tls/cert.pem")) === "CERT\n" && read(path.join(v.R, "etc/aregoland-node/tls/key.pem")) === "KEY\n", "the hook put the certificate where the TLS front reads it");
  const lkconf = read(path.join(v.R, "etc/aregoland-node/livekit.yaml"));
  ok(/bind_addresses:\n  - 127\.0\.0\.1/.test(lkconf) && /node_ip: 198\.51\.100\.7/.test(lkconf) && lkconf.includes(`aregoland: ${secret}`) && /port_range_start: 7881/.test(lkconf),
    "the video server: its API on this machine only, the name's address announced, the same secret, WebRTC on 7881");
  ok(existsSync(path.join(v.R, "opt/aregoland-livekit/1.13.10/livekit-server")) && existsSync(path.join(v.R, "opt/aregoland-livekit/current")), "the pinned release unpacked after its check");
  const lkunit = read(path.join(v.R, "etc/systemd/system/aregoland-livekit.service"));
  const tlsunit = read(path.join(v.R, "etc/systemd/system/aregoland-node-tls.service"));
  ok(/StandardOutput=null/.test(lkunit) && /StandardError=null/.test(lkunit) && /User=aregoland-node/.test(lkunit), "the video server runs as the node's user, its output nowhere");
  ok(/tls-proxy\.js/.test(tlsunit) && /TLS_PORT=443/.test(tlsunit) && /AmbientCapabilities=CAP_NET_BIND_SERVICE/.test(tlsunit), "the TLS front on 443, with only the right to bind it");
  ok(/systemctl enable --now aregoland-livekit\.service$/m.test(v.calls) && /systemctl enable --now aregoland-node-tls\.service$/m.test(v.calls), "both services on");
  ok(read(path.join(v.R, "opt/aregoland-node/lk-forward")).includes("forwarder-amd64") && !readdirSync(path.join(v.R, "opt/aregoland-node")).some((f) => f.startsWith("lk-forward-")),
    "the forwarder of this machine's kind next to index.js, the other gone");
  ok(!v.calls.includes(secret), "the secret on no command line");
  ok(v.out.includes("Video: läuft unter wss://video.example.org") && v.out.includes("Apache 2.0, und Pion, MIT"), "said: video on, its address, the two libraries");
  const v2 = run({ name: "video", root: v.R, env: { AREGOLAND_TEST_LIVEKIT_SHA256: lkSha } });
  ok(v2.res.status === 0 && read(path.join(v.R, "etc/aregoland-node.env")).includes(`LIVEKIT_API_SECRET=${secret}`) && (v2.calls.match(/^certbot /gm) ?? []).length === 1,
    "a second run keeps it all, asks for no new certificate");
  const vu = run({ name: "video", root: v.R, args: ["--update"], env: { AREGOLAND_TEST_LIVEKIT_SHA256: lkSha } });
  ok(vu.res.status === 0 && read(path.join(v.R, "opt/aregoland-node/lk-forward")).includes("forwarder-amd64") && /systemctl restart aregoland-livekit$/m.test(vu.calls),
    "the daily update keeps the forwarder and restarts the video server");

  console.log("8b. no video");
  const ve = run({ name: "videoelse", env: venv, nameCheck: "NO elsewhere 203.0.113.9" });
  ok(ve.res.status === 0 && !/^LIVEKIT_/m.test(read(path.join(ve.R, "etc/aregoland-node.env"))) && !/^certbot /m.test(ve.calls)
    && ve.out.includes("zeigt nicht auf diesen Server") && ve.out.includes("A-Eintrag für video.example.org auf: 203.0.113.9"), "a name pointing elsewhere: no video, the address to set said, no certificate asked");
  const vb = run({ name: "videobadsha", env: { ...venv, AREGOLAND_TEST_LIVEKIT_SHA256: "0".repeat(64) } });
  ok(vb.res.status === 0 && !/^LIVEKIT_/m.test(read(path.join(vb.R, "etc/aregoland-node.env"))) && !existsSync(path.join(vb.R, "opt/aregoland-livekit/1.13.10/livekit-server"))
    && vb.out.includes("passt NICHT zur festgehaltenen Prüfsumme"), "a video server not matching its checksum: not unpacked, no video");
  ok(a.out.includes("Video: aus") && !existsSync(path.join(a.R, "etc/systemd/system/aregoland-livekit.service")), "no name: said that video is off, no video service");

  console.log("8c. a bundle without Go");
  const vn = run({ name: "videonogo", env: venv, from: path.join(pubNoGo, "knoten") });
  ok(builtNoGo.stderr.includes("ohne Weiterleiter") && vn.res.status === 0 && !existsSync(path.join(vn.R, "opt/aregoland-node/lk-forward"))
    && vn.out.includes("bringt dieses Programm noch nicht mit"), "no forwarder in it, and the installer says so");

  console.log("9. a test rig (3741)");
  const envOf = (r) => read(path.join(r.R, "etc/aregoland-node.env"));
  ok(/^AREGOLAND_SERVER_URL=https:\/\/app\.aregoland\.eu$/m.test(envOf(a)) && /^AREGOLAND_WS_URL=wss:\/\/app\.aregoland\.eu\/ws-signal$/m.test(envOf(a)), "by default the live server");
  const rig = run({ name: "rig", env: { AREGOLAND_NODE_SERVER: "https://dev.aregoland.eu/" } });
  ok(rig.res.status === 0 && /^AREGOLAND_SERVER_URL=https:\/\/dev\.aregoland\.eu$/m.test(envOf(rig)) && /^AREGOLAND_WS_URL=wss:\/\/dev\.aregoland\.eu\/ws-signal$/m.test(envOf(rig)),
    `AREGOLAND_NODE_SERVER: the node belongs to the test world ${rig.res.status ? rig.out.slice(-400) : ""}`);
  const rig2 = run({ name: "rig", root: rig.R });
  ok(rig2.res.status === 0 && /^AREGOLAND_SERVER_URL=https:\/\/dev\.aregoland\.eu$/m.test(envOf(rig)), "a second run keeps it");
  const rigBad = run({ name: "rigbad", env: { AREGOLAND_NODE_SERVER: "http://dev.aregoland.eu" } });
  ok(rigBad.res.status === 1 && !existsSync(path.join(rigBad.R, "opt/aregoland-node")) && rigBad.out.includes("keine https-Adresse"), "a non-https server: refused, nothing installed");
  const certDir = path.join(work, "owncert");
  mkdirSync(certDir);
  writeFileSync(path.join(certDir, "fullchain.pem"), "OWNCERT\n");
  writeFileSync(path.join(certDir, "privkey.pem"), "OWNKEY\n");
  const oc = run({ name: "owncert", env: { ...venv, AREGOLAND_VIDEO_CERT: path.join(certDir, "fullchain.pem"), AREGOLAND_VIDEO_KEY: path.join(certDir, "privkey.pem") } });
  ok(oc.res.status === 0 && /^LIVEKIT_URL=wss:\/\/video\.example\.org$/m.test(envOf(oc)) && !/^certbot /m.test(oc.calls) && !/^apt-get .*certbot/m.test(oc.calls),
    `a certificate brought along: video on, no CA asked ${oc.res.status ? oc.out.slice(-400) : ""}`);
  ok(read(path.join(oc.R, "etc/aregoland-node/tls/cert.pem")) === "OWNCERT\n" && read(path.join(oc.R, "etc/aregoland-node/tls/key.pem")) === "OWNKEY\n"
    && !existsSync(path.join(oc.R, "usr/local/sbin/aregoland-node-cert")), "it lies where the TLS front reads it, no renewal hook");
  ok(oc.out.includes("Es erneuert sich NICHT selbst") && !oc.out.includes("erneuert sich selbst."), "and the installer says it does not renew itself");
  const half = run({ name: "halfcert", env: { ...venv, AREGOLAND_VIDEO_CERT: path.join(certDir, "fullchain.pem") } });
  ok(half.res.status === 0 && !/^LIVEKIT_/m.test(envOf(half)) && !/^certbot /m.test(half.calls) && half.out.includes("müssen beide auf eine Datei zeigen"), "only the certificate, no key: no video, said why");

  console.log("10. the house line (5566)");
  const { houseLineConfig } = await import("../daemon/config.js");
  const envLines = (r) => Object.fromEntries(envOf(r).split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  ok(!/^HOUSE_LINE_/m.test(envOf(a)) && a.out.includes("Haus-Leitung: aus") && !/8443/.test(fw), "no name: no house line, said so, no port opened");
  const vl = envLines(v);
  const vcfg = houseLineConfig(vl);
  ok(vl.HOUSE_LINE_URL === "wss://video.example.org:8443" && vl.HOUSE_LINE_PORT === "8443" && vl.HOUSE_LINE_TLS_CERT === "/etc/aregoland-node/tls/cert.pem"
    && vl.HOUSE_LINE_TLS_KEY === "/etc/aregoland-node/tls/key.pem" && vcfg?.port === 8443 && vcfg.tls?.certFile === "/etc/aregoland-node/tls/cert.pem" && vcfg.url === "wss://video.example.org:8443",
    "with video: the video name and its certificate, settings the node accepts");
  ok((v.calls.match(/^certbot /gm) ?? []).length === 1 && /systemctl kill --kill-who=main -s HUP aregoland-node /.test(read(path.join(v.R, "usr/local/sbin/aregoland-node-cert")))
    && !existsSync(path.join(v.R, "usr/local/sbin/aregoland-node-line-cert")), "one certificate; its renewal hook tells the node's main process too");
  ok(/tcp dport 8443 accept/.test(read(path.join(v.R, "etc/aregoland-node/firewall.nft"))) && v.out.includes("Firewall: herein nur SSH (2222), 80/443 und 7881 und 8443 (Haus-Leitung)."), "port 8443 open in the firewall, said so");
  ok(/^curl -fsS --max-time 5 https:\/\/video\.example\.org:8443\/house-line$/m.test(v.calls) && v.out.includes("Haus-Leitung: antwortet unter wss://video.example.org:8443.")
    && v.out.includes("Ihr Zertifikat von Actalis erneuert sich selbst."), "the door asked under its name, it answers, renews itself");
  ok((read(path.join(v.R, "usr/local/sbin/aregoland-node-cert")).match(/aregoland-node 2>/g) ?? []).length === 1, "the second run adds the node to the hook no second time");

  const lenv = { AREGOLAND_HOUSE_LINE_DOMAIN: "Haus.Example.org" };
  const hl = run({ name: "line", env: lenv });
  const hlv = envLines(hl);
  const hook = read(path.join(hl.R, "usr/local/sbin/aregoland-node-line-cert"));
  ok(hl.res.status === 0 && hlv.HOUSE_LINE_URL === "wss://haus.example.org:8443" && hlv.HOUSE_LINE_TLS_CERT === "/etc/aregoland-node/line-tls/cert.pem"
    && houseLineConfig(hlv)?.tls?.keyFile === "/etc/aregoland-node/line-tls/key.pem", `an own name: its own certificate place, settings the node accepts ${hl.res.status ? hl.out.slice(-400) : ""}`);
  ok(/^node name-check\.js haus\.example\.org --shell$/m.test(hl.calls) && /^certbot certonly --standalone --non-interactive --agree-tos --register-unsafely-without-email --server https:\/\/acme-api\.actalis\.com\/acme\/directory --preferred-challenges http --cert-name haus\.example\.org -d haus\.example\.org --deploy-hook \/usr\/local\/sbin\/aregoland-node-line-cert$/m.test(hl.calls),
    "the name checked, its certificate asked of Actalis without an e-mail address, renewed through its own hook");
  ok(read(path.join(hl.R, "etc/aregoland-node/line-tls/cert.pem")) === "CERT\n" && read(path.join(hl.R, "etc/aregoland-node/line-tls/key.pem")) === "KEY\n"
    && /systemctl kill --kill-who=main -s HUP aregoland-node /.test(hook) && /live\/haus\.example\.org\/fullchain\.pem/.test(hook), "the hook put it where the node reads it and tells the node's main process");
  const hl2 = run({ name: "line", root: hl.R });
  ok(hl2.res.status === 0 && envOf(hl2).includes("HOUSE_LINE_URL=wss://haus.example.org:8443") && (hl2.calls.match(/^certbot /gm) ?? []).length === 1, "a second run keeps it, asks for no new certificate");

  const hle = run({ name: "lineelse", env: lenv, nameCheck: "NO elsewhere 203.0.113.9" });
  ok(hle.res.status === 0 && !/^HOUSE_LINE_/m.test(envOf(hle)) && !/^certbot /m.test(hle.calls) && hle.out.includes("Haus-Leitung: Der Name haus.example.org zeigt nicht auf diesen Server"),
    "a name pointing elsewhere: no house line, no certificate asked, said so");
  const hlt = run({ name: "linetraffic", args: ["--traffic"], env: { ...venv, ...lenv } });
  ok(hlt.res.status === 0 && !/^HOUSE_LINE_/m.test(envOf(hlt)) && !hlt.out.includes("Haus-Leitung"), "a traffic node: no house line");
  const hlo = run({ name: "lineown", env: { ...lenv, AREGOLAND_HOUSE_LINE_CERT: path.join(certDir, "fullchain.pem"), AREGOLAND_HOUSE_LINE_KEY: path.join(certDir, "privkey.pem") } });
  ok(hlo.res.status === 0 && envOf(hlo).includes("HOUSE_LINE_TLS_CERT=/etc/aregoland-node/line-tls/cert.pem") && read(path.join(hlo.R, "etc/aregoland-node/line-tls/cert.pem")) === "OWNCERT\n"
    && !/^certbot /m.test(hlo.calls) && !existsSync(path.join(hlo.R, "usr/local/sbin/aregoland-node-line-cert")) && hlo.out.includes("erneuert sich NICHT selbst"),
    "a certificate brought along: set in, no CA asked, no hook, said it does not renew");
  ok(oc.res.status === 0 && envOf(oc).includes("HOUSE_LINE_TLS_CERT=/etc/aregoland-node/tls/cert.pem") && oc.out.includes("Ihr Zertifikat ist mitgebracht"),
    "the video name with a brought-along video certificate: that one, said it does not renew");
  const hlh = run({ name: "linehalf", env: { ...lenv, AREGOLAND_HOUSE_LINE_CERT: path.join(certDir, "fullchain.pem") } });
  ok(hlh.res.status === 0 && !/^HOUSE_LINE_/m.test(envOf(hlh)) && hlh.out.includes("AREGOLAND_HOUSE_LINE_KEY müssen beide"), "half a brought-along certificate: no house line, said why");
  const hlp = run({ name: "lineport", env: { ...lenv, AREGOLAND_HOUSE_LINE_PORT: "7881" } });
  ok(hlp.res.status === 0 && envOf(hlp).includes("HOUSE_LINE_PORT=8443") && hlp.out.includes("Port „7881“ geht nicht"), "a port of another door: 8443, said so");
  const hlp2 = run({ name: "lineport2", env: { ...lenv, AREGOLAND_HOUSE_LINE_PORT: "9443" } });
  ok(envOf(hlp2).includes("HOUSE_LINE_URL=wss://haus.example.org:9443") && /tcp dport 9443 accept/.test(read(path.join(hlp2.R, "etc/aregoland-node/firewall.nft"))), "another free port: taken, opened");
  const hln = run({ name: "linesilent", env: lenv, lineAnswers: false });
  ok(hln.res.status === 0 && hln.out.includes("antwortet (noch) nichts — ist Port 8443 von außen erreichbar?"), "a door not answering: said so, the install still done");

  console.log("11. the house relay (5660)");
  const { houseRelayConfig } = await import("../daemon/house-relay.js");
  const rl = run({ name: "relay", env: lenv, turn: true });
  const rlv = envLines(rl);
  const rcfg = houseRelayConfig(rlv);
  ok(rl.res.status === 0 && rcfg?.host === "haus.example.org" && rcfg.port === 3478 && rcfg.tlsPort === 5349 && /^[0-9a-f]{64}$/.test(rlv.HOUSE_RELAY_SECRET ?? ""),
    `the relay settings under the line's name, accepted by the node ${rl.res.status ? rl.out.slice(-400) : ""}`);
  const tconf = read(path.join(rl.R, "etc/aregoland-node/turn/turnserver.conf"));
  ok(tconf.includes(`static-auth-secret=${rlv.HOUSE_RELAY_SECRET}`) && /^use-auth-secret$/m.test(tconf) && /^realm=haus\.example\.org$/m.test(tconf)
    && /^log-file=\/dev\/null$/m.test(tconf) && /^no-tcp-relay$/m.test(tconf) && /^denied-peer-ip=192\.168\.0\.0-192\.168\.255\.255$/m.test(tconf)
    && /^external-ip=198\.51\.100\.7$/m.test(tconf) && /^min-port=49152$/m.test(tconf) && /^max-port=49251$/m.test(tconf), "coturn's config: the secret, no log, no TCP relay, no private peers, the name's address");
  const tunit = read(path.join(rl.R, "etc/systemd/system/aregoland-node-turn.service"));
  ok(/DynamicUser=yes/.test(tunit) && /LoadCredential=cert\.pem:\/etc\/aregoland-node\/line-tls\/cert\.pem/.test(tunit) && /LoadCredential=key\.pem:\/etc\/aregoland-node\/line-tls\/key\.pem/.test(tunit)
    && /-c \$\{CREDENTIALS_DIRECTORY\}\/turnserver\.conf/.test(tunit) && !tunit.includes(rlv.HOUSE_RELAY_SECRET), "its own unit: the config and the line's certificate as credentials, the secret on no command line");
  ok(/systemctl try-restart aregoland-node-turn/.test(read(path.join(rl.R, "usr/local/sbin/aregoland-node-line-cert"))), "the renewal hook restarts the relay");
  ok(/^systemctl disable --now coturn\.service$/m.test(rl.calls) && /^systemctl enable aregoland-node-turn\.service$/m.test(rl.calls), "the distro's coturn off, ours on");
  const rfw = read(path.join(rl.R, "etc/aregoland-node/firewall.nft"));
  ok(/tcp dport \{ 3478, 5349 \} accept/.test(rfw) && /udp dport \{ 3478, 49152-49251 \} accept/.test(rfw) && rl.out.includes("3478, 5349 und 49152–49251 (Relay)"), "its ports in the firewall, said so");
  ok(rl.out.includes("Relay: die Anrufe des Hauses laufen über diesen Server (haus.example.org"), "the installer says the house's calls run over it");
  const rl2 = run({ name: "relay", root: rl.R, turn: true });
  ok(rl2.res.status === 0 && envLines(rl2).HOUSE_RELAY_SECRET === rlv.HOUSE_RELAY_SECRET
    && (read(path.join(rl.R, "usr/local/sbin/aregoland-node-line-cert")).match(/aregoland-node-turn/g) ?? []).length === 1, "a second run keeps the secret, the hook line once");
  ok(hl.res.status === 0 && !/^HOUSE_RELAY_/m.test(envOf(hl)) && hl.out.includes("coturn ließ sich nicht installieren") && !existsSync(path.join(hl.R, "etc/systemd/system/aregoland-node-turn.service")),
    "coturn not installable: no relay settings, no unit, said so");
  ok(!/^HOUSE_RELAY_/m.test(envOf(a)) && !existsSync(path.join(a.R, "etc/aregoland-node/turn/turnserver.conf")), "no house line: no relay");
  const rlp = run({ name: "relayport", env: { ...lenv, AREGOLAND_HOUSE_LINE_PORT: "5349" } });
  ok(envOf(rlp).includes("HOUSE_LINE_PORT=8443") && rlp.out.includes("Port „5349“ geht nicht"), "the house line never on a relay port");

  console.log("12. the EU CA (5760)");
  const eabNo = run({ name: "eabnone", env: { ...venv, STUB_CERTBOT_EAB: "1" } });
  ok(eabNo.res.status === 0 && !/^LIVEKIT_/m.test(envOf(eabNo)) && eabNo.out.includes("Actalis will ein Konto (EAB)") && eabNo.out.includes("Actalis hat kein Zertifikat ausgestellt"),
    `a CA wanting an account and none given: no video, said where the pair stands ${eabNo.res.status ? eabNo.out.slice(-400) : ""}`);
  const eab = run({ name: "eab", env: { ...venv, STUB_CERTBOT_EAB: "1", AREGOLAND_ACME_EAB_KID: "kid-4711", AREGOLAND_ACME_EAB_HMAC_KEY: "hmac-secret-0815" } });
  ok(eab.res.status === 0 && /^LIVEKIT_URL=wss:\/\/video\.example\.org$/m.test(envOf(eab)) && read(path.join(work, "eab", "eab.seen")) === "eab-kid = kid-4711\neab-hmac-key = hmac-secret-0815\n",
    `the pair given: the certificate issued, the pair handed over in a file ${eab.res.status ? eab.out.slice(-400) : ""}`);
  ok(!eab.calls.includes("hmac-secret-0815") && !eab.calls.includes("kid-4711") && /^certbot .* --config \S+$/m.test(eab.calls), "the pair on no command line");
  // A node set up before the switch: its certificates from Let's Encrypt.
  const mv = run({ name: "move", env: { ...venv, ...lenv } });
  const renewal = (r, n) => path.join(r.R, "etc/letsencrypt/renewal", `${n}.conf`);
  const leConf = (hook) => `[renewalparams]\nserver = https://acme-v02.api.letsencrypt.org/directory\nrenew_hook = ${hook}\n`;
  writeFileSync(renewal(mv, "haus.example.org"), leConf("/usr/local/sbin/aregoland-node-line-cert"));
  writeFileSync(renewal(mv, "video.example.org"), leConf("/usr/local/sbin/aregoland-node-cert"));
  writeFileSync(renewal(mv, "other.example.org"), leConf("/usr/local/sbin/someone-else"));
  writeFileSync(path.join(mv.R, "etc/aregoland-node/line-tls/cert.pem"), "OLD\n");
  const certsBefore = (mv.calls.match(/^certbot /gm) ?? []).length;
  const mvu = run({ name: "move", root: mv.R, args: ["--update"], env: { AREGOLAND_TEST_LIVEKIT_SHA256: lkSha } });
  const moved = mvu.calls.split("\n").filter((l) => l.startsWith("certbot ")).slice(certsBefore);
  ok(mvu.res.status === 0 && moved.length === 2 && moved.every((l) => l.includes("--server https://acme-api.actalis.com/acme/directory") && l.endsWith("--force-renewal"))
    && moved.some((l) => l.includes("--cert-name haus.example.org")) && moved.some((l) => l.includes("--cert-name video.example.org")) && !moved.some((l) => l.includes("other.example.org")),
    `the daily update moves the installer's own two to Actalis, forced; a stranger's stays ${mvu.res.status ? mvu.out.slice(-400) : moved.join(" | ")}`);
  ok(read(renewal(mv, "haus.example.org")).includes("server = https://acme-api.actalis.com/acme/directory") && read(path.join(mv.R, "etc/aregoland-node/line-tls/cert.pem")) === "CERT\n"
    && mvu.out.includes("Zertifikat für haus.example.org: kommt jetzt von Actalis (EU)."), "renewed there from now on, the new one handed to the node, said so");
  const mvu2 = run({ name: "move", root: mv.R, args: ["--update"], env: { AREGOLAND_TEST_LIVEKIT_SHA256: lkSha } });
  ok((mvu2.calls.match(/^certbot /gm) ?? []).length === certsBefore + 2, "moved once: the next update asks for nothing");
  writeFileSync(renewal(mv, "haus.example.org"), leConf("/usr/local/sbin/aregoland-node-line-cert"));
  const mvf = run({ name: "move", root: mv.R, args: ["--update"], env: { AREGOLAND_TEST_LIVEKIT_SHA256: lkSha, STUB_CERTBOT_EAB: "1" } });
  ok(mvf.res.status === 0 && mvf.out.includes("der Wechsel zu Actalis ging (noch) nicht — das bisherige bleibt") && !mvf.out.includes("will ein Konto"),
    "a move the CA refuses on the daily update: the old one stays, nothing asked, said so");

  console.log("13. the owner's own provider (5760bb/be)");
  const le = "https://acme-v02.api.letsencrypt.org/directory";
  const own = run({ name: "ownca", env: { ...venv, AREGOLAND_ACME_SERVER: le } });
  ok(own.res.status === 0 && /^certbot certonly .* --server https:\/\/acme-v02\.api\.letsencrypt\.org\/directory .*-d video\.example\.org /m.test(own.calls)
    && read(path.join(own.R, "etc/aregoland-node/acme-server")) === `${le}\n` && own.out.includes("hole das Zertifikat bei Let's Encrypt, ohne E-Mail-Adresse"),
    `an own ACME directory: the certificate asked there, the choice kept, named by its name ${own.res.status ? own.out.slice(-400) : ""}`);
  const ownU = run({ name: "ownca", root: own.R, args: ["--update"], env: { AREGOLAND_TEST_LIVEKIT_SHA256: lkSha } });
  ok(ownU.res.status === 0 && (ownU.calls.match(/^certbot /gm) ?? []).length === 1, "the daily update stays with the owner's provider: nothing moved to Actalis");
  const bad = run({ name: "badca", env: { ...venv, AREGOLAND_ACME_SERVER: "http://ca.example" } });
  ok(bad.res.status === 0 && bad.out.includes("ist keine https-Adresse — nehme Actalis") && /--server https:\/\/acme-api\.actalis\.com\/acme\/directory /.test(bad.calls),
    "a non-https address: Actalis, said so");
  ok(eabNo.out.includes("Video bleibt aus. Später nachholen: den Installer noch einmal starten") && eabNo.out.includes("Key ID und HMAC Key eingeben")
    && /^AREGOLAND_SERVER_URL=/m.test(envOf(eabNo)),
    "no certificate: the node is set up all the same, video off, and how to get one later said (5760be)");
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`\n${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
