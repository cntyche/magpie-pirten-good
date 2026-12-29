import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const project = fileURLToPath(new URL('.', import.meta.url))
const bin = process.env.MAGPIE_BIN || 'magpie'
const responses = process.argv.includes('--responses')
const endpoint = responses ? 'responses' : 'chat/completions'
const cases = []
const local = join(project, '.test-local')
await mkdir(local, { recursive: true })
const sandbox = await mkdtemp(join(local, 'gateway-'))
const plugin = join(sandbox, 'pirten-good')
// A generated 16×16 PNG, including valid chunk checksums for strict image OCR.
const png = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAASSURBVDhPY2AYBaNgFIwCCAAABBAAAUy7RlUAAAAASUVORK5CYII='
const pngText = '[图片 Base64 image/png ' + png + ']'
const uri = 'data:image/png;base64,' + png

// Deterministic RGB noise makes a valid, poorly compressing ~200 KiB fixture.
function largePng() {
  const size = 256
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 2
  const line = 1 + size * 3
  const pixels = Buffer.alloc(line * size)
  let random = 12345
  for (let i = 0; i < pixels.length; i++) {
    if (i % line === 0) continue
    random ^= random << 13
    random ^= random >>> 17
    random ^= random << 5
    pixels[i] = random & 255
  }
  function chunk(type, data) {
    const out = Buffer.alloc(data.length + 12)
    out.writeUInt32BE(data.length, 0)
    out.write(type, 4)
    data.copy(out, 8)
    let crc = -1
    for (const byte of out.subarray(4, -4)) {
      crc ^= byte
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
    }
    out.writeUInt32BE((~crc) >>> 0, out.length - 4)
    return out
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
}
const seen = []
let failPirten = false
const server = createServer(async (req, res) => {
  if (req.method !== 'POST') { res.writeHead(404).end(); return }
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = JSON.parse(Buffer.concat(chunks))
  seen.push({ url: req.url, body })
  if (failPirten && req.url.startsWith('/pirten/')) {
    res.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'mock provider unavailable', type: 'server_error' } }))
    return
  }
  const reply = req.url.endsWith('/responses') ? {
    id: 'resp_mock', object: 'response', created_at: 1, status: 'completed', model: body.model,
    output: [{ id: 'msg_mock', type: 'message', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text: 'mock reply', annotations: [] }] }],
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  } : {
    id: 'chatcmpl-mock', object: 'chat.completion', created: 1, model: body.model,
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'mock reply' } }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  }
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply))
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const mock = 'http://127.0.0.1:' + server.address().port
const reserver = createServer().listen(0, '127.0.0.1')
await once(reserver, 'listening')
const addr = '127.0.0.1:' + reserver.address().port
await new Promise(resolve => reserver.close(resolve))
const env = {
  ...process.env, XDG_CONFIG_HOME: join(sandbox, 'config'), XDG_CACHE_HOME: join(sandbox, 'cache'),
  MAGPIE_ADDR: addr, MAGPIE_NO_ACCOUNTS: '1', MAGPIE_PLUGIN_MARKET: 'off',
}

function launch(args) {
  const child = spawn(bin, args, { cwd: project, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  child.output = ''
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', s => { child.output += s })
  return child
}

function stopTree(proc) {
  if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) return
  if (process.platform === 'win32') {
    // The Windows launcher starts a gateway, which may also start a plugin host.
    const stop = spawnSync('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 })
    assert.equal(stop.status, 0, String(stop.error || stop.stderr))
  } else proc.kill()
}

async function cli(...args) {
  const proc = launch(args)
  const timer = setTimeout(() => stopTree(proc), 15000)
  try {
    const [code] = await once(proc, 'close')
    assert.equal(code, 0, args.join(' ') + '\n' + proc.output)
    return proc.output
  } finally { clearTimeout(timer) }
}

const imagePart = url => responses ? { type: 'input_image', image_url: url } : { type: 'image_url', image_url: { url } }
const picture = imagePart(uri)
async function send(model, attachment = picture) {
  seen.length = 0
  const message = { role: 'user', content: [{ type: responses ? 'input_text' : 'text', text: 'hello' }, attachment] }
  const res = await fetch('http://' + addr + '/v1/' + endpoint, {
    method: 'POST', signal: AbortSignal.timeout(12000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, [responses ? 'input' : 'messages']: [message] }),
  })
  const reply = await res.text()
  assert.equal(res.status, 200, reply)
  assert.ok(seen.length, 'the mock upstream must receive a request')
  assert.ok(seen.every(item => item.url.endsWith('/' + endpoint)), JSON.stringify(seen))
  return seen.map(item => ({ ...item, data: JSON.stringify(item.body) }))
}

let gateway
try {
  const data = await cli('data')
  assert.ok(data.includes(sandbox), data)
  // Optionally seed the isolated runtime cache from a Bun installed by Magpie.
  const bun = process.env.MAGPIE_TEST_BUN
  if (bun) {
    const dir = join(env.XDG_CACHE_HOME, 'magpie', 'bun', basename(dirname(bun)))
    await mkdir(dir, { recursive: true })
    await copyFile(bun, join(dir, basename(bun)))
  }
  const config = join(env.XDG_CONFIG_HOME, 'magpie')
  if (responses) {
    await mkdir(config, { recursive: true })
    const masking = JSON.parse(await readFile(join(project, 'magpie-masking.json'), 'utf8'))
    await writeFile(join(config, 'settings.json'), JSON.stringify({
      redact: true, redactModel: true, redactPersonal: true, redactImagesStrict: true,
      redactRules: masking.rules,
    }))
  }
  await mkdir(plugin)
  for (const name of ['package.json', 'pirten-good.middleware.mjs', 'pirten-good.hooks.mjs', 'turns.mjs']) {
    await copyFile(join(project, name), join(plugin, name))
  }
  await cli('plugin', 'add', plugin)
  const configured = await cli('plugin', 'list', '--json')
  assert.match(configured, /pirten good|pirten-good/)
  for (const id of ['pirten', 'backup']) {
    await cli('provider', 'add', id, 'id=' + id, (responses ? 'responses=' : 'url=') + mock + '/' + id + '/v1',
      'key=offline-test', 'models=gpt-4o', 'list=off')
  }
  await cli('provider', 'fallback', 'pirten', 'backup/gpt-4o')
  await cli('group', 'add', 'images-test', 'models=pirten/gpt-4o', 'routing=order')
  gateway = launch(['serve'])
  gateway.on('error', e => { gateway.output += String(e) })
  for (let i = 0; ; i++) {
    try {
      const res = await fetch('http://' + addr + '/', { signal: AbortSignal.timeout(1000) })
      if (res.ok) break
    } catch { /* wait for startup */ }
    assert.ok(i < 40 && gateway.exitCode === null, gateway.output || 'gateway did not start')
    await delay(250)
  }
  let hits = await send('pirten/gpt-4o')
  assert.match(hits.at(-1).data, /该模型接口不支持图片/)
  assert.doesNotMatch(hits.at(-1).data, /iVBORw0KGgo|pirten-good-image-/)
  cases.push('default replacement')

  await cli('plugin', 'options', plugin, JSON.stringify({ imageMode: 'base64Text' }))
  await delay(2100)
  hits = await send('pirten/gpt-4o')
  assert.ok(hits.at(-1).data.includes(pngText), JSON.stringify(hits))
  assert.doesNotMatch(hits.at(-1).data, /image_url|data:image|pirten-good-image-/)
  function assertPngBytes(hit, expected) {
    const messages = responses ? hit.body.input : hit.body.messages
    const text = messages.flatMap(msg => typeof msg.content === 'string' ? [{ text: msg.content }] : msg.content)
      .find(part => part?.text?.includes('[图片 Base64 image/png '))
    assert.ok(text, 'expected a Base64 label in an upstream text field')
    if (responses) assert.equal(text.type, 'input_text')
    const match = /\[图片 Base64 image\/png ([a-z0-9+/=]+)\]/i.exec(text.text)
    assert.ok(match, 'expected a complete Base64 label')
    assert.ok(Buffer.from(match[1], 'base64').equals(expected), 'decoded image bytes differ from the fixture')
  }
  assertPngBytes(hits.at(-1), Buffer.from(png, 'base64'))
  cases.push('direct pirten forwards the complete Base64 as text')

  const large = largePng()
  hits = await send('pirten/gpt-4o', imagePart('data:image/png;base64,' + large.toString('base64')))
  assertPngBytes(hits.at(-1), large)
  cases.push('a ~200 KiB PNG reaches pirten byte for byte')

  hits = await send('group/images-test')
  assert.ok(hits.at(-1).data.includes(pngText), JSON.stringify(hits))
  cases.push('group selection of pirten also converts')

  failPirten = true
  hits = await send('pirten/gpt-4o')
  assert.ok(hits.some(x => x.url.startsWith('/pirten/') && x.data.includes(pngText)), JSON.stringify(hits))
  assert.ok(hits.at(-1).url.startsWith('/backup/'), JSON.stringify(hits))
  assert.match(hits.at(-1).data, /该模型接口不支持图片/)
  assert.doesNotMatch(hits.at(-1).data, /iVBORw0KGgo|pirten-good-image-/)
  cases.push('backup provider never sees the Base64 or internal placeholders')

  hits = await send('backup/gpt-4o')
  assert.doesNotMatch(hits.at(-1).data, /图片 Base64|该模型接口不支持图片|pirten-good-image-/)
  if (!responses) assert.ok(hits.at(-1).data.includes(uri), JSON.stringify(hits))
  cases.push('plugin leaves direct non-pirten traffic alone')

  await cli('plugin', 'options', plugin, JSON.stringify({ imageMode: 'replace' }))
  await delay(2100)
  failPirten = false
  hits = await send('pirten/gpt-4o')
  assert.match(hits.at(-1).data, /该模型接口不支持图片/)
  assert.doesNotMatch(hits.at(-1).data, /图片 Base64|iVBORw0KGgo|pirten-good-image-/)
  cases.push('setting replace restores original behavior without restarting')
  console.log((responses ? 'Responses with strict redaction' : 'Chat Completions') + '\n' + cases.join('\n'))
} finally {
  try {
    if (gateway) {
      stopTree(gateway)
      gateway.stdout.destroy()
      gateway.stderr.destroy()
      await writeFile(join(sandbox, 'integration.log'), gateway.output)
    }
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    console.log('Local gateway test logs: ' + sandbox)
  }
}
