#!/bin/bash

echo "🚀 Circles Backend Deployment Script"
echo "======================================"

# Configuration
PROJECT_ID="circles-app-83b67"
SERVICE_NAME="circles-backend"
REGION="us-central1"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Preflight: is this tree safe to ship?
#
# `gcloud run deploy --source .` ships whatever is on disk here, with no notion
# of a branch. Run from a stale worktree it would quietly roll production back
# to that branch's code — no error, the features just stop existing. Several
# agent sessions share this repo and each may sit on its own worktree, so the
# check lives here rather than in anyone's habits.
#
# Override for a deliberate off-main deploy: DEPLOY_ALLOW_ANY_TREE=1 ./deploy.sh
preflight() {
    local branch upstream behind dirty
    branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null) || return 0  # not a git tree; nothing to check

    if [ "$branch" != "main" ]; then
        echo -e "${RED}❌ On branch '$branch', not main.${NC}"
        echo -e "${RED}   This ships THIS tree. Deploying a branch that is behind main${NC}"
        echo -e "${RED}   removes whatever main has that it doesn't.${NC}"
        echo -e "${YELLOW}   Worktrees on this machine:${NC}"
        git worktree list | sed 's/^/     /'
        echo -e "${YELLOW}   Intentional? DEPLOY_ALLOW_ANY_TREE=1 ./deploy.sh${NC}"
        return 1
    fi

    # Behind origin/main = someone else's merged work would be undone.
    git fetch --quiet origin main 2>/dev/null || true
    upstream=$(git rev-parse origin/main 2>/dev/null)
    if [ ! -z "$upstream" ]; then
        behind=$(git rev-list --count HEAD..origin/main 2>/dev/null || echo 0)
        if [ "$behind" != "0" ]; then
            echo -e "${RED}❌ $behind commit(s) behind origin/main — deploying would undo them.${NC}"
            echo -e "${YELLOW}   git pull --ff-only, then deploy.${NC}"
            return 1
        fi
    fi

    # Uncommitted backend changes ship too; that's usually a mistake, never a secret.
    dirty=$(git status --porcelain -- . | grep -v '^??' | head -5)
    if [ ! -z "$dirty" ]; then
        echo -e "${YELLOW}⚠️  Uncommitted backend changes — these WILL ship:${NC}"
        echo "$dirty" | sed 's/^/     /'
    fi
    return 0
}

if [ -z "$DEPLOY_ALLOW_ANY_TREE" ]; then
    if ! preflight; then
        echo -e "${RED}Aborted before deploying. Nothing changed.${NC}"
        exit 1
    fi
    echo -e "${GREEN}✅ Tree check passed: main, in sync with origin${NC}"
else
    echo -e "${YELLOW}⚠️  DEPLOY_ALLOW_ANY_TREE set — shipping $(git rev-parse --abbrev-ref HEAD 2>/dev/null) without checks${NC}"
fi

# Set the project
gcloud config set project $PROJECT_ID

echo -e "${GREEN}✅ Using project: $PROJECT_ID${NC}"

# Note: This script assumes Google Cloud APIs are already enabled
# If you need to enable APIs, run: gcloud services enable cloudrun.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com

# Load environment variables from .env
if [ -f ".env" ]; then
    echo -e "\n${YELLOW}Loading environment variables from .env...${NC}"
    export $(cat .env | grep -v '^#' | xargs)
else
    echo -e "${RED}❌ .env file not found${NC}"
    exit 1
fi

# Build environment variables string
ENV_VARS="NODE_ENV=production"
ENV_VARS="$ENV_VARS,JWT_SECRET=$JWT_SECRET"
ENV_VARS="$ENV_VARS,JWT_EXPIRE=${JWT_EXPIRE:-365d}"
ENV_VARS="$ENV_VARS,FIREBASE_PROJECT_ID=${FIREBASE_PROJECT_ID:-circles-app-83b67}"
ENV_VARS="$ENV_VARS,FIREBASE_STORAGE_BUCKET=${FIREBASE_STORAGE_BUCKET:-circles-app-83b67.firebasestorage.app}"
# App Store Connect API (per-store App Clip cards); base64 of the .p8 so the value is one token
if [ -n "$ASC_KEY_ID" ] && [ -n "$ASC_ISSUER_ID" ] && [ -n "$ASC_PRIVATE_KEY_B64" ]; then
    ENV_VARS="$ENV_VARS,ASC_KEY_ID=$ASC_KEY_ID,ASC_ISSUER_ID=$ASC_ISSUER_ID,ASC_PRIVATE_KEY_B64=$ASC_PRIVATE_KEY_B64"
fi

if [ ! -z "$GOOGLE_MAPS_API_KEY" ]; then
    ENV_VARS="$ENV_VARS,GOOGLE_MAPS_API_KEY=$GOOGLE_MAPS_API_KEY"
fi

# Add Firebase API Key
ENV_VARS="$ENV_VARS,FIREBASE_API_KEY=AIzaSyDMWyL8jI_MZSuASgxc_aSpyqJpxUSARYI"

# Public base URL for share links (custom domain mapped to this service)
if [ ! -z "$SHARE_LINK_BASE_URL" ]; then
    ENV_VARS="$ENV_VARS,SHARE_LINK_BASE_URL=$SHARE_LINK_BASE_URL"
fi

# Sticker rewards admin API secret. adminRoutes fails closed without this —
# there is deliberately no default.
if [ ! -z "$ADMIN_SECRET" ]; then
    ENV_VARS="$ENV_VARS,ADMIN_SECRET=$ADMIN_SECRET"
else
    echo -e "${RED}❌ ADMIN_SECRET is not set — /api/admin/* will reject every request${NC}"
    exit 1
fi

# Scheduled task auth (/api/tasks/*). Cloud Scheduler authenticates with a
# Google-signed OIDC token; SCHEDULER_SECRET is break-glass for manual runs.
# Without at least one of these configured every task endpoint denies, so the
# deploy stops rather than silently breaking the nightly jobs.
if [ -z "$SCHEDULER_SECRET" ] && [ -z "$SCHEDULER_SERVICE_ACCOUNT" ]; then
    echo -e "${RED}❌ Neither SCHEDULER_SECRET nor SCHEDULER_SERVICE_ACCOUNT is set — /api/tasks/* would reject Cloud Scheduler${NC}"
    exit 1
fi
if [ ! -z "$SCHEDULER_SECRET" ]; then
    ENV_VARS="$ENV_VARS,SCHEDULER_SECRET=$SCHEDULER_SECRET"
fi
if [ ! -z "$SCHEDULER_OIDC_AUDIENCE" ]; then
    ENV_VARS="$ENV_VARS,SCHEDULER_OIDC_AUDIENCE=$SCHEDULER_OIDC_AUDIENCE"
fi
if [ ! -z "$SCHEDULER_SERVICE_ACCOUNT" ]; then
    ENV_VARS="$ENV_VARS,SCHEDULER_SERVICE_ACCOUNT=$SCHEDULER_SERVICE_ACCOUNT"
fi

# FavCoin on-chain claims (Phase 4, settled via the broker at
# node.cactus-network.net:12444). All optional: without them claiming stays
# disabled (cactusWalletService.isEnabled() is false) and the piggy bank
# behaves exactly as before. Certs/CA travel as base64 (comma-safe); the
# bearer token is required by the broker on every request.
for var in PIGGY_CLAIMS_ENABLED WIDGET_PIGGY_ENABLED CACTUS_BROKER_URL CACTUS_BROKER_TOKEN CACTUS_BROKER_CA_B64 CACTUS_ASSET_ID CACTUS_RPC_CERT_B64 CACTUS_RPC_KEY_B64 CACTUS_EXPLORER_BASE_URL; do
    value="${!var}"
    if [ ! -z "$value" ]; then
        ENV_VARS="$ENV_VARS,$var=$value"
    fi
done

# Printed postcards (Lob print-and-mail + Stripe Apple Pay). All optional:
# without POSTCARD_MAIL_ENABLED=1 and both vendor keys the endpoints return
# 503 and the app hides the option, so the feature ships dark.
# POSTCARD_RETURN_ADDRESS_* are optional even when the feature is on — cards
# currently print with no return address.
for var in POSTCARD_MAIL_ENABLED POSTCARD_PRICE_CENTS_US \
           STRIPE_SECRET_KEY STRIPE_PUBLISHABLE_KEY STRIPE_WEBHOOK_SECRET APPLE_PAY_MERCHANT_ID \
           LOB_API_KEY LOB_WEBHOOK_SECRET \
           POSTCARD_RETURN_ADDRESS_NAME POSTCARD_RETURN_ADDRESS_LINE1 POSTCARD_RETURN_ADDRESS_LINE2 \
           POSTCARD_RETURN_ADDRESS_CITY POSTCARD_RETURN_ADDRESS_STATE POSTCARD_RETURN_ADDRESS_ZIP \
           HOME_PROMPTS_ENABLED HOME_PROMPT_INTERVAL_HOURS \
           POSTCARD_NUDGE_ENABLED POSTCARD_NUDGE_REPEAT_DAYS POSTCARD_NUDGE_REPEAT_SKIPPED_DAYS POSTCARD_NUDGE_MIN_MILES \
           PROXIMITY_BANNERS_ENABLED \
           SCAN_ACTION_APP_LINKS EMAIL_APP_LINKS MOMENT_SHARE_SIMPLE CONNECTION_WALK \
           CLIP_STORE_WELCOME \
           STORE_OWNER_INTRO STORE_OWNER_TOUR PLACE_OWNER_CARD_TOP HOME_STORE_CARD STORE_WELCOME_BACK_CARD MCP_CONNECT_KEY OWNER_COASTER_CLIP \
           ORDER_CARD_CHECK ORDER_CARD_CHECK_FAILURES_PER_HOUR ORDER_CARD_CHECK_DAILY_BUDGET \
           POS_PAYMENTS SQUARE_APP_ID SQUARE_ENV STRIPE_CONNECT_CLIENT_ID CLOVER_APP_ID CLOVER_ENV \
           STORE_WEB_PAGE CHAT_POLISHED WEB_APP WEB_APP_HOSTS \
           MENU_RENDERER_URL STORE_ABOUT_FILL \
           WEB_PUSH_PUBLIC_KEY WEB_PUSH_PRIVATE_KEY WEB_PUSH_SUBJECT \
           VENUE_SIMILAR_NAME_MATCH \
           REALTIME_STREAM MESSAGE_POLL_SECONDS MESSAGE_POLL_SECONDS_NO_STREAM SSE_STREAM_SECONDS SSE_LEGACY_STREAM_SECONDS \
           TICKETMASTER_API_KEY \
           CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_AI_TOKEN \
           APNS_KEY_ID APNS_KEY_P8_B64 APNS_TEAM_ID \
           PASS_TYPE_ID PASS_CERT_PEM_B64 PASS_KEY_PEM_B64; do
    value="${!var}"
    if [ ! -z "$value" ]; then
        ENV_VARS="$ENV_VARS,$var=$value"
    fi
done

# SMTP email configuration (QR emails, venue reports, welcome emails)
if [ ! -z "$SMTP_HOST" ]; then
    ENV_VARS="$ENV_VARS,EMAIL_SERVICE=${EMAIL_SERVICE:-custom}"
    ENV_VARS="$ENV_VARS,SMTP_HOST=$SMTP_HOST"
    ENV_VARS="$ENV_VARS,SMTP_PORT=${SMTP_PORT:-465}"
    ENV_VARS="$ENV_VARS,SMTP_SECURE=${SMTP_SECURE:-true}"
    ENV_VARS="$ENV_VARS,SMTP_USER=$SMTP_USER"
    ENV_VARS="$ENV_VARS,SMTP_PASS=$SMTP_PASS"
    ENV_VARS="$ENV_VARS,EMAIL_FROM_ADDRESS=$EMAIL_FROM_ADDRESS"
    ENV_VARS="$ENV_VARS,EMAIL_FROM_NAME=$EMAIL_FROM_NAME"
    # Pool size and messages/second for the main route (SES since 2026-10-21)
    for var in SMTP_MAX_CONNECTIONS SMTP_RATE_LIMIT SMTP_FALLBACK_MAX_CONNECTIONS SMTP_FALLBACK_RATE_LIMIT; do
        if [ ! -z "${!var}" ]; then ENV_VARS="$ENV_VARS,$var=${!var}"; fi
    done
    # DKIM: the backend signs its own mail (GoDaddy won't). Base64 has no commas.
    if [ ! -z "$DKIM_PRIVATE_KEY_B64" ]; then
        ENV_VARS="$ENV_VARS,DKIM_PRIVATE_KEY_B64=$DKIM_PRIVATE_KEY_B64"
        ENV_VARS="$ENV_VARS,DKIM_SELECTOR=${DKIM_SELECTOR:-fc1}"
    fi
    # Backup route (GoDaddy mail.favcircles.com since 2026-10-21; SES is main),
    # used only when the main route refuses or is unreachable
    # (services/emailService.setupFallbackTransport)
    if [ ! -z "$SMTP_FALLBACK_HOST" ]; then
        ENV_VARS="$ENV_VARS,SMTP_FALLBACK_HOST=$SMTP_FALLBACK_HOST"
        ENV_VARS="$ENV_VARS,SMTP_FALLBACK_PORT=${SMTP_FALLBACK_PORT:-587}"
        ENV_VARS="$ENV_VARS,SMTP_FALLBACK_USER=$SMTP_FALLBACK_USER"
        ENV_VARS="$ENV_VARS,SMTP_FALLBACK_PASS=$SMTP_FALLBACK_PASS"
    fi
fi

# OpenTable link-out partnership (Directory API). OPENTABLE_ENV=sandbox|production.
for var in OPENTABLE_ENV OPENTABLE_CLIENT_ID OPENTABLE_CLIENT_SECRET OPENTABLE_REF_ID; do
    value="${!var}"
    if [ ! -z "$value" ]; then
        ENV_VARS="$ENV_VARS,$var=$value"
    fi
done

# Add Apple Shared Secret for subscription receipt validation
if [ ! -z "$APPLE_SHARED_SECRET" ]; then
    ENV_VARS="$ENV_VARS,APPLE_SHARED_SECRET=$APPLE_SHARED_SECRET"
fi

# Swarm (Foursquare) place import OAuth credentials
if [ ! -z "$FOURSQUARE_CLIENT_ID" ]; then
    ENV_VARS="$ENV_VARS,FOURSQUARE_CLIENT_ID=$FOURSQUARE_CLIENT_ID"
    ENV_VARS="$ENV_VARS,FOURSQUARE_CLIENT_SECRET=$FOURSQUARE_CLIENT_SECRET"
    ENV_VARS="$ENV_VARS,FOURSQUARE_REDIRECT_URI=$FOURSQUARE_REDIRECT_URI"
fi

# Circle advisor (LLM). ANTHROPIC_API_KEY is also read by the category
# backfill's optional LLM tier. Without both the key and the flag the advisor
# endpoint reports enabled:false and never calls the model.
if [ ! -z "$ANTHROPIC_API_KEY" ]; then
    ENV_VARS="$ENV_VARS,ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY"
fi
# Reels for You (2026-12-15): the YouTube Data API key (restricted to that
# API) for the nightly import, and the switches. REELS_FOR_YOU=false hides the
# bar on every phone; REELS_INGEST_ENABLED=0 stops the import.
if [ ! -z "$YOUTUBE_API_KEY" ]; then
    ENV_VARS="$ENV_VARS,YOUTUBE_API_KEY=$YOUTUBE_API_KEY"
fi
for REELS_VAR in REELS_FOR_YOU REELS_INGEST_ENABLED REELS_LLM_ENABLED REELS_LLM_MODEL; do
    if [ ! -z "${!REELS_VAR}" ]; then
        ENV_VARS="$ENV_VARS,$REELS_VAR=${!REELS_VAR}"
    fi
done
if [ ! -z "$CIRCLE_ADVISOR_ENABLED" ]; then
    ENV_VARS="$ENV_VARS,CIRCLE_ADVISOR_ENABLED=$CIRCLE_ADVISOR_ENABLED"
fi
if [ ! -z "$CIRCLE_ADVISOR_WEEKLY_RUNS_PER_USER" ]; then
    ENV_VARS="$ENV_VARS,CIRCLE_ADVISOR_WEEKLY_RUNS_PER_USER=$CIRCLE_ADVISOR_WEEKLY_RUNS_PER_USER"
fi
if [ ! -z "$CIRCLE_ADVISOR_MODEL" ]; then
    ENV_VARS="$ENV_VARS,CIRCLE_ADVISOR_MODEL=$CIRCLE_ADVISOR_MODEL"
fi
if [ ! -z "$CIRCLE_ADVISOR_DAILY_RUNS_GLOBAL" ]; then
    ENV_VARS="$ENV_VARS,CIRCLE_ADVISOR_DAILY_RUNS_GLOBAL=$CIRCLE_ADVISOR_DAILY_RUNS_GLOBAL"
fi

# Category tier 3 (LLM classifier for the residual 'other' tail). Read by the
# nightly sweep at POST /api/tasks/sweep-categories — never by a request path.
# Without the flag AND ANTHROPIC_API_KEY the sweep reports enabled:false and
# never calls the model.
if [ ! -z "$CATEGORY_LLM_ENABLED" ]; then
    ENV_VARS="$ENV_VARS,CATEGORY_LLM_ENABLED=$CATEGORY_LLM_ENABLED"
fi
if [ ! -z "$MAX_LLM_PLACES" ]; then
    ENV_VARS="$ENV_VARS,MAX_LLM_PLACES=$MAX_LLM_PLACES"
fi

# Oura (How Are You health): the OAuth app Wes registered at
# cloud.ouraring.com/oauth/applications. Without both, Connect Oura says
# "not available yet" and nothing else changes (services/health/ouraClient).
for var in OURA_CLIENT_ID OURA_CLIENT_SECRET; do
    value="${!var}"
    if [ ! -z "$value" ]; then
        ENV_VARS="$ENV_VARS,$var=$value"
    fi
done

# Store addresses, <slug>.favcircles.com (sites-worker/ + middleware/storeSiteHost).
# SITE_PROXY_KEY is the key the Worker also holds; without it the server ignores
# the Worker's headers. STORE_SITE_HOSTS=1 makes the store address the main one.
for var in SITE_PROXY_KEY STORE_SITE_HOSTS STORE_SITE_DOMAIN STORE_SITE_DESIGN STORE_SITE_DOMAINS ONLINE_STORES BUSINESS_CARD_BILLING; do
    value="${!var}"
    if [ ! -z "$value" ]; then
        ENV_VARS="$ENV_VARS,$var=$value"
    fi
done

# POS_TOKEN_KEY (seals stores' Square/Stripe tokens, utils/secretBox) comes
# from Secret Manager, pinned to version 1: it must never change, or every
# stored token becomes unreadable, and --set-env-vars replaces all plain env
# vars on each deploy from whichever Mac runs this (2026-12-05).
# SQUARE_APP_SECRET (Square's OAuth app secret) is there too, :latest so the
# production secret replaces the sandbox one by adding a version.
# Deploy to Cloud Run
echo -e "\n${YELLOW}Deploying to Cloud Run...${NC}"

gcloud run deploy $SERVICE_NAME \
    --source . \
    --platform managed \
    --region $REGION \
    --allow-unauthenticated \
    --set-env-vars="$ENV_VARS" \
    --set-secrets="POS_TOKEN_KEY=pos-token-key:1,SQUARE_APP_SECRET=square-app-secret:latest,STRIPE_CONNECT_WEBHOOK_SECRET=stripe-connect-webhook-secret:latest" \
    --project=$PROJECT_ID \
    --memory=512Mi \
    --min-instances=2 \
    --max-instances=100 \
    --concurrency=20 \
    --port=8080 \
    --quiet

# gcloud can crash (WaitException) or fail while the script would otherwise
# barrel on to print "Deployment complete" over an unchanged service — this
# happened 3× on 2026-08-28 when the us-central1 Cloud Build pool wedged
# (builds stuck QUEUED for an hour). Fail loudly instead.
if [ $? -ne 0 ]; then
    echo -e "${RED}❌ gcloud run deploy FAILED — the service is still running the previous revision.${NC}"
    echo -e "${RED}   Check 'gcloud builds list --region=$REGION' for stuck QUEUED builds; a fallback that${NC}"
    echo -e "${RED}   works when the regional pool is wedged:${NC}"
    echo -e "${RED}   gcloud builds submit . --tag gcr.io/$PROJECT_ID/$SERVICE_NAME:manual && \\${NC}"
    echo -e "${RED}   gcloud run deploy $SERVICE_NAME --image gcr.io/$PROJECT_ID/$SERVICE_NAME:manual --region $REGION --project $PROJECT_ID --quiet${NC}"
    exit 1
fi

# Get the service URL
SERVICE_URL=$(gcloud run services describe $SERVICE_NAME \
    --platform managed \
    --region $REGION \
    --project=$PROJECT_ID \
    --format 'value(status.url)')

if [ -z "$SERVICE_URL" ]; then
    echo -e "${RED}❌ Failed to get service URL${NC}"
    exit 1
fi

echo -e "\n${GREEN}✅ Deployment successful!${NC}"
echo -e "Service URL: ${GREEN}$SERVICE_URL${NC}"
echo -e "API Base URL: ${GREEN}$SERVICE_URL/api${NC}"

# Test the deployment
echo -e "\n${YELLOW}Testing deployment...${NC}"
HEALTH_CHECK=$(curl -s "$SERVICE_URL/" || echo "Failed")

if [[ $HEALTH_CHECK == *"Circles API"* ]]; then
    echo -e "${GREEN}✅ API is responding correctly${NC}"
else
    echo -e "${RED}❌ API health check failed${NC}"
fi

echo -e "\n${GREEN}🎉 Deployment complete!${NC}"
echo ""
echo "🔍 To view logs: gcloud run logs tail $SERVICE_NAME --project=$PROJECT_ID"