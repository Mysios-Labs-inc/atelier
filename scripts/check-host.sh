#!/bin/sh
# Checks that this Mac is ready to be the Atelier's always-on host (docs/REACH.md): it stays awake on power, Orca
# serves on its Tailscale address as a service that restarts itself, and the tools a commission needs are signed in.
# Prints one line per check and exits 1 when one fails. Changes nothing.
fails=0
ok() { printf '  ok    %s\n' "$1"; }
bad() { printf '  FAIL  %s\n        %s\n' "$1" "$2"; fails=$((fails + 1)); }

echo "Power"
ac=$(pmset -g custom 2>/dev/null | awk '/^AC Power:/{on=1; next} /^[A-Za-z].*Power:/{on=0} on && $1=="sleep"{print $2}')
if [ "$ac" = "0" ]; then
  ok "never sleeps on power"
elif pmset -g assertions 2>/dev/null | grep -Eq '^ *PreventSystemSleep +1'; then
  ok "kept awake by $(pmset -g assertions 2>/dev/null | sed -n 's/.*pid [0-9]*(\([^)]*\)).*PreventSystemSleep .*/\1/p' | head -n 1) (only while it runs: after a reboot, sudo pmset -c sleep 0 keeps it awake for good)"
else
  bad "sleeps on power after ${ac:-?} min" "sudo pmset -c sleep 0 disksleep 0"
fi
if pmset -g batt 2>/dev/null | grep -q 'InternalBattery'; then
  ok "has a battery for power cuts"
  if pmset -g batt 2>/dev/null | grep -q "AC Power"; then ok "plugged in"; else bad "running on battery" "plug it in: on battery it sleeps"; fi
elif pmset -g 2>/dev/null | grep -Eq '^ *autorestart +1'; then ok "starts again after a power cut"; else bad "doesn't start again after a power cut" "sudo pmset -a autorestart 1"; fi

echo "Network"
if command -v tailscale >/dev/null 2>&1 && ip=$(tailscale ip -4 2>/dev/null) && [ -n "$ip" ]; then
  ok "on the tailnet as $ip"
else
  bad "not on the tailnet" "install Tailscale, sign in, and turn on \"Run unattended\""
  ip=""
fi

echo "Orca"
install="orca serve service install --pairing-address ${ip:-<tailscale ip>} --refuse-public"
if ! command -v orca >/dev/null 2>&1; then
  bad "the orca command is missing" "install Orca, then Command palette → \"Install the orca command\""
else
  status=$(orca serve service status --json 2>/dev/null)
  if printf '%s' "$status" | grep -q '"installed": true' && printf '%s' "$status" | grep -q '"verdict": "running"'; then
    ok "orca serve runs as a service"
  elif orca status --json 2>/dev/null | grep -q '"reachable": true' && lsof -nP -iTCP:6768 -sTCP:LISTEN 2>/dev/null | grep -q '\*:6768'; then
    ok "the Orca app serves on every address: keep it open. Unlike the service it can't refuse public addresses, and on a laptop it answers paired devices on any network it joins"
  else
    bad "nothing serves Orca to other devices" "$install, or keep the Orca app open and pair once with orca pair --mobile --address ${ip:-<tailscale ip>}"
  fi
  unit="$HOME/Library/LaunchAgents/com.stablyai.orca.serve.plist"
  if [ -f "$unit" ]; then
    if [ -n "$ip" ] && grep -q "<string>$ip</string>" "$unit"; then ok "clients are pointed at the tailnet address"; else bad "clients aren't pointed at the tailnet address" "$install"; fi
    if grep -q '<string>--bind</string>' "$unit"; then bad "the service is pinned to one address and stops if it starts before that address is up" "$install"; fi
    if grep -q '<string>--refuse-public</string>' "$unit"; then ok "the service refuses public addresses"; else bad "the service may accept public addresses" "$install"; fi
  fi
  if orca plugin list 2>/dev/null | grep -Eq '^mysios-labs-inc\.atelier .* running '; then ok "the Atelier engine runs"; else bad "the Atelier engine isn't running" "orca plugin install Mysios-Labs-inc/atelier@main (then approve it)"; fi
  devices=$(orca pair devices --json 2>/dev/null | grep -c '"deviceId"')
  if [ "${devices:-0}" -gt 0 ]; then ok "$devices paired device(s)"; else bad "no phone or Orca paired" "orca pair --mobile --relay (or --address ${ip:-<tailscale ip>})"; fi
  if orca auth status --json 2>/dev/null | grep -q '"state": "signed-in"'; then ok "signed in to Orca: phones paired through the relay reach this Mac"; else ok "not signed in to Orca: phones reach this Mac on the tailnet or LAN only"; fi
fi

echo "Tools"
if command -v omp >/dev/null 2>&1; then ok "omp $(omp --version 2>/dev/null | head -n 1)"; else bad "omp is missing" "install omp, then sign in with /login for each provider"; fi
if command -v omp >/dev/null 2>&1 && omp plugin list 2>/dev/null | grep -q 'atelier@atelier'; then ok "the atelier omp plugin is installed"; else bad "the atelier omp plugin is missing" "omp plugin marketplace add Mysios-Labs-inc/atelier && omp plugin install atelier@atelier"; fi
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then ok "gh is signed in"; else bad "gh isn't signed in" "gh auth login"; fi

echo
if [ "$fails" -eq 0 ]; then echo "Ready."; else echo "$fails check(s) failed."; exit 1; fi
