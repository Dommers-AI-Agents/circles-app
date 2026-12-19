#!/bin/bash

# Script to set up Google Cloud Scheduler jobs for Circles app
# This script creates scheduled jobs that trigger the backend API endpoints

set -e

# Configuration
PROJECT_ID="circles-app-83b67"
REGION="us-central1"
SERVICE_URL="https://circles-backend-196924649787.us-central1.run.app"
SERVICE_ACCOUNT="circles-backend@circles-app-83b67.iam.gserviceaccount.com"
TIME_ZONE="America/New_York"

# Colors for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${GREEN}🕐 Setting up Google Cloud Scheduler jobs for Circles app${NC}"
echo "Project: $PROJECT_ID"
echo "Region: $REGION"
echo "Service URL: $SERVICE_URL"
echo ""

# Ensure gcloud is configured
echo -e "${YELLOW}Checking gcloud configuration...${NC}"
gcloud config set project $PROJECT_ID

# Enable required APIs
echo -e "${YELLOW}Enabling required APIs...${NC}"
gcloud services enable cloudscheduler.googleapis.com --project=$PROJECT_ID
gcloud services enable run.googleapis.com --project=$PROJECT_ID

# Create Cloud Scheduler jobs

# 1. Daily Summary - 12:00 PM EST every day
echo -e "${GREEN}Creating daily summary job...${NC}"
gcloud scheduler jobs delete daily-summary --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http daily-summary \
  --location=$REGION \
  --schedule="0 12 * * *" \
  --uri="${SERVICE_URL}/api/tasks/daily-summary" \
  --http-method=POST \
  --oidc-service-account-email=$SERVICE_ACCOUNT \
  --time-zone=$TIME_ZONE \
  --description="Send daily summary notifications to users at noon" \
  --headers="Content-Type=application/json,X-Cloudscheduler=true" \
  --attempt-deadline=180s

# 2. Morning Discovery - 8:30 AM EST weekdays
echo -e "${GREEN}Creating morning discovery job...${NC}"
gcloud scheduler jobs delete morning-discovery --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http morning-discovery \
  --location=$REGION \
  --schedule="30 8 * * 1-5" \
  --uri="${SERVICE_URL}/api/tasks/morning-discovery" \
  --http-method=POST \
  --oidc-service-account-email=$SERVICE_ACCOUNT \
  --time-zone=$TIME_ZONE \
  --description="Send morning coffee discovery prompts on weekdays" \
  --headers="Content-Type=application/json,X-Cloudscheduler=true" \
  --attempt-deadline=180s

# 3. Lunch Discovery - 11:45 AM EST weekdays
echo -e "${GREEN}Creating lunch discovery job...${NC}"
gcloud scheduler jobs delete lunch-discovery --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http lunch-discovery \
  --location=$REGION \
  --schedule="45 11 * * 1-5" \
  --uri="${SERVICE_URL}/api/tasks/lunch-discovery" \
  --http-method=POST \
  --oidc-service-account-email=$SERVICE_ACCOUNT \
  --time-zone=$TIME_ZONE \
  --description="Send lunch discovery prompts on weekdays" \
  --headers="Content-Type=application/json,X-Cloudscheduler=true" \
  --attempt-deadline=180s

# 4. Weekend Recommendations - 5:00 PM EST Fridays
echo -e "${GREEN}Creating weekend recommendations job...${NC}"
gcloud scheduler jobs delete weekend-recommendations --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http weekend-recommendations \
  --location=$REGION \
  --schedule="0 17 * * 5" \
  --uri="${SERVICE_URL}/api/tasks/weekend-recommendations" \
  --http-method=POST \
  --oidc-service-account-email=$SERVICE_ACCOUNT \
  --time-zone=$TIME_ZONE \
  --description="Send weekend place recommendations on Friday evenings" \
  --headers="Content-Type=application/json,X-Cloudscheduler=true" \
  --attempt-deadline=180s

# 5. Engagement Reminders - 6:30 PM EST daily (users inactive today)
echo -e "${GREEN}Creating engagement reminders job...${NC}"
gcloud scheduler jobs delete engagement-reminders --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http engagement-reminders \
  --location=$REGION \
  --schedule="30 18 * * *" \
  --uri="${SERVICE_URL}/api/tasks/engagement-reminders" \
  --http-method=POST \
  --oidc-service-account-email=$SERVICE_ACCOUNT \
  --time-zone=$TIME_ZONE \
  --description="Send engagement reminders to users who were not active today" \
  --headers="Content-Type=application/json,X-Cloudscheduler=true" \
  --attempt-deadline=180s

# 5b. Educational Tips - hourly tick; tipsService delivers to each user at their
#     own local Tue/Fri noon (2×/week). Runs every hour so every timezone gets
#     served at the right local time, exactly like the daily-summary job.
#
#     NOTE: the backend's verifyScheduler requires the OIDC token to be issued by
#     circles-scheduler@ (SCHEDULER_SERVICE_ACCOUNT) with the audience set to the
#     BASE service URL (SCHEDULER_OIDC_AUDIENCE) — NOT the per-endpoint URI. The
#     shared $SERVICE_ACCOUNT above is stale (circles-backend@); the live jobs all
#     use circles-scheduler@, so this block sets both explicitly.
echo -e "${GREEN}Creating tips job...${NC}"
gcloud scheduler jobs delete tips --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http tips \
  --location=$REGION \
  --schedule="0 * * * *" \
  --uri="${SERVICE_URL}/api/tasks/tips" \
  --http-method=POST \
  --oidc-service-account-email=circles-scheduler@${PROJECT_ID}.iam.gserviceaccount.com \
  --oidc-token-audience="${SERVICE_URL}" \
  --time-zone=$TIME_ZONE \
  --description="Deliver low-cadence educational tips at each user's local Tue/Fri noon" \
  --headers="Content-Type=application/json" \
  --attempt-deadline=300s

# 6. Weekly Summary - Mondays 9:00 AM EST
echo -e "${GREEN}Creating weekly summary job...${NC}"
gcloud scheduler jobs delete weekly-summary --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http weekly-summary \
  --location=$REGION \
  --schedule="0 9 * * 1" \
  --uri="${SERVICE_URL}/api/tasks/weekly-summary" \
  --http-method=POST \
  --oidc-service-account-email=$SERVICE_ACCOUNT \
  --time-zone=$TIME_ZONE \
  --description="Send weekly activity summaries on Monday mornings" \
  --headers="Content-Type=application/json,X-Cloudscheduler=true" \
  --attempt-deadline=180s

# 7. Network Growth Alerts - Sundays 11:00 AM EST
echo -e "${GREEN}Creating network growth job...${NC}"
gcloud scheduler jobs delete network-growth --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http network-growth \
  --location=$REGION \
  --schedule="0 11 * * 0" \
  --uri="${SERVICE_URL}/api/tasks/network-growth" \
  --http-method=POST \
  --oidc-service-account-email=$SERVICE_ACCOUNT \
  --time-zone=$TIME_ZONE \
  --description="Send weekly network growth alerts" \
  --headers="Content-Type=application/json,X-Cloudscheduler=true" \
  --attempt-deadline=180s

# 8. Reengagement/Winback - Wednesdays 12:00 PM EST (users inactive 7-14 days)
echo -e "${GREEN}Creating reengagement job...${NC}"
gcloud scheduler jobs delete reengagement --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http reengagement \
  --location=$REGION \
  --schedule="0 12 * * 3" \
  --uri="${SERVICE_URL}/api/tasks/reengagement" \
  --http-method=POST \
  --oidc-service-account-email=$SERVICE_ACCOUNT \
  --time-zone=$TIME_ZONE \
  --description="Send winback notifications to users inactive 7-14 days" \
  --headers="Content-Type=application/json,X-Cloudscheduler=true" \
  --attempt-deadline=180s

echo -e "${GREEN}Creating piggy-bank-clearing job...${NC}"
gcloud scheduler jobs delete piggy-bank-clearing --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http piggy-bank-clearing \
  --location=$REGION \
  --schedule="0 * * * *" \
  --uri="${SERVICE_URL}/api/tasks/piggy-bank-clearing" \
  --http-method=POST \
  --oidc-service-account-email=circles-scheduler@circles-app-83b67.iam.gserviceaccount.com \
  --oidc-token-audience="${SERVICE_URL}" \
  --time-zone=$TIME_ZONE \
  --description="Promote pending FavCoin earns past the clearing window to confirmed (or reverse invalid ones)" \
  --headers="Content-Type=application/json,X-Cloudscheduler=true" \
  --attempt-deadline=180s

# People-you-may-know email — weekly, Tuesday 10:00 ET. New accounts following
# fewer than three people get the Discover engine's top suggestions with reasons.
echo -e "${GREEN}Creating follow-suggestions email job...${NC}"
gcloud scheduler jobs delete follow-suggestions --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http follow-suggestions \
  --location=$REGION \
  --schedule="0 10 * * 2" \
  --uri="${SERVICE_URL}/api/tasks/follow-suggestions" \
  --http-method=POST \
  --oidc-service-account-email=circles-scheduler@circles-app-83b67.iam.gserviceaccount.com \
  --oidc-token-audience="${SERVICE_URL}" \
  --time-zone=$TIME_ZONE \
  --description="Weekly people-you-may-know email to new accounts following fewer than three people" \
  --headers="Content-Type=application/json,X-Cloudscheduler=true" \
  --attempt-deadline=600s

# Unread-message emails — every 15 minutes. A message still unread an hour
# later gets one email, a day later one reminder (services/messageEmailNudge).
echo -e "${GREEN}Creating unread-message email job...${NC}"
gcloud scheduler jobs delete message-emails --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http message-emails \
  --location=$REGION \
  --schedule="*/15 * * * *" \
  --uri="${SERVICE_URL}/api/tasks/message-emails" \
  --http-method=POST \
  --oidc-service-account-email=circles-scheduler@circles-app-83b67.iam.gserviceaccount.com \
  --oidc-token-audience="${SERVICE_URL}" \
  --time-zone=Etc/UTC \
  --description="Every 15 min: email people about messages unread for an hour (one reminder a day later)" \
  --headers="Content-Type=application/json" \
  --attempt-deadline=300s

# Activity cleanup — daily. Drops "recent activity" entries older than a day
# from connection records. Was a start-up scan inside every server instance
# (capacity audit, 2026-12-09).
# Security watchdog (services/securityWatch; Wes, 2026-12-18): every hour a
# burst check; the 13:00 UTC run also checks accounts and sends the report.
echo -e "${GREEN}Creating security watch job...${NC}"
gcloud scheduler jobs delete security-watch --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http security-watch \
  --location=$REGION \
  --schedule="7 * * * *" \
  --uri="${SERVICE_URL}/api/tasks/security-watch" \
  --http-method=POST \
  --oidc-service-account-email=circles-scheduler@circles-app-83b67.iam.gserviceaccount.com \
  --oidc-token-audience="${SERVICE_URL}" \
  --time-zone=Etc/UTC \
  --description="Hourly: security watchdog burst check; daily account check and report at 13:00 UTC" \
  --headers="Content-Type=application/json" \
  --attempt-deadline=300s

echo -e "${GREEN}Creating activity cleanup job...${NC}"
gcloud scheduler jobs delete activity-cleanup --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http activity-cleanup \
  --location=$REGION \
  --schedule="20 9 * * *" \
  --uri="${SERVICE_URL}/api/tasks/activity-cleanup" \
  --http-method=POST \
  --oidc-service-account-email=circles-scheduler@circles-app-83b67.iam.gserviceaccount.com \
  --oidc-token-audience="${SERVICE_URL}" \
  --time-zone=Etc/UTC \
  --description="Daily: drop recent-activity entries older than a day from connection records" \
  --headers="Content-Type=application/json" \
  --attempt-deadline=300s

# Favvy — daily 11:30 ET. FavCircles' own account saves one publicly shared
# Charlotte place (services/favvy/dailyAction; once a day at most, 2026-12-18).
echo -e "${GREEN}Creating Favvy daily job...${NC}"
gcloud scheduler jobs delete favvy-daily --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http favvy-daily \
  --location=$REGION \
  --schedule="30 11 * * *" \
  --uri="${SERVICE_URL}/api/tasks/favvy-daily" \
  --http-method=POST \
  --oidc-service-account-email=circles-scheduler@circles-app-83b67.iam.gserviceaccount.com \
  --oidc-token-audience="${SERVICE_URL}" \
  --time-zone=America/New_York \
  --description="Favvy, FavCircles' own account, saves one public Charlotte place a day" \
  --attempt-deadline=300s

# Search index refresh — every 6 hours. Venues' search fields (name tokens,
# initials, nicknames, what-it-is words) brought up to date (2026-12-19).
echo -e "${GREEN}Creating search index refresh job...${NC}"
gcloud scheduler jobs delete search-index-refresh --location=$REGION --quiet 2>/dev/null || true
gcloud scheduler jobs create http search-index-refresh \
  --location=$REGION \
  --schedule="17 */6 * * *" \
  --uri="${SERVICE_URL}/api/tasks/search-index-refresh" \
  --http-method=POST \
  --oidc-service-account-email=circles-scheduler@circles-app-83b67.iam.gserviceaccount.com \
  --oidc-token-audience="${SERVICE_URL}" \
  --time-zone=Etc/UTC \
  --description="Every 6 hours: venues' search fields (names, initials, nicknames, what-it-is words)" \
  --attempt-deadline=300s

echo -e "${GREEN}✅ All scheduler jobs created successfully!${NC}"
echo ""
echo "View all jobs:"
echo "  gcloud scheduler jobs list --location=$REGION"
echo ""
echo "Test a job manually:"
echo "  gcloud scheduler jobs run daily-summary --location=$REGION"
echo ""
echo "View job details:"
echo "  gcloud scheduler jobs describe daily-summary --location=$REGION"
echo ""
echo -e "${YELLOW}Note: Jobs will run automatically according to their schedules.${NC}"
echo -e "${YELLOW}The service account ${SERVICE_ACCOUNT} must have permission to invoke the Cloud Run service.${NC}"