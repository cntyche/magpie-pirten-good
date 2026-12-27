# pirten good

Magpie 网关插件。为 `pirten` 的所有模型限制单个会话的请求轮数，提醒模型交接，在发送前把每张图片替换为下面这段话，并把会触发 pirten 拦截的 `Authorization: Bearer` 示例令牌替换为占位符：

> 该模型接口不支持图片，请不要读取图片，若必要，请指派子代理（suoxie/GPT-6 Luna）为你读图并只接收子代理的回复报告。

## 90 轮工作，5 轮交接

直接指定 `pirten/…` 时，每次客户端向模型发起推理请求算一轮。工具结果回传后再次请求模型也算一轮；同一次请求中的并行工具、流式分片和 Magpie 内部重试不重复计数。客户端重新提交的请求单独计数，即使之前一次失败。切换同一供应商的模型共用额度。

1. **第 1–90 次**正常处理图片，不添加交接指令。
2. **第 91 次**保留原请求和已有系统指令，向模型追加以下原文。模型有机会直接写出交接提示词，客户端看到的是模型的回复。

   > 当前会话已经触顶轮次极限，请结束工作并在5轮次请求内返回给下一个会话的工作交接提示词

3. **第 92–95 次**分别提醒剩余 4、3、2、1 次（含本次）。最后一次要求立即交接。是否按时生成交接内容由模型决定。
4. **第 96 次起**，网关返回 HTTP 403，提示开启新会话，不再向上游发送该请求。新会话使用新的会话 ID。

### 计数依据和限制

- 异步请求钩子在路由前读取 Magpie 的 `ctx.session`，缺失时尝试 Responses `conversation` 或 `metadata.session_id`。客户端可使用 `X-Magpie-Session` 稳定标识每个会话。不同客户端、网关密钥 ID 和会话 ID 分开计数。首次遇到已有历史的会话时，用可见的模型回复数估算起点；此前使用其他供应商生成的历史也可能计入。之后按请求累加，上下文压缩或网关重启不会重置计数。
- 计数保存在网关机器的 `$XDG_CACHE_HOME/magpie/pirten-good/turns.sqlite`，没有设置该变量时使用 `~/.cache/magpie/pirten-good/turns.sqlite`。数据库只存会话标识组合的 SHA-256 摘要和轮次，轮次最高记为 96。各网关独立计数。插件不保存会话原文、图片或密钥。
- 没有会话标识、异步钩子不可用或缓存不可写时，只按当前请求中的可见回复估算，匿名请求不共用计数。历史被截断、只发增量或混用多个供应商时，估算可能不准。
- 通过路由组、别名或回退才选中 `pirten` 时，`onProvider` 会按可见历史给模型交接提醒并过滤图片。Magpie 在这个阶段不允许拒绝请求。**需要强制执行上限时，请直接指定 `pirten/…` 并提供稳定的会话 ID。**

## 认证头脱敏（网络搜索触发的 400）

pirten 会拦截含疑似真实密钥/私钥/凭据的请求，也会拦截包含接口认证头代码（如 `Authorization: Bearer ...`）的请求。网页搜索结果或文档里常见 `Authorization: Bearer sk-••••`、`Bearer ${API_KEY}` 等示例；它们不是真实密钥，Magpie 不会脱敏，于是模型使用网络搜索后的下一次请求会被 pirten 以 HTTP 400 拒绝。

插件在把请求发给 `pirten` 前扫描请求体里的文本（消息、工具结果、系统提示、工具定义等，跳过签名或加密的推理块）：

- `Authorization: Bearer <令牌>`（也覆盖 `Proxy-Authorization`、大小写、JSON/YAML/curl 引号形式）中的令牌若是 `[已脱敏]`、`{{…}}`、`[…]`、`<…>` 这类占位符，保持原样。
- 令牌若是 Magpie 脱敏规则能识别的真实密钥格式（足够长的 `sk-…`、JWT、`ghp_…` 等），保持原样，交给 Magpie 脱敏并在回复里还原。
- 其他令牌（如 `sk-••••`、`sk-...`、`your_token_here`、`${API_KEY}`、`$TOKEN`、短词）替换为 `[已脱敏]`。模型看到的是占位符，请求不再触发 pirten 的认证头或凭据拦截。

这不会关闭 Magpie 的脱敏：真实密钥格式在中间件之后仍由 Magpie 替换为 `{{API_KEY_…}}` 等占位符并在回复里还原。若在 Magpie 中关闭了脱敏，保持原样的真实密钥仍会被 pirten 拦截（不会放行）。`[已脱敏]` 是普通文本，不参与 Magpie 的还原，模型看到的和被替换的令牌就是它；如果任务依赖这些被替换的弱令牌/变量原名，需要留意。

## 安装和更新

1. 在网关所在的机器上安装支持异步请求钩子与中间件的 Magpie，实测版本 0.1.7747。首次加载异步钩子时，Magpie 会按需下载 Bun。安装无需另装 Node.js、npm 或 Git。
2. 从仓库的 **Releases** 下载 `pirten-good-v2.1.0.zip` 并完整解压，或使用仓库副本。
3. **Windows**：双击 `install.cmd`。**macOS / Linux**：在解压后的目录里运行 `sh install.sh`。自定义安装位置可设置 `MAGPIE_BIN` 指向 Magpie 命令行程序（Windows 优先选 `magpie.com`）。
4. 在 Magpie「插件 → 已安装」或 `magpie plugin list` 确认 `pirten good`（命令行路径末尾为 `pirten-good`）处于 `on`，同时列出 `async gateway hook  onRequest` 和 `gateway middleware  onRequest, onProvider`。

脚本通过 `magpie data` 找到配置目录，复制 `package.json`、`pirten-good.hooks.mjs`、`pirten-good.middleware.mjs` 和 `turns.mjs` 到 `local-plugins/pirten-good/`，注册整个目录。更新时再次运行安装脚本。旧版默认路径 `local-plugins/pirten-no-images.middleware.mjs` 会停用并保留；如果以前手动注册了其他路径的副本，请在 Magpie 中停用它。

手动安装也请用 `magpie plugin add "<插件目录的绝对路径>"` 注册整个目录，并保留目录。单独注册一个 `.mjs` 文件无法完整加载插件。

## 适用范围

每台电脑上 Magpie 的目标提供商 **ID** 应为 `pirten`，例如 `pirten/gpt-6.3-astra`。路由由 Magpie 决定，插件不依赖特定模型版本、客户端、端口或上游地址。提示中的 `suoxie/GPT-6 Luna` 是固定文字；若需要委派，须在客户端另行配置可用的 `suoxie/gpt-6-luna`。

- `onRequest` 提前处理显式请求 `pirten/…`，避免图片触发 Magpie 的识图或脱敏预处理。这类请求之后若被重试到备用提供商，备用端收到的也是替换后的文字。
- `onProvider` 按实际提供商 ID 匹配路由组、别名及回退到 `pirten` 的请求。路由组的替换只影响该次尝试。单独发往 `suoxie` 等其他提供商的请求保持原样。
- 覆盖 Chat Completions、Responses、Anthropic Messages 和 Gemini 的图片内容块、历史图片、工具结果及常见的 Base64 图片数据 URI。普通文字中的文件路径和网页链接会保留。仅接受截图的 Responses 电脑操作，其调用与截图结果会一起替换成一条文字消息。
- 认证头脱敏作用于四种协议请求体中的所有字符串（工具调用参数、工具定义等也会扫描）；`thinking`、`redacted_thinking`、带 `thought`/`thoughtSignature` 的 Gemini 块以及 `encrypted_content` 等签名或加密字段保持原样。
- 插件在本机网关处理请求，不改会话存档、不阻止本地工具打开文件、不调用其他模型，也不记录图片或对话正文。子代理是否运行由客户端和模型决定；需要时可选 `suoxie/gpt-6-luna`，并提供它能访问的图片路径。
- Magpie 自带日志中，每个目标请求只记录一次 `timestamp`、`model`、`imageCount` 和 `result`。`result` 为 `replaced`、`no-images`、`error` 或 `limit-reached`。达到上限时直接拒绝，未扫描图片，`imageCount` 记为 0。日志由 Magpie 捕获和限流，不含会话 ID、图片或对话正文。
- 仅覆盖经过此 Magpie 实例中间件的会话请求。直连上游、Magpie 自行发起的内部请求，以及藏在任意工具参数或普通文本中无法识别的二进制数据不在覆盖范围。按 [Magpie 插件文档](https://usemagpie.ai/docs/plugins)，中间件未加载、超时或异常时，网关可能放行原请求。

## 开发测试（可选）

用 Node.js 20+ 执行 `npm test` 验证图片替换、认证头脱敏、日志、协议和交接边界；用 Bun 执行 `bun sessions.bun.mjs` 在独立临时目录验证 SQLite 计数、并发、会话隔离和历史压缩。测试均使用模拟数据，不需要令牌或真实模型。
