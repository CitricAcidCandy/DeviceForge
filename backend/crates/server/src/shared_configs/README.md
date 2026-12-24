# 共享配置宿主接口

使用宿主现有的 V2 鉴权与响应包装。以下为解包后的字段，成功时在 `data`，失败时在 `error`。服务端发布契约见 [资源服务器说明](../../../../../resource-server/SHARED_CONFIGS.md)。

## 本地订阅

`GET /api/v2/shared-configs` 与本地变更成功时返回 `{items, auto, interval_secs, sources}`。每个订阅以 `(plugin, id)` 标识；`content` 是市场原文，`effective` 是合并结果，`version` 是已生效版本，`remote_version` 是最近看到的远端版本。刷新失败时查看 `error` 和 `checked_at`，不要把远端版本当作已生效版本。

向同一路径 POST JSON。设置和订阅选项可直接放在请求顶层，或放在 `value` 对象内。

| action | 参数与行为 |
| --- | --- |
| register | `plugin` 和 `config_subscriptions` 数组（也接受 `value` 数组）。按插件替换活跃声明，保留同 ID 的用户偏好。服务器插件由注册表管理，不接受浏览器改写其声明。 |
| unregister | `plugin`。撤销该插件的活跃声明和临时覆盖。 |
| subscribe | `plugin, id`，可选 `declaration, version, source, auto_update, enabled, locked`。新增动态订阅需提供同 ID 的声明。完整 SemVer 表示固定版本，范围使用 Rust SemVer 语法。 |
| unsubscribe | `plugin, id`。停用订阅，保留用户偏好。 |
| workspace / override / runtime | `plugin, id, value`。依次对应工作区、个人、内存层，传 `null` 清除该层。声明允许本地覆盖时才应用，`protected_fields` 保护顶层字段。 |
| refresh | 不传目标时刷新全部已启用项，也可指定 `plugin, id`。手动刷新不受自动更新开关限制。`force: true` 绕过候选版本的磁盘缓存，不绕过版本锁或重复下载已生效的同版本同摘要内容。 |
| cancel | 取消当前同步，不影响后续请求。 |
| settings | `auto, interval_secs, sources` 可部分更新。默认 300 秒，最短 15 秒。只接受无凭据、查询参数或片段的 HTTP(S) 目录地址。 |

合并顺序为声明默认值、市场、工作区、个人、临时覆盖。数组按声明采用替换、追加或按键合并。宿主目录下的 `shared-configs/state.json` 保存持久偏好与发布引用；`blobs/{sha256}.json` 保存校验后的下载原文。合作进程通过 `DEVICEFORGE_SHARED_CONFIGS` 读取 `snapshots/{plugin_id}.json`，只包含该插件已启用的声明。临时覆盖仅用于宿主内存视图，不写入磁盘快照。

## 市场操作与通知

- `catalog` 可选 `source`；不指定则查询全部配置源。无 `id` 时列最新，有 `id` 时列历史。返回 `{entries, total}`。每个条目附加来源。
- `history` 必传 `id`，返回同上。`fetch_version` 再传 `version`，返回校验后的 `{entry, content}`。多源同名时建议指定来源。
- `publish` 必传已配置的 `source`、`id`、`token` 和资源端发布字段。令牌仅用于本次上游 Bearer 请求。成功返回市场条目并异步刷新同 ID 订阅。409 时尽力在 `error.details.entry`、`error.details.content` 返回公开目录最新条目和已验证原文；目录不可用或校验失败时相应字段缺省。内部版本不在公开目录内。
- `GET /api/v2/shared-configs/events` 是 SSE。连接后先补读目录，收到 `change` 时重新 GET。事件只含宿主通知序号 `revision`，可能合并；这不是发布请求的 `expected_revision`，后者取自市场条目的 `details.revision`。
