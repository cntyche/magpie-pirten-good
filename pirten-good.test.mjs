import assert from 'node:assert/strict'
import test from 'node:test'

const logs = []
const originalLog = console.log
console.log = value => logs.push(value)
const { onProvider, onRequest } = await import('./pirten-good.middleware.mjs')

const notice = '该模型接口不支持图片，请不要读取图片，若必要，请指派子代理（suoxie/GPT-6 Luna）为你读图并只接收子代理的回复报告。'
const model = 'pirten/gpt-6.3-astra'
const text = { type: 'text', text: notice }
const inputText = { type: 'input_text', text: notice }
const uri = 'data:image/png;base64,TU9DSw=='
const img = { type: 'image_url', image_url: { url: uri, detail: 'high' } }
const ctx = protocol => ({ protocol, provider: { id: 'pirten' }, state: {}, reject: () => assert.fail('unexpected rejection') })

test('Chat：历史、多图、工具截图；保留文本、调用 ID 和流式设置，第二遍不会重复提示', () => {
  const keep = { type: 'text', text: '前文' }
  const body = { model, stream: true, messages: [
    { role: 'user', content: [img, keep, { type: 'image_url', image_url: 'https://example.invalid/photo' }] },
    { role: 'assistant', content: null, tool_calls: [{ id: 'read-1', type: 'function', function: { name: 'read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'read-1', content: [keep, img] },
    { role: 'user', content: '继续' },
  ] }
  const expected = structuredClone(body)
  expected.messages[0].content = [text, keep, text]
  expected.messages[2].content = [keep, text]
  const out = onRequest(body, ctx('chat'))
  assert.deepEqual(out, expected)
  assert.equal(onProvider(out, ctx('chat')), undefined)
  assert.deepEqual(out, expected)
})

test('按精确的提供商匹配：其他提供商和相似名称完全放行', () => {
  for (const id of ['suoxie', 'pirten-backup', 'other']) {
    const body = { model: `${id}/pirten/gpt-6-luna`, messages: [{ role: 'user', content: [img] }] }
    const before = structuredClone(body)
    assert.equal(onRequest(body, { protocol: 'chat' }), undefined)
    assert.equal(onProvider(body, { protocol: 'chat', provider: { id, name: 'pirten' } }), undefined)
    assert.deepEqual(body, before)
  }
})

test('路由组选中 pirten 时处理，其他尝试仍能读取原图', () => {
  const request = { model: 'group/auto', messages: [{ role: 'user', content: [img] }] }
  assert.equal(onRequest(request, ctx('chat')), undefined)
  const out = onProvider(structuredClone(request), ctx('chat'))
  assert.deepEqual(out.messages[0].content, [text])
  assert.equal(onProvider(request, { protocol: 'chat', provider: { id: 'suoxie' } }), undefined)
  assert.equal(request.messages[0].content[0].image_url.url, uri)
})

test('Responses：文件 ID、图片文件、工具输出均使用 input_text；保留 PDF 与参数', () => {
  const pdf = { type: 'input_file', filename: 'doc.pdf', file_data: 'data:application/pdf;base64,TU9DSw==' }
  const call = { type: 'function_call', call_id: 'r1', name: 'read', arguments: '{"path":"a.png"}' }
  const body = { model: 'pirten/any-future-model', input: [
    { role: 'user', content: [{ type: 'input_image', file_id: 'fid' }, pdf, { type: 'input_file', filename: 'A.PNG', file_id: 'fid2' }] },
    call,
    { type: 'function_call_output', call_id: 'r1', output: [{ type: 'input_image', image_url: uri }, { type: 'input_file', file_data: uri }] },
  ] }
  assert.deepEqual(onRequest(body, ctx('responses')).input, [
    { role: 'user', content: [inputText, pdf, inputText] }, call,
    { type: 'function_call_output', call_id: 'r1', output: [inputText, inputText] },
  ])
})

test('Responses：仅能返回截图的电脑操作不会留下未配对调用', () => {
  const body = { model, input: [
    { type: 'computer_call', call_id: 'x', action: { type: 'screenshot' } },
    { type: 'computer_call_output', call_id: 'x', output: { type: 'computer_screenshot', image_url: uri } },
    { type: 'image_generation_call', result: 'mock-image' },
  ] }
  assert.deepEqual(onRequest(body, ctx('responses')).input, Array(2).fill({ role: 'user', content: [inputText] }))
})

test('Anthropic：嵌套 tool_result、图片文件和普通文件混合', () => {
  const doc = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'mock-doc' } }
  const result = { type: 'tool_result', tool_use_id: 'read', content: [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'mock' } },
    doc, { type: 'file', file: { filename: 'shot.webp', file_data: 'mock' } },
  ] }
  const body = { model, messages: [{ role: 'user', content: [result] }] }
  assert.deepEqual(onRequest(body, ctx('anthropic')).messages[0].content, [
    { type: 'tool_result', tool_use_id: 'read', content: [text, doc, text] },
  ])
})

test('Gemini：路径中的模型、两种字段风格以及函数结果；保留音频', () => {
  const audio = { inlineData: { mimeType: 'audio/wav', data: 'audio' } }
  const shot = { inlineData: { mimeType: 'image/png', data: 'mock' } }
  const body = { contents: [{ role: 'user', parts: [shot, { file_data: { mime_type: 'image/jpeg', file_uri: 'https://example.invalid/file-id' } },
    { functionResponse: { name: 'read', response: { ok: true }, parts: [audio, shot] } },
  ] }] }
  assert.deepEqual(onRequest(body, { ...ctx('gemini'), model }).contents[0].parts, [
    { text: notice }, { text: notice },
    { functionResponse: { name: 'read', response: { ok: true, imageNotices: [notice] }, parts: [audio] } },
  ])
})

test('纯文本、工具定义、参数和图片路径不触发替换', () => {
  const body = { model, tools: [{ name: 'image_url', input_schema: { example: img } }], messages: [
    { role: 'user', content: 'read foo.jpg and https://example.invalid/abc.png' },
    { role: 'assistant', content: [{ type: 'tool_use', name: 'test', input: { content: [img] } }] },
  ] }
  const before = structuredClone(body)
  assert.equal(onRequest(body, ctx('anthropic')), undefined)
  assert.equal(onProvider(body, ctx('anthropic')), undefined)
  assert.deepEqual(body, before)
})

test('工具文本中内嵌的 Base64 图片被替换，周围的文字仍在', () => {
  const body = { model, input: [{ type: 'function_call_output', call_id: '1', output: `截图 ${uri} 结束` }] }
  assert.equal(onRequest(body, ctx('responses')).input[0].output, `截图 ${notice} 结束`)
})

test('Chat：独立 images 字段的内容不会随历史重发', () => {
  const body = { model, messages: [
    { role: 'assistant', content: '预览', images: [img] },
    { role: 'user', content: [], images: ['mock1', 'mock2'] },
  ] }
  assert.deepEqual(onRequest(body, ctx('chat')).messages, [
    { role: 'assistant', content: `预览\n${notice}` },
    { role: 'user', content: [text, text] },
  ])
})

test('网络搜索等文本里的示例 Authorization 头替换为占位符，第二次处理不变', () => {
  const snippet = '## API 文档\n-H"Authorization: Bearer sk-••••"\\\ncurl -H "Authorization: Bearer ${API_KEY}" https://example.invalid/'
  const expected = '## API 文档\n-H"Authorization: Bearer [已脱敏]"\\\ncurl -H "Authorization: Bearer [已脱敏]" https://example.invalid/'
  const body = { model, messages: [
    { role: 'user', content: '查一下这个接口的文档' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'w1', type: 'function', function: { name: 'websearch', arguments: '{"query":"curl"}' } }] },
    { role: 'tool', tool_call_id: 'w1', content: snippet },
  ] }
  const out = onRequest(body, ctx('chat'))
  assert.equal(out.messages[2].content, expected)
  assert.equal(out.messages[1].tool_calls[0].function.arguments, '{"query":"curl"}')
  const again = structuredClone(out)
  assert.equal(onProvider(again, ctx('chat')), undefined)
  assert.deepEqual(again, out)
})

test('认证头覆盖引号、大小写、真实密钥和变量形式并全部替换', () => {
  const replace = [
    ['{"Authorization": "Bearer sk-••••"}', '{"Authorization": "Bearer [已脱敏]"}'],
    ["headers = {'authorization': 'bearer your_token_here'}", "headers = {'authorization': 'bearer [已脱敏]'}"],
    ['Authorization:Bearer $API_KEY', 'Authorization:Bearer [已脱敏]'],
    ['Proxy-Authorization: Bearer %s', 'Proxy-Authorization: Bearer [已脱敏]'],
    ['Authorization: Bearer abc', 'Authorization: Bearer [已脱敏]'],
    ['Authorization: Bearer sk-1234567890abcdefghij', 'Authorization: Bearer [已脱敏]'],
    ['Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature123', 'Authorization: Bearer [已脱敏]'],
    ['Authorization: Bearer ghp_1234567890abcdef1234567890abcdef1234', 'Authorization: Bearer [已脱敏]'],
    ['Authorization: Bearer {{API_KEY_abcd1234}}', 'Authorization: Bearer [已脱敏]'],
    ['Authorization: Bearer <redacted>', 'Authorization: Bearer [已脱敏]'],
    ['Authorization: Bearer [REDACTED]', 'Authorization: Bearer [已脱敏]'],
  ]
  for (const [input, expected] of replace) {
    const body = { model, messages: [{ role: 'user', content: input }] }
    assert.equal(onRequest(body, ctx('chat')).messages[0].content, expected)
  }
  const alreadyRedacted = { model, messages: [{ role: 'user', content: 'Authorization: Bearer [已脱敏]' }] }
  assert.equal(onRequest(alreadyRedacted, ctx('chat')), undefined)
  assert.equal(alreadyRedacted.messages[0].content, 'Authorization: Bearer [已脱敏]')
})

test('四种协议都替换认证头，签名和加密推理块原样保留', () => {
  const snippet = 'Authorization: Bearer sk-••••'
  const replaced = 'Authorization: Bearer [已脱敏]'
  const responses = { model, input: [
    { type: 'function_call_output', call_id: '1', output: `输出：${snippet}` },
    { type: 'reasoning', encrypted_content: `加密：${snippet}`, summary: [{ type: 'summary_text', text: `摘要：${snippet}` }] },
  ] }
  const outResponses = onRequest(responses, ctx('responses'))
  assert.equal(outResponses.input[0].output, `输出：${replaced}`)
  assert.equal(outResponses.input[1].encrypted_content, `加密：${snippet}`)
  assert.equal(outResponses.input[1].summary[0].text, `摘要：${replaced}`)

  const anthropic = { model, messages: [{ role: 'assistant', content: [
    { type: 'tool_use', id: 't1', name: 'websearch', input: { query: 'x' } },
    { type: 'thinking', thinking: `推理：${snippet}`, signature: `sig-${snippet}` },
  ] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: `文档：${snippet}` }] }] }
  const outAnthropic = onRequest(anthropic, ctx('anthropic'))
  assert.equal(outAnthropic.messages[0].content[1].thinking, `推理：${snippet}`)
  assert.equal(outAnthropic.messages[0].content[1].signature, `sig-${snippet}`)
  assert.equal(outAnthropic.messages[1].content[0].content, `文档：${replaced}`)

  const gemini = { model, contents: [{ role: 'user', parts: [
    { functionResponse: { name: 'websearch', response: { result: `文档：${snippet}` } } },
    { text: `思考：${snippet}`, thought: true, thoughtSignature: 'sig' },
  ] }] }
  const outGemini = onRequest(gemini, ctx('gemini'))
  assert.equal(outGemini.contents[0].parts[0].functionResponse.response.result, `文档：${replaced}`)
  assert.equal(outGemini.contents[0].parts[1].text, `思考：${snippet}`)
  assert.equal(outGemini.contents[0].parts[1].thoughtSignature, 'sig')
})

test('日志：每个请求只记录一次隐私安全的字段并统计图片数量', () => {
  const before = logs.length
  const body = { model: 'pirten/log-test', messages: [{ role: 'user', content: [img, img] }] }
  const requestContext = ctx('chat')
  onRequest(body, requestContext)
  onProvider(body, requestContext)

  assert.equal(logs.length - before, 1)
  const record = JSON.parse(logs[before])
  assert.deepEqual(Object.keys(record), ['timestamp', 'model', 'imageCount', 'result'])
  assert.equal(record.model, 'pirten/log-test')
  assert.equal(record.imageCount, 2)
  assert.equal(record.result, 'replaced')
  assert.match(record.timestamp, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(logs[before].includes('image_url'), false)
  assert.equal(logs[before].includes('前文'), false)

  const noImage = { model: 'pirten/log-test', messages: [{ role: 'user', content: '继续' }] }
  onRequest(noImage, ctx('chat'))
  assert.equal(logs.length - before, 2)
  assert.deepEqual(JSON.parse(logs[before + 1]), {
    timestamp: JSON.parse(logs[before + 1]).timestamp,
    model: 'pirten/log-test',
    imageCount: 0,
    result: 'no-images',
  })

  const separateImages = { model: 'pirten/log-test-separate', messages: [{ role: 'user', content: '预览', images: ['one', 'two', 'three'] }] }
  onRequest(separateImages, ctx('chat'))
  const last = logs.at(-1)
  assert.deepEqual(JSON.parse(last), {
    timestamp: JSON.parse(last).timestamp,
    model: 'pirten/log-test-separate',
    imageCount: 3,
    result: 'replaced',
  })

  console.log = originalLog
})
