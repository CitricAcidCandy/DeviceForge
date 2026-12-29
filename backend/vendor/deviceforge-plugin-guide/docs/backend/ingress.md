# 接入插件的双向 JSONL v1

宿主通过子进程的 stdin 发送消息，从 stdout 读取消息。双方用 UTF-8 编码，每行一个 JSON 对象，以换行符结束并及时刷新。正文里的换行由 JSON 转义。stdout 只写协议帧，诊断信息写 stderr，避免记录凭据和请求正文。

Rust 类型见 [apk_plugin_sdk::ingress](../../rust/plugin-sdk/src/ingress.rs)。`HostFrame` 和 `PluginFrame` 按发送方命名。其他语言可以直接按下列 JSON 收发，无需宿主源码。此协议版本独立于 SDK 包版本，宿主可以保留已锁定的 SDK 修订，通过 JSONL 对接。

## 运行独立回显示例

在 SDK 仓库根目录用 PowerShell 运行 [ingress_echo](../../rust/plugin-sdk/examples/ingress_echo.rs)。

```powershell
$env:CARGO_INCREMENTAL = '0'
'{"type":"request","id":7,"method":"POST","uri":"/mcp?demo=1","headers":[["content-type","text/plain"]],"body":"hi","log_id":"demo-7","revision":3}' | cargo run --quiet --locked -p apk-plugin-sdk --example ingress_echo
```

预期 stdout 共四行。

```jsonl
{"type":"ready","version":1,"profile":"compat"}
{"type":"head","id":7,"status":200,"headers":[["content-type","text/plain; charset=utf-8"]]}
{"type":"chunk","id":7,"data":[104,105]}
{"type":"end","id":7}
```

示例启动即发送 `ready`，逐条同步回显 `body`，stdin 关闭后退出。它只演示传输通道，没有实现 MCP、工具调用、目录缓存或并发取消，因此会跳过 `reply`、`revision` 和 `cancel`。

## 请求与响应

- 子进程首先发送 `ready`。v1 的 `version` 固定为数字 `1`，`profile` 取 `index` 或 `compat`。
- 宿主发送 `request`。DeviceForge 只转发路由所需的 `mode` 查询参数和协议头，不转发访问令牌、Cookie 或其他查询参数。`body` 是 UTF-8 字符串，即使内容为 JSON 也按字符串传输。`log_id` 是日志关联字符串。请求和响应的 `headers` 均为 `Vec<(String, String)>`，允许重复项。
- 子进程沿用请求的 `id`，依次发送一次 `head`、零个或多个 `chunk`、一次 `end`。`status` 是数字状态码。`data` 是 0 到 255 的整数数组，按帧顺序拼接字节后再解码。
- 所有 `id`、`seq` 和 `revision` 都是 JSON 数字，范围为 `u64`。使用其他语言时注意保留 64 位整数精度。

宿主可按请求 ID 取消工作，也可广播注册表变化。处理多条在途请求时，按 `id` 停止对应任务。收到新版本后，后续查找应使用对应版本的目录。

```jsonl
{"type":"cancel","id":8}
{"type":"revision","revision":4}
```

## 在请求内调用宿主

子进程发送 `rpc`，使用所属请求的 `id`，为该请求内的调用分配不同的 `seq`。宿主在 `reply` 中原样返回这两个数字。按 `(id, seq)` 匹配回复。等待回复时仍需读取 stdin，以便处理取消和注册变化。

| `op` | `args` | 成功的 `result` |
| --- | --- | --- |
| `catalog` | `{}` 或 `{"summary":true}` | 按修订缓存目录。摘要模式只传名称、说明和空 inputSchema 占位，完整模式保留全部工具字段 |
| `describe` | `{"name":"echo","revision":3}` | 读取单个工具定义，可选的 revision 失效时应重新查询目录 |
| `invoke` | `{"name":"echo","arguments":{"text":"hi"},"revision":3}` | 工具的业务值，允许为 `null`。可选附带 `result` 视图控制对象（见下文），不改变原业务参数 |

`invoke` 可选携带 `result` 字段（保持协议 v1 向后兼容，省略时序列化输出与旧版完全一致）：

```json
{
  "name": "plugin.example.list",
  "arguments": {},
  "revision": 3,
  "result": {
    "fields": ["id", "name"],
    "detail": "summary",
    "limit": 10,
    "offset": 0,
    "max_chars": 8000
  }
}
```

- `fields`：可选字符串数组，筛选顶层字段或简单点路径（如 `server_plugins.id`）。
- `detail`：可选 `summary`、`standard` 或 `full`。
- `limit` / `offset`：可选非负整数，用于通用数组分页切片。
- `max_chars`：可选字符预算上限；超预算时宿主可自动返回摘要、`result_id` 快照引用与续读指引。
- 业务插件无需感知 `result`；宿主对 `Grant` 的校验仍严格绑定原始 `(name, arguments)`。

例如，请求 7 处理期间子进程可发送以下三条调用。

```jsonl
{"type":"rpc","id":7,"seq":1,"op":"catalog","args":{}}
{"type":"rpc","id":7,"seq":2,"op":"describe","args":{"name":"missing"}}
{"type":"rpc","id":7,"seq":3,"op":"invoke","args":{"name":"echo","arguments":{"text":"hi"},"revision":3}}
```

宿主可分别返回目录、错误和成功的空值。

```jsonl
{"type":"reply","id":7,"seq":1,"result":{"revision":3,"tools":[{"name":"echo","description":"回显","inputSchema":{"type":"object"},"annotations":{"readOnlyHint":true}}]}}
{"type":"reply","id":7,"seq":2,"error":{"code":-1,"message":"工具不存在"}}
{"type":"reply","id":7,"seq":3,"result":null}
```

`args`、`result`、`error` 在 Rust 中均为 `serde_json::Value`。可用 `serde_json::to_value` 构造 `DescribeArgs` 或 `InvokeArgs` 对应的参数，用 `serde_json::from_value` 解析 `Catalog` 或 `Tool`。`Tool.extra` 保留 `annotations` 等扩展字段，序列化时展开到工具对象顶层。

每条 `reply` 顶层恰好包含 `result` 或 `error` 之一。`Reply::Result` 保留显式的 `null`，`Reply::Error` 携带含 `code` 和 `message` 的对象。
