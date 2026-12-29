# 浏览器插件依赖与共享复用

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

开发期依赖通过 [UI SDK 0.4.2](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/tag/ui-sdk-v0.4.2)、[v0.1.0 构建工具](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/tag/v0.1.0)及 npm 锁文件取得；具体直链、大小和 SHA-256 查询 `packaging`。这些 npm 开发依赖与下文运行期 `dependencies.json` 工具声明不同，不将 SDK 源码路径交给宿主供应系统解析，也不要求部署者拥有相邻 SDK 仓库。

浏览器插件、独立服务器组件和完整功能共用公开依赖声明。独立浏览器包在包根包含 `dependencies.json`，完整功能在 `release.json(format_version:2,host_api_version:2)` 的 `dependencies` 中声明。工具描述格式独立为 `format_version:1`；无工具时写 `{"format_version":1,"dependencies":[]}`。

声明字段包括稳定 `id`、`name`、`version_requirement`、`required`、`entries`、`requires`、`discovery`、`probe`、`sources`、`bindings`。字段和示例以同主题后端指南及公开 `apk_plugin_sdk::dependencies` 为准；不要复制私有服务器类型或只在市场卡片添加工具信息。

## 发布前核对

按功能列出后端实际需要的工具、脚本解释器、DLL 和 JAR，核对 `entries`、`requires`、`bindings`。按实际交付目标检查必需工具及其前置项。纯浏览器包也能声明 `win32-x64` 等平台依赖，浏览器的 `entrypoints.any` 不限定工具平台。可再分发的归档通过开发清单的 `dependency_files` 提交，其他可下载工具在 `sources` 中记录官方 HTTPS 原包的固定版本、平台、大小、SHA-256、格式和入口。后端同主题有完整示例。

`sources:[]` 本身不提供下载来源，需检查 `dependency_files` 是否已在成品中生成 `market` 来源。确实只允许手动取得的工具须有 `discovery` 和与绑定同组件、同指针、明确必填且非敏感的 `requirements` 说明，不使用 `any_of`。可选功能也要提供补装来源。面板应区分“安装依赖或重试”“重新检测”和“设备授权或账号配置”，不能要求用户先填路径才能下载。

## 用户操作

用户一次安装插件，宿主先检测环境和整个 `.deviceforge` 共享工具仓库；兼容工具直接复用，零重复下载，只自动下载缺失的必需项。可选依赖由用户补装。启动、依赖查询和重新检测不下载。依赖面板用于失效后重试、下载失败重试、可选项补装和高级手动覆盖，不要求普通用户先填路径。

所有检测、探测、下载与绑定发生在后端电脑。局域网网页不会扫描访问者的 PATH 或用户目录；浏览器插件不直接执行本机工具，应通过公开 HostContext 调用所关联服务器能力。不要把浏览器文件选择路径当服务器程序路径。

## 状态与接口

`GET /api/v2/plugin-dependencies/{target_kind}/{id}` 返回 `target`、`revision`、`ready`、`dependencies`。每项包含要求版本、实际版本、来源、是否可安装和状态。状态为 `ready/missing/incompatible/failed`，来源为 `environment/shared/local`。无依赖时 `ready:true`，面板显示无需安装依赖。

`target_kind` 只取 `release/server/browser`，同名类别不会冲突。组件被完整发布拥有时返回 canonical 发布身份，应以返回身份和修订提交操作，不能认定为响应错误或覆盖另一套绑定。

`POST .../scan`、`POST .../install` body 为 `{expected_revision,dependency_ids:[]}`，返回 202 任务。读取进度和终态，刷新真实状态；修订冲突后重新查询，不重放旧写操作。等待取消不表示后台任务已取消，须显式取消任务；迟到结果不能覆盖新目标或已关闭面板。所有成功响应使用 `{log_id,data}`，通过生成 API 类型消费。

插件已安装与依赖已就绪分开显示。完整发布缺必需项为 `dependencies_required`，不是要求用户手填配置；缺业务配置仍为 `configuration_required`。没有必需依赖时不得因可选项缺失阻止启用。独立浏览器插件启用同样检查依赖状态，不只禁用界面按钮。

## 发布与持久化

发布前检查市场 capabilities 支持清单格式 2；组件与市场工具资源先上传，在线清单后上传，catalog 最后提交。声明的官方兜底来源固定独立版本、摘要、大小、归档格式和入口，不要求把官方工具打进主 npm 包。完整性失败直接呈现，不通过换源掩盖。

工具保存在后端 `DEVICEFORGE_USER_DIR`（默认 `~/.deviceforge`），不在 npx 临时缓存。第三方只凭公开声明即可复用其他插件安装的兼容工具；卸载安装者不会删除其他引用者仍使用的内容。用户自备工具只登记引用，不取得删除权。v1 发布及旧安装记录保留兼容，不把历史验收当成新 v2 页面或真实工具验收。
