# Reach: an always-on host and your phone

Commissions run for hours. When they run on a laptop that sleeps or travels, hands stop with it. The fix is one
machine that stays on, with Orca serving on your private network, and every other device (your laptop, your phone)
connecting to it.

```
  laptop: Orca desktop ─┐
                        ├── Tailscale ──► host: orca serve (always on)
  phone:  Orca Mobile ──┘                   ├─ Atelier engine (Orca plugin)
                                            ├─ omp with your subscriptions
                                            └─ repos, gh, CI
```

Nothing here starts work by itself (house rule 1). The host keeps the shop open; you still start every commission.

## The simplest host: the Mac you work on

If your Mac stays plugged in at a desk most of the time, it can be the host. Everything a commission needs is already
on it, and the Orca app serves other devices while it is open: after the first pairing it listens on every address and
accepts localhost, LAN and tailnet clients (public ones only once a paired device has connected from one). What it
takes:

- `sudo pmset -c sleep 0 disksleep 0`, so it never sleeps on power, or an app that keeps it awake (`caffeinate -s`
  does too, while it runs; after a reboot it has to start again). On battery it still sleeps, and the battery covers
  a power cut. Closing the lid sleeps it unless it runs closed with an external display (clamshell mode).
- Keep the Orca app and Tailscale running.
- Pair your phone through Orca's relay or the tailnet (section 3), so it reaches the Mac away from your network too.

The cost: when you take the Mac away or it sleeps, the hands stop, and long commissions share the machine with your
own work. The app also has no `--refuse-public`, and a laptop answers paired devices on whatever network it joins,
café Wi-Fi included; pairing still keeps others out, but on a network you don't trust, quit Orca or revoke devices
you no longer use (`orca pair revoke <id>`). When that matters, move to a dedicated host (section 1).
`scripts/check-host.sh` checks either setup.

## 1. A dedicated host

Any Mac that can stay plugged in works (a Linux machine works too, with systemd in place of launchd). On it:

1. **Stay awake on power, and come back after a power cut.**
   `sudo pmset -c sleep 0 disksleep 0` and `sudo pmset -a autorestart 1`. A laptop used as host stays open, or
   runs closed with an external display and power (clamshell mode).
2. **Stay signed in.** The service is a per-user LaunchAgent: it runs while you are logged in. With FileVault on, a
   reboot waits at the login screen until someone signs in once; after that it starts by itself.
3. **Tailscale.** Install it, sign in to your tailnet, turn on *Run unattended*, and turn off key expiry for this
   machine in the admin console, so it never drops off the tailnet. Note its address: `tailscale ip -4`.
4. **The tools a commission uses.** Install Orca (update it to the current version), omp and `gh`, then sign each in:
   - omp: `/login` for each provider your role map uses (see [`config/`](../config/)), and merge a role map into
     `~/.omp/agent/config.yml`;
   - `omp plugin marketplace add Mysios-Labs-inc/atelier`, then `omp plugin install atelier@atelier`;
   - `gh auth login`;
   - `orca plugin install Mysios-Labs-inc/atelier@main`, and approve it as Orca asks;
   - clone the repositories you commission work on, and add each to Orca (`orca repo add --path <folder>`).
5. **Serve Orca as a service.**
   `orca serve service install --pairing-address <tailscale ip> --refuse-public`. It writes a LaunchAgent that runs
   `orca serve --supervise`, restarts it after a crash with growing delays, and never logs a pairing link. Don't pin
   it with `--bind <tailscale ip>`: if the service starts before Tailscale has its address, the bind fails, and after
   six failures in 15 minutes the supervisor stops until the service is installed again.
   `orca serve service status` shows it running. Quit the Orca desktop app on the host first: the service waits while
   another Orca serves the same profile. Every `orca` command on the host, plugin installs included, talks to the
   service.

Then run `scripts/check-host.sh` from this repository on the host. It checks each step above, changes nothing, and
prints the command for anything missing.

## 2. Your laptop

In Orca on the laptop, add the host: on the host run `orca pair --address <tailscale ip>`, and paste the link in
Settings → Remote Orca Servers → Add Server. Start commissions on the host from there; they keep running when the
laptop sleeps.

## 3. Your phone

Two ways; pick one.

- **Orca's relay:** no Tailscale on the phone. Sign the host in to your Orca account (`orca auth login`), run
  `orca pair --mobile --relay` on the host, and scan the QR code with Orca Mobile. The host connects out to the
  relay, so the phone reaches it from any network; the traffic passes through Orca's relay.
- **Tailscale:** the traffic stays on your tailnet. Install Tailscale on the phone and sign in to the same tailnet,
  then run `orca pair --mobile --address <tailscale ip>` on the host and scan the QR code.

Orca Mobile then connects to the host. In a terminal on the host, `atelier counter` shows what waits on you, the hands
at work, the commissions and the measures. The browser counter (`atelier counter --browser`) listens on the host's own
loopback address only, so by default it opens on the host, not on the phone.

To open the counter on the phone, turn on "Counter on your tailnet" in Settings → Plugins → Atelier. The counter then
also listens on the host's Tailscale address (port 47700 unless you change it), and a phone on the same tailnet opens
the link the Counter tab shows in Safari; bookmark it. The link keeps its token across restarts. To get a new link,
delete `tailnet-token` in the engine's data folder (`~/.atelier/<id>/`); the old link stops working on the next
setting change, when the Counter tab opens, or within two minutes. Anyone on your tailnet who has the link can act
as you do on this Mac, so share the tailnet and the link with care.

`orca pair devices` lists what is paired; `orca pair revoke <id>` removes a device.

## What stays private

Orca accepts connections only from localhost, the LAN and the tailnet, and `--refuse-public` makes it refuse public
addresses in every case. A device still needs pairing before it gets in, and pairing is per device and can be revoked.
Your subscription sign-ins stay on the host, in omp's and Orca's own files: sign in on the host itself, never copy
them from another machine.
