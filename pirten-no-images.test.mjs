import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { tmpdir } from 'node:os'

const logFile = join(tmpdir(), `magpie-pirten-no-images-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.jsonl`)
process.env.PIRTEN_NO_IMAGES_LOG_FILE = logFile
const { onProvider, onRequest } = await import('./pirten-no-images.middleware.mjs')

const notice = '该模型接口不支持图片，请不要读取图片，若必要，请指派子代理（suoxie/GPT-6 Luna）为你读图并只接收子代理的回复报告。'
const model = 'pirten/gpt-6.3-astra'
const text = { type: 'text', text: notice }
const inputText = { type: 'input_text', text: notice }
const uri = 'data:image/png;base64,TU9DSw=='
const img = { type: 'image_url', image_url: { url: uri, detail: 'high' } }
const ctx = protocol => ({ protocol, provider: { id: 'pirten' }, reject: () => assert.fail('unexpected rejection') })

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

test('日志：每个请求只记录一次隐私安全的字段并统计图片数量', () => {
  const before = existsSync(logFile) ? statSync(logFile).size : 0
  const body = { model: 'pirten/log-test', messages: [{ role: 'user', content: [img, img] }] }
  onRequest(body, ctx('chat'))
  onProvider(body, ctx('chat'))

  const lines = readFileSync(logFile, 'utf8').slice(before).trim().split('\n')
  assert.equal(lines.length, 1)
  const record = JSON.parse(lines[0])
  assert.deepEqual(Object.keys(record), ['timestamp', 'model', 'imageCount', 'result'])
  assert.equal(record.model, 'pirten/log-test')
  assert.equal(record.imageCount, 2)
  assert.equal(record.result, 'replaced')
  assert.match(record.timestamp, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(lines[0].includes('image_url'), false)
  assert.equal(lines[0].includes('前文'), false)

  const noImage = { model: 'pirten/log-test', messages: [{ role: 'user', content: '继续' }] }
  onRequest(noImage, ctx('chat'))
  const next = readFileSync(logFile, 'utf8').slice(before).trim().split('\n')
  assert.equal(next.length, 2)
  assert.deepEqual(JSON.parse(next[1]), {
    timestamp: JSON.parse(next[1]).timestamp,
    model: 'pirten/log-test',
    imageCount: 0,
    result: 'no-images',
  })

  const separateImages = { model: 'pirten/log-test-separate', messages: [{ role: 'user', content: '预览', images: ['one', 'two', 'three'] }] }
  onRequest(separateImages, ctx('chat'))
  const last = readFileSync(logFile, 'utf8').trim().split('\n').at(-1)
  assert.deepEqual(JSON.parse(last), {
    timestamp: JSON.parse(last).timestamp,
    model: 'pirten/log-test-separate',
    imageCount: 3,
    result: 'replaced',
  })
})
