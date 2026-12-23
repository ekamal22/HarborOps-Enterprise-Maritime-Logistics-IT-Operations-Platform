#!/usr/bin/env bash
# Applies the retention rule to a backup store: the newest backup of each of the
# seven most recent days that have one, plus the newest of each of the four most
# recent ISO weeks. Prints the plan; deletes only with --apply.
#
#   db-retention.sh --store DIR [--apply]
set -euo pipefail
store="" apply=0
while (($#)); do
  case "$1" in
    --store) store="$2"; shift 2 ;;
    --apply) apply=1; shift ;;
    *) echo "unknown argument $1" >&2; exit 1 ;;
  esac
done
[[ -d "$store" && -f "$store/.harborops-backup-store" ]] ||
  { echo "ERROR: $store is not a backup store" >&2; exit 1; }
declare -A day week
days=0 weeks=0
while IFS= read -r name; do
  # Only completed backups with the exact generated name are ever considered.
  [[ "$name" =~ ^harborops-([0-9]{8})T[0-9]{6}Z$ && -f "$store/$name/manifest.txt" ]] || continue
  d="${BASH_REMATCH[1]}"
  iso="$(date -u -d "$d" +%G%V)"
  keep=""
  if [[ -z "${day[$d]:-}" ]]; then
    day[$d]=1; days=$((days + 1)); ((days > 7)) || keep=daily
  fi
  if [[ -z "${week[$iso]:-}" ]]; then
    week[$iso]=1; weeks=$((weeks + 1)); ((weeks > 4)) || keep="${keep:+$keep+}weekly"
  fi
  if [[ -n "$keep" ]]; then
    echo "keep $name $keep"
  else
    echo "expire $name"
    if ((apply)); then
      chmod -R u+w "${store:?}/${name:?}"
      rm -rf -- "${store:?}/${name:?}"
    fi
  fi
done < <(ls -1 "$store" | LC_ALL=C sort -r)
