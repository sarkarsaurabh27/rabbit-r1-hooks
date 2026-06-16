#!/bin/bash
# Configure OpenClaw Gateway for LAN binding with token auth
# Works on macOS and Linux
# Generates QR code with connection info

set -e

# Detect CLI: prefer openclaw, fall back to clawdbot
if command -v openclaw &> /dev/null; then
  CLI="openclaw"
elif command -v clawdbot &> /dev/null; then
  CLI="clawdbot"
else
  echo "Error: openclaw is not installed."
  echo "Please install openclaw first."
  exit 1
fi
echo "Using CLI: $CLI"

OUTPUT_DIR="${1:-.}"
OUTPUT_FILE="$OUTPUT_DIR/gateway-connection.png"

echo "This script will configure your gateway for LAN access:"
echo ""
echo "  1. Bind gateway to all network interfaces (0.0.0.0)"
echo "     This allows connections from other devices on your local network."
echo ""
echo "     WARNING: This is intended for home networks only."
echo "     Do not run on cloud instances where your IP is publicly accessible."
echo ""
echo "  2. Enable token authentication"
echo "     Requires a secret token to connect, preventing unauthorized access."
echo ""
echo "  3. Generate/reuse an authentication token"
echo "     A secure random token will be created (or existing one reused)."
echo ""
echo "  4. Enable insecure auth for the control UI"
echo "     Allows the control UI to connect to the gateway without HTTPS."
echo ""
read -p "Do you want to proceed with these changes? [y/N] " confirm < /dev/tty
if [[ ! "$confirm" =~ ^[Yy]$ ]]; then
  echo "Aborted."
  exit 0
fi
echo ""

# Check for existing token: env var takes priority, then CLI
if [ -n "$OPENCLAW_GATEWAY_TOKEN" ]; then
  TOKEN="$OPENCLAW_GATEWAY_TOKEN"
  echo "Using token from OPENCLAW_GATEWAY_TOKEN environment variable"
else
  EXISTING_TOKEN=$($CLI config get gateway.auth.token 2>/dev/null || echo "")

  if [ -n "$EXISTING_TOKEN" ] && [ "$EXISTING_TOKEN" != "null" ] && [ "$EXISTING_TOKEN" != "undefined" ]; then
    # Detect redacted token (e.g. "****", "[REDACTED]", "<redacted>", "__OPENCLAW_REDACTED__")
    if echo "$EXISTING_TOKEN" | grep -qiE '^\*+$|\[redacted\]|<redacted>|^__OPENCLAW_REDACTED__$'; then
      echo "Warning: Gateway auth token is redacted and cannot be read."
      read -p "A new auth token will be generated, replacing the existing one. Proceed? [y/N] " replace_confirm < /dev/tty
      if [[ ! "$replace_confirm" =~ ^[Yy]$ ]]; then
        echo "Aborted."
        exit 0
      fi
      TOKEN=$(openssl rand -hex 32)
      echo "Generated new auth token"
    else
      TOKEN="$EXISTING_TOKEN"
      echo "Using existing auth token"
    fi
  else
    TOKEN=$(openssl rand -hex 32)
    echo "Generated new auth token"
  fi
fi

# Configure gateway
$CLI config set gateway.bind lan
$CLI config set gateway.auth.mode token
$CLI config set gateway.auth.token "$TOKEN"
$CLI config set gateway.controlUi.allowInsecureAuth true

# Restart gateway to apply new settings
echo "Restarting gateway to apply new settings..."
$CLI gateway restart

# Get gateway port (default 18789)
PORT=$($CLI config get gateway.port 2>/dev/null || echo "")
if [[ ! "$PORT" =~ ^[0-9]+$ ]]; then
  PORT="18789"
fi

# Detect LAN IP addresses (all bindable IPs, excluding non-routable)
get_lan_ips() {
  if [[ "$OSTYPE" == "darwin"* ]]; then
    # macOS: Get all IPs except loopback and link-local
    ifconfig | grep 'inet ' | awk '{print $2}' | \
      grep -v '^127\.' | grep -v '^169\.254\.'
  else
    # Linux: Get all IPs except loopback, link-local, and Docker default bridge
    ip -4 addr show 2>/dev/null | \
      grep -oP '(?<=inet\s)\d+(\.\d+){3}' | \
      grep -v '^127\.' | grep -v '^169\.254\.' | grep -v '^172\.17\.'
  fi
}

# Get IPs as JSON array
IPS=$(get_lan_ips | while read -r ip; do echo "\"$ip\""; done | paste -sd ',' -)
if [ -z "$IPS" ]; then
  echo "Error: No LAN IP addresses detected (ifconfig/ip command may be missing)."
  exit 1
fi

# Create JSON payload
JSON_PAYLOAD=$(cat <<EOF
{"type":"clawdbot-gateway","version":1,"ips":[$IPS],"port":$PORT,"token":"$TOKEN","protocol":"ws"}
EOF
)

echo "Configuration complete!"
echo ""
echo "Gateway Settings:"
echo "  Bind: lan (0.0.0.0)"
echo "  Port: $PORT"
echo "  Auth: token"
echo ""
echo "LAN IP Addresses:"
get_lan_ips | while read -r ip; do echo "  - $ip"; done
echo ""
echo "Token: $TOKEN"
echo ""

# Validate payload size before QR generation (max ~2900 bytes for QR v40-L)
PAYLOAD_LEN=${#JSON_PAYLOAD}
if [ "$PAYLOAD_LEN" -gt 2900 ]; then
  echo "Error: QR payload is too large ($PAYLOAD_LEN bytes) to encode."
  echo "This usually means the auth token stored in your gateway config is invalid or corrupt."
  echo "To reset it, run: $CLI config set gateway.auth.token \$(openssl rand -hex 32)"
  exit 1
fi

# Generate QR code to terminal
echo "QR Code (scan with your r1):"
echo ""
npx --yes qrcode "$JSON_PAYLOAD" < /dev/null

# Save QR code as PNG
echo ""
echo "Saving QR code to: $OUTPUT_FILE"
npx --yes qrcode "$JSON_PAYLOAD" -o "$OUTPUT_FILE" < /dev/null

# On macOS (local session only), open the PNG automatically for easier scanning
if [[ "$OSTYPE" == "darwin"* ]] && [ -z "$SSH_CLIENT" ] && [ -z "$SSH_TTY" ]; then
  open "$OUTPUT_FILE"
fi

echo ""
echo "Connect from another device using:"
for ip in $(get_lan_ips); do
  echo "  ws://$ip:$PORT"
done
echo ""
echo "With token: $TOKEN"
echo ""

# Wait for Rabbit R1 device and auto-approve
echo "Waiting for Rabbit R1 to connect (timeout: 5 minutes)..."
TIMEOUT=300
ELAPSED=0
while [ $ELAPSED -lt $TIMEOUT ]; do
  PENDING=$($CLI devices list --json 2>/dev/null | python3 -c "import json,sys; devs=json.load(sys.stdin); print(next((d['requestId'] for d in devs.get('pending',[]) if d.get('displayName')=='Rabbit R1'),''))" 2>/dev/null)
  if [ -n "$PENDING" ]; then
    echo "Found Rabbit R1 device, approving..."
    $CLI devices approve "$PENDING"
    echo "Device approved successfully!"
    exit 0
  fi
  sleep 2
  ELAPSED=$((ELAPSED + 2))
done
echo "Timeout: No Rabbit R1 device found within 5 minutes."
