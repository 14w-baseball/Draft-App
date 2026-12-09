#!/usr/bin/env bash
# One-time set-up of v2 production (S6, D4, D5). Run by M in Google Cloud Shell, signed in
# as a project Owner, AFTER scripts/gcp-dev-setup.sh. Safe to re-run: every step skips what
# already exists. Touches neither v1 nor its database.
#
#   bash scripts/gcp-prod-setup.sh
#
# It creates, in the same project:
#   1. Firestore database `draft-prod`, next to the v1 database, with delete protection and
#      7-day point-in-time recovery (undo a bad night to any minute).
#   2. Daily backups of `draft-prod`, kept 30 days.
#   3. A private bucket for the v1 archive (scripts/archive-v1.sh), whose files delete
#      themselves after 2 years (D15).
#   4. Lets the existing `draft-deployer` account publish Firebase Hosting.
# See docs/CUTOVER.md.
set -euo pipefail

PROJECT="${PROJECT:-gen-lang-client-0337267823}"
V1_DATABASE="${V1_DATABASE:-ai-studio-2177fd45-e877-447b-b8d9-27ed5cb2af7b}"
PROD_DATABASE="${PROD_DATABASE:-draft-prod}"
ARCHIVE_BUCKET="${ARCHIVE_BUCKET:-${PROJECT}-v1-archive}"
SA="draft-deployer@${PROJECT}.iam.gserviceaccount.com"

say() { printf '\n== %s\n' "$*"; }
gc() { gcloud --project="$PROJECT" --quiet "$@"; }

say "Enabling APIs (no-op if already on)"
# firebase.googleapis.com: Hosting deploys look up the default site through it, and the
# deployer can't enable APIs itself.
gc services enable firebase.googleapis.com firebasehosting.googleapis.com storage.googleapis.com

if ! gc iam service-accounts describe "$SA" >/dev/null 2>&1; then
  echo "Service account $SA not found: run scripts/gcp-dev-setup.sh first." >&2
  exit 1
fi
LOCATION="$(gc firestore databases describe --database="$V1_DATABASE" --format='value(locationId)')"
# Firestore multi-regions have their own names; Cloud Storage calls them US / EU.
case "$LOCATION" in
  nam5|nam7) BUCKET_LOCATION="US" ;;
  eur3)      BUCKET_LOCATION="EU" ;;
  *)         BUCKET_LOCATION="$LOCATION" ;;
esac

say "1. Firestore database '$PROD_DATABASE'"
if gc firestore databases describe --database="$PROD_DATABASE" >/dev/null 2>&1; then
  echo "Already exists."
else
  echo "Creating in $LOCATION (same as the v1 database)..."
  gc firestore databases create --database="$PROD_DATABASE" --location="$LOCATION" --type=firestore-native \
    --delete-protection --enable-pitr
fi

say "2. Daily backups of '$PROD_DATABASE' (kept 30 days)"
if gc firestore backups schedules list --database="$PROD_DATABASE" --format='value(name)' | grep -q .; then
  echo "A backup schedule already exists:"
  gc firestore backups schedules list --database="$PROD_DATABASE"
else
  gc firestore backups schedules create --database="$PROD_DATABASE" --recurrence=daily --retention=30d
fi

say "3. Private archive bucket gs://$ARCHIVE_BUCKET (files kept 2 years)"
if gc storage buckets describe "gs://$ARCHIVE_BUCKET" >/dev/null 2>&1; then
  echo "Already exists."
else
  gc storage buckets create "gs://$ARCHIVE_BUCKET" --location="$BUCKET_LOCATION" \
    --uniform-bucket-level-access --public-access-prevention
fi
LIFECYCLE="$(mktemp)"
echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":730}}]}' >"$LIFECYCLE"
gc storage buckets update "gs://$ARCHIVE_BUCKET" --lifecycle-file="$LIFECYCLE" >/dev/null
rm -f "$LIFECYCLE"
echo "Lifecycle: delete after 730 days."

say "4. Let draft-deployer publish Firebase Hosting"
gc projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" \
  --role=roles/firebasehosting.admin --condition=None >/dev/null
echo "granted roles/firebasehosting.admin"

say "Done. Next (docs/CUTOVER.md): create the GitHub 'production' environment with yourself as"
echo "required reviewer, and open Hosting once in the Firebase console (Build > Hosting > Get started)."
