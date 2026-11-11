#!/bin/sh
# Sets up the basic-auth file, from either:
#  - POPPITCH_BASIC_AUTH_USER / POPPITCH_BASIC_AUTH_PASSWORD_HASH (an apr1/bcrypt hash, e.g. from
#    `openssl passwd -apr1`), or
#  - /srv/poppitch/.htpasswd in the published folder (platforms that cannot pass env vars). It is
#    linked, not copied: nginx reads it on each request, so a new password applies without restart.
# Refuses to start without one of them.
set -eu
if [ -n "${POPPITCH_BASIC_AUTH_USER:-}" ] && [ -n "${POPPITCH_BASIC_AUTH_PASSWORD_HASH:-}" ]; then
  printf '%s:%s\n' "$POPPITCH_BASIC_AUTH_USER" "$POPPITCH_BASIC_AUTH_PASSWORD_HASH" > /etc/nginx/htpasswd
  chown root:nginx /etc/nginx/htpasswd
  chmod 640 /etc/nginx/htpasswd
elif [ -s /srv/poppitch/.htpasswd ]; then
  ln -sfn /srv/poppitch/.htpasswd /etc/nginx/htpasswd
else
  echo "Basic auth missing: set POPPITCH_BASIC_AUTH_USER and POPPITCH_BASIC_AUTH_PASSWORD_HASH," >&2
  echo "or provide /srv/poppitch/.htpasswd" >&2
  exit 1
fi
# Write-only drop box for takes sent by singers (see nginx.conf /uploads/).
mkdir -p /srv/poppitch/uploads /tmp/nginx-uploads
chown nginx:nginx /srv/poppitch/uploads /tmp/nginx-uploads
chmod 700 /srv/poppitch/uploads
