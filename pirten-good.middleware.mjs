import { addReminder, CLOSED, directModel, historyTurn, LAST_TURN, reminder, TURN_FIELD } from './turns.mjs'

const NOTICE = '该模型接口不支持图片，请不要读取图片，若必要，请指派子代理（suoxie/GPT-6 Luna）为你读图并只接收子代理的回复报告。'
const AUTH_PLACEHOLDER = '[已脱敏]'
// Authorization: Bearer <token>, in plain text, JSON/YAML quotes and curl -H.
const AUTH_BEARER = /(\b(?:Proxy-)?Authorization["']?\s*:\s*["']?[ \t]*Bearer[ \t]+)(\{\{[^{}\s]+\}\}|\[[^\[\]\s]+\]|<[^<>\s]+>|\$\{[^{}\s]+\}|\$[A-Za-z_][A-Za-z0-9_]*|[^\s"'`\\,;)\]}]+)/gi
// Formats Magpie's own redaction rules mask (and put back in the reply): left untouched.
const REAL_BEARER_TOKEN = [
  /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/,
  /^(?:sk|rk|pk)-(?:proj-|ant-|live-|test-|org-)?[A-Za-z0-9_-]{20,}$/i,
  /^(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}$/,
  /^github_pat_[A-Za-z0-9_]{20,}$/,
  /^glpat-[A-Za-z0-9_-]{16,}$/,
  /^AIza[0-9A-Za-z_-]{20,}$/,
  /^xox[baprs]-[A-Za-z0-9-]{10,}$/,
  /^sk_live_[A-Za-z0-9]{16,}$/,
  /^(?:AKIA|ASIA)[0-9A-Z]{16}$/,
  /^hf_[A-Za-z0-9]{20,}$/,
  /^gsk_[A-Za-z0-9]{20,}$/,
  /^xai-[A-Za-z0-9]{16,}$/,
  /^npm_[A-Za-z0-9]{20,}$/,
  /^pypi-[A-Za-z0-9_-]{20,}$/,
  /^dop_v1_[a-fA-F0-9]{32,}$/,
  /^SG\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/,
  /^(?:cfut_|cfat_|cfk_|cfoat_)[A-Za-z0-9_-]{16,}$/,
  /^v1\.0-[A-Za-z0-9_-]{20,}$/,
  /^oc_sk_[A-Za-z0-9]{16,}$/,
]
const OPAQUE_AUTH_FIELDS = new Set(['signature', 'thinkingSignature', 'thoughtSignature', 'thought_signature', 'encrypted_content', 'encryptedContent'])

function bracketPlaceholder(token) {
  return /^(?:\{\{[^{}\s]+\}\}|\[[^\[\]\s]+\]|<[^<>\s]+>)$/.test(token)
}

function keepBearerToken(token) {
  if (bracketPlaceholder(token)) return true
  return REAL_BEARER_TOKEN.some(re => re.test(token))
}

// pirten rejects a request that still carries Authorization: Bearer code, even
// when the token is only a web page's example (sk-••••, ${API_KEY}) that Magpie
// rightly leaves alone. Real-format credentials stay for Magpie to mask and put
// back; other tokens become a bracketed placeholder both sides accept.
export function sanitizeAuthHeaders(text) {
  if (typeof text !== 'string' || !/authorization/i.test(text)) return text
  return text.replace(AUTH_BEARER, (match, prefix, token) => keepBearerToken(token) ? match : prefix + AUTH_PLACEHOLDER)
}

function sanitizeAuthInPlace(value) {
  if (typeof value === 'string') return sanitizeAuthHeaders(value)
  if (!value || typeof value !== 'object') return value
  let changed = false
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const item = value[i]
      if (typeof item === 'string') {
        const next = sanitizeAuthHeaders(item)
        if (next !== item) { value[i] = next; changed = true }
      } else if (item && typeof item === 'object') {
        if (sanitizeAuthInPlace(item)) changed = true
      }
    }
    return changed
  }
  // Signed and encrypted vendor blocks must go back byte for byte.
  if (value.type === 'thinking' || value.type === 'redacted_thinking' || value.type === 'thought' || value.thought === true || value.thoughtSignature || value.thought_signature) return false
  for (const key of Object.keys(value)) {
    if (OPAQUE_AUTH_FIELDS.has(key)) continue
    const child = value[key]
    if (typeof child === 'string') {
      const next = sanitizeAuthHeaders(child)
      if (next !== child) { value[key] = next; changed = true }
    } else if (child && typeof child === 'object') {
      if (sanitizeAuthInPlace(child)) changed = true
    }
  }
  return changed
}

function sanitizeAuth(body) {
  try { return sanitizeAuthInPlace(body) } catch { return false }
}

function writeLog(ctx, model, imageCount, result) {
  const state = ctx.state || (ctx.state = {})
  if (state.pirtenGoodLogged) return
  state.pirtenGoodLogged = true
  const record = {
    timestamp: new Date().toISOString(),
    model: typeof model === 'string' ? model : 'unknown',
    imageCount,
    result,
  }
  // Magpie's moejs middleware runtime has no Node APIs or filesystem access.
  // console.log is captured in Magpie's log and is rate-limited by the host.
  console.log(JSON.stringify(record))
}

function imageFile(file) {
  if (!file || typeof file !== 'object') return false
  const mime = file.mimeType || file.mime_type || file.media_type || file.mediaType || file.mime
  if (typeof mime === 'string' && /^image\//i.test(mime)) return true
  const data = file.file_data || file.data || file.url || file.file_url || file.fileUri || file.file_uri
  if (typeof data === 'string' && /^data:image\//i.test(data)) return true
  const name = file.filename || file.fileName || file.file_url || file.fileUri || file.file_uri || file.url
  return typeof name === 'string' && /\.(?:png|jpe?g|webp|gif|bmp|tiff?|avif|heic|heif|svg|ico)(?:[?#].*)?$/i.test(name)
}

function isImage(part) {
  if (!part || typeof part !== 'object') return false
  switch (part.type) {
    case 'image':
    case 'image_url':
    case 'image_file':
    case 'input_image':
    case 'output_image':
    case 'computer_screenshot':
      return true
    case 'file':
    case 'input_file':
    case 'document':
      return imageFile(part) || imageFile(part.file) || imageFile(part.source)
    default:
      return part.image_url != null || imageFile(part.inlineData || part.inline_data || part.fileData || part.file_data)
  }
}

function filter(body, protocol, model, ctx, changed) {
  // Magpie passes the client's format, even when it translates Chat to Responses.
  const responses = protocol === 'responses'
  let imageCount = 0

  function textPart(role) {
    changed = true
    imageCount++
    if (protocol === 'gemini') return { text: NOTICE }
    const type = responses ? (role === 'assistant' ? 'output_text' : 'input_text') : 'text'
    return { type, text: NOTICE }
  }

  function cleanText(text) {
    if (typeof text !== 'string' || !/data:image\//i.test(text)) return text
    // Some tools embed a data URI in Markdown or a serialized result.
    const result = text.replace(/data:image\/[\w.+-]+(?:;charset=[\w.-]+)?;base64,[a-z0-9+/_=-]+/gi, () => {
      imageCount++
      return NOTICE
    })
    if (result !== text) changed = true
    return result
  }

  function visit(part, role) {
    if (typeof part === 'string') return cleanText(part)
    if (!part || typeof part !== 'object') return part
    if (Array.isArray(part)) {
      for (let i = 0; i < part.length; i++) part[i] = visit(part[i], role)
      return part
    }
    if (isImage(part)) return textPart(role)

    // Walk message and result content only. Tool schemas and call arguments
    // can themselves describe images, and must stay intact.
    const speaker = part.role || role
    if (typeof part.text === 'string') part.text = cleanText(part.text)
    if (part.content != null) part.content = visit(part.content, speaker)
    if (part.parts != null) part.parts = visit(part.parts, speaker)
    if (part.output != null) part.output = visit(part.output, speaker)
    // Some Chat clients keep images in a separate array on the message.
    if (part.role && Array.isArray(part.images) && part.images.length) {
      const count = part.images.length
      delete part.images
      if (Array.isArray(part.content)) {
        for (let i = 0; i < count; i++) part.content.push(textPart(speaker))
      } else {
        imageCount += count
        part.content = [part.content, ...Array(count).fill(NOTICE)].filter(Boolean).join('\n')
      }
      changed = true
    }
    if (part.type === 'document' && part.source?.content) {
      part.source.content = visit(part.source.content, speaker)
    }

    // Gemini functionResponse.parts permits files only. Move the notice
    // into the JSON result so the function response remains valid.
    const fn = part.functionResponse || part.function_response
    if (fn?.response != null) fn.response = visit(fn.response, speaker)
    if (Array.isArray(fn?.parts) && fn.parts.some(isImage)) {
      const keep = fn.parts.filter(p => !isImage(p))
      const removed = fn.parts.length - keep.length
      const notices = Array(removed).fill(NOTICE)
      imageCount += removed
      if (keep.length) fn.parts = keep
      else delete fn.parts
      fn.response = { ...fn.response, imageNotices: notices }
      changed = true
    }
    return part
  }

  if (responses && Array.isArray(body.input)) {
    // A computer_call_output only accepts a screenshot. Represent the pair
    // as one text message instead of leaving a tool call without an output.
    const screenshots = new Set(body.input
      .filter(item => item?.type === 'computer_call_output' && isImage(item.output))
      .map(item => item.call_id))
    body.input = body.input.filter(item => item?.type !== 'computer_call' || !screenshots.has(item.call_id))
    for (let i = 0; i < body.input.length; i++) {
      const item = body.input[i]
      if (isImage(item) || (item?.type === 'computer_call_output' && isImage(item.output)) ||
          (item?.type === 'image_generation_call' && item.result)) {
        body.input[i] = { role: 'user', content: [textPart('user')] }
      }
    }
  }

  for (const key of ['messages', 'input', 'contents', 'system', 'systemInstruction', 'system_instruction', 'instructions']) {
    if (body[key] != null) body[key] = visit(body[key], 'user')
  }
  if (sanitizeAuth(body)) changed = true
  writeLog(ctx, model, imageCount, imageCount ? 'replaced' : 'no-images')
  // Without an edit, Magpie can reuse the original request bytes.
  if (changed) return body
}

function apply(body, ctx, model, turn, changed = false) {
  try {
    const text = reminder(turn)
    if (text) addReminder(body, ctx.protocol, text)
    return filter(body, ctx.protocol, model, ctx, changed || !!text)
  } catch {
    writeLog(ctx, model, 0, 'error')
    if (typeof ctx.reject === 'function') return ctx.reject(400, NOTICE)
  }
}

// Direct requests must be cleaned before Magpie checks vision capabilities,
// masks images or tries to have another model describe them.
export function onRequest(body, ctx) {
  const model = directModel(body, ctx)
  if (!model) return
  const reserved = body[TURN_FIELD]
  const marked = Object.prototype.hasOwnProperty.call(body, TURN_FIELD)
  if (marked) delete body[TURN_FIELD]
  const turn = Number.isSafeInteger(reserved) && reserved > 0 ? reserved : historyTurn(body, ctx.protocol)
  if (turn > LAST_TURN) {
    writeLog(ctx, model, 0, 'limit-reached')
    return ctx.reject(403, CLOSED)
  }
  const state = ctx.state || (ctx.state = {})
  state.pirtenGoodDirect = true
  return apply(body, ctx, model, turn, marked)
}

// A group, alias or fallback may only resolve to pirten at this point.
export function onProvider(body, ctx) {
  if (ctx.provider?.id === 'pirten') {
    const model = ctx.model || body.model || ctx.provider.model
    // Magpie does not permit rejection once routing has selected a provider.
    // Each attempt starts with the onRequest body; never append its notice twice.
    const turn = ctx.state?.pirtenGoodDirect ? 0 : historyTurn(body, ctx.protocol)
    return apply(body, ctx, model, turn)
  }
}
