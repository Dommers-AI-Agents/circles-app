#!/bin/bash
#
# Deploys the Firestore indexes (and the locked-down rules) to the STAGING
# project. Same index file as production: the one at the repo ROOT
# (firebase.json there points at firestore.indexes.json). The staging server
# needs every index production has, or its queries fail where production's
# work. Run this before seeding: indexes build fastest on an empty database.
#
#   STAGING_PROJECT_ID=my-staging-project ./deploy-indexes-staging.sh
set -euo pipefail

PRODUCTION_PROJECT_ID="circles-app-83b67"

if [ -z "${STAGING_PROJECT_ID:-}" ]; then
    echo "❌ STAGING_PROJECT_ID is not set." >&2; exit 1
fi
case "$STAGING_PROJECT_ID" in
    *"$PRODUCTION_PROJECT_ID"*) echo "❌ STAGING_PROJECT_ID is the production project. Use deploy-indexes.sh for production." >&2; exit 1 ;;
esac
command -v firebase >/dev/null || { echo "❌ Firebase CLI not found: npm install -g firebase-tools" >&2; exit 1; }

cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"

echo "🔥 Deploying Firestore indexes and rules to STAGING: $STAGING_PROJECT_ID"
if [ -n "${DRY_RUN:-}" ]; then
    echo "DRY_RUN: would run: firebase deploy --only firestore:indexes,firestore:rules --project $STAGING_PROJECT_ID"
    exit 0
fi
# --project on the command: the directory's default project (.firebaserc) is never used
firebase deploy --only firestore:indexes,firestore:rules --project "$STAGING_PROJECT_ID"

echo ""
echo "✅ Sent. Indexes build in the background (minutes on an empty database)."
echo "   Wait until none says 'Building' before a load test:"
echo "   https://console.firebase.google.com/project/$STAGING_PROJECT_ID/firestore/indexes"
