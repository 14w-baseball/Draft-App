#!/usr/bin/env bash
# One-time set-up of the v2 dev environment (S7, D5). Run by M in Google Cloud Shell,
# signed in as a project Owner. Safe to re-run: every step skips what already exists.
#
#   bash scripts/gcp-dev-setup.sh
#
# It creates, in the existing AI Studio project (v1 and its database are not touched):
#   1. Firestore database `draft-dev`, in the same location as the v1 database.
#   2. A daily backup schedule for `draft-dev` (kept 14 days).
#   3. Keyless GitHub -> Google Cloud sign-in (Workload Identity Federation) that only the
#      main branch of 14w-baseball/Draft-App can use, and a `draft-deployer` service
#      account allowed to deploy Firestore rules, indexes and TTL policies, and to wipe
#      `draft-dev` test data (that database only).
# Then it prints the 3 GitHub repository variables to add. See docs/RUNBOOK.md §1.
set -euo pipefail

PROJECT="${PROJECT:-gen-lang-client-0337267823}"
V1_DATABASE="${V1_DATABASE:-ai-studio-2177fd45-e877-447b-b8d9-27ed5cb2af7b}"
DEV_DATABASE="${DEV_DATABASE:-draft-dev}"
REPO="${REPO:-14w-baseball/Draft-App}"
POOL="github"
PROVIDER="draft-app"
SA_NAME="draft-deployer"
SA="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"

say() { printf '\n== %s\n' "$*"; }
gc() { gcloud --project="$PROJECT" --quiet "$@"; }

say "Enabling APIs (no-op if already on)"
# cloudresourcemanager: firebase deploy looks up the project number for a named database,
# and the deployer can't enable APIs itself.
gc services enable firestore.googleapis.com firebaserules.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com serviceusage.googleapis.com \
  cloudresourcemanager.googleapis.com firebase.googleapis.com firebasehosting.googleapis.com

say "Project $PROJECT"
PROJECT_NUMBER="$(gc projects describe "$PROJECT" --format='value(projectNumber)')"
echo "Project number: $PROJECT_NUMBER"

say "1. Firestore database '$DEV_DATABASE'"
if gc firestore databases describe --database="$DEV_DATABASE" >/dev/null 2>&1; then
  echo "Already exists."
else
  LOCATION="$(gc firestore databases describe --database="$V1_DATABASE" --format='value(locationId)')"
  echo "Creating in $LOCATION (same as the v1 database)..."
  gc firestore databases create --database="$DEV_DATABASE" --location="$LOCATION" --type=firestore-native
fi

say "2. Daily backups of '$DEV_DATABASE' (kept 14 days)"
if gc firestore backups schedules list --database="$DEV_DATABASE" --format='value(name)' | grep -q .; then
  echo "A backup schedule already exists:"
  gc firestore backups schedules list --database="$DEV_DATABASE"
else
  gc firestore backups schedules create --database="$DEV_DATABASE" --recurrence=daily --retention=14d
fi

say "3a. Workload identity pool '$POOL'"
if ! gc iam workload-identity-pools describe "$POOL" --location=global >/dev/null 2>&1; then
  gc iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub Actions"
fi

say "3b. OIDC provider '$PROVIDER' (only $REPO, main branch)"
if ! gc iam workload-identity-pools providers describe "$PROVIDER" --location=global --workload-identity-pool="$POOL" >/dev/null 2>&1; then
  gc iam workload-identity-pools providers create-oidc "$PROVIDER" \
    --location=global --workload-identity-pool="$POOL" \
    --display-name="Draft-App deploys" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition="assertion.repository=='${REPO}' && assertion.ref=='refs/heads/main'"
fi

say "3c. Service account '$SA_NAME'"
if ! gc iam service-accounts describe "$SA" >/dev/null 2>&1; then
  gc iam service-accounts create "$SA_NAME" --display-name="Draft-App Firestore deployer"
fi
# Deploy rules (firebaserules.admin); indexes, TTL and the database-exists check
# (datastore.indexAdmin, which has databases.getMetadata but no document reads); publish the
# v2 preview link (firebasehosting.admin); call the APIs (serviceUsageConsumer).
# Deliberately NOT datastore.viewer: that reads every document.
for ROLE in roles/firebaserules.admin roles/datastore.indexAdmin roles/firebasehosting.admin roles/serviceusage.serviceUsageConsumer; do
  gc projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" --role="$ROLE" --condition=None >/dev/null
  echo "granted $ROLE"
done
# An earlier draft of this script granted datastore.viewer; take it back if present.
gc projects remove-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" \
  --role=roles/datastore.viewer --condition=None >/dev/null 2>&1 && echo "removed roles/datastore.viewer" || true
# Deploy (dev) wipes the dev data before each deploy (RUNBOOK §1.6), so the deployer may read
# and write documents - in `draft-dev` ONLY. The IAM condition keeps it out of v1's database
# and `draft-prod`, which live in the same project.
gc projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" --role=roles/datastore.user \
  --condition="expression=resource.name == \"projects/${PROJECT}/databases/${DEV_DATABASE}\",title=draft-dev-data-only,description=Deploy (dev) wipes draft-dev test data" >/dev/null
echo "granted roles/datastore.user on database $DEV_DATABASE only"
gc iam service-accounts add-iam-policy-binding "$SA" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/${REPO}" >/dev/null
echo "GitHub ($REPO) may act as $SA"

say "Done. Add these GitHub repository VARIABLES (Settings > Secrets and variables > Actions > Variables):"
echo "  GCP_PROJECT_ID                 = $PROJECT"
echo "  GCP_WORKLOAD_IDENTITY_PROVIDER = projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/providers/${PROVIDER}"
echo "  GCP_DEPLOY_SERVICE_ACCOUNT     = $SA"
echo
echo "Then run the 'Deploy (dev)' workflow from the Actions tab (docs/RUNBOOK.md §1.3)."
