---
name: dsh-sidepanel-web
description: Use when changing, reviewing, repairing, or verifying the dsh-sidepanel-web DSH Web plugin (host routes, proxy carrier, right-sidebar tab, composer drafts) or a similar zero-dependency DSH bundle, especially across DSH 0.3.0-rc.4 and 0.4.0-rc.1 host and client API changes.
---

# Working on dsh-sidepanel-web

This skill is a short route map for contributors and coding agents. The guides
own the details; do not repeat them in pull requests.

## Read first

| You are about to | Read |
| --- | --- |
| Change or review the host, client, proxy or composer path | [Developing DSH plugins](../../docs/developing-dsh-plugins.md) and the file map in [README](../../README.md#development) |
| Decide what a test proves, or run a GUI check on a real DSH install | [Verification guide](../../docs/verification-guide.md) |
| Bump a version, edit `engines.dsh`, publish or roll back | [Maintenance workflow](../../docs/maintenance-workflow.md) and [compatibility.json](../../compatibility.json) |
| Touch state files, routes, cookies or carriers | [Architecture and operations](../../docs/usage.md) |
| Open a pull request | [CONTRIBUTING.md](../../CONTRIBUTING.md) and [SECURITY.md](../../SECURITY.md) |

## Invariants to keep

- **Zero runtime dependencies, no build step.** `lib/` is plain ESM that runs as
  shipped. Node built-ins only.
- **Declared DSH window:** `engines.dsh` is `>=0.2.1-rc.2 <0.5.0-0`; DSH
  `0.4.0-rc.1` is the current verified host and `0.3.0-rc.4` is the recorded
  baseline in `compatibility.json`. Never widen the range just to make an
  install pass; fix the code or record evidence.
- **0.4.0-rc.1 keeps the exercised surfaces.** The web runtime was checked
  with the widened window: the client still mounts in the right sidebar, the
  tab still receives `useTabInfo`/`useSessions`, and the routes keep their
  `auth: "required"` / `proxyAuth` contract. Re-read `compatibility.json` for
  what that run did not cover; the Desktop window and native carriers are
  still manual checks.
- **rc.4 host admission:** every named route registers `auth: "required"`. Only
  the proxy prefix `/api/sidepanel-web/p/` uses the `proxyAuth` selector, and it
  returns `anonymous` only for the current per-process `sidepanel_render`
  cookie compared in constant time. `denied()` is the legacy fallback for
  hosts that still expose `connection.requestRejection`; rc.4 does not.
- **rc.4 client tab props:** `sidebar.right.pane.tab` supplies `sessionId` and
  `useTabInfo`; derive `visible` from `useTabInfo().tab.visible` (flat
  `visible` is only an older-host fallback) and pass it down so hidden tabs do
  no background polling or screenshots. `workspacePath` may be absent: read the
  session `cwd` through `useSessions` for the desktop lease key. Handle
  `params.url` and `revision` in the same render.
- **rc.4 composer drafts:** call
  `conversation.createDrafts(sessionId, files, true)` (third argument
  `uploadImages`) before `inputActions.addAttachments(ids)`.
- **Single-file client mirrors:** `lib/client.js` embeds the code of
  `lib/native.js` and the URL rules of `lib/url.js`. Change both sides and let
  `npm test` prove they agree.
- **Everything registered is disposed:** use `ctx.effect` and return cleanups;
  optional slots and services (`pasteChip`, `conversation`, `sessions`) are
  best-effort and must never break the panel.
- **Dead APIs stay out:** `installSettingsSection` and `settingsNamespace` are
  gone in rc.4; the plugin's own config page uses `plugins.row.config` /
  `plugins.bundle.config` slots and the overrides file.

## Before you call it done

```bash
npm run check
npm test                 # 13 offline smokes, includes test/rc4-host-smoke.mjs
npm run verify:docs      # links, anchors, docs/script/version consistency
node scripts/compatibility.mjs --host 0.4.0-rc.1
node scripts/doctor.mjs --host-version 0.4.0-rc.1
```

Run the Chromium-backed checks when the change reaches them, and say which
ones you ran. A passing offline suite does not prove a live DSH GUI session;
the recorded 0.4.0-rc.1 evidence in `compatibility.json` covers the real web
shell on a temporary profile, not the Electron Desktop window, the webview
carrier or a real daily profile. Follow the manual checklist in the
verification guide for those surfaces and report what stayed unverified. Never put tokens, private
paths, real session data or personal data into docs, tests, issues or
screenshots.
