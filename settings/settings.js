const mode = document.querySelector('#image-mode')
const description = document.querySelector('#mode-description')
const save = document.querySelector('#save')
const retry = document.querySelector('#retry')
const status = document.querySelector('#status')

const descriptions = {
  replace: '发送一条文字提示，原图片不会发给 Pirten。',
  base64Text: '将图片编码成可还原的文本发送给 Pirten，占用文本上下文。直连时，原图字节可能绕过 Magpie 图片脱敏。请仅对允许上传的图片开启。',
}

let savedMode
let busy = false
let coolingDown = false
const saveIntervalMs = 1100

function readMode(options) {
  return options?.imageMode === 'base64Text' ? 'base64Text' : 'replace'
}

async function saveMode(options, imageMode) {
  const current = await options.get()
  try {
    return await options.set({ ...current, imageMode })
  } catch (error) {
    if (!/once a second|\b429\b/i.test(String(error?.message))) throw error
    await new Promise(resolve => setTimeout(resolve, saveIntervalMs))
    return options.set({ ...await options.get(), imageMode })
  }
}

function render() {
  const loaded = savedMode !== undefined
  mode.disabled = busy || !loaded
  save.disabled = busy || coolingDown || !loaded || mode.value === savedMode
  retry.disabled = busy
  if (loaded) description.textContent = descriptions[mode.value]
}

async function load() {
  busy = true
  retry.hidden = true
  description.textContent = '正在读取当前设置…'
  status.textContent = ''
  render()
  try {
    const bridge = globalThis.magpie
    if (!bridge) throw new Error('Magpie bridge unavailable')
    await bridge.ready
    savedMode = readMode(await bridge.options.get())
    mode.value = savedMode
  } catch {
    description.textContent = '无法读取设置。请在 Magpie 的插件侧栏打开此页面。'
    retry.hidden = false
  } finally {
    busy = false
    render()
  }
}

mode.addEventListener('change', () => {
  status.textContent = mode.value === savedMode ? '' : '更改尚未保存。'
  render()
})

save.addEventListener('click', async () => {
  if (save.disabled) return
  const selected = mode.value
  busy = true
  status.textContent = '正在保存…'
  render()
  try {
    const options = globalThis.magpie.options
    let result
    try {
      result = await saveMode(options, selected)
    } finally {
      coolingDown = true
      setTimeout(() => {
        coolingDown = false
        render()
      }, saveIntervalMs)
    }
    if (readMode(result) !== selected) throw new Error('Setting did not take effect')
    savedMode = selected
    status.textContent = '已保存，后续请求生效。'
  } catch {
    status.textContent = '未能确认保存，请稍后重试。'
  } finally {
    busy = false
    render()
  }
})

retry.addEventListener('click', load)
void load()
