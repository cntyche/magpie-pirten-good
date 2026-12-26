export const NORMAL_TURNS = 90
export const LAST_TURN = NORMAL_TURNS + 5
export const TURN_FIELD = '__pirten_good_turn'
export const HANDOFF = '当前会话已经触顶轮次极限，请结束工作并在5轮次请求内返回给下一个会话的工作交接提示词'
export const CLOSED = '当前会话已用完90轮请求和5轮交接请求，请开启新会话。'

export function directModel(body, ctx) {
  const model = body.model || ctx.model
  if (typeof model === 'string' && model.startsWith('pirten/')) return model
}

// Estimate from completed model replies when no stable session ID is available.
// Responses can represent one reply as text, reasoning and several parallel calls.
export function historyTurn(body, protocol) {
  let turn = 1
  if (protocol === 'responses') {
    if (typeof body.input === 'string') return turn
    if (!Array.isArray(body.input)) return body.previous_response_id || body.conversation ? turn : 0
    let inReply = false
    for (const item of body.input) {
      const type = typeof item?.type === 'string' ? item.type : ''
      if (item?.role === 'user' || item?.role === 'tool' || type.endsWith('_call_output')) {
        inReply = false
      } else if (item?.role === 'assistant' || type.endsWith('_call')) {
        if (!inReply) turn++
        inReply = true
      }
    }
    return turn
  }
  const gemini = protocol === 'gemini'
  const messages = gemini ? body.contents : body.messages
  if (!Array.isArray(messages)) return 0
  for (const message of messages) {
    if (message?.role === (gemini ? 'model' : 'assistant')) turn++
  }
  return turn
}

export function reminder(turn) {
  if (turn <= NORMAL_TURNS) return
  if (turn === NORMAL_TURNS + 1) return HANDOFF
  if (turn >= LAST_TURN) return '已到最后一轮交接请求，请停止调用工具，立即返回给下一个会话的工作交接提示词。'
  return `含本次在内只剩${LAST_TURN - turn + 1}轮交接请求，请结束工作并返回给下一个会话的工作交接提示词。`
}

// Keep the client's instructions and tool-call/result pairs intact.
export function addReminder(body, protocol, text) {
  if (protocol === 'gemini') {
    const key = body.system_instruction != null ? 'system_instruction' : 'systemInstruction'
    const system = body[key] || {}
    if (typeof system === 'string') body[key] = { parts: [{ text: system }, { text }] }
    else body[key] = { ...system, parts: [...(system.parts || []), { text }] }
  } else if (protocol === 'chat') {
    let index = 0
    while (['system', 'developer'].includes(body.messages[index]?.role)) index++
    body.messages.splice(index, 0, { role: 'system', content: text })
  } else {
    const key = protocol === 'responses' ? 'instructions' : 'system'
    if (Array.isArray(body[key])) {
      body[key].push(key === 'instructions' ? { role: 'developer', content: text } : { type: 'text', text })
    } else {
      body[key] = body[key] ? `${body[key]}\n\n${text}` : text
    }
  }
}
