# Security policy

## Supported versions

**0.5.7** is the current release published to npm. It adds support for DSH
0.4.0-rc.1 and declares the DSH window `>=0.2.1-rc.2 <0.5.0-0`, with the
0.3.0-rc.4 baseline retained.

| Version | DSH hosts | Security fixes |
| --- | --- | --- |
| 0.5.7 (current release) | 0.2.1-rc.2 or newer, below 0.5.0; verified on 0.4.0-rc.1 with the 0.3.0-rc.4 baseline recorded | yes (current line) |
| 0.5.6 (previous release) | 0.2.1-rc.2 or newer, below 0.4.0; verified on 0.3.0-rc.4; refused by DSH 0.4.0-rc.1 | no (superseded) |
| 0.5.5 and earlier (published releases) | 0.5.5 declares `engines.dsh` `<0.3.0-0`; refused by DSH 0.3.x with `incompatible-version` | no |

Report the affected plugin version and the DSH host version you ran. Only the
current line receives fixes; 0.5.7 is the supported published line and 0.5.6
is superseded.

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
  routes. Under DSH 0.3.0-rc.4 and 0.4.0-rc.1 every named route requires a live DSH session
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
