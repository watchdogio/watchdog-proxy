import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { insights } from './insights.mjs'

const config = { WATCHDOG_SITE_ID: 'wd_demo', WATCHDOG_PROXY_KEY: randomUUID() }
const ip = '192.0.2.1'
const body = '{"site":"wd_demo", "events":[{"timing":{"view_id":1,"visible_seconds":15}}]}'
function request(data = body, headers = {}, method = 'POST') {
  const req = Readable.from([Buffer.from(data)])
  req.method = method
  req.headers = { 'content-type': 'text/plain;charset=UTF-8', 'user-agent': 'Test/1', ...headers }
  return req
}

let calls = 0
globalThis.fetch = async (url, opts) => {
  calls++
  assert.equal(opts.redirect, 'error')
  if (url === 'https://t.watchdog.io/w.js') {
    return new Response('/* script */', { headers: { 'Content-Type': 'text/javascript' } })
  }
  assert.equal(url, 'https://t.watchdog.io/v1/events')
  assert.equal(opts.body.toString(), body)
  const expected = {
    'Content-Type': 'text/plain;charset=UTF-8', 'User-Agent': 'Test/1',
    'Watchdog-Client-IP': ip, 'Watchdog-Proxy-Key': config.WATCHDOG_PROXY_KEY
  }
  if (calls === 2) expected.Origin = 'https://example.org'
  assert.deepEqual(opts.headers, expected)
  return new Response(null, { status: calls === 1 ? 204 : 202 })
}
const result = await insights(request(body, {
  'watchdog-client-ip': '192.0.2.2', 'watchdog-proxy-key': 'ignored',
  cookie: 'ignored', authorization: 'ignored', 'x-forwarded-for': '192.0.2.2'
}), ip, config)
assert.deepEqual(result, { status: 204, headers: { 'Cache-Control': 'no-store' } })
assert.equal((await insights(request(body, { origin: 'https://example.org' }), ip, config)).status, 202)
assert.equal((await insights(request('', {}, 'GET'), ip, {})).body.toString(), '/* script */')
assert.equal((await insights(request(), ip, {})).status, 503)
assert.equal((await insights(request(body.replace('wd_demo', 'other')), ip, config)).status, 403)
assert.equal((await insights(request('x'.repeat(32769)), ip, config)).status, 413)
assert.equal((await insights(request('{'), ip, config)).status, 400)
assert.equal((await insights(request('{"events":[]}'), ip, config)).status, 400)
assert.equal((await insights(request('', {}, 'PUT'), ip, config)).status, 405)
assert.equal(calls, 3)
globalThis.fetch = async () => { throw new DOMException('Timeout', 'TimeoutError') }
assert.equal((await insights(request(), ip, config)).status, 504)

const optOut = 'Watchdog-Recording-Detection'
const signal = 'Watchdog-Recording'
const beacon = JSON.stringify({ ...JSON.parse(body), recording_disabled: true })
for (const [payload, override, status, flag, disabled, check] of [
  [body, {}, 202, 'check', false, true],
  [body, { 'watchdog-recording-detection': 'off' }, 202, 'check', true, false],
  [beacon, {}, 202, 'check', true, false],
  [body, { 'watchdog-recording-detection': 'unknown' }, 202, 'other', false, false],
  [body, {}, 403, 'check', false, false]
]) {
  let sent
  globalThis.fetch = async (_, options) => {
    sent = options.headers
    return new Response(null, { status, headers: { [signal]: flag, 'Set-Cookie': 'private' } })
  }
  const reply = await insights(request(payload, override), ip, config)
  assert.equal(sent[optOut], disabled ? 'off' : undefined)
  assert.equal(reply.status, status)
  assert.deepEqual(reply.headers, { 'Cache-Control': 'no-store', ...(check ? { [signal]: 'check' } : {}) })
}
