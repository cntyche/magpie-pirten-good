import assert from 'node:assert/strict'
import test from 'node:test'
import { onProvider, onRequest } from './pirten-good.middleware.mjs'
import { historyTurn, TURN_FIELD } from './turns.mjs'

const model = 'pirten/gpt-6.3-astra'
const handoff = '当前会话已经触顶轮次极限，请结束工作并在5轮次请求内返回给下一个会话的工作交接提示词'
const context = protocol => ({
  protocol, model, provider: { id: 'pirten' }, state: {},
  reject: (status, message) => ({ status, message }),
})
const user = { role: 'user', content: '继续' }
const assistant = { role: 'assistant', content: '已完成' }
const messages = count => [...Array.from({ length: count }, () => [user, assistant]).flat(), user]
const logs = []
const log = console.log
test.before(() => { console.log = line => logs.push(JSON.parse(line)) })
test.after(() => { console.log = log })

test('第 90 次正常，第 91 次有原文，第 92–95 次倒计时，第 96 次及以后拒绝', () => {
  for (const turn of [1, 90, 91, 92, 93, 94, 95, 96, 97]) {
    const body = { model, stream: true, messages: messages(turn - 1) }
    const ctx = context('chat')
    const out = onRequest(body, ctx)
    if (turn <= 90) assert.equal(out, undefined)
    else if (turn <= 95) {
      const prompt = out.messages[0]
      assert.equal(prompt.role, 'system')
      if (turn === 91) assert.equal(prompt.content, handoff)
      else if (turn === 95) assert.match(prompt.content, /最后一轮/)
      else assert.ok(prompt.content.includes(`只剩${96 - turn}轮`))
      assert.deepEqual(out.messages.slice(1), messages(turn - 1))
      assert.equal(out.stream, true)
      for (let i = 0; i < 2; i++) {
        const attempt = structuredClone(out)
        assert.equal(onProvider(attempt, ctx), undefined)
        assert.deepEqual(attempt, out)
      }
    } else {
      assert.equal(out.status, 403)
      assert.match(out.message, /请开启新会话/)
      assert.equal(logs.at(-1).result, 'limit-reached')
      assert.deepEqual(Object.keys(logs.at(-1)), ['timestamp', 'model', 'imageCount', 'result'])
    }
  }
})

test('带会话计数时以实际请求数为准，内部字段不传给上游，图片和交接同时处理', () => {
  const old = { model, messages: messages(102), [TURN_FIELD]: 3 }
  assert.deepEqual(onRequest(old, context('chat')), { model, messages: messages(102) })
  const ctx = context('responses')
  const body = { model, input: [{ role: 'user', content: [{ type: 'input_image', file_id: 'demo' }] }], [TURN_FIELD]: 91 }
  const out = onRequest(body, ctx)
  assert.equal(out.instructions, handoff)
  assert.equal(out.input[0].content[0].type, 'input_text')
  assert.equal(TURN_FIELD in out, false)
  assert.equal(onProvider(out, ctx), undefined)
  assert.equal(out.instructions, handoff)
  assert.equal(logs.at(-1).imageCount, 1)
  const blocked = { model, input: '继续', [TURN_FIELD]: 96 }
  assert.equal(onRequest(blocked, context('responses')).status, 403)
  assert.equal(TURN_FIELD in blocked, false)
})

test('保留四种协议的原系统指令、调用和用户消息', () => {
  const system = { role: 'developer', content: '原指令' }
  const cases = [
    ['chat', { messages: [system, user] }, { messages: [system, { role: 'system', content: handoff }, user] }],
    ['responses', { instructions: '原指令', input: '继续' }, { instructions: `原指令\n\n${handoff}`, input: '继续' }],
    ['anthropic', { system: '原指令', messages: [user] }, { system: `原指令\n\n${handoff}`, messages: [user] }],
    ['anthropic', { system: [{ type: 'text', text: '原指令' }], messages: [user] },
      { system: [{ type: 'text', text: '原指令' }, { type: 'text', text: handoff }], messages: [user] }],
    ...['systemInstruction', 'system_instruction'].map(k => ['gemini',
      { [k]: { parts: [{ text: '原指令' }] }, contents: [] },
      { [k]: { parts: [{ text: '原指令' }, { text: handoff }] }, contents: [] }]),
  ]
  for (const [protocol, body, expected] of cases) {
    assert.deepEqual(onRequest({ ...body, [TURN_FIELD]: 91 }, context(protocol)), expected)
  }
})

test('无会话标识时用已完成回复估算；并行调用、推理和多个工具结果不多占轮次', () => {
  const input = [user, { type: 'reasoning' }, assistant, { type: 'function_call' }, { type: 'function_call' },
    { type: 'function_call_output' }, { type: 'function_call_output' }, { type: 'computer_call' },
    { type: 'computer_call_output' }, assistant, user]
  assert.equal(historyTurn({ input }, 'responses'), 4)
  assert.equal(historyTurn({ messages: [user, assistant, { role: 'tool' }, { role: 'tool' }] }, 'chat'), 2)
  assert.equal(historyTurn({ messages: [user, assistant, { role: 'user', content: [{ type: 'tool_result' }] }] }, 'anthropic'), 2)
  assert.equal(historyTurn({ contents: [{ role: 'user' }, { role: 'model' }, { role: 'user' }] }, 'gemini'), 2)
  const body = { model, input: messages(90) }
  assert.equal(onRequest(body, context('responses')).instructions, handoff)
})

test('只给实际路由到 pirten 的尝试添加提示，其他模型和相似名称不触发限额', () => {
  for (const id of ['group', 'suoxie', 'pirten-backup']) {
    const body = { model: `${id}/auto`, messages: messages(99) }
    const ctx = { ...context('chat'), provider: { id } }
    assert.equal(onRequest(body, ctx), undefined)
    assert.equal(onProvider(body, ctx), undefined)
    assert.deepEqual(body.messages, messages(99))
  }
  const request = { model: 'group/auto', messages: messages(90) }
  const ctx = context('chat')
  assert.equal(onRequest(request, ctx), undefined)
  const attempt = onProvider(structuredClone(request), ctx)
  assert.equal(attempt.messages[0].content, handoff)
  assert.deepEqual(request.messages, messages(90))
})
