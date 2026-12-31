#!/usr/bin/env bash
# live.sh
# Deploy helper — rsync the matching repo to the server and restart the app.
#
#   live staging    -> PLE app (staging.handihomepage.com)
#   live senior     -> PLE app (senior.handihomepage.com)
#   live handi      -> WordPress site (handi.handihomepage.com)
#   live dazsolar   -> WordPress site (dazsolar.com)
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

  if [ "$site" = "handi" ]; then
    src="/home/daz/git/handi/"
    path="domains/handi.handihomepage.com/public_html/"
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
      --exclude='player' \
      "$src" \
      "u247564401@82.29.191.118:${path}"

    # player/ holds large self-hosted media that we do not want mirrored in the
    # main (non-destructive) pass above — otherwise stale files (e.g. deleted
    # sound tracks) would linger on the server forever. Mirror this subtree
    # separately with --delete so it matches the local tree exactly.
    rsync -avz --delete -e "ssh ${SSH_OPTS[*]} -p 65002" \
      "${src}player/" \
      "u247564401@82.29.191.118:${path}player/"
  elif [ "$site" = "dazsolar" ]; then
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

    # html2rss is a separate Next.js subdomain app deployed on its own via
    # html2rss/deploy.sh — never ship its build output (.next) with the main app.
    rsync -avz -e "ssh ${SSH_OPTS[*]} -p 65002" \
      --exclude='node_modules' \
      --exclude='.git' \
      --exclude='.env' \
      --exclude='package-lock.json' \
      --exclude='log.txt' \
      --exclude='.gtfs-cache' \
      --exclude='.next' \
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

# install-cron — install a daily 8am crontab entry on the server that runs the
# health report (scripts/report.js) and appends its output to report.log.
#
#   source scripts/live.sh && install-cron senior
#
# The cron line resolves the live app dir through the `current` symlink so it
# keeps working across `hbuilds/current` swaps. Safe to re-run (idempotent):
# any existing `scripts/report.js` line is removed before the new one is added.
install-cron() {
  local site="$1"
  local dir cmd
  dir="domains/${site}.handihomepage.com/hbuilds/current/nodejs"
  cmd="0 8 * * * cd /home/u247564401/${dir} && /usr/bin/node scripts/report.js >> report.log 2>&1"

  ssh ${SSH_OPTS[*]} -p 65002 u247564401@82.29.191.118 "
    ( crontab -l 2>/dev/null | grep -v 'scripts/report.js' ; echo '${cmd}' ) | crontab -
    echo 'Installed crontab entry:'
    crontab -l | grep 'scripts/report.js'
  "
}

# set-log-token — set the secret log-viewer token (LOG_SECRET_TOKEN) in the
# target host's STABLE .env that server.js actually loads. The loader reads
# (1) HANDI_ENV_FILE, (2) .env next to server.js, (3) hbuilds/.env (ONE level
# above hbuilds/versions/<uuid>/nodejs). It does NOT read hbuilds/config/.env.
#
#   source scripts/live.sh && set-log-token senior 'a-long-random-token'
#
# Idempotent: any existing LOG_SECRET_TOKEN line is replaced in place.
set-log-token() {
  local site="$1" token="$2"
  local env_file
  env_file="domains/${site}.handihomepage.com/hbuilds/.env"

  if [ -z "$token" ]; then
    echo "Usage: set-log-token <site> <token>" >&2
    return 1
  fi

  ssh ${SSH_OPTS[*]} -p 65002 u247564401@82.29.191.118 -- bash -s "$env_file" "$token" <<'REMOTE'
    set -e
    env_file="$1" token="$2"
    touch "$env_file"
    sed -i -E '/^[[:space:]]*LOG_SECRET_TOKEN=/Id' "$env_file"
    printf 'LOG_SECRET_TOKEN=%s\n' "$token" >> "$env_file"
    echo "Updated $env_file:"
    grep -E '^LOG_SECRET_TOKEN=' "$env_file"
REMOTE
}
