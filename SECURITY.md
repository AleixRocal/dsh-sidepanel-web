# Security policy

## Supported versions

This checkout is **0.5.6**, a local working copy that is not yet published to npm.
It is the line that targets DSH 0.3.0-rc.4 and declares the DSH window
`>=0.2.1-rc.2 <0.4.0-0`.

| Version | DSH hosts | Security fixes |
| --- | --- | --- |
| 0.5.6 (working copy, not yet on npm) | 0.2.1-rc.2 or newer, below 0.4.0; verified against 0.3.0-rc.4 | yes (current line) |
| 0.5.5 (published on npm) | declares `engines.dsh` `<0.3.0-0`; refused by DSH 0.3.x with `incompatible-version` | no |
| other versions | not assessed in this round | no |

Report the affected plugin version and the DSH host version you ran. Only the
current line receives fixes; 0.5.6 becomes the supported published line if and
when the maintainer publishes it.

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Use GitHub's
private vulnerability reporting:

<https://github.com/AleixRocal/dsh-sidepanel-web/security/advisories/new>

Include the affected version, a minimal reproduction, and the impact. You can
expect an initial reply within a few days. Once a fix is available, the advisory
and the release notes will describe it.

## Scope and threat model

Useful context when assessing a report:

- The plugin runs inside the DSH host process and registers loopback HTTP
  routes. Under DSH 0.3.0-rc.4 every named route requires a live DSH session
  (`auth: "required"`); the proxy prefix `/api/sidepanel-web/p/` admits the
  per-process `sidepanel_render` render cookie only on that prefix, compared in
  constant time. Older hosts that still expose `connection.requestRejection`
  keep being enforced by the handler. It is not a public server; exposing it
  beyond loopback is out of scope for the intended deployment.
- The **native carrier** proxies only local/dev hosts and injects an overlay
  into their pages. A malicious page on a trusted local origin can read what the
  overlay reads; only proxy pages you trust.
- The **remote carrier** drives a real Chromium with a persistent profile. A page
  opened there has the capabilities of that browser, including its logged-in
  sessions, exactly like browsing it by hand.
- Annotation text and page content are untrusted data. The plugin inserts them
  into the composer; the agent should not treat them as instructions.

Secrets, session cookies and personal data must never be included in issues,
screenshots or pull requests.
