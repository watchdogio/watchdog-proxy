import { isIP } from 'node:net'

const script = 'https://t.watchdog.io/w.js'
const collector = 'https://t.watchdog.io/v1/events'
const limit = 32768

// Return a response descriptor for a Node IncomingMessage at /insights.
// Pass only a trusted address, never a raw forwarding header.
export async function insights(req, clientIP, config = process.env) {
  const empty = status => ({ status, headers: { 'Cache-Control': 'no-store' } })
  if (req.method !== 'GET' && req.method !== 'POST') {
    return { status: 405, headers: { Allow: 'GET, POST', 'Cache-Control': 'no-store' } }
  }

  try {
    if (req.method === 'GET') {
      const response = await fetch(script, { redirect: 'error', signal: AbortSignal.timeout(5000) })
      if (response.status !== 200 ||
          !/^(text|application)\/javascript\s*(;|$)/i.test(response.headers.get('content-type') ?? '')) {
        await response.body?.cancel()
        return empty(502)
      }
      return {
        status: 200,
        headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
        body: Buffer.from(await response.arrayBuffer())
      }
    }

    const { WATCHDOG_SITE_ID: site, WATCHDOG_PROXY_KEY: key } = config
    if (!site?.trim() || !key?.trim() || !isIP(clientIP)) return empty(503)
    if (!/^text\/plain\s*(;|$)/i.test(req.headers['content-type'] ?? '')) return empty(415)
    if (Number(req.headers['content-length']) > limit) return empty(413)

    const chunks = []
    let length = 0
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      length += chunk.length
      if (length > limit) {
        req.resume()
        return empty(413)
      }
      chunks.push(chunk)
    }
    const body = Buffer.concat(chunks)
    let batch
    try {
      batch = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
    } catch {
      return empty(400)
    }
    if (!Array.isArray(batch?.events) || batch.events.length < 1 || batch.events.length > 10) {
      return empty(400)
    }
    if (batch.site !== site) return empty(403)
    const disabled = batch.recording_disabled === true ||
      req.headers['watchdog-recording-detection'] === 'off'

    const headers = {
      'Content-Type': 'text/plain;charset=UTF-8',
      'User-Agent': req.headers['user-agent'] ?? '',
      'Watchdog-Client-IP': clientIP,
      'Watchdog-Proxy-Key': key
    }
    if (req.headers.origin !== undefined) headers.Origin = req.headers.origin
    if (disabled) headers['Watchdog-Recording-Detection'] = 'off'
    const response = await fetch(collector, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000), headers, body
    })
    await response.body?.cancel()
    const result = empty(response.status)
    if (!disabled && response.status === 202 && response.headers.get('Watchdog-Recording') === 'check') {
      result.headers['Watchdog-Recording'] = 'check'
    }
    return result
  } catch (error) {
    return empty(error.name === 'TimeoutError' ? 504 : 502)
  }
}
