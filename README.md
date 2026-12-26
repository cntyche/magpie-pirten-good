# Magpie：禁止向 pirten 发送图片

`pirten-no-images.middleware.mjs` 是一个独立的 Magpie 网关中间件，无依赖。针对 `pirten` 提供商的所有模型，每张图片替换为：

> 该模型接口不支持图片，请不要读取图片，若必要，请指派子代理（suoxie/GPT-6 Luna）为你读图并只接收子代理的回复报告。

## 安装和更新

1. 在目标电脑安装 Magpie，需要支持 `onRequest` 和 `onProvider` 两个网关中间件钩子。实测版本为 0.1.7747。使用 Magpie 的客户端须把请求发给这台电脑的网关；共用一个远端网关时，在网关所在的机器上安装即可。
2. 从仓库的 **Releases** 下载 `magpie-pirten-no-images-v1.1.1.zip`，完整解压，或直接使用仓库副本。安装不需要 Node.js、npm、Git、管理员权限或任何模型密钥。
3. **Windows**：双击 `install.cmd`。**macOS / Linux**：在解压后的目录里运行 `sh install.sh`。如果使用非标准安装位置，可以将环境变量 `MAGPIE_BIN` 设为 Magpie 命令行程序的完整路径（Windows 优先选 `magpie.com`）。
4. 在 Magpie「插件 → 已安装」或 `magpie plugin list` 里确认 `pirten-no-images.middleware.mjs` 为 `on`，且列出 `onRequest, onProvider`。缺少钩子时请先升级 Magpie。这里也可以随时停用插件。

安装脚本从 `magpie data` 获取配置目录，只复制插件文件到该目录下的 `local-plugins/`，再调用 `magpie plugin add`。安装后可以移动解压目录。更新时在新版本目录中再次运行脚本，会更新同一文件。若修改过安装版，更新前请自行保留副本。

也可以手动安装：将 `pirten-no-images.middleware.mjs` 放在固定位置，执行 `magpie plugin add "<文件的绝对路径>"`。手动安装后请保留该文件，避免重复注册不同路径下的副本。

## 适用范围

每台电脑上 Magpie 的目标提供商 **ID** 应为 `pirten`，例如 `pirten/gpt-6.3-astra`。路由由 Magpie 决定，插件不依赖特定模型版本、客户端、端口或上游地址。提示中的 `suoxie/GPT-6 Luna` 是固定文字；若需要委派，须在客户端另行配置可用的 `suoxie/gpt-6-luna`。

- `onRequest` 提前处理显式请求 `pirten/…`，避免图片触发 Magpie 的识图或脱敏预处理。这类请求之后若被重试到备用提供商，备用端收到的也是替换后的文字。
- `onProvider` 按实际提供商 ID 匹配路由组、别名及回退到 `pirten` 的请求。路由组的替换只影响该次尝试。单独发往 `suoxie` 等其他提供商的请求保持原样。
- 覆盖 Chat Completions、Responses、Anthropic Messages 和 Gemini 的图片内容块、历史图片、工具结果及常见的 Base64 图片数据 URI。普通文字中的文件路径和网页链接会保留。仅接受截图的 Responses 电脑操作，其调用与截图结果会一起替换成一条文字消息。
- 插件在本机网关处理请求，不改会话存档、不阻止本地工具打开文件、不调用其他模型，也不记录图片或对话正文。子代理是否运行由客户端和模型决定；需要时可选 `suoxie/gpt-6-luna`，并提供它能访问的图片路径。
- v1.1.1 会向 Magpie 自带日志输出一行 JSON，每个目标请求只记录一次，只包含 `timestamp`、`model`、`imageCount` 和 `result`。`result` 为 `replaced`、`no-images` 或 `error`。日志由 Magpie 捕获和限流，不写入图片、对话正文或独立日志文件。中间件运行时不提供 Node API、文件系统、环境变量或网络访问，因此不能通过插件改变日志路径；需要关闭时请在 Magpie 中停用插件或过滤 `plugin:` 日志。
- 仅覆盖经过此 Magpie 实例中间件的会话请求。直连上游、Magpie 自行发起的内部请求，以及藏在任意工具参数或普通文本中无法识别的二进制数据不在覆盖范围。按 [Magpie 插件文档](https://usemagpie.ai/docs/plugins)，中间件未加载、超时或异常时，网关可能放行原请求。

## 开发测试（可选）

开发者可在本目录用 Node.js 20+ 执行 `node --test pirten-no-images.test.mjs`。测试只使用模拟字段，不需要令牌，也不会访问任何模型。测试会用模拟的 `console.log` 检查日志字段。
