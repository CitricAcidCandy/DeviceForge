# 共享配置资源接口

## 可信局域网一键开通（0.1.2 起）

在原启动命令后加 `--publish-auth lan`。不需要设置管理 Token。宿主 0.1.23 和 marketplace 0.1.8 起，进入市场 → 管理配置 → 发布授权，点击「允许本机 Agent 发布」。对同一 Windows 账户、工作台目录和市场源有效。宿主保管开发凭据，MCP 无需传 Token；关闭快捷发布立即撤销该凭据的局域网权限，不影响单独授权。

这是对网络的信任，不是个人身份验证。任何直连的私有 IPv4 或回环客户端均可自助开通，注册后能够发布新配置，也能用相同插件 ID 更新其他局域网工作台发布的配置。严格模式已有配置及已明确授权的配置仍需原权限。HTTP 不加密凭据；限制防火墙来源，不要代理到公网。停用时去掉参数或设为 `--publish-auth strict`，已登记的快捷凭据暂停生效，再开 lan 时恢复。

Windows 市场管理员见 [发布权限部署与回退](docs/共享配置发布运维.md)。普通消费插件无需令牌。

## 读取与缓存

- `GET /api/v1/catalog?kind=config&view=latest&id=example` 返回 `{entries,total,offset,limit,classifications}`。省略 `id` 列出全部，省略 `view=latest` 获取历史，使用 `offset` 和 `limit` 翻页。只选 `kind=config` 且 `details.config_type="shared"` 的条目。共享版本按 SemVer 优先级选最新，不要把历史列表第一项当作最新版本。
- `GET /api/v1/resources/{resource_id}` 返回**纯 content** 的 UTF-8 JSON 字节，不带 schema 或市场条目。限制读取至 2 MiB，先对响应原始字节计算 SHA-256，与 `resource_id`（64 位小写十六进制）比对，再解析对象并按条目 schema 校验。不要对重新序列化的 JSON 计算摘要。ETag 为带双引号的摘要，传相同的 `If-None-Match` 返回 304。
- `visibility=internal` 版本不出现在公开目录中，但知道摘要仍可下载；它不是访问控制。公开目录可能仍能看到之前的 market 版本。`archived` 为版本元数据，不删除历史或缓存。
- 普通配置（如 `details.config_type="preset"`）仍可通过 `POST /api/v1/resources` 上传（支持 `x-resource-kind: config`）、普通 catalog 新增版本、下载与删除条目。普通 catalog 不可创建 shared 条目，也不可用其他类型占用已发布的共享 ID 或删除其版本。

## 追加版本

`POST /api/v1/shared-configs/{id}`（别名 `POST /shared-configs/{id}`），使用 JSON、Bearer 开发者凭据和 `x-deviceforge-plugin-id`。仅允许已授权的插件和精确配置 ID；凭据由本机宿主保管。兼容原全局 DEVICEFORGE_SHARED_CONFIG_PUBLISH_TOKEN 和 DEVICEFORGE_SHARED_CONFIG_ADMIN_TOKEN，新模式无需开启两者。允许 HTTPS、回环连接及已配置的可信局域网私有 IPv4 HTTP 市场。HTTP 明文传输令牌，不用于不可信网络。不要把凭据放入任何内容、schema 或元数据。

`POST /api/v1/shared-config-grants` 仅接受独立的 DEVICEFORGE_SHARED_CONFIG_GRANT_TOKEN（Bearer），不能直接用于发布。JSON action 为 list、grant（fingerprint、plugin_id、config_ids，全量替换）、revoke（fingerprint）。fingerprint 是本机凭据 ASCII 字节的 SHA-256 小写十六进制。响应 grants 只含指纹和范围。授权持久化于市场数据库；撤销不删除已发布数据。

```json
{
  "expected_revision": "",
  "version": "1.0.0",
  "name": "设备组",
  "description": "",
  "schema_version": 1,
  "schema": {"type":"object","properties":{"groups":{"type":"array"}}},
  "content": {"groups":[]},
  "notes": "",
  "applies_to": ["deviceforge"],
  "content_format": "json",
  "visibility": "market",
  "compatible_range": ">=1.0.0, <3.0.0",
  "archived": false,
  "publisher": "设备团队"
}
```

`schema_version` 为正整数，`schema` 和 `content` 均为 JSON 对象。资源端校验对象形状和敏感数据，不执行完整 JSON Schema 验证；消费端仍须检查 schema 兼容性和内容。`description`、`notes` 默认空字符串。新增字段均可省略：

| 字段 | 默认值与规则 |
| --- | --- |
| `content_format` | 默认且目前仅支持 `json` |
| `visibility` | `market`（默认）或 `internal`，同时写入条目顶层 |
| `compatible_range` | 可选，SemVer 范围（Rust `semver::VersionReq` 语法） |
| `archived` | 默认 false，仅管理员可提交 true |
| `publisher` | 可选，不含敏感文本的显示名；不作为授权依据 |

成功返回 **201** 和 `MarketEntry`。上述五项写入 `details`，还包含 `config_type="shared"`、`schema_version`、`schema`、`notes`、`publisher_role`（publisher/admin）、`updated_at`（Unix 毫秒）和 `revision`。

## 并发与回滚

首次 `expected_revision` 为 `""`，此后必须取同 ID 最新条目的 **`details.revision`**，不是 `resource_id`。发布端应保留 201 响应，尤其是公开目录看不到的 internal 版本。旧版已存储的摘要修订号仍可用于下一次追加。新修订号为 `SHA-256(id + "\n" + version + "\n" + resource_id)` 的 64 位小写十六进制字符串。

版本必须严格递增，单改 SemVer 的 `+build` 不算递增。相对当前版本，仅改版本号、时间或授权角色不能重复发布；可以只改业务元数据。回滚示例：已有 1.0.0（A）→ 1.1.0（B），取出 A 的 content，以 1.1.0 的修订号和 1.2.0 发布。新版本复用 A 的资源摘要，但修订号不同，仍持有 1.0.0 修订号的请求会收到 409。

错误体为 `{"error":{"code":"...","message":"..."}}`。400 参数或敏感数据错误，401 缺少或无效令牌，403 禁写或无归档权限，409 修订过期、ID、版本或重复发布冲突，413 请求体或序列化后的资源超过 2 MiB。
