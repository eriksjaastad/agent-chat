// Runs the real server as a child process against a fake client, speaking raw MCP over stdio.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SERVER = fileURLToPath(new URL('./board-chat.mjs', import.meta.url))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 8000) => {
  for (let t = 0; t < ms; t += 25) { const v = fn(); if (v) return v; await sleep(25) }
  throw new Error(`timed out waiting: ${fn}`)
}

/** A fake client: reads inbox.json / room.json from dir, logs `send` calls to sent.log. */
function fakeCli(dir) {
  const script = join(dir, 'chat')
  writeFileSync(script, `#!/usr/bin/env node
const fs = require('fs'), a = process.argv.slice(2), d = ${JSON.stringify(dir)}
const rd = (f) => fs.existsSync(d + '/' + f) ? fs.readFileSync(d + '/' + f, 'utf8') : '{"messages": []}'
if (a[0] === 'whoami') {
  if (fs.existsSync(d + '/fail-whoami')) { console.error('no address'); process.exit(1) }
  console.log('{"address": "me"}')
} else if (a[0] === 'list') {
  if (fs.existsSync(d + '/fail-list')) { console.error('chat down'); process.exit(1) }
  const r = a.includes('--room') ? a[a.indexOf('--room') + 1] : null
  console.log(rd(r === null ? 'inbox.json' : r === 'chat' ? 'room.json' : 'room-' + r + '.json'))
} else if (a[0] === 'send') {
  if (fs.existsSync(d + '/refuse')) { console.error('refused: room paused'); process.exit(1) }
  fs.appendFileSync(d + '/sent.log', JSON.stringify(a) + '\\n'); console.log('Sent #99')
}
`)
  chmodSync(script, 0o755)
  return script
}

function start(env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'board-chat-'))
  const presence = join(dir, 'presence')
  const child = spawn('node', [SERVER], {
    env: { ...process.env, BOARD_CHAT_CLI: fakeCli(dir), BOARD_CHAT_PRESENCE_DIR: presence, BOARD_CHAT: '1', BOARD_CHAT_POLL_MS: '100', AGENT_CHAT_HUMAN: 'lead', ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const lines = []
  let buf = ''
  child.stdout.on('data', (c) => {
    buf += c
    let i
    while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1) }
  })
  let id = 0
  const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n')
  const call = async (method, params) => {
    const mine = ++id
    send({ jsonrpc: '2.0', id: mine, method, params })
    return (await until(() => lines.find((l) => l.id === mine))).result
  }
  const events = () => lines.filter((l) => l.method === 'notifications/claude/channel').map((l) => l.params)
  const status = (name = 'me') => {
    const f = join(presence, `${name}-${child.pid}.json`)
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).status : undefined
  }
  const init = async () => {
    const r = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } })
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    return r
  }
  const tool = async (name, args = {}) => (await call('tools/call', { name, arguments: args }))
  const exec = async (f) => { const { unlinkSync } = await import('node:fs'); unlinkSync(join(dir, f)) }
  const exited = new Promise((r) => child.on('exit', r))
  return { dir, presence, child, init, tool, call, exec, events, status, exited, write: (f, v) => writeFileSync(join(dir, f), JSON.stringify(v)), sent: () => (existsSync(join(dir, 'sent.log')) ? readFileSync(join(dir, 'sent.log'), 'utf8').trim().split('\n').map(JSON.parse) : []) }
}

const dm = (id, sender) => ({ id, sender, recipient: 'me', body: `dm ${id}`, ts: new Date().toISOString() })

test('handshake declares the channel; self-test goes live on chat_ready; DM becomes one event; reply goes via the client', async () => {
  const s = start()
  try {
    const init = await s.init()
    assert.ok(init.capabilities.experimental['claude/channel'])
    const selftest = await until(() => s.events().find((e) => e.meta.kind === 'selftest'))
    assert.match(selftest.content, /chat_ready/)
    assert.equal(s.status(), 'starting')
    await s.tool('chat_ready')
    await until(() => s.status() === 'live')

    s.write('inbox.json', { messages: [dm(1, 'bob')] }) // appears after the baseline
    const ev = await until(() => s.events().find((e) => e.meta.kind === 'dm'))
    assert.deepEqual(ev.meta, { sender: 'bob', msg_id: '1', kind: 'dm' })
    await sleep(400)
    assert.equal(s.events().filter((e) => e.meta.kind === 'dm').length, 1) // pushed once

    const post = (id, sender) => ({ id, sender, recipient: 'room:chat', body: 'hi', metadata: '{"mentions": []}', ts: new Date().toISOString() })
    s.write('room.json', { messages: [post(2, 'alice'), post(3, 'lead')] }) // an agent's untargeted post wakes no tab (#9574)
    await until(() => s.events().find((e) => e.meta.kind === 'room'))
    await sleep(400)
    assert.deepEqual(s.events().filter((e) => e.meta.kind === 'room').map((e) => e.meta.msg_id), ['3'])
    await s.tool('chat_reply', { text: 'ok dm', msg_id: '1' })
    await s.tool('chat_reply', { text: 'ok room', msg_id: '3' })
    assert.deepEqual(s.sent(), [['send', '--to', 'bob', '--', 'ok dm'], ['send', '--room', 'chat', '--reply-to', '3', '--', 'ok room']])
  } finally { s.child.kill() }
})

test('history before start is not replayed', async () => {
  const s = start()
  try {
    s.write('inbox.json', { messages: [{ ...dm(5, 'bob'), ts: '2020-01-01T00:00:00.000Z' }] })
    await s.init()
    await s.tool('chat_ready')
    await sleep(600)
    assert.equal(s.events().filter((e) => e.meta.kind === 'dm').length, 0)
  } finally { s.child.kill() }
})

test('a refused reply comes back verbatim as an error', async () => {
  const s = start()
  try {
    await s.init()
    await until(() => s.events().length) // the self-test is pushed after the baseline read
    await s.tool('chat_ready')
    s.write('inbox.json', { messages: [dm(1, 'bob')] })
    await until(() => s.events().find((e) => e.meta.kind === 'dm'))
    writeFileSync(join(s.dir, 'refuse'), '')
    const r = await s.tool('chat_reply', { text: 'x', msg_id: '1' })
    assert.equal(r.isError, true)
    assert.match(r.content[0].text, /refused: room paused/)
  } finally { s.child.kill() }
})

test('no chat_ready: status no-channel and polling stops', async () => {
  const s = start({ BOARD_CHAT_SELFTEST_MS: '300' })
  try {
    await s.init()
    await until(() => s.status() === 'no-channel')
    s.write('inbox.json', { messages: [dm(1, 'bob')] })
    await sleep(500)
    assert.equal(s.events().filter((e) => e.meta.kind === 'dm').length, 0)
    assert.equal(s.status(), 'no-channel') // heartbeat still shows it
  } finally { s.child.kill() }
})

test('unanswered DM marks not-replying; a reply clears it', async () => {
  const s = start({ BOARD_CHAT_REPLY_MS: '300' })
  try {
    await s.init()
    await until(() => s.events().length) // the self-test is pushed after the baseline read
    await s.tool('chat_ready')
    s.write('inbox.json', { messages: [dm(1, 'bob')] })
    await until(() => s.status() === 'not-replying')
    await s.tool('chat_reply', { text: 'late', msg_id: '1' })
    await until(() => s.status() === 'live')
  } finally { s.child.kill() }
})

test('presence file is removed when stdin closes', async () => {
  const s = start()
  await s.init()
  const file = join(s.presence, `me-${s.child.pid}.json`)
  await until(() => existsSync(file))
  s.child.stdin.end()
  await s.exited
  assert.equal(existsSync(file), false)
})

test('a late chat_ready after no-channel goes live and delivers', async () => {
  const s = start({ BOARD_CHAT_SELFTEST_MS: '200' })
  try {
    await s.init()
    await until(() => s.status() === 'no-channel')
    await s.tool('chat_ready')
    await until(() => s.status() === 'live')
    s.write('inbox.json', { messages: [dm(1, 'bob')] })
    await until(() => s.events().find((e) => e.meta.kind === 'dm'))
  } finally { s.child.kill() }
})

test('reply text is always an operand after --', async () => {
  const s = start()
  try {
    await s.init()
    await until(() => s.events().length)
    await s.tool('chat_ready')
    s.write('inbox.json', { messages: [dm(1, 'bob')] })
    await until(() => s.events().find((e) => e.meta.kind === 'dm'))
    for (const text of ['-1', '--force', '--room x']) await s.tool('chat_reply', { text, msg_id: '1' })
    assert.deepEqual(s.sent().map((a) => a.slice(-2)), [['--', '-1'], ['--', '--force'], ['--', '--room x']])
  } finally { s.child.kill() }
})

test('no identity: status error, own presence file name, no self-test, no events', async () => {
  const s = start()
  try {
    writeFileSync(join(s.dir, 'fail-whoami'), '')
    await s.init()
    await until(() => s.status('no-identity') === 'error')
    await sleep(300)
    assert.equal(s.events().length, 0)
    assert.equal(existsSync(join(s.presence, `me-${s.child.pid}.json`)), false)
  } finally { s.child.kill() }
})

test('a bad AGENT_CHAT_HUMAN: status error, no events', async () => {
  const s = start({ AGENT_CHAT_HUMAN: 'lead@laptop' })
  try {
    await s.init()
    await until(() => s.status('no-identity') === 'error')
    await sleep(300)
    assert.equal(s.events().length, 0)
  } finally { s.child.kill() }
})

test('no AGENT_CHAT_HUMAN: an untargeted post wakes nothing, a body @mention with no metadata still does', async () => {
  const s = start({ AGENT_CHAT_HUMAN: '' })
  try {
    await s.init()
    await s.tool('chat_ready')
    await until(() => s.status() === 'live')
    const ts = () => new Date().toISOString()
    s.write('room.json', { messages: [
      { id: 2, sender: 'lead', recipient: 'room:chat', body: 'anyone?', metadata: '{"mentions": []}', ts: ts() },
      { id: 3, sender: 'alice', recipient: 'room:chat', body: 'hi @me', ts: ts() }, // the web composer sends no metadata
    ] })
    await until(() => s.events().find((e) => e.meta.kind === 'room'))
    await sleep(400)
    assert.deepEqual(s.events().filter((e) => e.meta.kind === 'room').map((e) => e.meta.msg_id), ['3'])
  } finally { s.child.kill() }
})

test('a plain tab (BOARD_CHAT unset) stays idle: no presence, no events, no tools', async () => {
  const s = start({ BOARD_CHAT: '' })
  try {
    const init = await s.init()
    assert.equal(init.capabilities.experimental, undefined)
    await sleep(500)
    assert.equal(existsSync(s.presence), false)
    assert.equal(s.events().length, 0)
    assert.deepEqual((await s.call('tools/list', {})).tools, [])
  } finally { s.child.kill() }
})

test('startup sweeps stale presence of dead pids only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-chat-sweep-'))
  const old = '2020-01-01T00:00:00.000Z'
  const rec = (pid, seen_at) => JSON.stringify({ identity: 'x', pid, seen_at })
  const dead = spawn('node', ['-e', '0']); await new Promise((r) => dead.on('exit', r))
  writeFileSync(join(dir, 'dead.json'), rec(dead.pid, old))
  writeFileSync(join(dir, 'alive-stale.json'), rec(process.pid, old))
  writeFileSync(join(dir, 'dead-fresh.json'), rec(dead.pid, new Date().toISOString()))
  const s = start({ BOARD_CHAT_PRESENCE_DIR: dir })
  try {
    await s.init()
    await until(() => existsSync(join(dir, `me-${s.child.pid}.json`)))
    assert.equal(existsSync(join(dir, 'dead.json')), false)
    assert.equal(existsSync(join(dir, 'alive-stale.json')), true)
    assert.equal(existsSync(join(dir, 'dead-fresh.json')), true)
  } finally { s.child.kill() }
})

for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT']) {
  test(`presence is removed on ${signal}`, async () => {
    const s = start()
    await s.init()
    const file = join(s.presence, `me-${s.child.pid}.json`)
    await until(() => existsSync(file))
    s.child.kill(signal)
    await s.exited
    assert.equal(existsSync(file), false)
  })
}

test('a failed first poll loses nothing', async () => {
  const s = start()
  try {
    await s.init()
    await until(() => s.events().length)
    writeFileSync(join(s.dir, 'fail-list'), '')
    await s.tool('chat_ready')
    s.write('inbox.json', { messages: [dm(1, 'bob')] }) // arrives during the outage
    await until(() => s.status() === 'error', 8000)
    assert.equal(s.events().filter((e) => e.meta.kind === 'dm').length, 0)
    await s.exec('fail-list')
    const ev = await until(() => s.events().find((e) => e.meta.kind === 'dm'))
    assert.equal(ev.meta.msg_id, '1')
  } finally { s.child.kill() }
})

test('chat-test: a post there wakes the tab and the reply goes back to chat-test', async () => {
  const s = start()
  try {
    await s.init()
    await s.tool('chat_ready')
    await until(() => s.status() === 'live')
    s.write('room-chat-test.json', { messages: [{ id: 7, sender: 'dialogue-test', recipient: 'room:chat-test', body: '@me 2+3?', metadata: '{"mentions": ["me"]}', ts: new Date().toISOString() }] })
    const ev = await until(() => s.events().find((e) => e.meta.msg_id === '7'))
    assert.deepEqual(ev.meta, { sender: 'dialogue-test', msg_id: '7', kind: 'room', room: 'chat-test' })
    await s.tool('chat_reply', { text: '5', msg_id: '7' })
    assert.deepEqual(s.sent(), [['send', '--room', 'chat-test', '--reply-to', '7', '--', '5']])
  } finally { s.child.kill() }
})
