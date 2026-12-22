#!/bin/bash
# Fails when the lines shown on the TV after an update are still those of the
# last release. Usage: scripts/check-whatsnew.sh v0.19.0   (the new version)
set -euo pipefail
NEW="${1:?which version is to be released?}"
FILE=internal/server/whatsnew.go
LAST="$(git tag --merged HEAD --list 'v*' --sort=-v:refname | grep -vxF -- "$NEW" | head -n1 || true)"
if [ -n "$LAST" ] && git diff --quiet "$LAST" HEAD -- "$FILE"; then
  echo "::error::$FILE still says what $LAST brought. Say what $NEW brings, and release again." >&2
  exit 1
fi
