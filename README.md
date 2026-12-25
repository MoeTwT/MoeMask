# <img src="extension/common/icons/48.png" width="36" alt=""> MoeMask

[简体中文](README.zh-CN.md) · English · [Русский](README.ru.md) · [فارسی](README.fa.md)

MoeMask is a privacy extension for Chrome and Firefox. Set browser and OS identifiers, screen size, time zone, hardware details, fonts and language per site or group. Stabilize selected Canvas, WebGL and offline audio readings and check what a page can see.

**Desktop beta** · Chrome 120+ and Firefox 140+ · No account or telemetry. Settings stay on your device. Domain lists, third-party tracker blocking and network-based time zone checks are optional.

[Quick start](#quick-start) · [Custom groups](#custom-groups) · [Time zone lookup](#match-the-time-zone-to-your-network-exit) · [Chrome cold starts](#chrome-cold-starts) · [Domain lists](#domain-lists) · [Privacy and permissions](#privacy-and-permissions)

## Installation

Get the [latest release](https://github.com/MoeTwT/MoeMask/releases/latest). The Chrome ZIP, signed CRX and `SHA256SUMS` appear first. Once Mozilla finishes signing the unlisted Firefox build, the same release gets a Firefox ZIP, signed XPI and updated checksums.

- **Chrome** — Extract `MoeMask-chrome-<version>.zip` to a folder you plan to keep. Open `chrome://extensions`, enable **Developer mode**, select **Load unpacked** and choose the folder containing `manifest.json`. The project also signs a CRX. Your platform and browser policies determine whether you can install it directly.
- **Firefox** — Download `MoeMask-firefox-<version>.xpi`. In `about:addons`, open the gear menu and choose **Install Add-on From File**. For development, open `about:debugging#/runtime/this-firefox`, select **Load Temporary Add-on** and choose the Firefox ZIP or its extracted `manifest.json`. **Temporary installations disappear when Firefox exits.** Export your settings before switching installation methods.

You can also download build artifacts from successful [Actions runs](https://github.com/MoeTwT/MoeMask/actions). Extract the outer archive first. To build locally, run `python3 scripts/package.py` from the repository root with Python 3.12 and Node.js 24. The packages go into `dist/`.

### Automatic updates

Browser-managed updates are available from v0.2.6. Earlier packages lack an update URL. Export your configuration, then manually install a signed package that supports updates. Keep the same installation method and extension ID where possible. Avoid uninstalling first. Check the version in the toolbar popup and reload open sites after updating.

- **Firefox** — Install the Mozilla-signed XPI from [Releases](https://github.com/MoeTwT/MoeMask/releases) and allow automatic updates in MoeMask's details in `about:addons`. Firefox checks for signed updates periodically. Replace temporary ZIPs manually.
- **Chrome and Chromium** — Use the CRX signed with the same key in environments that allow self-hosted updates. On supported Linux installations, drag the new CRX onto `chrome://extensions` and confirm. The browser checks periodically. You can also click **Update** in Developer mode. Chrome on Windows and macOS usually requires store distribution or administrator policy. Some Chromium builds disable the updater.
- **Unpacked Chrome installations** — Replace the files in the original directory with the contents of the new ZIP. Check that the new `manifest.json` is at the root, then click **Reload** on the extension card. Switching to a CRX may change the extension ID. Back up your settings first.
- **Optional reminders** — Enable version reminders under **About → Updates**. Opening the popup then checks GitHub at most once every 24 hours and offers a download link. This helps with unpacked installations and Chromium builds without an updater. Reminders are off by default and independent of browser updates. Installation may still require confirmation.
- **Manual checks** — **About → Check for updates** shows the latest signed package for your browser. Signed Chrome builds also ask the browser to check when a newer release exists. Browser policy, network conditions, update intervals and open extension pages can delay installation. Firefox handles updates in its Add-ons Manager.

The browser reads the [Chrome XML](https://raw.githubusercontent.com/MoeTwT/MoeMask/updates/chrome.xml) or [Firefox JSON](https://raw.githubusercontent.com/MoeTwT/MoeMask/updates/firefox.json) feed on GitHub and downloads signed packages from GitHub Releases. Each feed updates independently, so Firefox users can still install the previous release while signing is pending. GitHub sees the connection's source IP. The browser may include your extension ID, version and platform. MoeMask sends no groups, site lists or test results. Opening **About** alone triggers no check. Manual checks and reminders omit cookies.

## Quick start

**Temporary sign-in (v0.7.2)**. If a sign-in box is blank and the current profile restricts frames or connections, open the popup and choose **Temporary sign-in → Allow for 5 minutes and reload**. This relaxes MoeMask’s document policy for the exact scheme, host and port in this tab. Embedded pages and cross-origin connections can load. Static reading also lets scripts run and forms submit. Third parties may see your IP. Site policies, fingerprint settings, worker restrictions and third-party blocking still apply and may prevent some sign-ins.

Choose **Restore and reload now** after signing in. Leaving this origin, closing the tab or reaching the five-minute limit ends the exception for future loads. Reload already open documents to restore their restrictions. The timer leaves forms intact. Saved rules and cookies are unchanged by this control.

From v0.7.1 browser presets match the installed engine. Chromium uses Chrome 158 and Firefox uses Firefox 161. Importing a profile from the other family keeps the saved settings but automatically uses the matching preset for page scripts and request headers. A preset cannot replace Blink or Gecko. To retain the actual browser version, leave both browser and OS native. Reload existing tabs after updating.

**Choose your interface language.** From v0.6.6, MoeMask opens in English by default. Use **Interface language** at the top of Settings to switch between English, Simplified Chinese, Russian and Persian. Save pending edits first. Confirming the switch reloads Settings and discards unsaved changes. Reopen the popup or reload other extension pages to see the new language.

Your interface language stays on this device. It leaves the language websites see unchanged. To change that separately, set **Request language** for a group or site.

1. Open a regular web page and click the mask in the toolbar. Choose a group such as **Daily** or **Reading**, then grant access to the current host. For sensitive sites, configure and authorize rules in Settings **before** visiting. Requests already sent cannot be recalled.
2. Open **Settings → Group preferences**. Expand **Fingerprint preferences**, choose the values you want and save. A site can inherit each group setting, override it or use the browser's native value. For example, a group can report eight logical processors while one site reports four.
3. Under **Fingerprint protection**, choose **Stable per site** or **Stable per group**. The **Strict protection** button disables several APIs and can interfere with sign-in, video or editing. Restore individual features for sites that need them.
4. In **Site rules**, select **Domain and all subdomains** for `example.org` to include `www.example.org` and `a.b.example.org`. You can add an exact **Native** exception for `login.example.org`. Exact-host and subdomain-only rules keep their existing scopes. Wildcards cannot cover public suffixes or shared hosting roots.
5. In **WebRTC**, you can restrict non-proxied UDP. Firefox also lets you disable peer connections. These settings apply to the entire browser profile and may affect calls. Choose **Browser managed** to release control.

**Reload open pages after saving, switching groups, revoking permissions or restoring native values.** Check the popup to see which rule matched. To try the [sample configuration](docs/example-v1.json), export a backup first. Importing replaces groups and site rules. Site permissions stay separate, so imports cannot grant access and deleting a rule leaves any grants in place.

### Custom groups

From v0.6.4, choose **New group**, name it, configure its preferences and click **Save groups**. You can have **32 groups in total**, including the two built-in groups. Both built-ins can be renamed. Saved groups appear in the toolbar popup, site rules, domain lists, default protection and time zone settings.

To delete a custom group, first reassign any site rules, domain lists, default protection or time zone checks that use it. Click **Delete group**, then **Save groups**. **Undo changes** discards unsaved group edits. Importing a backup cannot remove a group still used by separately stored settings. Renaming a group preserves its identity and stable media adjustments.

## Font exposure and cross-group requests

- Under **Fingerprint protection → Font fingerprinting**, select **Restrict local font probing** for a group or site, save and reload. This is independent of the body font. Strict presets also limit local fonts. Scripts lose access to local font enumeration where available and to JavaScript font loads using `local()`. Canvas text falls back to generic or page-declared fonts. Charts and editors may render differently.
- Open **Fingerprint check**, choose an authorized tab and start a check. The report compares eight names in the extension and on the page via local loads and text width. It sends no baseline or font list to the page. An alias can produce a match. A negative result cannot rule out detection through CSS, layout, workers or unprotected frames.
- **Cross-group request isolation** is opt-in and needs access to all HTTP and HTTPS sites. It blocks third-party subrequests between different groups, including embeds. Direct visits, same-site traffic, native exceptions and ungrouped sites stay outside this policy. Only a grouped default joins isolation. The browser matches the immediate initiator as a domain tree, so exact source rules cover descendants and subdomain-only source rules include the apex. Targets use the normal rule scope. Tracker exceptions do not override isolation.
- Put trusted assets in the same group if login or playback fails. If the browser rejects a large rule set, check the settings warning. Previous blocks may still apply. Isolation does not change routing, separate cookies or guarantee a single public IP.

## Match the time zone to your network exit

Chrome and Firefox can use a time zone lookup service for **multiple groups and unmatched sites**. This is off by default. Importing a configuration does not enable network checks.

In v0.7.0, all selected groups share one lookup result. Select groups that actually use the same exit. To keep one group fixed, leave it unchecked. A previously saved single group stays selected after the upgrade.

For unmatched sites, choose **Default protection → Follow group** to inherit a selected group's full profile. To override only the time zone, first enable a default mode, then check **Use the exit time zone for unmatched sites independently of their group**. This also works with stable media and strict modes. Disabling default protection pauses this override. A manual site rule or domain list always takes precedence.

1. Give each selected group a fixed time zone to use as a fallback and save it. Other groups keep their own settings.
2. Under **Follow exit time zone**, select the groups and enter one to four trusted HTTPS endpoints on different hosts, one per line. New installations have no prefilled provider. Upgrading keeps your existing address. Click **Save and check** and grant access to the selected hosts.
3. After changing networks, use **Check now** or choose **Fingerprint preferences → Recheck exit time zone** in the popup. Reload existing pages after the result changes. Explicit site settings, including the system time zone, take priority. Lists and default protection that inherit the group also inherit its time zone.
4. Disable automatic checks to restore the saved time zones and clear the local check settings and cache. You can revoke the endpoint permissions separately.

### Host your own lookup service

[Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/MoeTwT/MoeMask/tree/main/worker) · [Worker setup and privacy notes](worker/README.md)

Deploy the bundled Worker in your own Cloudflare account. Check that the root URL returns a single time zone, then paste that URL into the lookup field. One endpoint is enough. Cloudflare sees the connecting IP. The Worker returns only the time zone, calls no external lookup API and writes no application logs. The URL is public and your hosting plan’s limits and fees apply.

Endpoints must use the default HTTPS port and have no credentials, query string or fragment. Redirects are rejected. Return an IANA time zone name as plain text, such as `Asia/Tokyo`, or a JSON object such as `{"timezone":"Asia/Tokyo"}`. Supported fields include `timezone`, `time_zone` and `location.timezone`, with an optional nested `id` or `name`. The response limit is 16 KiB.

MoeMask checks on save, on request and roughly every 30 minutes. Startup and extension updates skip recent checks. Each check contacts **at most one** authorized host, rotating through the available sources. HTTP 429 or 503 pauses that source for at least 30 minutes and honors longer `Retry-After` values. Sleep can delay checks. Each provider you use can see the connection IP and request headers. MoeMask omits cookies, browsing URLs and rules, and does not store the IP.

**The result reflects the route to the lookup service.** Make sure the service uses the same network exit as the sites in the group. Different routes, multiple exits and inaccurate location databases can produce inconsistent results. MoeMask does not read proxy settings or switch routes. It starts with the last successful result and keeps it if a check fails. Check the timestamp before relying on a cached result. Until the first success, it uses the group's fixed zone or UTC if unset.

If Cloudflare rejects the repository URL, expand **Invalid repository URL? Copy the Worker code instead** in the time zone settings (v0.6.5+). Use **Copy Worker code** to copy the bundled source. Create a Hello World Worker in Cloudflare, replace its entire example in **Edit code**, deploy and check the logging settings. This route works without Git integration.

## Default protection

**Settings → Default protection** controls sites without a matching rule. It starts in native mode, even if you previously granted access to all sites.

| Mode | Behavior on unmatched sites |
| --- | --- |
| Keep native | Leaves site preferences unchanged. Global WebRTC and tracker settings still apply. |
| Follow group | Inherits all current and future preferences from that group, including its identity for cross-group warnings. |
| Stable media per site | Adjusts selected Canvas, WebGL and audio readings per hostname. Keeps native browser, OS and language values. |
| Strict protection | Restricts local font probes and Client Hints, blocks new workers and frames, and restricts connections to the same origin. This can disrupt sign-in, payments and video. |

The order is **manual rules → domain lists → default protection**. An explicit native rule excludes a site from default protection. The popup and local fingerprint check show the source of a match. Standalone media and strict modes have no group identity. Frames and resources match their own destinations, so an external CDN may still get default protection when the main site has a native exception.

Enabling default protection requires access to all HTTP and HTTPS sites. Granting it may also activate other features awaiting those permissions. Revoking all-site access pauses default protection until access returns. To turn it off permanently, choose **Keep native**, save and review unused permissions. The choice stays local and outside configuration backups. If it follows a group, importing new preferences for that group will change the result.

Browser-internal and restricted pages may be exempt. Hosts such as IPv6 literals that cannot be entered as site rules may still match browser-wide rules.

### Rotate default media fingerprints

From v0.6.3, **Default protection → Media fingerprint rotation** offers **24 hours, 3 days or 7 days**. Rotation is off by default. Choose stable media per site, strict mode or a group with at least one stable media setting.

- Only unmatched sites rotate. Canvas, WebGL and audio keep their per-site or per-group scope. Explicit rules and lists keep their existing readings. Native and disabled APIs, UA, OS and time zone settings stay unchanged.
- Enabling rotation or changing the interval produces new readings immediately for newly loaded documents. The clock starts when you save. Saving the same settings again preserves the schedule. Disabling rotation restores the original stable adjustments.
- A day is 24 hours. Closed-browser time counts. Open pages keep their readings until reloaded. Each document computes its interval locally, without a network check or periodic script registration. Changing the system clock can affect rotation. Changing the displayed time zone cannot. The schedule stays out of exports.

Rotation leaves cookies and signed-in sessions intact.

### Chrome cold starts

Chrome can send a request or run an early page script before extension rules take effect, **even on ordinary HTTPS sites**. This can expose native headers or fingerprint values when restoring tabs, opening external links or starting Chrome directly on a site.

For sensitive first visits, copy the MoeMask startup page URL ending in `startup.html` under **Settings → Chrome startup page**. Under **Chrome Settings → On startup → Open a specific page or set of pages**, make it the **only** startup page. Start Chrome, wait for MoeMask to verify the configured protection and enter a full HTTP or HTTPS URL in the form. MoeMask rechecks before opening it. If verification fails, review permissions and rules, then retry.

This check applies only to navigation through that page. It cannot delay other tabs or external links. Only authorized destinations covered by your rules receive their configured protection. MoeMask does not save the address you enter.

## Separate identities and warn before switching groups

**Groups share cookies, login sessions, local storage and network access.** For separate work and personal identities, create separate browser profiles with separate sign-ins and sync settings. Use the profile menu in Chrome or `about:profiles` in Firefox. Different profiles can still share an IP address and hardware characteristics.

**Firefox containers** can separate some site data. Open a tab in the target container in the current window, return to a regular web page and select **Open in Firefox container** in the popup. After granting permission, choose by tab position and container number. MoeMask opens the current origin's home page in a new tab. It keeps the port and drops credentials, paths, queries and fragments. The original tab and session stay open. Only other containers already open in the same window are available. Private windows are excluded. The target container may already have a signed-in session. Extension rules and network routes can be shared.

Under **Settings → Identity separation and link warnings**, enable warnings for cross-group links and optionally for ungrouped or partially authorized destinations. Both are off by default. After an authorized, grouped top-level HTTP(S) page loads, hovering over, pressing or focusing an external link triggers a local check. Only the destination hostname goes to the extension's background process. The current document caches up to 64 results. You may also see a prompt if the check is still pending when you click. Cancel stops that ordinary click. Confirm lets the browser handle the original link.

Warnings cannot cover script navigation, address-bar entries, forms, prefetches, redirects, context menus, frames or early clicks. Sites can interfere, and browsers may suppress prompts. Reload after changing settings. Use separate profiles when you need to keep sessions apart.

### Group privacy templates

Expand **Privacy templates**, preview a template, apply it to the form, review the settings and save the group. A template replaces the group's fingerprint protection fields. Sites that inherit those fields will change. Site overrides, UA, hardware, language and font preferences remain intact. Global WebRTC, tracker blocking and link warnings have separate controls. Applying a template requests no additional permissions.

| Template | Group preferences | Compatibility |
| --- | --- | --- |
| Standard | Stable Canvas, WebGL and audio readings per site. Client Hints follow fingerprint preferences. | Allows workers and keeps the site's resource policy. |
| Enhanced | Adds Client Hints restrictions and allows only same-origin frames. | May disrupt third-party sign-in, verification challenges and video. |
| Strict | Keeps stable media per site, restricts local font probes, Client Hints and new workers, blocks frames and limits connections to the same origin. | May affect editing, payments and calls. Existing workers, cross-origin images and scripts may still work. |

## Protection status and recovery

The toolbar badge summarizes rule status across the browser profile. **OK** means the enabled rules are ready, **!** means some protection needs attention, and **×** means site preferences failed to load. A blank badge indicates no protection is active. The popup shows the current site's match, the actual WebRTC settings and what controls them. The badge cannot confirm that a particular page reloaded or which headers reached a server.

MoeMask checks the browser's stored request rules and page scripts after updates. On failure it tries to restore previously verified preferences that still have permission and remain in scope. It skips removed rules, native exceptions and revoked sites. Recovery records keep checksums for large lists, so replaced contents may be unavailable. Request rules and scripts update through separate APIs and can briefly disagree. If a warning appears, review grants and rule counts, save again and reload the site.

## Third-party tracker blocking

Under **Settings → Third-party tracker blocking**, review the bundled list and click **Enable blocking**. This is off by default. It needs access to all HTTP and HTTPS sites, which can activate other rules awaiting access. After disabling blocking, review retained permissions in Settings.

- The browser blocks matching third-party subresources and frames before sending requests. Direct visits, same-site traffic, first-party forwarding, unlisted destinations, restricted pages and some background requests can still transmit information.
- Enter one domain per line in **Extra targets** or **Initiator exceptions**. Each entry includes its subdomains. Each field accepts up to 500 entries. For example, block `metrics.example.org` or exempt requests initiated directly by `shop.example.net`. A frame can initiate its own requests. Save changes and reload.
- Blocking applies across the profile, including sites set to Native. Exceptions affect only these blocking controls. Other privacy settings and the site's content security policy still apply. If sign-in, payments, challenges or video fail, disable blocking and reload to identify the cause before adding a narrow exception.
- Matching happens locally. Bundled entries ship with extension updates. MoeMask keeps no request history. Custom targets and exceptions stay outside regular configuration exports.

### Third-party resources and request analysis

You can restrict **third-party scripts** and **third-party frames** independently. Both controls are off by default. Enabling either extends blocking beyond the list. The browser compares the immediate initiator with the destination. Same-site subdomains may still load. These controls leave inline scripts, existing workers and already loaded resources alone.

Prefer **paired exceptions**. Enter `shop.example.org login.example.net` on one line to allow requests from the first domain to the second, including subdomains on both ends. Add up to 100 pairs. Each pair applies to list blocking and both resource restrictions. A frame that sends its own requests may need another pair. Use a broad initiator exception only when you want to allow all third-party requests from that site.

For troubleshooting, open **Request analysis** in the popup, select an authorized tab and start analysis. Grant the optional permission, return to the target tab and reload it. MoeMask counts requests by resource host and type. It discards URL paths, query strings, headers, bodies and cookies. Closing the analysis page clears results. Analysis stops on an origin change, tab closure, permission change, two minutes of activity or 500 distinct combinations. You can revoke observation permission at the bottom of the analysis page. Cached, blocked, unauthorized or background requests may be missing. Counts cannot establish whether a specific tracker succeeded or a request was blocked.

## Domain lists

A site can load fonts, video and API responses from unrelated domains. A rule for `example.org` cannot cover fonts from `cdn.example.net`. Put both domains in a list to apply the same group preferences.

1. Go to **Settings → Domain lists → Add list** and select a group.
2. Choose a local file or select an online category, enter its name and review the download URL.
3. Load the preview, search for domains and review skipped entries, coverage and permissions. Choose **Grant access and apply**, wait for completion and reload open pages. To update, choose **View / reassign** and load a fresh preview. Deleting a list leaves host permissions in place.

Domain lists select privacy preferences. They leave network routing and third-party blocking to separate controls. UA and request language follow the **destination domain** for authorized navigations and resources, including fonts, images, scripts and APIs. Frame settings also govern frame navigation. The browser may require access to the initiator. Cached files might never make a new request. To inspect headers, disable the browser cache and reload.

- **Priority.** Manual rules win. Within each layer, an exact host wins first, then the longest matching suffix. For identical list scopes the most recently applied list wins. The popup identifies the matching list. Missing permissions pause the entire affected list.
- **Formats.** Import text `.list` files, simple YAML domain lists, `DOMAIN`, `DOMAIN-SUFFIX` or compiled MoeMask `.mmr` files. A bare host matches only itself. `+.example.org` includes the domain and all subdomains. Unsupported entries are skipped. IP rules are unsupported.
- **Downloads and storage.** Manual downloads need permission for `raw.githubusercontent.com`. GitHub sees the requested category and source IP. Lists stay local, update manually and are excluded from regular exports. Store up to 24 lists totaling 5 MB and 200,000 entries. A list with more than 80 entries requires access to all HTTP and HTTPS sites. New imports skip recognized public and shared-hosting suffixes by default. The preview lets you restore them individually, check overlaps between groups and see which other rules the grant might activate. Use only sources you trust.
- **Speed and browser limits.** MoeMask indexes exact hosts and suffixes locally. The browser handles declarative request rules. Large custom lists can take tens of seconds to register in Chrome. Browsers limit rule counts and regular expression sizes. Try a smaller category if registration fails.
- **Chrome acceleration.** With access to all sites, Chrome can speed up lists that closely match `cn-domain.mmr` or `geolocation-no-cn.mmr`. Each eligible [bundled dictionary](extension/chrome/fast/NOTICE.txt) shard needs at least 90% coverage of its domain trees. MoeMask registers by top-level domain and uses a local binary search early in page loading. Other sites under that suffix may run the check. Only matching domains receive the group's settings. Manual exceptions, new domains and exact matches are handled separately. The dictionaries enable no groups on their own.
- **Chrome startup with large lists.** When a list has at least 1,000 rules, top-level HTTP(S) GET navigations that need page scripts may pause on a local extension page during startup. MoeMask verifies saved settings, list digests, permissions and browser registrations before continuing. The destination stays in the local URL fragment. MoeMask neither records nor uploads it. Navigation resumes without the original referrer, which may affect sites that check it. Once the session is ready, navigation proceeds directly. This cannot protect requests made before extension rules load, frames or POST requests. Forms are never replayed.

### Compile and reuse lists

Extract `MoeMask-domains-<date>.zip` from Releases and import the `.mmr` files you need. Start with a small service list. For overlapping lists, apply broad categories first and specific services last. An advertising category only assigns preferences. Use tracker blocking to block requests. Domain snapshots update independently from the extension.

Choose **Export .mmr** from a preview without granting host permissions, or export a saved list. On another device, open the file, check its scope, select a group and grant access. The file contains recoverable domains and match scopes. Keep it private.

MoeMask compiles and saves lists locally when applied. Legacy text lists still work and convert on the next successful save. At startup the extension validates and expands compiled records, skipping text parsing. Browser registration and quota limits still apply.

The [offline compiler](scripts/compile-list.mjs) requires Node.js 24 with no additional packages. These examples convert text and MRS v1 domain files into separate outputs.

```sh
node scripts/compile-list.mjs example.list example.mmr
node scripts/compile-list.mjs example.mrs converted.mmr
```

Import `.mmr` directly in the browser. Convert `.mrs` offline first. The compiler rejects IP lists, single-level wildcards and subdomain-only rules it cannot represent faithfully. Check the reported skipped and duplicate counts. Existing output files are never overwritten.

## Reduce what websites can collect

- **Configure first.** Set up permissions and site rules before visiting. Use separate browser profiles to keep accounts, cookies, site data and registered services apart.
- **Check platform hints.** Since v0.2.4, setting a browser, OS, screen or memory value also restricts Client Hints, including for existing rules. Select macOS, reload and inspect fresh requests in the browser's Network panel. Authorized matching requests should omit `Sec-CH-UA-Platform` and `Sec-CH-UA`. The local check should report `userAgentData` as unavailable on the target page. To restore native behavior, reset the linked preferences and the independent Client Hints control.
- **Check frames separately.** Authorized frames match their own URLs by default. Choose **Top-level page only** to narrow page script coverage. Block frames on sites that work without them or restrict new workers on sites you distrust. Existing services, unauthorized destinations and special frames can still expose native values.
- **Use the least disruptive network controls.** Under **Fingerprint protection → Network and scripts**, the default follows the site's policy. **Same-origin connections only** restricts cross-origin fetch, XHR and WebSocket requests. Third-party scripts, fonts and images may still load. Some APIs and video may fail.
- **Try static reading for articles.** An additional content security policy blocks page scripts, frames, new workers, network connections and form submission. It permits same-origin images, fonts and styles, plus inline styles and data images. Script-dependent pages may appear blank. Navigation, some resource loads, cookies and existing services remain available. Restore the site's policy and reload to undo this mode.

MoeMask cannot hide your network exit, browser engine or signed-in identity. Sites can detect modified APIs. Unusual combinations of settings may make you easier to identify.

## Local fingerprint check

Open **Fingerprint check** from the popup or Settings, choose an environment and click **Start check**. The local extension environment shows readings without site preferences. An authorized web tab shows what its top-level scripts can see. Reload that tab first if you changed any rules.

The report compares your target settings, rule status and measured values. It checks UA against browser engine and major version, language against `Intl`, and screen dimensions against CSS. It also shows platform, time zone, hardware and Client Hints. For mismatches, check permissions and reload before testing again.

- MoeMask examines up to the first 16 direct frames and compares readable same-origin HTTP(S) frames with the top page. It creates no frames and skips cross-origin and blank frames.
- Worker checks inspect exposed constructors and service worker control status. They do not start workers or measure values inside them.
- Canvas, WebGL 2 and offline audio each get two samples. Matching digests only show that the readings repeated in this run. Compare sites with the same browser, environment and test inputs. Device or browser restrictions may make WebGL 2 unavailable.

MoeMask does not upload or persist results, sample existing page canvases or access the microphone. Sites can observe the calls, log them or interfere with results. This check cannot verify HTTP headers, the network exit or worker internals.

## Stable media fingerprints

Media protection is off by default. Each site can override its group. The two stable modes change only Canvas, WebGL and Web Audio settings.

- **Stable per site** uses the matching rule and actual hostname. Subdomains under one rule can get different adjustments. Port, path and protocol have no effect. Switching rules can change the result.
- **Stable per group** shares adjustments within a group. Renaming the group preserves them. Sites in the same group may find it easier to link visits.
- **Strict protection** enables the seven restrictions listed below and leaves **Network and scripts** unchanged. It may disrupt sign-in, maps, games, audio or exports.

MoeMask generates a random key locally and keeps it separate from your configuration. Adjustments normally survive reloads and restarts. Reinstallation, clearing extension data or importing settings in another browser can produce different results. Exports exclude the key.

| API | What stays available and what changes | Limits |
| --- | --- | --- |
| Canvas | Keeps drawing intact. Slightly adjusts common 8-bit pixel reads and exported copies such as PNGs. | Can affect precise image work and large exports. Transparent pixels, floating-point data, video streams and some bitmap paths are outside coverage. |
| WebGL | Keeps 3D rendering. Adjusts common 8-bit RGBA array reads and returns ordinary vendor and renderer values for detailed GPU queries. | Drivers, shaders, extensions and hardware capabilities vary. GPU buffers and WebGPU are outside coverage. Enable Canvas protection for canvas exports. |
| Web Audio | Keeps live playback and recording interfaces. Slightly adjusts offline rendering samples and floating-point analyser data. | Byte analysis and silence stay native. Use native values for precise offline audio editing. |

**The adjustment is stable.** Final digests also depend on hardware, browser version, input, built-in privacy features and site code. Sites may detect the adjustment or still correlate underlying features.

## Strict protection coverage

| Control | Effect | Limits and compatibility |
| --- | --- | --- |
| Font fingerprinting | Limits local font queries and named font measurements in supported page scripts. | CSS, layout and workers can still expose fonts. |
| Client Hints | Restricts `navigator.userAgentData` and high-entropy values. Removes common UA, device memory and size hints plus negotiation headers such as `Accept-CH` and `Critical-CH`. | Rules follow the request destination and include authorized subresources. Third parties and requests without initiator access may escape coverage. Absent Firefox APIs stay absent. |
| Worker | Restricts new Workers, SharedWorkers and service worker registration. Adds a `worker-src` policy. | Existing workers and registrations remain. Offline functionality and background computation may break. |
| iframe | Matching frames get preferences based on their own URLs. Same-origin-only and blocked frames also use `frame-src`. | Third-party access requires permission. Blank pages, `srcdoc` and cache restores may behave differently. Blocking can affect sign-in, challenges or video. |
| Canvas | Restricts 2D pixel reads and common export paths on regular and offscreen canvases. | Drawing and text measurement remain. Screenshots, editing and exports can break. |
| WebGL | Blocks creation of WebGL and WebGL 2 contexts. | Can affect maps, games and 3D content. WebGPU stays available where supported. |
| AudioContext | Blocks creation of live and offline Web Audio contexts. | Can affect recording and effects. Ordinary media playback outside Web Audio can still work. |

Additional content security policies (CSP) apply alongside the site's own policy. Page scripts may detect the restrictions. If a large ruleset exceeds browser quotas and the popup reports failure, reduce the rule count and check again.

## Fingerprint preference coverage

New preferences start with native values. Older configuration exports remain importable. Browser and OS presets are linked. Selecting just one makes MoeMask infer the other from the current desktop environment when possible. Select both for a specific combination. The popup shows target values. A registered script means the browser accepted it. Other information may still reveal your environment.

| Preference | Coverage | What can stay native or visible |
| --- | --- | --- |
| Browser and OS | Chrome 158 or Firefox 161 on Windows, macOS or Linux. Adjusts matching User-Agent headers and primary `navigator` identifiers. | Browser engine, unauthorized resources, existing workers and unprotected frames. |
| Screen resolution | Ten presets for screen width, height and available dimensions. | Window size, viewport, CSS media queries and device pixel ratio. |
| Display time zone | Fixed or exit-based. Covers default `Intl.DateTimeFormat`, common local `Date` reads and formatting, UTC offset and daylight saving time. | Explicit zones, timestamps and UTC stay unchanged. Local parsing, date-component constructors and local setters use the original time zone, which can affect calendars. |
| Hardware | Logical processor count, device memory and maximum touch points on existing APIs. | Firefox usually lacks `deviceMemory`. GPU, actual performance and touch capability remain unchanged. |
| Font and language | Top-level body styling, matching `Accept-Language` headers, `navigator.language` and a single-entry `navigator.languages`. | Installed fonts, default `Intl` locale, existing workers and account preferences. |

Scripts normally apply to regular HTTP(S) pages and matching frames. Browser restrictions, cached documents and page scripts can affect results. Use native values where compatibility matters.

## Privacy and permissions

| Permission | Purpose |
| --- | --- |
| `storage` | Saves settings locally. Review exported files for private domains before sharing. |
| `alarms` | Schedules time zone checks when enabled. |
| `activeTab` | Identifies the current site when you open the popup. |
| `scripting` | Registers bundled scripts on authorized pages and applies or removes font styles. |
| `declarativeNetRequestWithHostAccess` | Sets authorized UA and language headers, restricts hints, adds document security policies and optionally blocks third-party trackers. |
| HTTP and HTTPS host access (optional) | Applies rules to selected hosts and subdomains on all ports. Lookup services need HTTPS host access. Default protection, global tracker blocking and large lists need access to all sites. |
| `webRequest` (optional) | Temporarily counts authorized requests in a selected tab during user-initiated analysis. Blocking works without it. |
| `cookies` (Firefox, optional) | Allows MoeMask to see tab container IDs and open a tab in a selected container. MoeMask never reads or edits cookie contents. Revoke access in the popup. |
| `privacy` (optional) | Reads, sets and restores WebRTC policy. |

MoeMask does not upload browsing history. Chrome's non-proxied UDP restriction still allows some connections. Groups do not isolate cookies, IP addresses or accounts. Use separate profiles and sign-ins for separate identities.

## Development

[Design and roadmap](docs/design.md) · [Verification and releases](docs/release.md) · [Report an issue](https://github.com/MoeTwT/MoeMask/issues)

Use fictional domains and sanitized settings in reports. Leave out browsing history, account details, cookies and complete configuration backups.

The code uses the [MIT license](LICENSE). The bundled [Public Suffix List data](extension/common/psl.js) is licensed under [MPL 2.0](extension/common/PSL-LICENSE.txt) and helps reject wildcard grants for public suffixes and shared hosting roots.

## Local performance and restart tests

After packaging and installing Selenium for the smoke tests, benchmark a local `.mmr` file in a disposable profile. The first command registers the list alone. The second uses the same group for the list and default protection. Substitute `firefox` to test Firefox.

```sh
python3 scripts/benchmark.py ./sample.mmr --browser chrome
python3 scripts/benchmark.py ./sample.mmr --browser chrome --fallback personal
```

The benchmark skips broad suffixes that require extra confirmation. Initial application time runs from writing compiled rules to background acknowledgement. Status checks use the median of 11 runs. Refresh and group rename times each use five runs. Results in milliseconds include browser registration time and do not measure per-request delay. Initial persistent registration of large lists in Chrome can take tens of seconds. A list equivalent to default protection keeps its match attribution while avoiding duplicate scripts and network rules.

On Linux, use Chrome for Testing and a matching ChromeDriver to check the first visit after a full restart. The script uses a temporary profile, pre-grants host access, loads the unpacked extension and maps test domains to a local server. Pick a domain tree actually covered by the list. Run from the repository root to check the first request, earliest script, URL parameters and fragment, native exception and default group.

```sh
python3 scripts/smoke_restart.py --mmr ./cn-domain.mmr --suffix bilibili.com --runs 3
python3 scripts/smoke_restart.py --mmr ./cn-domain.mmr --suffix bilibili.com --runs 3 --fallback reading
python3 scripts/smoke_restart.py --launch page --fallback reading --unlisted unlisted.test --https
```

Compare `--launch page` with `--launch direct` to reproduce cold-start timing differences. Direct navigation may expose native values. Local HTTPS tests use OpenSSL to generate a temporary certificate trusted only by the test profile.
