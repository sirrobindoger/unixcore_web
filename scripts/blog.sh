#!/usr/bin/env bash
# Blog writer admin on the VPS: runs bot/blog-admin.ts there as the bot's user.
#   scripts/blog.sh list
#   scripts/blog.sh allow <discord username> [admin]
#   scripts/blog.sh revoke <discord username>
#   scripts/blog.sh posts | unpublish <slug> | delete-post <slug> | admin <username> on|off
set -euo pipefail
HOST=${HOST:-unixcore}
PORT=${PORT:-2222}
for a in "$@"; do
	[[ $a =~ ^[A-Za-z0-9_.-]+$ ]] || { echo "unexpected argument: $a" >&2; exit 1; }
done
ssh -p "$PORT" "$HOST" "cd /srv/unixcore/bot && sudo -u sftpgo -H env HOME=/var/lib/sftpgo /usr/local/bin/bun blog-admin.ts $*"
