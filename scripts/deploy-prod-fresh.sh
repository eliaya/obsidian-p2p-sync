#!/usr/bin/env bash
# scripts/deploy-prod-fresh.sh — production deploy onto EMPTY D1 databases, for any Wrangler project.
#
# DESTRUCTIVE. Every table in every D1 database the Worker binds is dropped, d1_migrations included, so
# all migrations run again from the first one and the databases hold only what the migrations write.
# Before each wipe the script prints that database's Time Travel bookmark and the command that restores
# it; a database whose bookmark cannot be read is not wiped and nothing is deployed.
#
# Not touched: R2 objects, KV keys, Durable Object storage, Worker secrets. Clear those by hand if the
# fresh start must include them (an R2 bucket's objects, for one, outlive the D1 rows that pointed at them).
#
# Usage: the flags of scripts/deploy-prod-append.sh, plus --yes:
#   ./scripts/deploy-prod-fresh.sh --yes [--dir <worker dir>] [--env <name>] [--url https://host] [--health /path]
#   ./scripts/deploy-prod-fresh.sh --yes --dry-run     # local checks only; lists what a real run would empty
#
# Everything else is deploy-prod-append.sh: the wipe runs inside it, after the token check, the builds,
# the tests and `wrangler deploy --dry-run` have passed, so a deploy that would fail cannot cost the data first.
set -euo pipefail

YES=0
ARGS=()
for arg in "$@"; do
  case "$arg" in
    --yes|-y) YES=1 ;;
    *) ARGS+=("$arg") ;;
  esac
done

if [ "$YES" -ne 1 ]; then
  cat >&2 <<EOF
Error: this drops every table in the production D1 databases of the Worker. The only way back is
       D1 Time Travel (the bookmark is printed before the wipe).

       If that is what you want:   $0 --yes
       To deploy and keep the data: $(dirname "$0")/deploy-prod-append.sh
EOF
  exit 1
fi

# ${ARGS[@]+...}: bash 3.2 (macOS) treats an empty array as unset under `set -u`.
_DEPLOY_WIPE_D1=1 exec "$(dirname "$0")/deploy-prod-append.sh" ${ARGS[@]+"${ARGS[@]}"}
