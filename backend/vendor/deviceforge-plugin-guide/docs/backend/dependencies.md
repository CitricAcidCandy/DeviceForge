# 插件共享依赖

## 指南 17：声明整条依赖链

在开发清单 `manifest.json` 的顶层 **dependencies** 写下列对象。CLI 保留到 `release.json.dependencies`（发布格式 2），并派生组件根 `dependencies.json`；独立包直接放同结构的文件。浏览器和服务器用同一份声明。市场 `details.dependencies` 由发布流程生成预览，不要手填 `market.details.plugin_dependencies`，不要改已发布版本。旧清单不写 plugins、bundled 等价于空数组；需要支持本契约的新版 CLI、SDK 和宿主。

- dependencies 数组只放环境工具。plugins 指向提供者**发布 ID**，不要写组件路径。id、name、purpose 必填，version_requirement 默认 *，使用 Rust SemVer 范围（如 >=0.3.2, <1.0.0，精确版本加 =）。services、extension_points 列出精确的 id@版本。source 默认为 market，manual 表示由用户另行安装。
- required 默认 true，可选项设 false 并用 fallback 写明降级。降级代码仍由插件实现；声明不授予访问权限。bundled 只记录已打入文件列表的库及固定版本，不参与下载。配置订阅不放在依赖数组。
- 同类 ID 只声明一次；公共依赖可被不同插件引用。不要假设已安装即就绪：分别核对启用、版本、运行状态、服务与扩展点注册。停用或卸载先看 reverse，不自动卸载共享依赖。

### 埋点测试（元气骑士，浏览器）

```json
{
  "format_version": 1,
  "dependencies": [],
  "plugins": [
    {
      "id": "deviceforge_devices",
      "name": "设备工作区",
      "version_requirement": "*",
      "required": true,
      "purpose": "投屏画布入口",
      "extension_points": [
        "deviceforge_devices.canvas-tools@1"
      ],
      "source": "market"
    },
    {
      "id": "playwright_bridge",
      "name": "Automation 自动化",
      "version_requirement": ">=0.3.2",
      "required": true,
      "purpose": "自动化查询和埋点核对",
      "services": [
        "playwright_bridge.api.script@1"
      ],
      "source": "market"
    },
    {
      "id": "data_kit",
      "name": "DataKit",
      "required": false,
      "purpose": "表格展示",
      "extension_points": [
        "data_kit.renderers@1"
      ],
      "fallback": "JSON"
    },
    {
      "id": "feishu_kit",
      "name": "飞书通用服务",
      "required": false,
      "purpose": "读取用例",
      "services": [
        "feishu_kit.api.read_table@1"
      ],
      "fallback": "本地 CSV、TSV 或粘贴导入"
    }
  ]
}
```

### Automation 自动化（通用，浏览器和服务器，Windows）

```json
{
  "format_version": 1,
  "dependencies": [
    {
      "id": "node",
      "name": "Node.js",
      "version_requirement": ">=20",
      "required": true,
      "entries": [
        "main"
      ],
      "discovery": [
        {
          "kind": "path",
          "value": "node.exe",
          "entries": {
            "main": "node.exe"
          }
        }
      ],
      "probe": {
        "entry": "main",
        "args": [
          "--version"
        ],
        "pattern": "v([0-9]+\\.[0-9]+\\.[0-9]+)"
      },
      "bindings": [
        {
          "component_id": "playwright_bridge.api",
          "config_pointer": "/nodePath",
          "entry": "main"
        }
      ]
    },
    {
      "id": "microsoft-edge",
      "name": "Microsoft Edge",
      "version_requirement": "*",
      "required": true,
      "entries": [
        "main"
      ],
      "discovery": [
        {
          "kind": "environment",
          "value": "EDGE_PATH",
          "entries": {
            "main": "."
          }
        },
        {
          "kind": "path",
          "value": "msedge.exe",
          "entries": {
            "main": "msedge.exe"
          }
        }
      ],
      "bindings": [
        {
          "component_id": "playwright_bridge.api",
          "config_pointer": "/edgePath",
          "entry": "main"
        }
      ]
    }
  ],
  "bundled": [
    {
      "id": "playwright-core",
      "name": "Playwright Core",
      "version": "1.66.1",
      "purpose": "随插件打包的自动化运行库"
    }
  ],
  "plugins": [
    {
      "id": "data_kit",
      "name": "DataKit",
      "required": false,
      "purpose": "表格展示",
      "extension_points": [
        "data_kit.renderers@1"
      ],
      "fallback": "JSON"
    },
    {
      "id": "deviceforge_shell",
      "name": "工作台",
      "required": false,
      "purpose": "标题栏入口",
      "extension_points": [
        "deviceforge_shell.header@1"
      ],
      "fallback": "独立脚本管理页"
    }
  ]
}
```

服务器组件 playwright_bridge.api 的 Node 入口使用 `{"runtime":"node","path":"server/entry.cjs","dependency":{"id":"node","entry":"main"}}`。在配置 schema.properties 为 nodePath 和 edgePath 声明字符串。示例工具只发现本机安装；在 manifest 顶层 requirements 数组同时加入：

```json
[
  {
    "component_id": "playwright_bridge.api",
    "config_pointer": "/nodePath",
    "title": "Node.js",
    "required": true,
    "sensitive": false,
    "description": "先安装 Node.js，未自动发现时指定可执行文件完整路径。"
  },
  {
    "component_id": "playwright_bridge.api",
    "config_pointer": "/edgePath",
    "title": "Microsoft Edge",
    "required": true,
    "sensitive": false,
    "description": "先安装 Microsoft Edge，未自动发现时指定可执行文件完整路径。"
  }
]
```

在使用共享配置的组件 plugin 对象中合并 `{"config_subscriptions":[{"id":"automation_recipes","version":"^1.0.0","required":false}]}`，缺失时使用本地脚本。可分发工具优先使用下文带校验的来源。

### MCP 检查和修复

通过 deviceforge.execute 查询已安装发布：

```json
{"id":"deviceforge.get_plugin_dependency_graph","arguments":{"target":{"kind":"release","id":"event_check"}}}
```

安装前从可信市场完整发布条目生成预览（entries 包含目标及各依赖，每个 ID 选一个候选版本；旧条目需核对发布清单）：

```js
function preview(entries) {
  return {
    id: 'deviceforge.get_plugin_dependency_graph',
    arguments: {
      target: {kind: 'release', id: 'event_check'},
      preview: true, selected: ['data_kit'],
      candidates: entries.map(({id, version, details}) => ({
        kind: 'release', id, version, dependencies: details.dependencies
      }))
    }
  };
}
```

issues 非空先解决冲突或循环。向用户展示 install_order 并确认后按顺序逐项调用 installation.install，每项以原目录的清单地址、版本和 SHA-256 为准；用 deviceforge.get_job 等待成功再装下一项，最后装目标。失败时保留已装项、重新预检。环境工具调用 deviceforge.get_plugin_dependencies（相同 target），按 repair_plan 使用 dependency.scan / dependency.install / dependency.repair，传最新 expected_revision 和目标 dependency_ids。修复后重新查询真实状态，不用预览替代实测。CLI 示例：`deviceforge plugin install event_check --optional-plugins data_kit`；核对计划后在原命令补 `--confirm-plugins 返回的摘要`。

依赖属于发布元数据，不是市场卡片字段。官方、第三方、原生和脚本服务器组件使用同一契约；无依赖可声明空数组。宿主不按插件名单识别工具，不安装开发期 Cargo/npm 依赖。

开发期 Rust 公共库可按 `sdk` 主题的公开 Git 地址和固定修订获取；浏览器 SDK、构建工具、源码示例和 Windows x64 CLI 已有 [v0.1.0 公开附件](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/tag/v0.1.0)，直接下载和校验方式查询 `packaging`。开发材料不通过下文运行期工具供应目录安装；供应目录读取失败不能代替 SDK 文件是否可下载的检查。

## 先确定工具如何到达用户电脑

沿每个功能实际启动的程序列出主工具、DLL、JAR、脚本解释器和其他前置工具。用 `entries` 列出完整入口，用 `requires` 表达工具间关系，用 `bindings` 指向组件配置。保留设备授权、账号、签名材料等用户输入，严禁把凭据、个人目录或开发机上的程序路径装进发布包。

| 工具类型 | 交付方式 | 用户体验 |
| --- | --- | --- |
| 允许再分发的程序和配套文件 | 将原包或完整归档放在清单目录下，使用 `dependency_files` | 随 ZIP 携带，发布时上传到市场，安装后自动绑定 |
| 大型运行时或只能从上游获取的工具 | 在 `sources` 提供固定版本、平台、大小、SHA-256、格式和入口的官方 HTTPS 来源 | 先复用兼容工具，缺失时联网安装 |
| 可选的扩展功能 | 设置 `required:false`，同样提供可安装来源 | 不影响核心功能，可在依赖页补装 |
| 必须由部署者自行取得的受限工具 | 配置 `discovery`，并在 `requirements` 明确声明对应的路径和取得方式 | 明确提示手动准备，不显示自动下载承诺 |

必需项默认 `required:true`，其 `requires` 引用的前置项也要逐平台检查。手动例外须匹配绑定的 `component_id` 和 `config_pointer`，显式指定 `required:true`、非敏感、非 `any_of`，填写非空 `description`。不要为了打包通过而把必需工具改为可选。若需要编译 Java 源文件，应同时验证 `java` 和 `javac`，可复用本机 JDK，缺失时按声明下载，无需把整个 JDK 塞进每份插件包。

## 声明与定位

独立组件包根携带 `dependencies.json`；完整功能采用 `release.json` 的 `format_version:2,host_api_version:2`，在 `dependencies` 放入同一对象。组件仍为便携 ZIP/TGZ。v1 包和安装记录保留可读兼容，不改写历史原包。

```json
{
  "format_version": 1,
  "dependencies": [{
    "id": "example-runtime",
    "name": "示例运行时",
    "version_requirement": ">=1.0.0, <2.0.0",
    "required": true,
    "entries": ["main"],
    "requires": [],
    "discovery": [
      {"kind":"environment","value":"EXAMPLE_RUNTIME_HOME","entries":{"main":"bin/runtime.exe"}},
      {"kind":"path","value":"runtime.exe","entries":{"main":"runtime.exe"}},
      {"kind":"user_directory","value":"custom/runtime","entries":{"main":"bin/runtime.exe"}}
    ],
    "probe": {"entry":"main","args":["--version"],"pattern":"runtime ([0-9]+\\.[0-9]+\\.[0-9]+)","timeout_ms":3000},
    "sources": [],
    "bindings": [{"component_id":"example-server","config_pointer":"/tools/runtime","entry":"main"}]
  }]
}
```

上例的 `discovery` 可发现本机工具，`sources:[]` 本身不提供下载来源。以下示例只面向 `win32-x64`，需准备包含 `bin/runtime.exe` 及配套文件的实际 ZIP，并在开发清单顶层增加以下字段。CLI 核对归档和入口并计算摘要与大小，生成 `market` 来源。文件和版本请换成实际值。多平台交付时按实际交付目标检查来源，同一依赖 ID 可用数组列出多个平台的归档。

```json
{
  "dependency_files": {
    "example-runtime": {
      "file": "vendor/runtime-1.2.3.zip",
      "version": "1.2.3",
      "platform": "win32-x64",
      "format": "zip",
      "entries": {"main": "bin/runtime.exe"}
    }
  }
}
```

所有相对路径限于声明根。环境变量直接指文件时入口相对路径用 `.`。`user_directory.value` 相对后端用户根。`probe.pattern` 第一个捕获组为实际版本，使用独立 argv 和有限超时，不接受 shell 字符串。四段工具版本只能精确匹配或 `*`。

`requires` 引用同一声明内的配套依赖，循环声明无效。`entries` 应覆盖运行所需的 DLL、JAR、辅助程序等入口，不能只保证主 EXE 存在。完整发布的绑定必须指向其中的组件；独立组件可以省略 `component_id`，由安装身份限定。

## 正常安装与复用

### 脚本运行时

服务器组件的 `package.json.deviceforge.entrypoints` 可声明 `{"runtime":"script","path":"index.mjs","dependency":{"id":"example-runtime","entry":"main"}}`。Node 组件也可在原 `runtime:node` 上增加相同引用。依赖必须为必需项且包含该入口；独立组件从 sidecar 验证，完整发布也允许只在外层 dependencies 声明。

安装器只校验脚本文件与贡献，不要求检测前已经有解释器。宿主生成 `.deviceforge-runtime.json` 作为部署元数据；运行前从当前依赖快照解析实际可执行入口，并将脚本作为独立 argv 参数，不通过 shell。包不能自带本机绝对程序路径。缺运行时时保留待依赖部署，不能将“静态可部署”当成“脚本已可执行”。旧未引用依赖的 `runtime:node` 保留管理员 Node/PATH 兼容路径。

用户一次点击安装插件，宿主先在后端电脑检测环境变量、PATH、声明位置，再检查整个 `.deviceforge/tools` 的公共索引与声明的用户根位置。已有兼容版本直接绑定，只有缺失的必需项及其配套依赖自动下载。可选项不阻挡整个插件。启动和重新检测仅发现、验证和绑定，不擅自下载。

跨插件复用匹配稳定工具 ID、实际版本、平台和入口，不匹配安装者；不兼容版本共存。外部工具只引用，不移动、覆盖或取得删除权。卸载插件只释放自身引用，不删除其他插件仍使用的工具；显式清理仍受引用与活动租约约束。

来源含 `kind:market|official`、`url`、`platform`、实际固定 `version`、原始归档 `sha256/size`、`format:zip|tgz|file`、入口映射 `entries`。市场内容和官方内容分别固定摘要，不能复用不相同归档的摘要。只允许市场资源缺失或连接失败时尝试声明的官方 HTTPS 来源；摘要、解压和入口失败直接报告。缺少可信来源时显示缺项，不伪造地址或摘要。

工具与配置由 `DEVICEFORGE_USER_DIR` 决定，默认 `~/.deviceforge`。全量 npm 包中的随附插件 ZIP 可携带已核验的市场工具归档，官方外链工具按需下载。自动结果与用户保存的配置分离，SDK `resources::managed_resources()` 从 `DEVICEFORGE_PLUGIN_RESOURCES` 指向的有效快照取入口。该变量是 JSON 文件路径，不是工具目录。任意系统环境变量不会自动全部透传给插件。

新版 npx 运行包声明 `capabilities:["plugin_dependencies_v1"]`。独立组件初始 CLI 部署调用随包宿主的 `--prepare-plugin-dependencies` 模式，复用同一依赖用例、用户根及共享仓库，不启动 HTTP 监听，也不在 Node 中复制下载逻辑。旧运行包没有此能力时只保留明确的待检测提示，不能拿旧二进制冒充已自动准备。取消通过启动器回收本次整棵进程树，准备引用可能保守保留待检查，不宣称未确认的资源已清理。

## 管理接口与应用

- `GET /api/v2/plugin-dependencies/{target_kind}/{id}` 返回 `ready`、声明修订、工具来源和实际版本。
- `POST .../scan` 和 `POST .../install` 接收 `{expected_revision,dependency_ids:[]}`，返回任务，必须读取终态。空安装列表表示缺失必需项；可选项按 ID 补装。
- `target_kind` 为 `release`、`server`、`browser`。完整发布所属组件返回发布身份，不维护两套绑定。
- MCP 查询为 `deviceforge.get_plugin_dependencies`；写操作为 `dependency.scan`、`dependency.install`，与 HTTP/CLI 共用用例。
- CLI 为 `deviceforge plugin dependencies [scan|install] <target_kind> <id>`，写操作携带 `--expected-revision`，可用 `--dependency-ids` 指定补装项。

缺失必需项时插件文件仍可已安装，完整发布状态为 `dependencies_required`。下载成功后按启用意图应用，活动调用继续持有原快照；账号、设备授权、Root 和签名材料不是可下载依赖。手动路径只是高级覆盖，不是自动检测前置条件。缺少账号等业务配置仍使用 `configuration_required`，不要混淆两种状态。
