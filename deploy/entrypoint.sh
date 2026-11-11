#!/bin/sh
# Writes the htpasswd file from POPPITCH_BASIC_AUTH_USER / POPPITCH_BASIC_AUTH_PASSWORD_HASH
# (an apr1/bcrypt hash, e.g. from `openssl passwd -apr1`). Refuses to start without them.
set -eu
if [ -z "${POPPITCH_BASIC_AUTH_USER:-}" ] || [ -z "${POPPITCH_BASIC_AUTH_PASSWORD_HASH:-}" ]; then
  echo "POPPITCH_BASIC_AUTH_USER and POPPITCH_BASIC_AUTH_PASSWORD_HASH are required" >&2
  exit 1
fi
printf '%s:%s\n' "$POPPITCH_BASIC_AUTH_USER" "$POPPITCH_BASIC_AUTH_PASSWORD_HASH" > /etc/nginx/htpasswd
chown root:nginx /etc/nginx/htpasswd
chmod 640 /etc/nginx/htpasswd
