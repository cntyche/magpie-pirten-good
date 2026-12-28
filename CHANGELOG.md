# 更新记录

## v2.2.3 · pirten good

- 独立 Magpie 配置将 21 条自定义规则合并为 13 条。字段匹配限定在同一行，保留 Markdown 代码围栏、普通环境变量和已有脱敏占位符。
- 插件补齐未加引号的 MCP 凭据引用、结构化工具结果和含空格、转义引号或标点的字段值，避免只替换凭据前半段。
- 新增离线回归测试，覆盖 MCP 文档示例、二次脱敏、非目标路由和签名字段。升级时请一并替换旧版独立规则，安装脚本不会改写个人设置。

## v2.2.2 · pirten good

- 新增独立的 [Magpie 脱敏配置](./magpie-masking.json)，含 21 条自定义规则，可按需导入。
- 修复 `onProvider` 二次清洗时把 Magpie 脱敏生成的 `{{API_KEY_…}}` 占位符再次替换为 `[已脱敏]` 的问题，避免破坏可还原占位符。

## v2.2.1 · pirten good

- 增加独立 `Bearer <令牌>` 脱敏（不再要求前面有 `Authorization:`），并修复 `Bearer {env:…}` 残留右花括号的问题。
- 覆盖更短的 `sk-…` 示例以及源码中出现的 `github_pat_` 前缀。
- 配合 Magpie 自定义脱敏规则（字段赋值、Bearer/Basic、环境变量、常见令牌前缀）使用。

## v2.2.0 · pirten good

- 全量凭据脱敏：除认证头外，还清洗任意位置出现的 `sk-…`、JWT、GitHub 令牌、云密钥、私钥块等凭据样式文本，以及 `apiKey` / `x-api-key` / `token` / `secret` / `password` 等字段值和 `${API_KEY}` 变量，统一替换为 `[已脱敏]`。
- 修复包含真实密钥格式、测试夹具或配置内容的会话在后续重发历史时反复被 pirten 拦截的问题；替换幂等，已有占位符保持原样。
- 新增回归测试覆盖常见令牌格式、JSON/YAML/代码字段、工具调用与签名推理块保留。

## v2.1.1 · pirten good

- 修复认证头示例仍触发 pirten 凭据拦截的问题。请求正文文本中所有 `Authorization: Bearer` 和 `Proxy-Authorization: Bearer` 值（包括真实密钥格式、变量和已有占位符）统一替换为 `[已脱敏]`。
- 签名和加密推理字段保持原样。

## v2.1.0 · pirten good

- 新增认证头脱敏：把发往 `pirten` 的请求文本里非真实密钥格式的 `Authorization: Bearer` 令牌替换为 `[已脱敏]`，避免网页搜索结果中的 `Authorization: Bearer sk-••••`、`Bearer ${API_KEY}` 等示例触发 pirten 的认证头/凭据拦截（HTTP 400）。
- 真实密钥格式（长 `sk-…`、JWT、`ghp_…` 等）和已有占位符保持不变，仍由 Magpie 负责脱敏与还原；签名或加密的推理块不修改。
- 日志仍为每请求一次的四字段 JSON。

## v2.0.0 · pirten good

- 插件更名为 `pirten good`，保留原图片替换和四字段日志。安装脚本改为注册插件目录，并停用默认安装位置的旧版。
- 直接指定 `pirten/…` 时，第 91 次向模型发送交接原文，第 92–95 次倒计时，第 96 次起在网关返回 HTTP 403。
- 异步请求钩子按会话在本机缓存计数，可跨模型、上下文压缩及重启。没有会话标识时按可见历史估算。路由后才选中 `pirten` 时仅提醒和过滤图片。

## v1.1.1

- 修正 Magpie moejs 中间件运行时兼容性：移除 Node.js 内置模块和文件写入。
- 日志改为通过 Magpie 捕获的 `console.log` 输出，每个请求一行 JSON。
- 使用 `ctx.state` 保证 `onRequest` 和 `onProvider` 不重复记录同一个请求。

## v1.1.0

- 增加隐私安全的 JSON Lines 拦截日志。
- 每个 pirten 目标请求只记录一次时间、目标模型、图片数量和处理结果。
- 支持通过 `PIRTEN_NO_IMAGES_LOG_FILE` 关闭日志或指定日志文件位置。
- 日志写入异常不会影响图片替换和请求转发。
