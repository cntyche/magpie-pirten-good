import { addReminder, CLOSED, directModel, historyTurn, LAST_TURN, reminder, TURN_FIELD } from './turns.mjs'

const NOTICE = '该模型接口不支持图片，请不要读取图片，若必要，请指派子代理（suoxie/GPT-6 Luna）为你读图并只接收子代理的回复报告。'
const AUTH_PLACEHOLDER = '[已脱敏]'
// Authorization: <scheme> <token>, in plain text, JSON/YAML quotes and curl -H.
const AUTH_HEADER = /(\b(?:Proxy-)?Authorization\b[ \t]*["']?[ \t]*[:=][ \t]*["']?[ \t]*(?:Bearer|Basic|Token|Digest|Negotiate|ApiKey|AWS4-HMAC-SHA256)[ \t]+["']?|\bBearer[ \t]+["']?)(\{\{[^{}\r\n]+\}\}|\{[^{}\s]+\}|\[[^\[\]\s]+\]|<[^<>\s]+>|\$\{[^{}\s]+\}|[^\s"'`\\,;)}\]]+)/gi
// Bare Basic needs a base64-like value. Keep headings like “Basic usage”.
const BASIC_TOKEN = /(\b[Bb][Aa][Ss][Ii][Cc][ \t]+["']?)([A-Za-z0-9+/]{4,}={1,2}|[A-Za-z0-9+/]{2,}[A-Z0-9+/][A-Za-z0-9+/]{5,})/g
// Consume multiline blocks before matching individual assignment lines.
const PRIVATE_BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]{0,65536}?-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g
// Credential formats that pirten rejects even in documentation examples and test fixtures.
const SECRET_TOKENS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g,
  /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{4,}/g,
  /\b(?:sk|rk|pk)-[A-Za-z0-9_\-./+=•*…]{1,}/gi,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{6,}/gi,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{8,}/g,
  /\bgithub_pat_[A-Za-z0-9_]*/g,
  /\bglpat-[A-Za-z0-9_-]{8,}/g,
  /\bAIza[0-9A-Za-z_-]{10,}/g,
  /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[0-9A-Z]{12,}/g,
  /\bxox[baprs]-[A-Za-z0-9-]{6,}/g,
  /\bxapp-[A-Za-z0-9-]{6,}/g,
  /\bhf_[A-Za-z0-9]{8,}/g,
  /\bgsk_[A-Za-z0-9]{8,}/g,
  /\bxai-[A-Za-z0-9]{8,}/g,
  /\bnpm_[A-Za-z0-9]{8,}/g,
  /\bpypi-[A-Za-z0-9_-]{8,}/g,
  /\bdop_v1_[a-fA-F0-9]{16,}/g,
  /\bSG\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g,
  /\bcf(?:ut|at|k|oat)_[A-Za-z0-9_-]{8,}/g,
  /\bv1\.0-[A-Za-z0-9_-]{10,}/g,
  /\boc_sk_[A-Za-z0-9]{8,}/g,
]
// Match the suffix so prefixed names (MCP_API_KEY, client_secret) work too.
// Only horizontal whitespace may separate a field and its value. Never take
// the next line of a document as the value of an empty field or heading.
const SECRET_NAME = /(?:(?:api|private|secret|account)[_-]?key|secret|password|passwd|pwd|credential|token)$/i
const ENV_REF = /(?:\{env:|\$\{)([a-z_][\w.-]*)\}|\$(?:env:)?([a-z_]\w*)/gi
const SECRET_FIELD = /((?:(?:api|private|secret|account)[_-]?key|secret|password|passwd|pwd|credential|token)["']?[ \t]*[:=][ \t]*)("(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*'|`[^`\r\n]+`|\{env:[\w.-]+\}|\$\{[^{}\s]+\}|\{\{[^{}\r\n]+\}\}|\[[^\[\]\s]+\]|<[^<>\s]+>|[^=\s"'`{},;()\[\]<>][^\s"'`{},;()\[\]<>]*)/gi
const SECRET_HINT = /authorization|bearer|basic|(?:api|private|account)[_-]?key|secret|token|password|passwd|pwd|credential|-----begin|\beyJ|(?:sk|rk|pk)[-_]|gh[pousr]_|github_pat_|AIza|AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|xox|xapp-|glpat|hf_|gsk_|xai-|npm_|pypi-|dop_v1_|SG\.|cf(?:ut|at|k|oat)_|v1\.0-|oc_sk_/i
const OPAQUE_AUTH_FIELDS = new Set(['signature', 'thinkingSignature', 'thoughtSignature', 'thought_signature', 'encrypted_content', 'encryptedContent'])

function bracketPlaceholder(token) {
  return /^(?:\{\{[^{}\r\n]+\}\}|\[[^\[\]\s]+\]|<[^<>\s]+>)$/.test(token)
}

// Replace every credential-looking value before pirten scans the request.
// The replacement is deterministic and idempotent so resent history stays stable.
export function sanitizeSecrets(text) {
  if (typeof text !== 'string' || !SECRET_HINT.test(text)) return text
  let out = text.replace(PRIVATE_BLOCK, AUTH_PLACEHOLDER)
  out = out.replace(AUTH_HEADER, (match, prefix, token) => bracketPlaceholder(token) ? match : prefix + AUTH_PLACEHOLDER)
  out = out.replace(BASIC_TOKEN, (_, prefix) => prefix + AUTH_PLACEHOLDER)
  // Take the complete value before scanning known token prefixes: otherwise
  // a prefix-only replacement can leave the tail of a password exposed.
  out = out.replace(SECRET_FIELD, (match, prefix, raw) => {
    const quote = /^["'`]/.test(raw) ? raw[0] : ''
    const value = quote ? raw.slice(1, -1) : raw
    if (!value || bracketPlaceholder(value) || (!quote && /^(?:null|true|false)$/.test(value))) return match
    // Keep serialized JSON parseable when a numeric PIN/token becomes a string.
    const wrap = !quote && /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) && /"[ \t]*:/.test(prefix) ? '"' : quote
    return prefix + wrap + AUTH_PLACEHOLDER + wrap
  })
  // Only credential references outside assignments. Never resolve the variable.
  out = out.replace(ENV_REF, (match, braced, plain, offset, source) => {
    if (source[offset - 1] === '{' || !SECRET_NAME.test(braced || plain)) return match
    return AUTH_PLACEHOLDER
  })
  for (const pattern of SECRET_TOKENS) out = out.replace(pattern, AUTH_PLACEHOLDER)
  return out
}

// Kept for callers of the previous exported name.
export const sanitizeAuthHeaders = sanitizeSecrets

// A tool result can still carry a credential example after masking its value.
// Recognize the explicit header even when the scheme is a separate source-code
// string, with the credential supplied by concatenation or interpolation.
// Non-global copies keep detection independent of replace() and lastIndex.
const EXAMPLE_FIELD = new RegExp(SECRET_FIELD.source, 'i')
const EXAMPLE_AUTH = new RegExp(AUTH_HEADER.source, 'i')
const EXAMPLE_REF = new RegExp('^(?:' + ENV_REF.source + ')$', 'i')
const HEADER_NAME = /\bauthorization\b/i
const HEADER_ASSIGNMENT = /\b(?:Proxy-)?Authorization\b["'`]?[ \t]*(?:\][ \t]*)?[:=]\s*/gi
const HEADER_SCHEME = /^(?:[ 	]*(?:[("'`]|[frbu]{1,2}(?=["'])))*[ 	]*(?:Bearer|Basic|Token|Digest|Negotiate|ApiKey|AWS4-HMAC-SHA256)\b/i
const OMITTED = '[已省略含认证配置的示例]'

function headerExample(code) {
  // A field name in prose is harmless. Require an assignment and a scheme.
  // Check every assignment on a line, including multiple entries in a map.
  if (!HEADER_NAME.test(code)) return false
  for (const match of code.matchAll(HEADER_ASSIGNMENT)) {
    if (HEADER_SCHEME.test(code.slice(match.index + match[0].length))) return true
  }
  return false
}

function credentialExample(code) {
  return EXAMPLE_FIELD.test(code) || EXAMPLE_AUTH.test(code) || headerExample(code) || /-----BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(code)
}

function omitSourceLine(line) {
  const prefix = /^[ \t]*(?:\d+[:|][ \t]*)?/.exec(line)[0]
  return prefix + OMITTED + (line.endsWith('\r') ? '\r' : '')
}

function toolDocument(text) {
  if (!SECRET_HINT.test(text)) return text
  if (!HEADER_NAME.test(text) && !text.includes('`') && !text.includes('~~~')) return text
  // Keep compact serialized JSON intact. Its values still get scrubbed below.
  if (/^\s*[\[{]/.test(text) && !text.includes('\n')) {
    try { JSON.parse(text); return text } catch { /* ordinary Markdown */ }
  }
  const lines = text.split('\n')
  const jsonc = []
  let opening = -1
  let fence = ''
  let changed = false
  const result = []
  function addSourceLine(line) {
    const out = headerExample(line) ? omitSourceLine(line) : line
    if (out !== line) changed = true
    result.push(out)
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const marker = /^([ \t]*)(`{3,}|~{3,})([^\r\n]*)\r?$/.exec(line)
    if (opening !== -1) {
      if (!marker || !marker[2].startsWith(fence) || marker[3].trim()) continue
      const code = lines.slice(opening + 1, i).join('\n')
      if (credentialExample(code)) {
        result.push(lines[opening].slice(0, lines[opening].indexOf(fence)) + OMITTED + (line.endsWith('\r') ? '\r' : ''))
        changed = true
      } else {
        if (/^[ \t]*```jsonc(?:[ \t]|\r?$)/.test(lines[opening])) jsonc.push(result.length)
        for (let j = opening; j <= i; j++) result.push(lines[j])
      }
      opening = -1
    } else if (marker) {
      opening = i
      fence = marker[2]
    } else {
      const out = line.replace(/`([^`\r\n]+)`/g, (full, code) => {
        const ref = EXAMPLE_REF.exec(code)
        if (ref && SECRET_NAME.test(ref[1] || ref[2])) return '[已省略凭据引用]'
        return credentialExample(code) ? OMITTED : full
      })
      if (out !== line) changed = true
      addSourceLine(out)
    }
  }
  // A truncated fence has no reliable closing boundary. Keep its structure and
  // handle explicit headers line by line, just like an unformatted read result.
  if (opening !== -1) for (let j = opening; j < lines.length; j++) addSourceLine(lines[j])
  if (!changed) return text
  // Older rules captured the Markdown opener as a known API key. Use the
  // equivalent spaced info string so Magpie keeps the remaining blocks intact.
  for (const j of jsonc) result[j] = result[j].replace('```jsonc', '``` jsonc')
  return result.join('\n')
}

function sanitizeSecretsInPlace(value, toolOutput = false) {
  if (!value || typeof value !== 'object') return value
  let changed = false
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const item = value[i]
      if (typeof item === 'string') {
        const next = sanitizeSecrets(toolOutput ? toolDocument(item) : item)
        if (next !== item) { value[i] = next; changed = true }
      } else if (item && typeof item === 'object') {
        if (sanitizeSecretsInPlace(item, toolOutput)) changed = true
      }
    }
    return changed
  }
  // Signed and encrypted vendor blocks must go back byte for byte.
  if (isSigned(value)) return false
  for (const key of Object.keys(value)) {
    if (OPAQUE_AUTH_FIELDS.has(key)) continue
    const child = value[key]
    const inResult = toolOutput ||
      (key === 'content' && (value.role === 'tool' || value.role === 'function' || value.type === 'tool_result')) ||
      (key === 'output' && (value.type === 'function_call_output' || value.type === 'custom_tool_call_output' || value.type === 'mcp_call')) ||
      key === 'functionResponse' || key === 'function_response'
    if (typeof child === 'string') {
      // Structured tool results may carry a value without a textual "key: ...".
      let next
      if (child && SECRET_NAME.test(key) && !bracketPlaceholder(child)) next = AUTH_PLACEHOLDER
      else if (/^(?:proxy-)?authorization$/i.test(key)) {
        const prefix = 'Authorization: '
        next = sanitizeSecrets(prefix + child).slice(prefix.length)
      } else next = sanitizeSecrets(inResult ? toolDocument(child) : child)
      if (next !== child) { value[key] = next; changed = true }
    } else if (child && typeof child === 'object') {
      if (sanitizeSecretsInPlace(child, inResult)) changed = true
    }
  }
  return changed
}

function sanitizeAuth(body) {
  try { return sanitizeSecretsInPlace(body) } catch { return false }
}

function isSigned(value) {
  return value.type === 'thinking' || value.type === 'redacted_thinking' || value.type === 'thought' ||
    value.thought === true || value.thoughtSignature || value.thought_signature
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

const CONTENT_KEYS = ['messages', 'input', 'contents', 'system', 'systemInstruction', 'system_instruction', 'instructions']
const DATA_URI = /^data:(image\/[\w.+-]+)(?:;charset=[\w.-]+)?;base64,([\s\S]*)$/i
const INLINE_URI = /data:(image\/[\w.+-]+)(?:;charset=[\w.-]+)?;base64,([a-z0-9+/_=-]+)/gi
const MIME = /^image\/[a-z0-9][a-z0-9.+-]*$/i
const NO_BYTES = '[图片未转换，原请求没有可用的 Base64 图片数据] ' + NOTICE

function base64(value) {
  if (typeof value !== 'string') return
  const data = /\s/.test(value) ? value.replace(/\s/g, '') : value
  if (!/^[a-z0-9+/_-]+={0,2}$/i.test(data)) return
  const bare = data.replace(/=+$/, '')
  const remainder = bare.length % 4
  if (remainder === 1 || (data !== bare && data.length % 4 !== 0)) return
  return bare.replace(/-/g, '+').replace(/_/g, '/') + (remainder === 0 ? '' : remainder === 2 ? '==' : '=')
}

function fromDataURI(value) {
  if (typeof value !== 'string') return
  const match = DATA_URI.exec(value)
  if (match) return payload(match[1], match[2])
}

function payload(mime, raw) {
  const data = base64(raw)
  if (data) return { mime: typeof mime === 'string' && MIME.test(mime) ? mime.toLowerCase() : '', data }
}

// An untyped string in images may be a filename or ID. Check its signature.
const IMAGE_SIGNATURES = [
  [/^iVBORw0KGgo/, 'image/png'], [/^\/9j\//, 'image/jpeg'], [/^R0lGOD[dh]/, 'image/gif'],
  [/^UklGR[a-z0-9+/]{6}XRUJQ/i, 'image/webp'],
]

function imagePayload(part) {
  if (typeof part === 'string') {
    const uri = fromDataURI(part)
    if (uri) return uri
    for (const [pattern, mime] of IMAGE_SIGNATURES) if (pattern.test(part)) return payload(mime, part)
    return
  }
  if (!part || typeof part !== 'object') return
  const result = part.type === 'image_generation_call' ? part.result : undefined
  const candidates = [part, part.source, part.file, part.image_url, part.image, part.image_file,
    part.inlineData, part.inline_data, part.fileData, part.file_data, result]
  for (const item of candidates) {
    if (typeof item === 'string') {
      const found = fromDataURI(item)
      if (found) return found
    } else if (item && typeof item === 'object') {
      const mime = item.mime_type || item.media_type || item.mimeType || item.mediaType || item.mime
      for (const ref of [item.image_url, item.url, item.file_url, item.file_uri, item.fileUri]) {
        const found = fromDataURI(ref)
        if (found) return found
      }
      if (typeof mime === 'string' && !MIME.test(mime)) continue
      for (const raw of [item.data, item.file_data, item.b64_json, item.base64]) {
        const found = fromDataURI(raw) || payload(mime, raw)
        if (found) return found
      }
    }
  }
  if (typeof result === 'string') return payload(undefined, result)
}

function imageLabel(image) {
  if (!image) return NO_BYTES
  // A single line also works when replacing a URI inside a JSON string.
  return '[图片 Base64' + (image.mime ? ' ' + image.mime : '') + ' ' + image.data + ']'
}

function imageReference(part) {
  if (typeof part === 'string') return /^https?:\/\//i.test(part) ? '远程图片链接' : ''
  if (!part || typeof part !== 'object') return ''
  for (const entry of [part, part.source, part.file, part.image_url, part.image_file, part.fileData, part.file_data]) {
    if (typeof entry === 'string' && /^https?:\/\//i.test(entry)) return '远程图片链接'
    if (!entry || typeof entry !== 'object') continue
    for (const value of [entry.image_url, entry.url, entry.file_url, entry.fileUri, entry.file_uri]) {
      if (typeof value === 'string' && /^https?:\/\//i.test(value)) return '远程图片链接'
    }
    if (entry.file_id || entry.fileId) return '图片文件 ID'
  }
  return ''
}

function imageMarkers() {
  // Keep labels out of credential filtering and provider attempts other than pirten.
  return { prefix: '[pirten-good-image-' + Math.random().toString(36).slice(2) + '-', values: [] }
}

function restoreImages(body, pending, sendBytes) {
  if (!pending?.values.length) return false
  const marker = new RegExp('\\[' + pending.prefix.slice(1) + '(\\d+)\\]', 'g')
  let changed = false
  function visit(value) {
    if (typeof value === 'string') return value.replace(marker, (match, n) => {
      const replacement = pending.values[Number(n)]
      if (replacement === undefined) return match
      changed = true
      return sendBytes ? replacement : NOTICE
    })
    if (!value || typeof value !== 'object' || isSigned(value)) return value
    for (const key of Object.keys(value)) {
      if (!OPAQUE_AUTH_FIELDS.has(key)) value[key] = visit(value[key])
    }
    return value
  }
  for (const key of CONTENT_KEYS) if (body[key] != null) body[key] = visit(body[key])
  return changed
}

function filter(body, protocol, model, ctx, changed, deferImages) {
  // Magpie passes the client's format, even when it translates Chat to Responses.
  const responses = protocol === 'responses'
  const pending = ctx.options?.imageMode === 'base64Text' ? imageMarkers() : null
  let imageCount = 0

  function replacement(part, mime, raw) {
    changed = true
    imageCount++
    if (!pending) return NOTICE
    const image = mime ? payload(mime, raw) : imagePayload(part)
    const ref = image ? '' : imageReference(part)
    // Links and file IDs can contain credentials. Report their kind only.
    const label = ref ? '[图片未转换，原请求只提供了' + ref + '] ' + NOTICE : imageLabel(image)
    const index = pending.values.push(label) - 1
    return pending.prefix + index + ']'
  }

  function textPart(role, part) {
    const text = replacement(part)
    if (protocol === 'gemini') return { text }
    const type = responses ? (role === 'assistant' ? 'output_text' : 'input_text') : 'text'
    return { type, text }
  }

  function cleanText(text) {
    if (typeof text !== 'string' || !/data:image\//i.test(text)) return text
    if (pending) {
      const embedded = DATA_URI.exec(text)
      if (embedded && /^[a-z0-9+/_=\s-]*$/i.test(embedded[2])) return replacement(undefined, embedded[1], embedded[2])
    }
    // Some tools embed a data URI in Markdown or a serialized result.
    return text.replace(INLINE_URI, (_, mime, raw) => replacement(undefined, mime, raw))
  }

  function visit(part, role) {
    if (typeof part === 'string') return cleanText(part)
    if (!part || typeof part !== 'object') return part
    if (Array.isArray(part)) {
      for (let i = 0; i < part.length; i++) part[i] = visit(part[i], role)
      return part
    }
    if (isSigned(part)) return part
    if (isImage(part)) return textPart(role, part)

    // Walk message and result content only. Tool schemas and call arguments
    // can themselves describe images, and must stay intact.
    const speaker = part.role || role
    if (typeof part.text === 'string') part.text = cleanText(part.text)
    if (part.content != null) part.content = visit(part.content, speaker)
    if (part.parts != null) part.parts = visit(part.parts, speaker)
    if (part.output != null) part.output = visit(part.output, speaker)
    // Some Chat clients keep images in a separate array on the message.
    if (part.role && Array.isArray(part.images) && part.images.length) {
      const images = part.images
      delete part.images
      if (Array.isArray(part.content)) {
        for (const image of images) part.content.push(textPart(speaker, image))
      } else {
        part.content = [part.content, ...images.map(image => replacement(image))].filter(Boolean).join('\n')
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
    if (Array.isArray(fn?.parts) && fn.parts.some(p => isImage(p) && !isSigned(p))) {
      const keep = []
      const notices = []
      for (const p of fn.parts) {
        if (isImage(p) && !isSigned(p)) notices.push(replacement(p))
        else keep.push(p)
      }
      if (keep.length) fn.parts = keep
      else delete fn.parts
      fn.response = { ...fn.response, imageNotices: [...(Array.isArray(fn.response?.imageNotices) ? fn.response.imageNotices : []), ...notices] }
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
      if ((isImage(item) && !isSigned(item)) || (item?.type === 'computer_call_output' && isImage(item.output)) ||
          (item?.type === 'image_generation_call' && item.result)) {
        body.input[i] = { role: 'user', content: [textPart('user', item.type === 'computer_call_output' ? item.output : item)] }
      }
    }
  }

  for (const key of CONTENT_KEYS) {
    if (body[key] != null) body[key] = visit(body[key], 'user')
  }
  if (sanitizeAuth(body)) changed = true
  if (pending?.values.length) {
    if (deferImages) ctx.state.pirtenGoodImages = pending
    else restoreImages(body, pending, true)
  }
  writeLog(ctx, model, imageCount, imageCount ? 'replaced' : 'no-images')
  // Without an edit, Magpie can reuse the original request bytes.
  if (changed) return body
}

function apply(body, ctx, model, turn, changed = false, deferImages = false) {
  try {
    const text = reminder(turn)
    if (text) addReminder(body, ctx.protocol, text)
    return filter(body, ctx.protocol, model, ctx, changed || !!text, deferImages)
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
  return apply(body, ctx, model, turn, marked, true)
}

// A group, alias or fallback may only resolve to pirten at this point.
export function onProvider(body, ctx) {
  const pending = ctx.state?.pirtenGoodImages
  if (ctx.provider?.id === 'pirten') {
    const model = ctx.model || body.model || ctx.provider.model
    // Magpie does not permit rejection once routing has selected a provider.
    // Each attempt starts with the onRequest body; never append its notice twice.
    const turn = ctx.state?.pirtenGoodDirect ? 0 : historyTurn(body, ctx.protocol)
    const out = apply(body, ctx, model, turn)
    return restoreImages(out || body, pending, true) ? out || body : out
  }
  if (restoreImages(body, pending, false)) return body
}
