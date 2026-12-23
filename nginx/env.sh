#!/bin/sh

find /frontend -name "*.js" -exec sed -i "s|{{BACKEND_ORIGIN}}|${BACKEND_ORIGIN:-}|g" {} +
find /frontend -name "*.js" -exec sed -i "s|{{WEBSOCKET_URL}}|${WEBSOCKET_URL:-}|g" {} +
find /frontend -name "*.js" -exec sed -i "s|{{WCA_ORIGIN}}|${WCA_ORIGIN:-}|g" {} +
find /frontend -name "*.js" -exec sed -i "s|{{WCA_CLIENT_ID}}|${WCA_CLIENT_ID:-}|g" {} +

# The addresses above that are on another host, for the Content-Security-Policy
# in default.conf. Each is allowed over HTTP and as a websocket; a path such as
# /api is on the panel's own host and needs nothing.
csp_origins=""
for address in "${BACKEND_ORIGIN:-}" "${WEBSOCKET_URL:-}" "${WCA_ORIGIN:-https://www.worldcubeassociation.org}"; do
    host=$(printf '%s' "$address" | sed -nE 's#^(https?|wss?)://([A-Za-z0-9.-]+(:[0-9]+)?)(/.*)?$#\2#p')
    [ -n "$host" ] || continue
    case "$address" in
        https://* | wss://*) csp_origins="$csp_origins https://$host wss://$host" ;;
        *) csp_origins="$csp_origins http://$host ws://$host" ;;
    esac
done
cat > /etc/nginx/conf.d/csp-origins.conf <<EOF
map "" \$csp_origins {
    default "${csp_origins# }";
}
EOF

exec /entrypoint.sh
