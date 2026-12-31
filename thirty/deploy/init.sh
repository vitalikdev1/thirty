#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077

domain=${1:-}
if [[ ! $domain =~ ^([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}$ || $domain == *.example.com ]]; then
  echo 'Pass a real DNS name without https:// or a path.' >&2
  exit 1
fi
if [[ -e .env || -e inbox.env ]]; then
  echo 'Configuration already exists. Keep existing keys and edit the files manually.' >&2
  exit 1
fi
version=$(sed -n "s/^export const TWENTY_CURRENT_VERSION = '\([^']*\)'.*/\1/p" ../../packages/twenty-server/src/engine/core-modules/upgrade/constants/twenty-current-version.constant.ts)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
tag=$(git rev-parse --short HEAD)
password=$(openssl rand -hex 32)
key=$(openssl rand -base64 32)

set -C
cat > .env <<EOF
CRM_DOMAIN=$domain
APP_VERSION=$version
THIRTY_TAG=$tag
PG_DATABASE_PASSWORD=$password
ENCRYPTION_KEY=$key
EOF
sed -e "s|^CRM_ORIGIN=.*|CRM_ORIGIN=https://$domain|" -e '/^PORT=/d' -e '/^DATABASE=/d' ../inbox/.env.example > inbox.env
chmod 600 .env inbox.env
echo "Prepared Thirty $version ($tag) for $domain."
