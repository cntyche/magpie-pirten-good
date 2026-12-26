# 更新记录

## v1.1.1

- 修正 Magpie moejs 中间件运行时兼容性：移除 Node.js 内置模块和文件写入。
- 日志改为通过 Magpie 捕获的 `console.log` 输出，每个请求一行 JSON。
- 使用 `ctx.state` 保证 `onRequest` 和 `onProvider` 不重复记录同一个请求。

## v1.1.0

- 增加隐私安全的 JSON Lines 拦截日志。
- 每个 pirten 目标请求只记录一次时间、目标模型、图片数量和处理结果。
- 支持通过 `PIRTEN_NO_IMAGES_LOG_FILE` 关闭日志或指定日志文件位置。
- 日志写入异常不会影响图片替换和请求转发。
