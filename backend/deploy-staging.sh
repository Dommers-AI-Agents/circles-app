#!/bin/bash
#
# Deploys this source to the STAGING copy of the backend, for load tests.
#
# Staging is its own Firebase/GCP project (config/firebase.js uses a project's
# default Firestore database, so a second database in the production project
# would not do). This script can never touch production:
#   - the project comes from STAGING_PROJECT_ID and is refused if it is the
#     production project;
#   - it reads ONLY backend/.env.staging, never .env, and refuses that file if
#     it names the production project or bucket, or holds a key for an
#     outside service (mail, push, payments, paid APIs);
#   - every gcloud command names --project; the machine's default project is
#     never read or changed;
#   - the service runs with email, push and admin alerts switched off, and
#     refuses to start without a real database.
#
#   STAGING_PROJECT_ID=my-staging-project ./deploy-staging.sh
#   DRY_RUN=1 STAGING_PROJECT_ID=... ./deploy-staging.sh   # show, change nothing
#
# Sizes mirror production (2026-12-16: 1 vCPU, 512Mi, 20 requests per
# instance, 2 to 100 instances, 600 s, start-up CPU boost). Override one for
# an experiment, on staging only:
#   STAGING_CONCURRENCY=40 STAGING_PROJECT_ID=... ./deploy-staging.sh
# Runbook: scripts/loadtest/README.md
set -euo pipefail

PRODUCTION_PROJECT_ID="circles-app-83b67"
SERVICE_NAME="circles-backend-staging"
ENV_FILE=".env.staging"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
fail() { echo -e "${RED}❌ $1${NC}" >&2; echo -e "${RED}Aborted. Nothing was deployed.${NC}" >&2; exit 1; }

cd "$(dirname "$0")"

REGION="${STAGING_REGION:-us-central1}"
CPU="${STAGING_CPU:-1}"
MEMORY="${STAGING_MEMORY:-512Mi}"
CONCURRENCY="${STAGING_CONCURRENCY:-20}"
MIN_INSTANCES="${STAGING_MIN_INSTANCES:-2}"
MAX_INSTANCES="${STAGING_MAX_INSTANCES:-100}"
TIMEOUT="${STAGING_TIMEOUT:-600}"
CPU_BOOST="${STAGING_CPU_BOOST:-1}"
STARTUP_PROBE="${STAGING_STARTUP_PROBE:-1}"

echo "🧪 FavCircles backend: STAGING deploy"
echo "====================================="

# --- 1. The project -----------------------------------------------------------
[ -n "${STAGING_PROJECT_ID:-}" ] || fail "STAGING_PROJECT_ID is not set. It is the staging Firebase project's id."
case "$STAGING_PROJECT_ID" in
    *"$PRODUCTION_PROJECT_ID"*) fail "STAGING_PROJECT_ID is the production project ($PRODUCTION_PROJECT_ID)." ;;
esac
echo "$STAGING_PROJECT_ID" | grep -Eq '^[a-z][a-z0-9-]{4,28}[a-z0-9]$' || fail "STAGING_PROJECT_ID '$STAGING_PROJECT_ID' is not a project id."

# --- 2. The env file ------------------------------------------------------------
[ -f "$ENV_FILE" ] || fail "$ENV_FILE not found. Copy .env.staging.example to .env.staging and fill it in."
if grep -q "$PRODUCTION_PROJECT_ID" "$ENV_FILE"; then
    fail "$ENV_FILE names the production project or its bucket ($PRODUCTION_PROJECT_ID). Staging must not point at production."
fi

# KEY=VALUE lines only; a value may be wrapped in one pair of quotes. Read
# line by line (never `export $(cat ...)`), so nothing in the file is run.
env_value() {
    local line
    line=$(grep -E "^[[:space:]]*$1=" "$ENV_FILE" | tail -1 || true)
    [ -n "$line" ] || return 0
    line="${line#*=}"
    line="${line%$'\r'}"
    case "$line" in
        \"*\") line="${line#\"}"; line="${line%\"}" ;;
        \'*\') line="${line#\'}"; line="${line%\'}" ;;
    esac
    printf '%s' "$line"
}
env_names() { grep -E '^[[:space:]]*[A-Za-z_][A-Za-z0-9_]*=' "$ENV_FILE" | sed -E 's/^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)=.*/\1/' | sort -u; }

# Keys for outside services have no place on staging: a load test must not
# send mail or pushes, charge cards or spend on paid APIs. With them unset the
# server leaves each of those features off.
FORBIDDEN='^(SMTP_|GMAIL_|DKIM_|EMAIL_SERVICE$|STRIPE_|SQUARE_|CLOVER_|LOB_|APNS_|WEB_PUSH_|PASS_|ASC_|CACTUS_|OURA_|OPENTABLE_|FOURSQUARE_|CLOUDFLARE_|LINKEDIN_|APPLE_|ANTHROPIC_API_KEY$|YOUTUBE_API_KEY$|TICKETMASTER_API_KEY$|GOOGLE_MAPS_API_KEY$|GOOGLE_PLACES_API_KEY$|FIREBASE_SERVICE_ACCOUNT_KEY$|FIREBASE_PRIVATE_KEY|FIREBASE_API_KEY$|POS_TOKEN_KEY$|SITE_PROXY_KEY$|MCP_CONNECT_KEY$|MENU_RENDERER_URL$)'
BAD=$(env_names | grep -E "$FORBIDDEN" || true)
if [ -n "$BAD" ]; then
    echo -e "${RED}These names in $ENV_FILE are keys for outside services:${NC}" >&2
    echo "$BAD" | sed 's/^/     /' >&2
    fail "Remove them from $ENV_FILE (see .env.staging.example)."
fi

FILE_PROJECT=$(env_value FIREBASE_PROJECT_ID)
if [ -n "$FILE_PROJECT" ] && [ "$FILE_PROJECT" != "$STAGING_PROJECT_ID" ]; then
    fail "FIREBASE_PROJECT_ID in $ENV_FILE ($FILE_PROJECT) is not STAGING_PROJECT_ID ($STAGING_PROJECT_ID)."
fi
BUCKET=$(env_value FIREBASE_STORAGE_BUCKET)
BUCKET="${BUCKET:-$STAGING_PROJECT_ID.firebasestorage.app}"

JWT_SECRET_VALUE=$(env_value JWT_SECRET)
[ "${#JWT_SECRET_VALUE}" -ge 32 ] || fail "JWT_SECRET in $ENV_FILE must be at least 32 characters, made for staging alone: openssl rand -hex 32"

# --- 3. The service's environment ---------------------------------------------
# Written to a private temporary file and passed with --env-vars-file, so a
# value never appears on a command line or in this script's output.
ENV_DIR=$(mktemp -d -t fc-staging-env.XXXXXX)
chmod 700 "$ENV_DIR"
ENV_YAML="$ENV_DIR/env.yaml"
: > "$ENV_YAML"
chmod 600 "$ENV_YAML"
trap 'rm -rf "$ENV_DIR"' EXIT
NAMES=()
put() { # put NAME VALUE: one "NAME: 'value'" line, single quotes doubled as YAML asks
    local escaped=${2//\'/\'\'}
    printf "%s: '%s'\n" "$1" "$escaped" >> "$ENV_YAML"
    NAMES+=("$1")
}

# Forced: what makes this copy safe and what makes it measure the real thing.
put NODE_ENV production                 # production code paths (CORS, credentials, no test routes)
put FIREBASE_PROJECT_ID "$STAGING_PROJECT_ID"
put FIREBASE_STORAGE_BUCKET "$BUCKET"
put JWT_SECRET "$JWT_SECRET_VALUE"
put JWT_EXPIRE "$(v=$(env_value JWT_EXPIRE); echo "${v:-365d}")"
put OUTBOUND_EMAIL_DISABLED 1           # no email leaves, any path
put EMAIL_SENDING_DISABLED true         # the older, narrower switch, as well
put PUSH_DISABLED 1                     # no push, and no email in its place
put ADMIN_ALERTS_DISABLED 1             # a load test must not page anyone
put REQUIRE_REAL_DATABASE 1             # never the mock database
put LOAD_TEST_TARGET 1                  # /readiness names the project, for the generator's check
# Limits are per signed-in person, so distinct simulated users stay far under
# the real ones. Raised so a run with too few users fails on capacity, which
# is what is being measured, not on a limit.
put RATE_LIMIT_GENERAL_MAX "${STAGING_RATE_LIMIT_GENERAL_MAX:-1000000}"
put RATE_LIMIT_MESSAGE_MAX "${STAGING_RATE_LIMIT_MESSAGE_MAX:-100000}"
put RATE_LIMIT_AUTH_MAX "${STAGING_RATE_LIMIT_AUTH_MAX:-1000000}"
put RATE_LIMIT_UPLOAD_MAX "${STAGING_RATE_LIMIT_UPLOAD_MAX:-100000}"

# Optional, copied from the file when present: switches production runs with
# (set them to production's values so staging behaves the same) and the two
# admin/scheduler secrets if a test needs those endpoints. No vendor keys.
for var in ADMIN_SECRET SCHEDULER_SECRET \
           REALTIME_STREAM MESSAGE_POLL_SECONDS MESSAGE_POLL_SECONDS_NO_STREAM SSE_STREAM_SECONDS SSE_LEGACY_STREAM_SECONDS \
           WIDGET_PIGGY_ENABLED HOME_PROMPTS_ENABLED HOME_PROMPT_INTERVAL_HOURS PROXIMITY_BANNERS_ENABLED \
           POSTCARD_NUDGE_ENABLED MOMENT_SHARE_SIMPLE CONNECTION_WALK CLIP_STORE_WELCOME \
           STORE_OWNER_INTRO STORE_OWNER_TOUR PLACE_OWNER_CARD_TOP HOME_STORE_CARD STORE_WELCOME_BACK_CARD \
           STORE_WEB_PAGE CHAT_POLISHED CHAT_MEDIA_ENABLED VENUE_SIMILAR_NAME_MATCH \
           REELS_FOR_YOU PLACE_ACTION_BAR; do
    value=$(env_value "$var")
    if [ -n "$value" ]; then put "$var" "$value"; fi
done

# --- 4. Deploy ------------------------------------------------------------------
CMD=(gcloud run deploy "$SERVICE_NAME"
    --source .
    --platform managed
    --project "$STAGING_PROJECT_ID"
    --region "$REGION"
    --allow-unauthenticated
    --env-vars-file "$ENV_YAML"
    --cpu "$CPU"
    --memory "$MEMORY"
    --concurrency "$CONCURRENCY"
    --min-instances "$MIN_INSTANCES"
    --max-instances "$MAX_INSTANCES"
    --timeout "$TIMEOUT"
    --port 8080
    --quiet)
if [ "$CPU_BOOST" = "1" ]; then CMD+=(--cpu-boost); else CMD+=(--no-cpu-boost); fi
# Production has no start-up probe. This one keeps an instance out of service
# until it has really read from Firestore, so a staging copy with broken
# credentials fails the deploy. STAGING_STARTUP_PROBE=0 leaves it out.
if [ "$STARTUP_PROBE" = "1" ]; then
    CMD+=(--startup-probe "httpGet.path=/readiness,httpGet.port=8080,periodSeconds=5,timeoutSeconds=5,failureThreshold=12")
fi
# The identity the service runs as. Unset: the project's default compute
# account, which needs Firestore access (README, "Create the staging project").
if [ -n "${STAGING_SERVICE_ACCOUNT:-}" ]; then
    case "$STAGING_SERVICE_ACCOUNT" in
        *"$PRODUCTION_PROJECT_ID"*) fail "STAGING_SERVICE_ACCOUNT belongs to the production project." ;;
    esac
    CMD+=(--service-account "$STAGING_SERVICE_ACCOUNT")
fi

echo -e "${GREEN}Project:${NC}      $STAGING_PROJECT_ID   (never $PRODUCTION_PROJECT_ID)"
echo -e "${GREEN}Service:${NC}      $SERVICE_NAME in $REGION"
echo -e "${GREEN}Size:${NC}         cpu $CPU, memory $MEMORY, $CONCURRENCY requests per instance, $MIN_INSTANCES to $MAX_INSTANCES instances, timeout ${TIMEOUT}s"
echo -e "${GREEN}Most streams:${NC} $((CONCURRENCY * MAX_INSTANCES)) at once (requests per instance x most instances)"
echo -e "${GREEN}Source:${NC}       $(git rev-parse --short HEAD 2>/dev/null || echo 'not a git tree') on $(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')$( [ -n "$(git status --porcelain -- . 2>/dev/null | grep -v '^??' | head -1)" ] && echo ' + uncommitted changes' )"
echo -e "${GREEN}Environment:${NC}  ${NAMES[*]}"

if [ -n "${DRY_RUN:-}" ]; then
    echo -e "\n${YELLOW}DRY_RUN: would run (values are in a private file, not shown):${NC}"
    echo "  ${CMD[*]}"
    exit 0
fi

command -v gcloud >/dev/null || fail "gcloud is not installed."
echo -e "\n${YELLOW}Deploying to Cloud Run ($STAGING_PROJECT_ID)...${NC}"
if ! "${CMD[@]}"; then
    echo -e "${RED}❌ gcloud run deploy failed. If the revision would not start, read its logs:${NC}" >&2
    echo "   gcloud run services logs read $SERVICE_NAME --project $STAGING_PROJECT_ID --region $REGION --limit 50" >&2
    echo "   'REQUIRE_REAL_DATABASE' or a failing /readiness there means the service's account cannot read Firestore." >&2
    exit 1
fi

SERVICE_URL=$(gcloud run services describe "$SERVICE_NAME" --platform managed \
    --project "$STAGING_PROJECT_ID" --region "$REGION" --format 'value(status.url)')
[ -n "$SERVICE_URL" ] || fail "Deployed, but could not read the service URL."

# --- 5. Is it really staging, on a real database? ------------------------------
echo -e "\n${YELLOW}Checking $SERVICE_URL/readiness ...${NC}"
READY=$(curl -s --max-time 20 "$SERVICE_URL/readiness" || true)
echo "   $READY"
if echo "$READY" | grep -q '"ready":true' && echo "$READY" | grep -q "\"projectId\":\"$STAGING_PROJECT_ID\"" && echo "$READY" | grep -q '"loadTestTarget":true'; then
    echo -e "${GREEN}✅ Staging is up, on Firestore in $STAGING_PROJECT_ID.${NC}"
else
    echo -e "${RED}❌ /readiness did not confirm a ready staging copy on $STAGING_PROJECT_ID. Do not load test until it does.${NC}"
    exit 1
fi

echo ""
echo "Staging URL (the load generator's --target): $SERVICE_URL"
echo "Logs: gcloud run services logs read $SERVICE_NAME --project $STAGING_PROJECT_ID --region $REGION"
