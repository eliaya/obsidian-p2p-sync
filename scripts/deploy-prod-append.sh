#!/usr/bin/env bash
# scripts/deploy-prod-append.sh — non-interactive production deploy for any Wrangler (Cloudflare Workers) project.
#
# Additive: production data is kept. D1 schema changes go through `wrangler d1 migrations apply`, whose
# d1_migrations table records what has run, so every deploy applies only the new files. The variant that
# empties D1 first is scripts/deploy-prod-fresh.sh.
#
# Order, so that anything that can fail locally fails before production is touched:
#   0. preconditions   token present, tools installed, node_modules in sync with package.json
#   1. token           one read-only call to Cloudflare's token-verify endpoint (no `wrangler whoami`:
#                      a token scoped to Workers/D1/R2 only is not allowed to call it)
#   2. local checks    npm scripts from PREDEPLOY, then `wrangler deploy --dry-run` (bundle + config)
#   3. D1 migrations   every D1 binding that has a migrations directory, remote
#   4. deploy          `wrangler deploy` (Durable Object migrations, crons and assets ride along)
#   5. secrets         warns about each `secrets.required` name the Worker does not hold; never pushes one,
#                      because a stale value from a file would replace the one already in use
#   6. health          GET <workers.dev URL or --url><--health path>; any answer below 500 passes
#
# Usage:
#   ./scripts/deploy-prod-append.sh [--dir <worker dir>] [--env <name>] [--url https://host] [--health /path] [--dry-run]
#
#   --dir      the directory holding wrangler.json/jsonc/toml. Default: the current directory if it has one,
#              else the only one within two levels of the repository root.
#   --env      a Wrangler environment (`env.<name>` in the config).
#   --url      where step 6 checks, for a Worker on a custom domain or route (default: DEPLOY_URL from the
#              .env files below, else the workers.dev URL `wrangler deploy` prints).
#   --health   the path step 6 requests (default /).
#   --dry-run  steps 0 and 2 only: nothing is sent to Cloudflare.
#
# Credentials: CLOUDFLARE_API_TOKEN (and CLOUDFLARE_ACCOUNT_ID when the token sees more than one account),
# taken from the shell, else <worker dir>/.env, else scripts/.env. Both files are expected to be git-ignored.
# The token needs Account > Workers Scripts:Edit, plus D1:Edit / Workers R2 Storage:Edit / Workers KV
# Storage:Edit for whichever of those the Worker binds.
#
# PREDEPLOY: the npm scripts step 2 runs, in order, skipping any the package does not define.
# Default "build typecheck test"; PREDEPLOY= (empty) runs none.
#
# Placeholder D1 ids: a tracked config may hold a dummy database_id (all zeros, REPLACE_..., empty) and keep
# the real one in a git-ignored wrangler.local.json[c] beside it. That copy is rebuilt from the tracked config
# on every run, keeping only its ids, and deployed instead — so later edits to the tracked file are deployed too.
set -euo pipefail

die() { echo "Error: $*" >&2; exit 1; }
log() { echo "[deploy] $*"; }

ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel 2>/dev/null || (cd "$(dirname "$0")/.." && pwd))"
WORKER_DIR="" WRANGLER_ENV="" URL="" HEALTH_PATH="/" DRY=0

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) WORKER_DIR="${2:?--dir needs a directory}"; shift 2 ;;
    --env) WRANGLER_ENV="${2:?--env needs a name}"; shift 2 ;;
    --url) URL="${2:?--url needs a URL}"; shift 2 ;;
    --health) HEALTH_PATH="${2:?--health needs a path}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    *) die "unknown flag '$1' (see the header of $0)" ;;
  esac
done
[[ $HEALTH_PATH == /* ]] || die "--health needs a path starting with /"

has_config() { [ -f "$1/wrangler.json" ] || [ -f "$1/wrangler.jsonc" ] || [ -f "$1/wrangler.toml" ]; }
if [ -z "$WORKER_DIR" ]; then
  if has_config "$PWD"; then
    WORKER_DIR="$PWD"
  else
    FOUND="$(find "$ROOT" -maxdepth 2 -name node_modules -prune -o -type f \
      \( -name wrangler.json -o -name wrangler.jsonc -o -name wrangler.toml \) -print | xargs -n1 dirname | sort -u)"
    [ -n "$FOUND" ] || die "no wrangler.json, wrangler.jsonc or wrangler.toml under $ROOT; pass --dir"
    [ "$(printf '%s\n' "$FOUND" | wc -l)" -eq 1 ] || die "more than one Worker found, pass --dir:
$FOUND"
    WORKER_DIR="$FOUND"
  fi
fi
WORKER_DIR="$(cd "$WORKER_DIR" && pwd)" || die "no such directory: $WORKER_DIR"
has_config "$WORKER_DIR" || die "$WORKER_DIR has no wrangler.json, wrangler.jsonc or wrangler.toml"
log "worker: ${WORKER_DIR#"$ROOT"/}${WRANGLER_ENV:+ (env $WRANGLER_ENV)}"

# --- .env files ---------------------------------------------------------------
# Only fills what is unset or empty, so a value passed on the command line wins over a stale one in a file.
# Split on the FIRST "=" only: base64 values end in "=" padding. Surrounding quotes are dropped.
load_env() { # <file>
  [ -f "$1" ] || return 0
  local line k v
  while IFS= read -r line || [ -n "$line" ]; do
    k="${line%%=*}"; v="${line#*=}"
    k="${k//[[:space:]]/}"
    [[ $line == *=* && $k =~ ^(CLOUDFLARE_(API_TOKEN|ACCOUNT_ID)|DEPLOY_URL)$ ]] && [ -z "${!k:-}" ] || continue
    v="${v#"${v%%[![:space:]]*}"}"; v="${v%"${v##*[![:space:]]}"}"
    [[ $v =~ ^\"(.*)\"$ || $v =~ ^\'(.*)\'$ ]] && v="${BASH_REMATCH[1]}"
    export "$k=$v"
  done < "$1"
}
load_env "$WORKER_DIR/.env"
load_env "$ROOT/scripts/.env"
URL="${URL:-${DEPLOY_URL:-}}"
[ -z "$URL" ] || [[ $URL == https://* ]] || die "--url / DEPLOY_URL needs an https:// URL"

# --- 0) preconditions ---------------------------------------------------------
for tool in node npm npx curl; do command -v "$tool" >/dev/null 2>&1 || die "$tool not found"; done
if [ "$DRY" -eq 0 ]; then
  [ -n "${CLOUDFLARE_API_TOKEN:-}" ] || die "CLOUDFLARE_API_TOKEN not set (shell, $WORKER_DIR/.env or scripts/.env).
       Create one at https://dash.cloudflare.com/profile/api-tokens with the permissions in the header of $0."
  export CLOUDFLARE_API_TOKEN
fi
[ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ] && export CLOUDFLARE_ACCOUNT_ID
export NO_COLOR=1 FORCE_COLOR=0 WRANGLER_SEND_METRICS=false

cd "$WORKER_DIR"
# A dependency added on another branch is missing from a checkout that never re-ran install, and the build
# would die on it only after production had been touched. `npm ls` exits non-zero on missing/extraneous ones.
if [ -f package.json ] && ! npm ls --depth=0 >/dev/null 2>&1; then
  log "node_modules is out of date with package.json, installing ..."
  if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
fi
# The pinned one: `npx wrangler` with nothing installed fetches whatever the registry calls latest.
[ -x node_modules/.bin/wrangler ] || die "wrangler is not installed in $WORKER_DIR (npm i -D wrangler)"

CONFIG="" # empty: wrangler finds the config itself (and follows a framework build's redirect)
wr() { npx --no-install wrangler "$@" ${CONFIG:+--config "$CONFIG"} ${WRANGLER_ENV:+--env "$WRANGLER_ENV"} </dev/null; }

# --- 1) token -----------------------------------------------------------------
# Checked before the builds so a bad token fails in seconds. A rejected token is not retried: repeated
# failures get the token locked out for a while (code 10502). The header goes through stdin, not argv.
if [ "$DRY" -eq 0 ]; then
  log "verifying API token ..."
  OK=0
  for u in https://api.cloudflare.com/client/v4/user/tokens/verify \
      ${CLOUDFLARE_ACCOUNT_ID:+"https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/tokens/verify"}; do
    RES="$(printf 'Authorization: Bearer %s\n' "$CLOUDFLARE_API_TOKEN" | curl -sS --max-time 20 -H @- "$u" 2>&1 || true)"
    if printf '%s' "$RES" | grep -qE '"status" *: *"active"'; then OK=1; break; fi
  done
  [ "$OK" -eq 1 ] || die "Cloudflare rejected the API token (expired, revoked, or a typo). Nothing was deployed.
       Last answer: $RES"
fi

# --- 2) local checks ------------------------------------------------------------
has_script() { node -e 'process.exit(require("./package.json").scripts?.[process.argv[1]] ? 0 : 1)' "$1" 2>/dev/null; }
for s in ${PREDEPLOY-build typecheck test}; do
  if has_script "$s"; then log "npm run $s ..."; npm run "$s"; fi
done

# Read after the builds: a framework build may be what writes the config wrangler deploys.
# Wrangler's own reader, so .json, .jsonc and .toml parse exactly as `wrangler deploy` reads them.
# Prints "config<TAB>path", "d1<TAB>binding<TAB>database_name<TAB>has migrations", "secret<TAB>name".
INFO="$(WRANGLER_ENV="$WRANGLER_ENV" node --input-type=module - <<'JS'
import { existsSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { experimental_readRawConfig as read } from 'wrangler'

const die = (m) => { console.error('Error: ' + m); process.exit(1) }
const env = process.env.WRANGLER_ENV || undefined
const PLACEHOLDER = /^(0{8}-0{4}-0{4}-0{4}-0{12})?$|REPLACE|PLACEHOLDER|YOUR[_-]/i
const { rawConfig: cfg, configPath } = read({})
if (!configPath) die('no Wrangler config found in ' + process.cwd())
if (env && !cfg.env?.[env]) die(`${configPath} has no env "${env}"`)
// d1_databases and secrets are not inherited: an env that does not list them has none.
const scope = (c) => (env ? c.env?.[env] ?? {} : c)

let use = ''
const local = configPath.replace(/\.(jsonc?)$/, '.local.$1')
if (local !== configPath && existsSync(local)) {
	const ids = new Map((scope(read({ config: local }).rawConfig).d1_databases ?? []).map((d) => [d.binding, d.database_id]))
	for (const d of scope(cfg).d1_databases ?? []) if (PLACEHOLDER.test(d.database_id ?? '') && ids.has(d.binding)) d.database_id = ids.get(d.binding)
	writeFileSync(local, JSON.stringify(cfg, null, '\t') + '\n')
	use = local
}
for (const d of scope(cfg).d1_databases ?? []) {
	if (PLACEHOLDER.test(d.database_id ?? ''))
		die(`D1 binding ${d.binding} ("${d.database_name}") has no real database_id. Put it in ${use || configPath}` +
			(use || local === configPath ? '' : ` or a git-ignored ${local}`) + ' (`wrangler d1 list` shows it; `wrangler d1 create` makes one).')
	console.log(['d1', d.binding, d.database_name, existsSync(join(dirname(configPath), d.migrations_dir ?? 'migrations')) ? 1 : 0].join('\t'))
}
for (const s of scope(cfg).secrets?.required ?? []) console.log('secret\t' + s)
console.log('config\t' + use)
JS
)" || exit 1
CONFIG="$(printf '%s\n' "$INFO" | awk -F'\t' '$1 == "config" { print $2 }')"
D1="$(printf '%s\n' "$INFO" | awk -F'\t' '$1 == "d1"')"
SECRETS="$(printf '%s\n' "$INFO" | awk -F'\t' '$1 == "secret" { print $2 }')"
[ -z "$CONFIG" ] || log "using ${CONFIG#"$WORKER_DIR"/} (real ids, rebuilt from the tracked config)"

log "wrangler deploy --dry-run ..."
OUTDIR="$(mktemp -d)"
trap 'rm -rf "$OUTDIR"' EXIT
wr deploy --dry-run --outdir "$OUTDIR"

if [ "$DRY" -eq 1 ]; then
  [ "${_DEPLOY_WIPE_D1:-}" = 1 ] && log "(fresh) a real run would empty these D1 databases first: $(printf '%s\n' "$D1" | cut -f3 | xargs)"
  log "dry run finished: nothing was sent to Cloudflare."
  exit 0
fi

# --- 2b) empty D1 (scripts/deploy-prod-fresh.sh only) -----------------------------
# Set by deploy-prod-fresh.sh after its --yes, and only here: everything above has already passed.
if [ "${_DEPLOY_WIPE_D1:-}" = 1 ]; then
  while IFS=$'\t' read -r _ binding name _; do
    [ -n "$binding" ] || continue
    # The way back. No bookmark, no wipe.
    BOOKMARK="$(wr d1 time-travel info "$name" --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const b=JSON.parse(s).bookmark;if(!b)process.exit(1);process.stdout.write(b)})')" \
      || die "could not read a Time Travel bookmark for D1 '$name', so it was not emptied. Nothing was deployed."
    log "(fresh) D1 '$name' before the wipe: npx wrangler d1 time-travel restore $name --bookmark=$BOOKMARK${CONFIG:+ --config $CONFIG}"
    # Virtual tables (FTS5) first: dropping one takes its shadow tables with it, and IF EXISTS skips those
    # below; dropping a shadow table first is an error. On failure `--json` prints {"error":...}, not an array.
    TABLES="$(wr d1 execute "$name" --remote --json --command \
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY sql LIKE 'CREATE VIRTUAL TABLE%' DESC, name" \
      | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);if(!Array.isArray(j)){console.error(JSON.stringify(j.error??j,null,2));process.exit(1)}process.stdout.write(j[0].results.map(x=>x.name).join("\n"))})')" \
      || die "could not list the tables of D1 '$name'. Nothing was dropped or deployed."
    if [ -z "$TABLES" ]; then log "(fresh) D1 '$name' is already empty"; continue; fi
    log "(fresh) dropping $(printf '%s\n' "$TABLES" | wc -l | tr -d ' ') tables in D1 '$name' (d1_migrations too, so every migration runs again) ..."
    # One --file is applied atomically; deferring the foreign-key checks to its end makes any drop order work.
    { echo "PRAGMA defer_foreign_keys = TRUE;"; printf '%s\n' "$TABLES" | sed 's/"/""/g; s/.*/DROP TABLE IF EXISTS "&";/'; } > "$OUTDIR/wipe-$binding.sql"
    wr d1 execute "$name" --remote --yes --file "$OUTDIR/wipe-$binding.sql"
  done <<< "$D1"
fi

# --- 3) D1 migrations ------------------------------------------------------------
# Before the deploy: the running code then meets a schema it does not know about yet, which additive
# migrations are written to survive; the other order hands the new code a schema it cannot use.
while IFS=$'\t' read -r _ binding name has; do
  [ "${has:-0}" = 1 ] || continue
  log "applying D1 migrations: $binding ($name) ..."
  wr d1 migrations apply "$binding" --remote
done <<< "$D1"

# --- 4) deploy ---------------------------------------------------------------------
log "wrangler deploy ..."
wr deploy 2>&1 | tee "$OUTDIR/deploy.log"

# --- 5) secrets --------------------------------------------------------------------
# After the deploy: `secret list` needs the Worker to exist. "Could not check" is reported as itself, not as
# "missing": told a key is missing, the obvious move is to generate a new one, which can orphan stored data.
if [ -n "$SECRETS" ]; then
  if LIST="$(wr secret list --format json 2>&1)"; then
    for s in $SECRETS; do
      printf '%s' "$LIST" | grep -q "\"$s\"" \
        || echo "[deploy] WARNING: the Worker holds no secret $s (secrets.required). Set it once: npx wrangler secret put $s" >&2
    done
  else
    echo "[deploy] note: 'wrangler secret list' failed, so the required secrets ($(echo $SECRETS)) were not checked." >&2
  fi
fi

# --- 6) health ---------------------------------------------------------------------
URL="${URL:-$(grep -Eo 'https://[^[:space:]]+\.workers\.dev' "$OUTDIR/deploy.log" | head -n1 || true)}"
if [ -z "$URL" ]; then
  echo "[deploy] note: deployed, but no workers.dev URL in the output (custom domain or route only?). Check with --url https://host." >&2
  exit 0
fi
log "health check ${URL%/}$HEALTH_PATH ..."
CODE=000
for i in 1 2 3 4 5 6; do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "${URL%/}$HEALTH_PATH" || true)"
  [ "$CODE" -ge 200 ] 2>/dev/null && [ "$CODE" -lt 500 ] && { log "$CODE from ${URL%/}$HEALTH_PATH. Done."; exit 0; }
  sleep 3 # a new workers.dev hostname can take a moment to resolve
done
die "deployed, but ${URL%/}$HEALTH_PATH answered $CODE (000 = no answer)."
