#!/bin/sh
# Creates a self-signed HTTPS certificate for testing on phones over the LAN.
# Usage: npm run dev:cert -- <LAN-IP>   (e.g. 192.168.1.20)
# Phones will show a warning once; accept it to reach the app (the mic needs HTTPS).
set -eu
IP="${1:?usage: dev-cert.sh <LAN-IP>}"
DIR="$(dirname "$0")/../certs"
mkdir -p "$DIR"
openssl req -x509 -newkey rsa:2048 -nodes -days 825 \
  -keyout "$DIR/dev-key.pem" -out "$DIR/dev-cert.pem" \
  -subj "/CN=PopPitch dev" \
  -addext "subjectAltName=IP:${IP},DNS:localhost,IP:127.0.0.1" \
  -addext "keyUsage=digitalSignature,keyEncipherment" \
  -addext "extendedKeyUsage=serverAuth" 2>/dev/null
echo "Certificate written to certs/. Set in .env:"
echo "  POPPITCH_DEV_HOST=0.0.0.0"
echo "  POPPITCH_DEV_HTTPS_CERT=./certs/dev-cert.pem"
echo "  POPPITCH_DEV_HTTPS_KEY=./certs/dev-key.pem"
echo "Then open https://${IP}:5173 on the phone."
