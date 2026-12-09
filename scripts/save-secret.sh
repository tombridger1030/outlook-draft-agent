#!/usr/bin/env bash
# Saves one setting on this computer, outside the repo, without showing it on screen, in shell
# history or in any chat.
#
#   scripts/save-secret.sh MODEL_API_KEY
set -euo pipefail

name="${1:?usage: scripts/save-secret.sh NAME}"
env_file="${ENV_FILE:-$HOME/.config/outlook-draft-agent/env.local}"

umask 077
mkdir -p "$(dirname "$env_file")"
touch "$env_file"

printf 'Paste %s and press Enter (it will not be shown): ' "$name"
IFS= read -rs value
echo
value="${value//[$'\t\r\n ']/}"
if [ -z "$value" ]; then
	echo "Nothing pasted, nothing saved." >&2
	exit 1
fi

tmp="$(mktemp)"
grep -v "^$name=" "$env_file" >"$tmp" || true
printf '%s=%s\n' "$name" "$value" >>"$tmp"
mv "$tmp" "$env_file"
unset value
echo "Saved $name in $env_file"
