import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { onProvider, onRequest, sanitizeSecrets } from './pirten-good.middleware.mjs'

const config = JSON.parse(readFileSync(new URL('./magpie-masking.json', import.meta.url), 'utf8'))
const mask = '[已脱敏]'
// Exercise the common RE2/JS subset in the ordinary offline Node suite.
// Magpie takes capture 1, ignoring values shorter than four UTF-8 bytes.
const rules = config.rules.map(({ regex }) => new RegExp(regex.replace(/^\(\?i\)/, ''), regex.startsWith('(?i)') ? 'gi' : 'g'))
function values(text) {
  const found = new Set()
  for (const rule of rules) {
    for (const m of text.matchAll(rule)) {
      assert.equal(m.length, 2, rule.source)
      if (Buffer.byteLength(m[1]) >= 4) found.add(m[1])
    }
  }
  return [...found]
}

test('Magpie 导入约束：格式、数量、长度、唯一性和非空匹配', () => {
  assert.equal(config.kind, 'magpie-masking')
  assert.equal(config.version, 1)
  assert.ok(rules.length > 0 && rules.length <= 32)
  assert.equal(new Set(config.rules.map(r => r.regex)).size, rules.length)
  for (const [i, { kind, regex }] of config.rules.entries()) {
    assert.equal(kind, 'API_KEY')
    assert.ok(Buffer.byteLength(regex) <= 300)
    assert.doesNotMatch(regex, /\(\?[=!<]|\\[1-9]/)
    assert.doesNotMatch('', rules[i])
  }
})

test('MCP 文档：保留示例结构，处理完整引用，二次处理没有新增命中', () => {
  const doc = [
    'another header credential:', '', '```jsonc', '{',
    '  "MCP_API_KEY": "{env:MCP_API_KEY}",',
    '  "client_id": "{env:MCP_CLIENT_ID}",',
    '  "client_secret": "{env:MCP_CLIENT_SECRET}",',
    '  "headers": { "Authorization": "Bearer {env:MCP_API_KEY}" }',
    '}', '```', "--header 'CONTEXT7_API_KEY={env:CONTEXT7_API_KEY}'", 'Shell: $NAME',
  ].join('\n')
  const refs = ['{env:MCP_API_KEY}', '{env:MCP_CLIENT_SECRET}', '{env:CONTEXT7_API_KEY}']
  assert.deepEqual(values(doc).sort(), refs.sort())
  const expected = refs.reduce((s, v) => s.replaceAll(v, mask), doc)
  const ctx = { protocol: 'responses', state: {}, provider: { id: 'pirten' } }
  const body = { model: 'pirten/example', input: [{ type: 'function_call_output', call_id: '1', output: doc }] }
  assert.equal(onRequest(body, ctx).input[0].output, expected)
  assert.deepEqual(values(expected), [])
  assert.equal(onProvider(body, ctx), undefined)
  assert.equal(body.input[0].output, expected)
})

test('段落、代码围栏、比较表达式和普通变量不会被当成凭据', () => {
  for (const nl of ['\n', '\r\n']) {
    for (const field of ['credential:', '"api_key": ', 'password =', 'token:', 'client_secret:', 'Authorization:']) {
      for (const next of ['```jsonc', 'nextLine', '"next field"', 'ordinary prose']) {
        const text = field + nl + '\t' + next
        assert.equal(sanitizeSecrets(text), text)
        assert.deepEqual(values(text), [])
      }
    }
  }
  const normal = 'Basic usage, Basic Authentication, Basic HTTP, ASIA, $NAME ${HOME} $env:PATH $XDG_CONFIG_HOME {env:MCP_CLIENT_ID} token === other'
  assert.equal(sanitizeSecrets(normal), normal)
  assert.deepEqual(values(normal), [])
})

test('已有 Magpie 和文本占位符在两层均保持原样', () => {
  for (const marker of [mask, '[REDACTED]', '<redacted>', '{{API_KEY_abcd1234}}', '{{ API_KEY_abcd1234 }}']) {
    for (const line of [`Authorization: Bearer ${marker}`, `Basic ${marker}`, `"client_secret": "${marker}"`, `token=${marker}`, `password='${marker}'`]) {
      assert.equal(sanitizeSecrets(line), line)
      assert.deepEqual(values(line), [])
    }
  }
})

test('同一行的字段、认证和凭据变量完整脱敏，保留引号及标点', () => {
  for (const [input, value] of [
    ['apiKey=example.part+more/==;', 'example.part+more/=='],
    ['private_key: demo.secret', 'demo.secret'], ['accountKey: demo.key', 'demo.key'],
    ['client_secret: {env:CLIENT_SECRET}', '{env:CLIENT_SECRET}'],
    ['TOKEN = ${DEMO}', '${DEMO}'], ['standalone $API_KEY', '$API_KEY'],
    ['standalone $env:ACCESS_TOKEN', '$env:ACCESS_TOKEN'], ['standalone ${DB_PASSWORD}', '${DB_PASSWORD}'],
    ['"password": "two words, one value"', 'two words, one value'],
    [String.raw`"password":"left\"right"`, String.raw`left\"right`],
    ["credential: 'mock phrase'", 'mock phrase'], ['token: `demo`', 'demo'],
    ['BEARER sample.mock==', 'sample.mock=='], ['Basic ZGVtbzpkZW1v', 'ZGVtbzpkZW1v'],
    ['Authorization: Basic ZGVtbw==', 'ZGVtbw=='], ['X-Api-Key: abcd1234', 'abcd1234'],
  ]) {
    assert.deepEqual(values(input), [value], input)
    const expected = input.replace(value, mask)
    assert.equal(sanitizeSecrets(input), expected)
    assert.equal(sanitizeSecrets(expected), expected)
    assert.deepEqual(values(expected), [])
  }
  const json = JSON.stringify({ token: 1234, secret: null, password: 'two "words"', ok: true })
  assert.deepEqual(JSON.parse(sanitizeSecrets(json)), { token: mask, secret: null, password: mask, ok: true })
  assert.equal(sanitizeSecrets('password=sk-example!suffix'), `password=${mask}`)
  assert.equal(sanitizeSecrets('private_key: -----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----'), `private_key: ${mask}`)
})

test('格式规则精确捕获模拟令牌，不吞掉 JSON 和 Markdown 边界', () => {
  for (const token of ['sk-example', 'ghp_0123456789example', 'ASIA0123456789ABCDEF', 'xapp-123456789',
    'cfat_abcdefghij', 'SG.abcdefgh.example123', 'eyJabcdef.12345678.abcdefgh']) {
    const doc = `示例：\`${token}\`，JSON: ["${token}"]`
    assert.deepEqual(values(doc), [token])
    assert.equal(sanitizeSecrets(doc), doc.replaceAll(token, mask))
  }
})

test('结构化工具结果按字段脱敏，保持非目标路由、签名及占位符', () => {
  const data = { client_secret: 'two words', accessToken: 'mock.value', password: '{{API_KEY_abcd1234}}', token_count: 7, Authorization: 'Basic abcd' }
  const body = { model: 'group/auto', contents: [{ parts: [
    { functionResponse: { name: 'demo', response: data } }, { thought: true, token: 'unchanged' },
  ] }] }
  const before = structuredClone(body)
  assert.equal(onRequest(body, { protocol: 'gemini' }), undefined)
  assert.equal(onProvider(body, { protocol: 'gemini', provider: { id: 'other' } }), undefined)
  assert.deepEqual(body, before)
  const ctx = { protocol: 'gemini', provider: { id: 'pirten' }, state: {} }
  assert.equal(onProvider(body, ctx), body)
  assert.deepEqual(data, { client_secret: mask, accessToken: mask, password: '{{API_KEY_abcd1234}}', token_count: 7, Authorization: `Basic ${mask}` })
  assert.deepEqual(body.contents[0].parts[1], before.contents[0].parts[1])
  assert.equal(onProvider(body, ctx), undefined)
})
