#!/usr/bin/env bash
# live.sh
# Deploy helper — rsync the matching repo to the server and restart the app.
#
#   live staging  -> PLE app (staging.handihomepage.com)
#   live senior   -> PLE app (senior.handihomepage.com)
#   live dazsolar -> WordPress site (dazsolar.com)
#
# Source this and call the function:
#     source scripts/live.sh && live staging
set -euo pipefail

# SSH settings shared by all deploys. `-F /dev/null` skips the broken
# system config (/etc/ssh/ssh_config.d/*) while `-i` and host-key handling
# keep your key and first-connect behaviour intact.
SSH_OPTS=(-F /dev/null -i ~/.ssh/id_ed25519 -o StrictHostKeyChecking=accept-new)

live() {
  local site="$1"
  local src path

  if [ "$site" = "dazsolar" ]; then
    src="/home/daz/git/dazsolar/"
    path="domains/dazsolar.com/public_html/"
    rsync -avz -e "ssh ${SSH_OPTS[*]} -p 65002" \
      --exclude='.git' \
      --exclude='.gitignore' \
      --exclude='.env' \
      --exclude='.env.*' \
      --exclude='wp-config.php' \
      --exclude='wp-config-sample.php' \
      --exclude='.htaccess' \
      --exclude='.htpasswd' \
      --exclude='.user.ini' \
      --exclude='php.ini' \
      --exclude='wp-content/uploads' \
      --exclude='wp-content/cache' \
      --exclude='wp-content/wflogs' \
      --exclude='wp-content/upgrade' \
      --exclude='wp-content/languages' \
      --exclude='wp-content/ai1wm-backups' \
      --exclude='wp-content/blogs.dir' \
      --exclude='node_modules' \
      --exclude='vendor' \
      --exclude='composer.lock' \
      --exclude='package-lock.json' \
      --exclude='yarn.lock' \
      --exclude='*.log' \
      --exclude='*.sql' \
      --exclude='*.cache' \
      --exclude='.DS_Store' \
      --exclude='.idea' \
      --exclude='.vscode' \
      --exclude='build' \
      --exclude='dist' \
      --exclude='.wp-cli' \
      "$src" \
      "u247564401@82.29.191.118:${path}"
  else
    src="/home/daz/git/ple/"
    if [ "$site" = "senior" ]; then
    path="domains/senior.handihomepage.com/hbuilds/current/nodejs/"
  else
    path="domains/${site}.handihomepage.com/hbuilds/current/nodejs/"
  fi

    rsync -avz -e "ssh ${SSH_OPTS[*]} -p 65002" \
      --exclude='node_modules' \
      --exclude='.git' \
      --exclude='.env' \
      --exclude='package-lock.json' \
      --exclude='log.txt' \
      --exclude='.gtfs-cache' \
      --include='data/faq/' \
      --include='data/faq/**' \
      --exclude='data/*' \
      --exclude='pwa' \
      --exclude='cork-webview' \
      --exclude='dist' \
      "$src" \
      "u247564401@82.29.191.118:${path}"
    ssh ${SSH_OPTS[*]} -p 65002 u247564401@82.29.191.118 "pkill -f '[l]snode:.*${site}' 2>/dev/null; sleep 3; echo Restarted
"
  fi
}
