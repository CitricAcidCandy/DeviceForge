# 市场共享配置开发指南

MCP 调用 `deviceforge.get_plugin_development_guide`，参数 `{"target":"frontend","topic":"sdk"}`；backend 的 sdk 同样收录全文。只消费配置时声明订阅即可，不需要自行下载、保存令牌或实现轮询。

## 1. 配置资源格式与市场目录

资源端 `GET /api/v1/catalog?kind=config&view=latest&id=demo_device_profiles` 返回 `{entries,total,offset,limit,classifications}`。省略 id 列全部，去掉 view=latest 查历史，用 offset/limit 分页。筛选 `kind=config` 且 `details.config_type="shared"`，不是普通 preset。按 SemVer 选最新，不依赖历史首项。宿主 V2 通过 `/api/v2/shared-configs` 的 catalog、history、fetch_version 操作代理；浏览器用 `catalog({source})`、`history(id,{source})`、`fetchVersion(id,version,{source})`，后者返回 `{entry,content}`，多源同名务必指定来源。

`GET /api/v1/resources/{resource_id}` 只返回 content 的 UTF-8 JSON 对象。限读 2 MiB，先将原始字节的 SHA-256 与 64 位小写十六进制 resource_id 比对，再解析、校验 schema，不能重排 JSON 再验摘要。ETag 为带引号的摘要，If-None-Match 命中返回 304。名称、版本、schema 和 revision 属于目录条目，不在正文里。

## 2. 配置发布规范

### 谁需要发布权限

消费端只订阅和监听，不持有令牌。无需登录或申请码。可信管理者在 Windows 本机宿主的市场 → 共享配置 → 发布授权，选可信市场源，填写插件 ID 和完整配置 ID 列表，用专用管理凭据一次授权本机 MCP。凭据由宿主按 Windows 账户、市场和插件加密保管，不是 Agent 身份隔离；仅连接信任的客户端。撤销在服务端生效，恢复需重新授权。不向 Agent、插件源码、日志或对话提供任何密钥。

Agent 先确认 MCP 工具已上线，旧宿主仅支持诊断。调用 deviceforge.get_shared_config_revision {"id":"demo_colors"}，只有 found=false 才按首次发布处理。调用 deviceforge.publish_shared_config {"plugin_id":"demo_publisher","id":"demo_colors","version":"1.0.0","name":"Colors","schema_version":1,"schema":{"type":"object"},"content":{"color":"blue"}}。多个可用源时两步均指定同一 source（HTTPS、回环地址或已配置的可信局域网私有 IPv4 HTTP 地址；HTTP 明文传输凭据，仅用于可信网络）。更新传更高版本和基于原稿的 expected_revision，省略只用于首发。不要把最新 revision 直接套到旧稿上。revision_conflict 时对比历史和本地改动再合并。返回 verified=true 表示目录及资源回读一致，不代表消费端已热更新。超时或 verified=false 先查历史，禁止盲重发。configure_workstation_in_market 或 publisher_denied 请检查本机授权范围，不要向用户索取密钥。

### 首发、升级和不重启验收

1. 先对同一来源查目录和发布记录。以 demo_device_profiles 为例，确认 ID 未被占用后首发 1.0.0，expected_revision 为空串。201 后保存 details.revision 和 resource_id，下载原始字节验摘要。不要用业务 ID 做连通性测试，internal 也会占用版本。
2. 订阅声明用 ^1.0.0，确认全局及单项自动更新开启、未锁版，读取 getSnapshot(id) 并注册 subscribe。修改一个未被本地覆盖的测试字段，用首版 details.revision 发布 1.0.1。每个 ID 分别跟踪修订；409 不自动覆盖，按第 8 节处理。
3. 不重启插件，在下一轮同步后核对回调、快照版本和界面字段，再用 deviceforge.get_shared_config_diagnostics 确认无错误。未刷新先查来源、范围、锁定和覆盖，再手动 refresh 对比。外部发布不等于所有客户端即时收到 SSE。隔离测试中用旧 revision 尝试追加 1.0.2 应返回 409，历史仍只有两版。
4. 匿名空请求返回 403 时，先让运维检查服务进程启动时是否加载了有效令牌，而非把令牌填进业务配置。启用后缺失或错误凭据应为 401；publisher 尝试归档仍为 403。

可信发布端按上述市场源规则使用 `POST /api/v1/shared-configs/{id}`（别名 `/shared-configs/{id}`），Content-Type 为 application/json，Authorization 为 Bearer 加单次提供的令牌。资源服务启动时读取 `DEVICEFORGE_SHARED_CONFIG_PUBLISH_TOKEN`（publisher）和 `DEVICEFORGE_SHARED_CONFIG_ADMIN_TOKEN`（admin，另可设 archived=true），另支持专用 DEVICEFORGE_SHARED_CONFIG_GRANT_TOKEN 管理授权，开发者凭据随 x-deviceforge-plugin-id 按授权范围发布，管理凭据本身不能发布。普通 catalog 不能创建、覆盖或删除 shared 版本。

```json
{
  "expected_revision":"","version":"1.0.0","name":"模拟设备资料",
  "schema_version":1,"schema":{"type":"object","properties":{"profiles":{"type":"array"}},"required":["profiles"]},
  "content":{"profiles":[{"serial":"demo-01","label":"模拟平板"}]},
  "applies_to":["deviceforge"],"description":"","notes":"",
  "content_format":"json","visibility":"market","archived":false
}
```

请求体及序列化资源各限 2 MiB。schema_version 为正整数，schema、content 为对象；服务端检查形状及敏感数据，完整 schema 校验仍由消费端负责。description、notes 默认空，content_format 仅 json，visibility 默认 market，可设 internal；archived 默认 false，可选 compatible_range（Rust VersionReq）和 publisher（展示名，不授权）。201 返回市场条目，保存 details.revision、publisher_role 和 updated_at（Unix 毫秒）等信息。归档不删除历史。

## 3. 插件配置订阅声明

在每个消费组件的 `components[].plugin.config_subscriptions` 写数组，服务器和浏览器分别声明，发布包装或清单加载器注入浏览器插件。不是单插件的 configuration 字段。

```json
[
  {"id":"demo_device_profiles","version":"^1.0.0","required":false,"auto_update":true,
   "allow_local_override":true,"protected_fields":["profiles"],"array_merge":"key:serial",
   "schema_version":1,"schema":{"type":"object","properties":{"profiles":{"type":"array","items":{"type":"object","required":["serial","label"],"properties":{"serial":{"type":"string","minLength":1},"label":{"type":"string"}}}},"tabVisible":{"type":"boolean"}},"required":["profiles"]},
   "defaults":{"profiles":[{"serial":"demo-01","label":"模拟设备"}],"tabVisible":true}},
  {"id":"demo_package_mapping","version":"^1.0.0","auto_update":true}
]
```

|字段|类型、缺省与约束|
|---|---|
|id|唯一必填字符串；组件内不重复，为兼容 CLI 和宿主，使用 1–99 位 ASCII 字母数字及 _ . -，首位字母数字，不能以点结尾|
|source|可选，已配置的 HTTP(S) 市场目录地址，不含凭据、查询或片段；省略走宿主源列表|
|version|字符串，默认 *，完整版本或 Rust SemVer 范围|
|required|布尔，默认 false；必需性标记，不保证已有市场内容，必要时业务操作自行检查|
|auto_update|布尔，默认 true；用户偏好可调整|
|allow_local_override|布尔，默认 false；允许工作区、个人和临时覆盖|
|protected_fields|默认 []，不重复的非空顶层字段名，不是 JSON 路径|
|array_merge|默认 replace，另支持 append、key:字段名|
|schema_version|可选正整数，指定后要求市场结构版本相等|
|schema|可选 JSON Schema 对象或布尔值；校验候选原文及合并结果，勿依赖默认值补齐不合格原文|
|defaults|默认 {}，提供可独立离线使用的对象，自测符合 schema|

## 4. 配置版本选择规则

完整 `1.0.0` 固定，`^1.0.0` 跟随兼容 1.x，`*` 跟随匹配的最新稳定版。订阅偏好 version 与声明取交集；schema_version 与内容版本独立，compatible_range 元数据不能替代它。locked 为宿主偏好，不是声明字段；锁定兼容的当前来源、版本和摘要，显式改来源或固定版本可使旧锁失配，验证通过才切换。最新条目已归档会报 archived；最新不兼容时，首次选择、固定版或显式版本偏好可查历史非归档候选，已有范围订阅且无版本偏好时可能保留旧值并报 incompatible_release，不保证自动降级。区分 remote_version 和真正生效的 version。

## 5. 配置生命周期

服务器注册表管理声明，浏览器在 activate 前以 `browser.<插件ID>` 注册，register 按插件替换声明、保留同 ID 偏好。未声明或宿主不支持时 context.sharedConfigs 可缺省。subscribe 监听变化，不代替初读；热更新只刷新业务状态，不重载插件、不把团队原文当个人设置。停用、卸载时释放监听、编辑器与请求；unregister 撤销活跃声明及临时层，unsubscribe 仅停用单项并保留偏好。不要把关面板当整代停用。

## 6. 配置优先级与合并规范

从低到高：**声明默认值 → 市场原文 → 工作区 → 个人 → 临时覆盖**。对象递归合并，标量后者覆盖。数组 replace 整体替换，append 追加不去重，key:serial 对同键行递归合并、追加新行；同一数组缺键或重复键报 missing_merge_key 或 duplicate_merge_key。删除远端行不会隐式删除默认行。allow_local_override=false 禁止非空本地写入；允许时每个本地层先剔除 protected_fields 再合并。传 null 清除整层。setWorkspaceOverride、setPersonalOverride、setRuntimeOverride 针对各层，不要把 effective 整份写回。临时层仅在宿主内存生效，服务器磁盘快照不含它。

## 7. 权限边界与敏感信息保护

以 (plugin,id) 隔离订阅、覆盖和快照；共享市场原文不等于共享个人偏好。浏览器 SDK 限本插件声明的 ID，服务器注册表声明不能用浏览器 register 改写。不要枚举别的插件目录；同页 JS 和本机进程不能视为保密沙箱。internal 只隐藏公开目录，知道摘要仍可下载，公开目录还可能显示旧版。禁止在正文、默认值、schema、元数据、日志或错误中放凭据；password、token、secret、私钥、带认证 URL 等可能被拦截，不能依赖过滤器保密。发布授权与本地编辑权限分开。

## 8. 并发冲突、三方合并与历史回滚

浏览器 `publish(input,signal)` 使用已配置 source、id、临时 token、expectedRevision、version、name、schemaVersion、schema、content、appliesTo，可附 description、notes、contentFormat、visibility、compatibleRange、archived、publisher。宿主转换为资源端蛇形字段。首次 expected_revision 为空串，后续取同源同 ID 最新 `entry.details.revision`，不是 resource_id、快照时间或 SSE 序号。版本严格递增，单改 +build、版本号、时间或角色不能重复发布。

编辑开始保留原文 B 和修订，提交草稿 L；409（SDK code=conflict）保留草稿，从 error.conflict 的 entry/content 或宿主 error.details 取得远端 R，缺失时查询同源最新并 fetchVersion。internal 不可见时请授权发布端确认，不能猜测修订。逐字段、按 serial 比较：L=B 取 R，R=B 或 L=R 取 L；双方不同修改、删除与修改冲突交人工决定。复核版本、schema 和权限，经确认用 R 的修订及更高版本重新发布，不自动强推。409 也可能是 ID、重复或版本冲突。

回滚用 history 取旧版 A，基于当前 B 的修订以更高版本再发布 A。新修订为 SHA-256(id + 换行 + version + 换行 + resource_id)，A→B→A 即使摘要相同也不会接受旧修订，防 ABA。

## 9. 自动同步、取消与网络恢复

启动、服务器注册变化、register、subscribe、settings 触发自动检查。全局 auto 控制自动任务；单项 auto_update 关闭且已有版本时跳过自动更新，尚无当前版本仍可能首拉。每秒检查到期项，interval_secs 默认 300、最短 15 秒；失败按 30、60、120、240、480、600 秒封顶指数退避，到期重试代替常规间隔。单批最多 16 项并行，同 URL 在途 GET 合并。发布成功异步刷新同 ID。手动 refresh 不受自动开关限制；force 绕过候选磁盘缓存，不突破锁或重下已生效同源同版本同摘要。AbortSignal 取消调用，宿主 cancel 取消当前同步，不禁用后续请求。

`GET /api/v2/shared-configs/events` 为 SSE，连接后补读本地目录，change 事件可合并，只带通知 revision。浏览器合并通知重读，拒绝旧响应覆盖新状态；断线约 3 秒重连，online 立即重连补读，不等于强制重新下载市场内容。

## 10. 离线缓存与损坏恢复

宿主 shared-configs 下 state.json 持久化偏好与引用，blobs/{sha256}.json 跨订阅共享已校验原始字节，snapshots/{plugin_id}.json 仅投影该插件已启用项。宿主原子写入，插件只读。网络、摘要、schema 或合并失败时保留运行中最近有效值，检查 error 和 checked_at。冷启动若引用的 blob 已损坏，会清除该当前引用并报 invalid_cache，不能保证找回旧内容；先用默认值，恢复网络后刷新，不手改缓存。

## 11. 自定义配置编辑器扩展

`registerEditor(id, editor)` 返回撤销注册的 Dispose，同一 ID 不可重复注册。宿主调用 `editor(target,{value,schema,onChange,signal})`，可返回挂载级 Dispose 或 void。复制 value 编辑，用 textContent 或 input.value 显示不可信文本，每次 onChange 提交新草稿而非发布。宿主负责校验和提交。signal 已取消则不挂载，abort 和 Dispose 均应幂等移除 DOM、事件和定时器；停用时另撤销注册。

## 12. Node.js、Rust 与浏览器接入

服务器环境变量 DEVICEFORGE_SHARED_CONFIGS 是文件路径，不是 JSON。根含 plugin、updated_at、configs，每项含 effective、version、source、sha256、checked_at、error；无市场版时前三个元数据字符串可为 null，Rust 映射为空串。长驻进程在业务读取点重新读取，同次操作需要一致性时只加载一次。

```js
import { readFile } from 'node:fs/promises';
async function readProfiles() {
  const path = process.env.DEVICEFORGE_SHARED_CONFIGS;
  if (!path) return [];
  try {
    const bundle = JSON.parse(await readFile(path, 'utf8'));
    const rows = bundle.configs?.demo_device_profiles?.effective?.profiles;
    return Array.isArray(rows) ? rows : [];
  } catch { return []; }
}
```

```rust
use apk_plugin_sdk::{load_shared_config_value, SharedConfigError};
#[derive(serde::Deserialize, Default)]
struct Data { profiles: Vec<serde_json::Value> }
fn profiles() -> Result<Data, SharedConfigError> {
    Ok(load_shared_config_value("demo_device_profiles")?.unwrap_or_default())
}
```

shared_configs_path 取路径；load_shared_configs 读全包，load_shared_configs_from 从指定 Path 读，load_shared_config 取单项。环境未设置或 ID 缺失按相应接口返回 Ok(None)，文件不可读、JSON 无效、类型不匹配分别处理 Read、InvalidJson、InvalidValue。不要把解析失败误报成配置为空。

```js
function bind(context, render) {
  const api = context.sharedConfigs;
  if (!api) { render([], true); return; }
  const id = 'demo_device_profiles';
  const update = (value, snapshot) =>
    render(value?.profiles ?? [], value?.tabVisible ?? true, snapshot?.version);
  update(api.get(id), api.getSnapshot(id));
  context.onDispose(api.subscribe(id, update));
}
```

get 返回合并值或默认值，getSnapshot 另含 content、personal、workspace 等状态。用 `await api.setPersonalOverride(id,{tabVisible:false})` 隐藏页签，`await api.clearPersonalOverride(id)` 还原；`await api.refresh(id,{signal})` 主动同步。个人偏好由宿主合并，回调不要只取 content。

## 13. 完整配置订阅示例工程

`examples/shared-config-profiles` 包含双组件 manifest.json、server/entry.mjs、browser/index.mjs 和测试。用 `node --test examples/shared-config-profiles/tests/example.test.mjs` 验证。调用 profiles 传 {}，模拟包名表为 `{"packages":{"org.example.demo":"模拟应用"}}`。将页签隐藏后模拟更新设备名称，应看到新资料且页签仍隐藏；清除覆盖后恢复。发布、冲突和编辑器均可离线测试。

## 14. 常见错误与诊断

调用 MCP `deviceforge.get_shared_config_diagnostics`，参数 `{}`，先看 available、auto、interval_secs、items 中的启用、锁定、版本、检查时间与 has_error。该工具不返回正文、来源地址或原始错误。浏览器可再查 status()、diagnostics() 和 getSnapshot。not_subscribed 查组件与 ID；invalid_subscription 查来源和版本；override_forbidden 查覆盖权限；字段没变化查 protected_fields；schema_mismatch 查原文与合并结果。400 查参数及敏感字段，401 查发布凭据，403 查禁写或管理员角色，409 走三方合并，413 精简请求和资源；离线先核对当前版本，不反复清缓存。

## 15. 旧配置迁移指南

盘点硬编码、外置 HTTP 配置地址与本地偏好，剥离凭据，给数据分配稳定 ID、schema_version 和可离线 defaults。由授权端发布首版纯对象，配置宿主市场源，先在测试组件声明范围并比较新旧结果。仅迁移允许覆盖的个人字段，团队资料设保护；不要迁移旧 URL、凭据、缓存路径或把 effective 当团队内容。验证断网、冲突、停用再启用和回滚后，移除旧下载器、轮询与硬编码地址。保留旧数据到迁移验收完成，异常时锁定已验证版本或按历史追加回滚。
