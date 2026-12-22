#!/bin/sh
# SessionStart (startup|resume|clear|compact): env for bd + lead context pack from files.
# The dispatcher's worker and reviewer (LONGHAUL_ROLE) get only the env: their pack is `hydrate worker|review <id>`.
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
[ -n "$CLAUDE_ENV_FILE" ] && scripts/hydrate env >> "$CLAUDE_ENV_FILE"
case "$LONGHAUL_ROLE" in worker|reviewer) exit 0 ;; esac
scripts/hydrate lead
exit 0
