#!/usr/bin/env bash
# Exports the whole v1 Firestore database to the private archive bucket (D4). Run by M in
# Google Cloud Shell on cutover day, before anyone uses v2 in production. Read-only for v1:
# an export copies data out and changes nothing. Re-running makes another dated copy.
#
#   bash scripts/archive-v1.sh
#
# The bucket is created by scripts/gcp-prod-setup.sh (private, files deleted after 2 years).
# Restoring, if ever needed, always goes into a NEW database (docs/CUTOVER.md).
set -euo pipefail

PROJECT="${PROJECT:-gen-lang-client-0337267823}"
V1_DATABASE="${V1_DATABASE:-ai-studio-2177fd45-e877-447b-b8d9-27ed5cb2af7b}"
ARCHIVE_BUCKET="${ARCHIVE_BUCKET:-${PROJECT}-v1-archive}"
DEST="gs://${ARCHIVE_BUCKET}/v1-$(date -u +%Y%m%d-%H%M%S)"

gcloud --project="$PROJECT" --quiet firestore export "$DEST" --database="$V1_DATABASE"
echo
echo "v1 archived to $DEST"
gcloud --project="$PROJECT" storage ls "$DEST/"
