# pirten good

Magpie 网关插件。为 `pirten` 的所有模型限制单个会话的请求轮数，提醒模型交接，在发送前脱敏凭据样式文本，并处理请求中的图片。默认将图片替换为如下提示。

> 该模型接口不支持图片，请不要读取图片，若必要，请指派子代理（其他提供商/VLM）为你读图并只接收子代理的回复报告。

## 图片 Base64 转换

1. 安装 v2.2.7 后，在 Magpie 左侧「插件」分组打开「Pirten 图片设置」。
2. 在「图片处理方式」下拉菜单选择「替换为提示（默认）」或「转换为 Base64 文本」，点击「保存设置」。新的请求立即使用保存后的设置。
3. 转换模式将请求中已有的图片字节以 `[图片 Base64 image/png …]` 这样的纯文本发送给 Pirten。只有远程链接、文件 ID 或无效数据时，会显示无法转换的原因。

Magpie「插件 → 已安装 → pirten good → 选项」仍可查看和修改同一组配置。`imageMode` 的两个值为 `replace` 和 `base64Text`。

Base64 可还原为完整图片，会占用文本上下文。历史中仍包含图片时，也会随请求处理。直连 Pirten 时，插件在 Magpie 处理图片前取出原始字节，因此开启严格图片脱敏后，图片中的敏感内容仍可能随原始字节发送。请仅对允许上传的图片开启。经路由组转发时，转换取决于路由阶段可用的图片数据，Magpie 的图片预处理可能已修改或拦截图片。本地模拟上游已验证字节可还原。真实 Pirten 接口是否接受长 Base64 文本、模型能否理解其中的图像内容尚未验证。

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

## 凭据脱敏

搜索结果、文档和测试夹具里的认证示例可能被判为疑似凭据。工具输出留在会话历史中，后续请求也会携带这些内容。上游的 HTTP 400 提示没有给出具体命中规则，离线测试只验证本地文本如何变化。

插件在把请求发给 `pirten` 前扫描请求体里的文本（消息、工具结果、工具调用参数、系统提示、工具定义等，跳过签名或加密的推理块），并把命中内容确定性地替换为 `[已脱敏]`：

- `Authorization: Bearer <令牌>`（也覆盖 `Proxy-Authorization`、`Basic` 等认证方案、大小写、JSON/YAML/curl 引号形式）中的令牌若不是已有占位符，就替换为 `[已脱敏]`。
- 任意位置出现的常见凭据格式：`sk-…` / `rk-…` / `pk-…`、`sk_live_…`、GitHub `ghp_…` / `github_pat_…`、JWT、`AIza…`、AWS `AKIA…`、Slack `xox…`、GitLab `glpat-…`、`hf_…`、`gsk_…`、`xai-…`、`npm_…`、`pypi-…`、`dop_v1_…`、`SG.…`、Cloudflare `cf…_`、`v1.0-…`、`oc_sk_…` 以及 `-----BEGIN … PRIVATE KEY-----` 私钥块，全部替换为 `[已脱敏]`。
- JSON、YAML、代码片段和请求头中的 `apiKey` / `x-api-key` / `token` / `secret` / `password` / `credential` 等字段仅匹配同一行的值。结构化工具结果中的凭据字符串也会被替换。私钥块另行处理，允许跨行。
- 对 `{env:MCP_API_KEY}`、`${API_KEY}`、`$TOKEN`、`$env:ACCESS_TOKEN` 等凭据引用只处理文本，不读取变量值。独立出现的 `$NAME`、`$XDG_CONFIG_HOME` 和 `{env:MCP_CLIENT_ID}` 保留原样。
- 替换是幂等且稳定的：同一内容重复发送时结果一致，便于保持历史前缀稳定。

插件写入的 `[已脱敏]` 是普通文本，Magpie 无法据此还原原文。插件会保留 Magpie 已生成的 `{{API_KEY_…}}` 占位符，供 Magpie 还原。

### 工具返回的文档和源码

从 v2.2.4 起，工具结果里含凭据赋值或认证头的完整 Markdown 代码块、行内代码会替换为 `[已省略含认证配置的示例]`，行内凭据变量引用改为 `[已省略凭据引用]`。同一代码块里的其他配置也会一起省略。正文、无关代码块和未闭合代码块仍执行普通值脱敏。用户消息、系统指令和工具调用参数保持原有处理方式。此调整仅影响发送的副本。

Magpie 可能再次匹配先前被标为密钥的文本，例如 JSONC 代码围栏和插件的旧占位符。仅更新自定义正则，无法清除已记住的误报。发生上述省略时，插件会在其余 JSONC 代码围栏（包括标题型围栏）的语言标记前加一个空格，保持 Markdown 语义；正文里的普通 JSONC 不会做此转换。插件不会清除 Magpie 的映射，也不会对任意 `{{API_KEY_…}}` 猜测或还原原文。v2.2.3 的 13 条独立规则可以继续使用。

从 v2.2.5 起，未加 Markdown 围栏的工具输出也会按行省略显式认证头示例，包括 OpenCode 文件读取结果中的动态拼接、插值和已经遮盖的值。省略后的副本保留行号、缩进和其余行。单行序列化 JSON 仍按字段值脱敏，以维持其结构。

### Magpie 脱敏规则

[magpie-masking.json](./magpie-masking.json) 包含 13 条 RE2 自定义规则，覆盖凭据字段赋值、Bearer 和 Basic 认证、凭据变量及常见令牌格式。字段按引号形式分组。第一个捕获组只取值，保留字段名、引号和代码围栏。规则跳过 `[已脱敏]`、`{{API_KEY_…}}` 等常见占位符，避免重复替换。

**升级时请替换旧版规则。** 若保留旧规则，它们仍可能匹配占位符或跨行匹配正文。插件安装脚本保留现有脱敏设置，独立配置需在 Magpie 中另行导入。该配置还启用了个人信息脱敏、`astrlink-guard` 和严格图片脱敏。已有自定义选项时，先备份设置，再只将旧版 `redactRules` 中本项目的规则替换为配置的 `rules`，保留自己的其他规则和选项。

独立规则对启用 Magpie 脱敏的供应商生效，插件则按 `pirten` 路由生效。自定义规则按格式判断，Magpie 还会运行内置规则和已启用的本地模型。仅凭自定义规则零命中，无法确认内容中没有任何敏感信息。可用 Magpie「设置 → 隐私与安全 → 试一试」检查模拟文本。

## 安装和更新

1. 在网关所在的机器上安装支持异步请求钩子、中间件与插件页面的 Magpie。v2.2.7 在 Magpie 0.1.7973 上通过测试。首次加载异步钩子时，Magpie 会按需下载 Bun。安装无需另装 Node.js、npm 或 Git。
2. 从 [GitHub Releases](https://github.com/cntyche/magpie-pirten-good/releases) 下载所需版本的安装包，或下载 [main 分支的完整 ZIP](https://github.com/cntyche/magpie-pirten-good/archive/refs/heads/main.zip)。解压后进入含 `package.json` 的目录，插件和独立脱敏规则应取自同一版本。
3. **Windows**：双击 `install.cmd`。**macOS / Linux**：在解压后的目录里运行 `sh install.sh`。自定义安装位置可设置 `MAGPIE_BIN` 指向 Magpie 命令行程序（Windows 优先选 `magpie.com`）。
4. 在 Magpie「插件 → 已安装」或 `magpie plugin list` 确认 `pirten good`（命令行路径末尾为 `pirten-good`）处于 `on`，同时列出 `async gateway hook  onRequest` 和 `gateway middleware  onRequest, onProvider`。

脚本通过 `magpie data` 找到配置目录，将插件及 `settings/` 页面复制到 `local-plugins/pirten-good/`，并注册整个目录。更新时再次运行安装脚本。旧版默认路径 `local-plugins/pirten-no-images.middleware.mjs` 会停用并保留。如果以前手动注册了其他路径的副本，请在 Magpie 中停用它。

手动安装也请用 `magpie plugin add "<插件目录的绝对路径>"` 注册整个目录，并保留目录。单独注册一个 `.mjs` 文件无法完整加载插件。

## 适用范围

每台电脑上 Magpie 的目标提供商 **ID** 应为 `pirten`，例如 `pirten/gpt-6.3-astra`。路由由 Magpie 决定，插件不依赖特定模型版本、客户端、端口或上游地址。提示中的 `suoxie/GPT-6 Luna` 是固定文字；若需要委派，须在客户端另行配置可用的 `suoxie/gpt-6-luna`。

- `onRequest` 提前处理显式请求 `pirten/…` 的图片。`base64Text` 模式下，图片字节临时保存在该请求的内存里，选中 Pirten 后才填入请求文本。若重试到备用提供商，备用端仍收到默认图片提示。
- `onProvider` 按实际提供商 ID 匹配路由组、别名及回退到 `pirten` 的请求。路由组的转换只影响该次尝试。单独发往 `suoxie` 等其他提供商的请求保持原样。
- 覆盖 Chat Completions、Responses、Anthropic Messages 和 Gemini 的图片内容块、历史图片、工具结果及常见的 Base64 图片数据 URI。普通文字中的文件路径和网页链接会保留。仅接受截图的 Responses 电脑操作，其调用与截图结果会一起替换成一条文字消息。
- 凭据脱敏扫描四种协议请求体中的字符串（消息、工具结果、工具调用参数、工具定义等）；`thinking`、`redacted_thinking`、带 `thought`/`thoughtSignature` 的 Gemini 块以及 `encrypted_content` 等签名或加密字段保持原样。
- 插件在本机网关处理请求，不改会话存档、不阻止本地工具打开文件、不调用其他模型，也不记录图片或对话正文。子代理是否运行由客户端和模型决定；需要时可选 `suoxie/gpt-6-luna`，并提供它能访问的图片路径。
- 插件通过 Magpie 日志为每个目标请求记录一次 `timestamp`、`model`、`imageCount` 和 `result`。`result` 为 `replaced`、`no-images`、`error` 或 `limit-reached`。两种图片模式均记录 `replaced`。达到上限时直接拒绝，未扫描图片，`imageCount` 记为 0。插件日志由 Magpie 捕获和限流，不含会话 ID、图片或对话正文。
- 仅覆盖经过此 Magpie 实例中间件的会话请求。直连上游、Magpie 自行发起的内部请求，以及藏在任意工具参数或普通文本中无法识别的二进制数据不在覆盖范围。按 [Magpie 插件文档](https://usemagpie.ai/docs/plugins)，中间件未加载、超时或异常时，网关可能放行原请求。

## 开发测试（可选）

用 Node.js 20+ 执行 `npm test` 验证图片替换与 Base64 转换、凭据脱敏、日志、协议和交接边界。`masking.test.mjs` 使用 JavaScript 和 RE2 的共同语法，检查规则数量、字节长度、值捕获和插件处理后的重复命中。修改规则时还应在 RE2 引擎中确认编译和匹配结果。用 Bun 执行 `bun sessions.bun.mjs` 在独立临时目录验证 SQLite 计数、并发、会话隔离和历史压缩。

执行 `node magpie.integration.mjs` 和 `node magpie.integration.mjs --responses`，可用隔离网关和本地模拟上游验证两种 API。可以通过 `MAGPIE_BIN` 指定 Magpie，通过 `MAGPIE_TEST_BUN` 指定 Magpie 已下载的 Bun。测试均使用模拟数据，无需真实令牌或模型。
