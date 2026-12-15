#!/bin/bash
# Nightly Forgejo backup on the build server.
#
# WHERE IT RUNS: build server, `/etc/cron.d/forgejo-backup`, 03:00, as root.
# Installed as a COPY at `/usr/local/sbin/forgejo-backup` (root-owned since 2650ai; before: `/home/aras/forgejo-backup.sh`) — this file is the
# source, the copy is what cron calls (same way as `backup-annehmen.sh`). Whoever
# changes this file installs it again; `diff` between the two is the check.
#
# WHAT IT DOES: packs `forgejo-data` into `forgejo-backup-<time>.tar.gz` in the
# backup folder on the data volume — with `forgejo.db` as a consistent snapshot
# instead of the live file (2366, see `cmd_sichern`). At 03:20 `forgejo-offsite` (CC's
# deploy/hosts/) encrypts the newest package into the bucket; the morning
# routine „Forgejo-Sicherung" deletes every package here that the bucket holds
# complete (`cc-action backup-delete`, 2851h) — so normally none lies here by day.
#
# PACKAGES HAVE NO PERIOD HERE (2851h, Aras 03.10.2026: „keine Frist"): one the
# bucket does not hold stays, and the routine reports it to Aras every morning
# — a period would delete the only copy. RETENTION_DAYS reaches everything
# else in the folder (a killed run's snapshot or partial, a hand backup).
#
# COMMANDS
#   forgejo-backup.sh [sichern]    clean up, snapshot forgejo.db, then pack (what cron does)
#   forgejo-backup.sh aufraeumen   only clean up
#   forgejo-backup.sh pruefen      exit 1 if anything in the folder is past the period

set -euo pipefail

BACKUP_DIR="${FORGEJO_BACKUP_DIR:-/mnt/HC_Volume_106260231/forgejo-backups}"
# Resolve the symlink right away (1212): the path above points to the volume at
# /mnt/HC_Volume_106260231/forgejo-backups. `tar` and `du` follow a symlink by
# themselves, `find` and `stat` do NOT — and the cleanup below refuses a path
# that is not canonical. From here on the real path stands everywhere.
# Only an absolute path is resolved: `readlink -f` would turn a relative one
# into a folder below wherever the run happens to stand. Anything else becomes
# empty, and an empty folder is refused by every step below.
case "$BACKUP_DIR" in
  /*) BACKUP_DIR="$(readlink -f -- "$BACKUP_DIR" || true)" ;;
  *)  BACKUP_DIR="" ;;
esac
FORGEJO_DATA="${FORGEJO_DATA_DIR:-/srv/forgejo/forgejo-data}"
TIMESTAMP=$(date +%Y-%m-%d_%H%M%S)
BACKUP_FILE="${BACKUP_DIR}/forgejo-backup-${TIMESTAMP}.tar.gz"
# Both lie in the backup folder under names CC's pull does not match, so a
# killed run leaves nothing that looks like a package — and runs out with the
# folder's period.
SNAPSHOT_DIR="${BACKUP_DIR}/.db-snapshot-${TIMESTAMP}"
PARTIAL_FILE="${BACKUP_DIR}/.forgejo-backup-${TIMESTAMP}.tar.gz.partial"
RETENTION_DAYS="${FORGEJO_BACKUP_DAYS:-14}"
# How much EARLIER than the period the cleanup reaches, in minutes: one cleanup
# cycle (daily = 1440). Why it has to be that, see `expired_in`.
CLEANUP_LEAD_MIN="${FORGEJO_BACKUP_LEAD_MIN:-1440}"

log() { echo "[$(date)] $*"; }

# ── The period hangs on the PLACE, not on the name (1368) ────────────────────
# Whatever lies directly in the backup folder and is past the period goes —
# whatever it is called, file or folder. Before, the cleanup matched only its
# own name pattern, and whatever lay beside it never ran out: a hand backup
# made before an upgrade lay here 103 days past its period (1366).
#
# A folder counts as old as the YOUNGEST thing in it: it goes only once nothing
# inside is within the period any more.
#
# A wider delete needs a tighter bolt. `backup_place_is_safe` refuses anything
# that cannot unambiguously be a backup folder — empty, relative, not canonical
# (a symlink or `..` in it), fewer than two levels below `/`, no directory — and
# then nothing at all is deleted. The same functions stand between the same
# markers in `backup-secrets.sh` and `backup-annehmen.sh`;
# `tests/backup-aufbewahrung.smoke.mjs` checks they are identical and holds all
# three scripts to the same cases.
# >>> place-period (1368) — identical in all three scripts, the smoke test compares
backup_place_is_safe() {
  local place="${1:-}"
  [ -n "$place" ] || return 1
  case "$place" in /*/*) ;; *) return 1 ;; esac
  [ -d "$place" ] && [ ! -L "$place" ] || return 1
  [ "$(readlink -f -- "$place")" = "$place" ] || return 1
}

# NUL-separated: what lies directly in $1 and has not changed for $2 seconds —
# to the second, not `find -mtime +N` (that rounds down to whole days and then
# wants MORE than N, so it bites one day late). The cleanup passes the period
# minus one cleanup cycle: what crosses the period after a run lies past it
# until the next run, and nothing can remove it in between. The check passes
# the period itself, so its alarm means the cleanup really failed.
expired_in() {
  local place="$1" limit entry
  backup_place_is_safe "$place" || return 0
  limit=$(( $(date +%s) - $2 ))
  while IFS= read -r -d '' entry; do
    [ -z "$(find "$entry" -xdev -newermt "@$limit" -print -quit 2>/dev/null)" ] && printf '%s\0' "$entry"
  done < <(find "$place" -mindepth 1 -maxdepth 1 -print0 2>/dev/null)
  return 0
}

# Hard delete, not into the data bin: P6 excepts data with a promised period —
# the bin would extend the period by its own 30 days.
# Sets REMOVED to the number of entries deleted.
REMOVED=0
remove_expired_in() {
  local place="$1" entry
  REMOVED=0
  if ! backup_place_is_safe "$place"; then
    log "ERROR: '$place' is not an unambiguous backup folder — nothing deleted"
    return 1
  fi
  while IFS= read -r -d '' entry; do
    case "$entry" in "$place"/*/*) continue ;; "$place"/?*) ;; *) continue ;; esac
    rm -rf --one-file-system -- "$entry" && REMOVED=$((REMOVED + 1)) && log "expired, removed: ${entry##*/}"
  done < <(expired_in "$place" "$2")
  return 0
}
# <<< place-period

# A package as this script names it — the one thing the period does not reach (2851h).
PACKAGE_PATTERN='forgejo-backup-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]_[0-9][0-9][0-9][0-9][0-9][0-9].tar.gz'

# NUL-separated: what `expired_in` gives, without the packages.
expired_but_packages_in() {
  local entry
  while IFS= read -r -d '' entry; do
    case "${entry##*/}" in $PACKAGE_PATTERN) continue ;; esac
    printf '%s\0' "$entry"
  done < <(expired_in "$1" "$2")
}

# `remove_expired_in`, with the packages left out — the same bolt, the same delete.
cmd_aufraeumen() {
  [ -d "$BACKUP_DIR" ] || return 0
  local entry
  REMOVED=0
  if ! backup_place_is_safe "$BACKUP_DIR"; then
    log "ERROR: '$BACKUP_DIR' is not an unambiguous backup folder — nothing deleted"
    return 1
  fi
  while IFS= read -r -d '' entry; do
    case "$entry" in "$BACKUP_DIR"/*/*) continue ;; "$BACKUP_DIR"/?*) ;; *) continue ;; esac
    rm -rf --one-file-system -- "$entry" && REMOVED=$((REMOVED + 1)) && log "expired, removed: ${entry##*/}"
  done < <(expired_but_packages_in "$BACKUP_DIR" "$(( RETENTION_DAYS * 86400 - CLEANUP_LEAD_MIN * 60 ))")
  [ "$REMOVED" -eq 0 ] || log "$REMOVED expired entr(y/ies) removed (period $RETENTION_DAYS days, lead $CLEANUP_LEAD_MIN min; packages have none)"
}

cmd_pruefen() {
  if ! backup_place_is_safe "$BACKUP_DIR"; then
    echo "ERROR: $BACKUP_DIR is not an unambiguous backup folder — the cleanup deletes nothing there"
    return 1
  fi
  local late
  late=$(expired_but_packages_in "$BACKUP_DIR" "$(( RETENTION_DAYS * 86400 ))" | tr -cd '\0' | wc -c)
  if [ "$late" -gt 0 ]; then
    echo "ERROR: $late entr(y/ies) in $BACKUP_DIR older than $RETENTION_DAYS days — cleanup does not bite (R6)"
    return 1
  fi
  echo "ok: nothing in $BACKUP_DIR older than $RETENTION_DAYS days (packages have no period)"
}

cmd_sichern() {
  log "Starte Forgejo Backup..."

  # Clean up FIRST: under `set -e` a failing tar ends the script, and the period
  # must hold whether or not tonight's package comes about (R6). `|| true`,
  # because a refused folder must not stop the backup itself — the refusal is
  # logged and `pruefen` goes red on it.
  cmd_aufraeumen || true

  # The target lies on the data volume (1212) and has to stay there: if the
  # volume is gone, this run must fail LOUDLY instead of quietly writing 5+ GB
  # onto the 38 GB system disk — exactly the state 1212 removed.
  if [ ! -d "$BACKUP_DIR" ]; then
    log "ABBRUCH: ${BACKUP_DIR} gibt es nicht — Volume nicht eingehaengt?" >&2
    exit 1
  fi
  if [ "$(stat -L -c %d "$BACKUP_DIR")" = "$(stat -c %d /)" ]; then
    log "ABBRUCH: ${BACKUP_DIR} liegt auf der Systemplatte statt auf dem Volume." >&2
    exit 1
  fi

  # forgejo.db is a live SQLite database in WAL mode. `tar` copied the main
  # file and its `-wal` at different moments — on 21., 24. and 25.09.2026 it
  # reported both „file changed as we read it" (2366), and even a quiet run
  # does not prove the two copies belong together: a checkpoint between the two
  # reads leaves no trace in tar's output. So the database goes into the package
  # as a snapshot through SQLite's own online backup (`.backup`: one read
  # transaction, Forgejo keeps writing meanwhile), checked with
  # `integrity_check` before it is packed; the live file and its `-wal`/`-shm`
  # stay out. A package that is not whole is not written — it would be kept
  # as a backup nobody can restore.
  local name db snap="$SNAPSHOT_DIR" partial="$PARTIAL_FILE" tar_rc=0 check size count
  name="$(basename "$FORGEJO_DATA")"
  db="$FORGEJO_DATA/gitea/forgejo.db"
  trap 'rm -rf -- "$SNAPSHOT_DIR" "$PARTIAL_FILE"' EXIT
  if [ ! -f "$db" ]; then
    log "ABBRUCH: ${db} fehlt — kein Paket ohne Datenbank." >&2
    exit 1
  fi
  mkdir -m 700 "$snap"
  # As the database's owner: opening it as root would create `-wal`/`-shm`
  # owned by root whenever they are missing, and Forgejo could then no longer
  # write its own database.
  chown --reference="$db" "$snap"
  if ! as_owner_of "$db" sqlite3 "$db" ".timeout 60000" ".backup '$snap/forgejo.db'"; then
    log "ABBRUCH: Schnappschuss von forgejo.db gescheitert — kein Paket." >&2
    exit 1
  fi
  check=$(sqlite3 "$snap/forgejo.db" "PRAGMA integrity_check;" 2>&1 || true)
  if [ "$check" != "ok" ]; then
    log "ABBRUCH: Schnappschuss von forgejo.db nicht heil — kein Paket: $(printf '%s' "$check" | sed -n 1,3p | tr '\n' ' ')" >&2
    exit 1
  fi

  # The git repositories are packed live, under pushes (6394: on 15.12.2026
  # tar reported aregoland.git and its objects as changed while read). tar reads
  # a repository in directory order, so it could take a ref AFTER a push moved
  # it and the objects BEFORE that push wrote them — a branch pointing to a
  # commit the package does not hold. So the refs go in as a snapshot taken
  # BEFORE tar starts: git writes the objects before it moves a ref, so every
  # object a snapshotted ref names is already on disk when tar reads the
  # objects later. `refs/` first, then `packed-refs`: `git pack-refs` writes
  # the packed file before it deletes the loose ones, and this order never
  # misses a ref in between. The live `refs/` and `packed-refs` stay out.
  # Only the `refs` folders and `packed-refs` files become members, never the
  # folders around them: those exist here as root's, and their entries would
  # take owner and mode from the live ones on a restore.
  local repos="$FORGEJO_DATA/git/repositories" repo rel refs=()
  if [ -d "$repos" ]; then
    while IFS= read -r -d '' repo; do
      rel="${repo#"$repos"/}"
      mkdir -p -- "$snap/repos/$rel"
      if [ -d "$repo/refs" ]; then
        cp -a -- "$repo/refs" "$snap/repos/$rel/refs"
        refs+=("repos/$rel/refs")
      fi
      if [ -f "$repo/packed-refs" ]; then
        cp -a -- "$repo/packed-refs" "$snap/repos/$rel/packed-refs"
        refs+=("repos/$rel/packed-refs")
      fi
    done < <(find "$repos" -mindepth 2 -maxdepth 2 -type d -name '*.git' -print0)
  fi

  tar czf "$partial" --anchored \
    --exclude="$name/gitea/forgejo.db" \
    --exclude="$name/gitea/forgejo.db-wal" \
    --exclude="$name/gitea/forgejo.db-shm" \
    --exclude="$name/git/repositories/*/*.git/refs" \
    --exclude="$name/git/repositories/*/*.git/packed-refs" \
    -C "$(dirname "$FORGEJO_DATA")" "$name" \
    --transform="s,^forgejo\.db\$,$name/gitea/forgejo.db," \
    --transform="s,^repos/,$name/git/repositories/," \
    -C "$snap" forgejo.db "${refs[@]}" || tar_rc=$?
  # Exit 1 = some file changed while read. Neither the database nor a ref can
  # any more; what remains are new objects under a push (not named by any ref
  # in the package — harmless), the search index (Forgejo rebuilds it) and
  # logs — the package is written, and the line says so. Anything above 1 is a
  # failed package. The line's wording is read by CC (server/forgejoBackupUrteil.ts,
  # FERTIG): a new form of the „Backup fertig" line must be read there too.
  if [ "$tar_rc" -gt 1 ]; then
    log "ABBRUCH: tar endete mit ${tar_rc} — kein Paket." >&2
    exit 1
  fi
  mv -- "$partial" "$BACKUP_FILE"
  rm -rf -- "$snap"

  size=$(du -sh "$BACKUP_FILE" | cut -f1)
  count=$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 | wc -l)
  if [ "$tar_rc" -eq 1 ]; then
    log "Backup fertig MIT WARNUNG: ${BACKUP_FILE} (${size}), forgejo.db geprueft ok — Dateien oben aenderten sich beim Lesen, ${count} Eintraege im Ordner"
  else
    log "Backup fertig: ${BACKUP_FILE} (${size}), forgejo.db geprueft ok, ${count} Eintraege im Ordner"
  fi
}

# Runs "$@" as the owner of file $1 when root and the file belongs to someone
# else; otherwise as whoever runs this.
as_owner_of() {
  local file="$1" uid gid
  shift
  uid=$(stat -c %u "$file"); gid=$(stat -c %g "$file")
  if [ "$(id -u)" -eq 0 ] && [ "$uid" -ne 0 ]; then
    setpriv --reuid="$uid" --regid="$gid" --clear-groups -- "$@"
  else
    "$@"
  fi
}

case "${1:-sichern}" in
  sichern)    cmd_sichern ;;
  aufraeumen) cmd_aufraeumen ;;
  pruefen)    cmd_pruefen ;;
  *)          echo "Befehle: sichern | aufraeumen | pruefen" >&2; exit 1 ;;
esac
