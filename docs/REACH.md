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

## 1. The host

Any Mac that can stay plugged in works (a Linux machine works too, with systemd in place of launchd). On it:

1. **Stay awake on power, and come back after a power cut.**
   `sudo pmset -c sleep 0 disksleep 0` and `sudo pmset -a autorestart 1`. A laptop used as host stays open, or
   runs closed with an external display and power (clamshell mode).
2. **Stay signed in.** The service is a per-user LaunchAgent: it runs while you are logged in. With FileVault on, a
   reboot waits at the login screen until someone signs in once; after that it starts by itself.
3. **Tailscale.** Install it, sign in to your tailnet, turn on *Run unattended*, and turn off key expiry for this
   machine in the admin console, so it never drops off the tailnet. Note its address: `tailscale ip -4`.
4. **The tools a commission uses.** Install Orca, omp and `gh`, then sign each in:
   - omp: `/login` for each provider your role map uses (see [`config/`](../config/)), and merge a role map into
     `~/.omp/agent/config.yml`;
   - `omp plugin marketplace add Mysios-Labs-inc/atelier`, then `omp plugin install atelier@atelier`;
   - `gh auth login`;
   - `orca plugin install Mysios-Labs-inc/atelier@main`, and approve it as Orca asks;
   - clone the repositories you commission work on, and add each to Orca (`orca repo add --path <folder>`).
5. **Serve Orca as a service, on the tailnet address only.**
   `orca serve service install --bind <tailscale ip> --pairing-address <tailscale ip> --refuse-public`. It writes a LaunchAgent
   that runs `orca serve --supervise`, restarts it after a crash with growing delays, and never logs a pairing link.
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

1. Install Tailscale on the phone and sign in to the same tailnet.
2. On the host, run `orca pair --mobile --address <tailscale ip>` and scan the QR code with Orca Mobile.

Orca Mobile then reaches the host's agents and terminals. In a terminal on the host, `atelier board` shows what waits
on you, the hands at work, the commissions and the measures. The browser board (`atelier board --browser`) listens on
the host's own loopback address only, so it opens on the host, not on the phone.

`orca pair devices` lists what is paired; `orca pair revoke <id>` removes a device.

## What stays private

The host listens only on its tailnet address, and `--refuse-public` makes Orca refuse public addresses in every case.
Pairing is per device and can be revoked. Your subscription sign-ins stay on the host, in omp's and Orca's own files.
