# Watchdog first-party proxy for Node.js

Serve the browser tracker and receive tracking events at one route on your domain. Native apps use just the POST route. This example uses Node.js 22+ and built-in modules.

## Mount the route

Copy `insights.mjs` into your server project. Create a site-specific proxy key in Watchdog under **Websites → Installation → First-party proxy**. Set `WATCHDOG_SITE_ID` and `WATCHDOG_PROXY_KEY` through your server's private configuration. Keep credentials out of source control, URLs, client bundles, logs and error messages.

Register the handler before body parsing, redirects or SPA fallbacks. This snippet assumes TLS ends on your Node server. Route only the exact path.

```js
import { insights } from './insights.mjs'

export async function handle(req, res, next) {
  if (req.url !== '/insights') return next()
  const result = await insights(req, req.socket.remoteAddress)
  res.writeHead(result.status, result.headers)
  res.end(result.body)
}
```

If your CDN or load balancer terminates TLS, replace the socket address with a verified visitor IP from your platform's trusted proxy configuration. Block direct bypasses and never rely on arbitrary forwarding headers. Apply rate limits, body limits and request timeouts at the edge. Enforce app authentication where needed. Restricting browser origins alone cannot authenticate callers.

After consent, include the script once in your website head.

```html
<script defer src="/insights" data-endpoint="/insights" data-site="wd_YOUR_SITE_ID"></script>
```

Native apps should send events to your HTTPS endpoint with the same public site ID. A missing Origin is valid in relaxed mode. Strict sites reject missing or unrelated origins. The proxy preserves the actual Origin when present and lets the collector enforce the policy.

## Session recording

The browser tracker follows your site's recording setting. On eligible pageviews the proxy passes through `Watchdog-Recording: check` from the collector's 202 response. The browser then checks permission. Allow `https://t.watchdog.io` for replay scripts and connections if you use a Content Security Policy.

Add `data-recording="off"` to the script to disable detection for a document. The proxy sends `Watchdog-Recording-Detection: off` to the collector and suppresses the check. Keep the tracker off private pages.

## Test and verify

Run `node test.mjs` for offline tests with a stubbed upstream. Tests cover spoofed headers, timing rows, missing configuration, origins, site mismatches, malformed input, request size, redirects and timeout handling.

On a staging site verify script GET returns 200 and POST returns 202. A 204 indicates discarded data. Check **Installation** for the proxy receipt. Only a real same-origin browser installation can establish first-party verification. Preserve the collector status and never retry a lost response automatically.

See the [wire contract](https://watchdog.io/docs/first-party) and [native app guide](https://watchdog.io/docs/native-apps).

## Optional server errors

Copy `server-errors.mjs` from the [Node.js integration](https://github.com/watchdogio/watchdog-proxy) into your server project. Keep your existing analytics route. For Express, register the error middleware after the routes and before your final error handler.

```js
import { createReporter } from "./server-errors.mjs"

const reporter = createReporter({
  siteId: process.env.WATCHDOG_SITE_ID,
  key: process.env.WATCHDOG_PROXY_KEY,
  framework: "Express",
  runtime: process.version,
  environment: process.env.NODE_ENV,
  release: process.env.WATCHDOG_RELEASE,
})
app.use(reporter.errorMiddleware)
```

For promise-based handlers use `reporter.wrapHandler(handler, "/orders/:id")` with your normal exception handler outside it. The wrapper rethrows the original exception. Use `await reporter.captureException(error)` for jobs.

Only install the error hook on your backend. Review redaction, opt-in notifications and [explicit replay links](https://watchdog.io/docs/server-errors) before enabling reports. Server collection can be disabled independently under **Settings → Errors**.
