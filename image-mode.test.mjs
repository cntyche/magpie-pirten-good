import assert from 'node:assert/strict'
import test from 'node:test'
import { onProvider, onRequest } from './pirten-good.middleware.mjs'
import { CLOSED, HANDOFF, TURN_FIELD } from './turns.mjs'

const model = 'pirten/test'
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKSUAAAAASUVORK5CYII='
const dataUri = 'data:image/png;base64,' + png
const image = { type: 'image_url', image_url: { url: dataUri } }
const label = '[图片 Base64 image/png ' + png + ']'
const notice = '该模型接口不支持图片，请不要读取图片，若必要，请指派子代理（suoxie/GPT-6 Luna）为你读图并只接收子代理的回复报告。'
const context = (protocol, imageMode = 'base64Text') => ({ protocol, state: {}, options: { imageMode }, provider: { id: 'pirten' } })
const direct = (body, ctx) => {
  const prepared = onRequest(body, ctx) || body
  return onProvider(prepared, ctx) || prepared
}

test('只有显式 base64Text 才启用，安装时缺省值仍是原提示', () => {
  for (const options of [undefined, {}, { imageMode: 'replace' }, { imageMode: 'bad' }, { imageMode: true }]) {
    const body = { model, messages: [{ role: 'user', content: [image] }] }
    assert.deepEqual(direct(body, { ...context('chat'), options }).messages[0].content, [{ type: 'text', text: notice }])
  }
})

test('Chat：图片字节在两阶段之间只存于 state，重试隔离，日志只记录元数据', () => {
  const body = { model, messages: [{ role: 'user', content: [image, { type: 'text', text: '说明' }] }] }
  const ctx = context('chat')
  const logs = []
  const old = console.log
  console.log = value => logs.push(value)
  try {
    const prepared = onRequest(body, ctx)
    assert.equal(JSON.stringify(prepared).includes(png), false)
    const other = onProvider(structuredClone(prepared), { ...ctx, provider: { id: 'pirten-backup' } })
    assert.deepEqual(other.messages[0].content, [{ type: 'text', text: notice }, { type: 'text', text: '说明' }])
    for (let attempt = 0; attempt < 2; attempt++) {
      const out = onProvider(structuredClone(prepared), ctx)
      assert.deepEqual(out.messages[0].content, [{ type: 'text', text: label }, { type: 'text', text: '说明' }])
      const encoded = /\[图片 Base64 image\/png (.+)\]/.exec(out.messages[0].content[0].text)[1]
      assert.deepEqual(Buffer.from(encoded, 'base64'), Buffer.from(png, 'base64'))
      assert.equal(onProvider(out, ctx), undefined)
    }
    assert.equal(logs.length, 1)
    assert.deepEqual(Object.keys(JSON.parse(logs[0])), ['timestamp', 'model', 'imageCount', 'result'])
    assert.equal(JSON.parse(logs[0]).imageCount, 1)
    assert.doesNotMatch(logs[0], /Base64|iVBOR|说明|pirten-good-image/)
  } finally { console.log = old }
})

test('Chat：images 数据 URI、带签名的裸 PNG、链接、无图片数据和无效编码', () => {
  const body = { model, messages: [{ role: 'user', content: '正文', images: [
    dataUri, png, 'https://example.invalid/image.png?token=private', 'file-id-only',
    { type: 'image', source: { media_type: 'image/png', data: 'bad!payload' } },
  ] }] }
  const out = direct(body, context('chat')).messages[0]
  assert.equal(out.images, undefined)
  const [message, data, bare, url, file, malformed] = out.content.split('\n')
  assert.equal(message, '正文')
  assert.equal(data, label)
  assert.equal(bare, label)
  assert.match(url, /只提供了远程图片链接/)
  assert.match(file, /没有可用的 Base64 图片数据/)
  assert.equal(malformed, file)
  assert.doesNotMatch(out.content, /example.invalid|private|file-id-only|bad!payload/)
})

test('Responses：保留工具调用、PDF 和密文，截图对转换为合法消息', () => {
  const pdf = { type: 'input_file', filename: 'file.pdf', file_data: 'data:application/pdf;base64,VEVTVA==' }
  const tool = { type: 'function_call', name: 'mock', call_id: 'a', arguments: JSON.stringify({ x: dataUri }) }
  const sealed = { type: 'reasoning', encrypted_content: dataUri }
  const body = { model, input: [
    { role: 'assistant', content: [{ type: 'output_image', b64_json: png, mime_type: 'image/png' }] },
    { role: 'user', content: [{ type: 'input_image', file_id: 'private-fid' }, pdf] },
    tool, { type: 'function_call_output', call_id: 'a', output: [{ type: 'input_file', filename: 'pic.png', file_data: dataUri }] },
    sealed, { type: 'computer_call', call_id: 'screen', action: { type: 'screenshot' } },
    { type: 'computer_call_output', call_id: 'screen', output: { type: 'computer_screenshot', image_url: dataUri } },
    { type: 'image_generation_call', result: png },
  ] }
  const out = direct(body, context('responses')).input
  const text = { type: 'input_text', text: label }
  assert.deepEqual(out[0].content, [{ type: 'output_text', text: label }])
  assert.match(out[1].content[0].text, /只提供了图片文件 ID/)
  assert.doesNotMatch(out[1].content[0].text, /private-fid/)
  assert.deepEqual(out[1].content[1], pdf)
  assert.deepEqual(out[2], tool)
  assert.deepEqual(out[3], { type: 'function_call_output', call_id: 'a', output: [text] })
  assert.deepEqual(out[4], sealed)
  assert.deepEqual(out[5], { role: 'user', content: [text] })
  assert.deepEqual(out[6], { role: 'user', content: [{ type: 'input_text', text: '[图片 Base64 ' + png + ']' }] })
})

test('Anthropic：二进制不受凭据正则误匹配影响，普通文本仍脱敏，PDF 与签名保留', () => {
  const prefix = 'AIzaSyA1234567890abcdefg'
  assert.equal(prefix.length % 4, 0)
  const signed = { type: 'thinking', text: dataUri, thinking: 'Authorization: Bearer test', signature: 'sig' }
  const pdf = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: png } }
  const body = { model, messages: [{ role: 'assistant', content: [signed] }, { role: 'user', content: [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: prefix } },
    { type: 'tool_result', tool_use_id: 't', content: [pdf, image] },
    { type: 'text', text: '凭据 ' + prefix },
  ] }] }
  const out = direct(body, context('anthropic')).messages
  assert.deepEqual(out[0].content[0], signed)
  assert.equal(out[1].content[0].text, '[图片 Base64 image/png ' + prefix + ']')
  assert.deepEqual(out[1].content[1], { type: 'tool_result', tool_use_id: 't', content: [pdf, { type: 'text', text: label }] })
  assert.equal(out[1].content[2].text, '凭据 [已脱敏]')
})

test('Gemini：驼峰和下划线内联数据，函数附件移入合法 JSON，签名和音频保留', () => {
  const primary = { inlineData: { mimeType: 'image/png', data: png } }
  const alt = { inline_data: { mime_type: 'image/png', data: png.replace(/\//g, '_').replace(/\+/g, '-').replace(/=+$/, '') } }
  const audio = { inlineData: { mimeType: 'audio/wav', data: 'VEVTVA==' } }
  const signed = { thought: true, thoughtSignature: 'sig', text: dataUri }
  const body = { model, contents: [{ role: 'user', parts: [primary, alt, signed,
    { function_response: { name: 'read', response: { ok: true, imageNotices: ['original'] }, parts: [audio, alt] } },
  ] }] }
  const out = direct(body, context('gemini')).contents[0].parts
  assert.deepEqual(out, [{ text: label }, { text: label }, signed, { function_response: {
    name: 'read', response: { ok: true, imageNotices: ['original', label] }, parts: [audio],
  } }])
})

test('路由组：仅选中 pirten 时转换；字符串工具结果和 JSON 保留结构', () => {
  const body = { model: 'group/test', input: [{ type: 'function_call_output', call_id: 'x', output: JSON.stringify({ text: '图片 ' + dataUri + ' 尾部' }) }] }
  const ctx = context('responses')
  assert.equal(onRequest(body, ctx), undefined)
  assert.equal(onProvider(structuredClone(body), { ...ctx, provider: { id: 'other' } }), undefined)
  const out = onProvider(structuredClone(body), ctx)
  assert.equal(JSON.parse(out.input[0].output).text, '图片 ' + label + ' 尾部')
  assert.equal(onProvider(out, ctx), undefined)
  assert.ok(body.input[0].output.includes(dataUri))
})

test('交接与拒绝在 base64Text 模式下维持原有边界', () => {
  const make = turn => ({ model, [TURN_FIELD]: turn, messages: [{ role: 'user', content: [image] }] })
  const ctx = context('chat')
  const out = direct(make(91), ctx)
  assert.deepEqual(out.messages, [{ role: 'system', content: HANDOFF }, { role: 'user', content: [{ type: 'text', text: label }] }])
  assert.equal(out[TURN_FIELD], undefined)
  const closed = context('chat')
  closed.reject = (status, message) => ({ status, message })
  assert.deepEqual(onRequest(make(96), closed), { status: 403, message: CLOSED })
  assert.equal(closed.state.pirtenGoodImages, undefined)
})
