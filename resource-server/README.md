# DeviceForge 资源服务

资源服务与 `backend/` 同级，默认监听 `127.0.0.1:7040`，使用 SQLite FTS5 管理 `market.json` 元数据，使用内容寻址目录保存图片、MP4、音频、模型、npx 分发包等字节。

资源服务独立构建、部署和启动；npx 启动器只通过市场地址访问它。在项目根目录执行以下命令构建正式程序：

```powershell
npm run build:resource-server
```

Windows 正式程序固定为 `artifacts/resource-server/release/deviceforge-resource-server.exe`，重复构建覆盖同一路径并复用编译缓存，不生成带编号目标目录。调试构建使用 `npm run build:resource-server -- --debug`，输出固定为 `artifacts/resource-server/debug/`。不再使用 `resource-server/target/` 或工程外临时目标目录；构建命令不自动替换或重启正在运行的市场。

程序替换、原数据目录复用、CLI／插件发布及 MCP 指南采用分别见[部署更新](docs/部署更新.md)。

可在项目根目录执行 `npm run start:resource-server`，或使用以下命令指定数据目录，继续复用同一编译目标：

```powershell
cargo run --release --manifest-path resource-server/Cargo.toml --target-dir artifacts/resource-server -- --bind 127.0.0.1:7040 --data-dir G:\DeviceForge\market-data
```

开发和测试构建默认关闭调试信息与增量编译，使用 16 个代码生成单元；正式发布配置保持不变。资源服务是独立 Cargo 工程，配置单独定义，不依赖后端工作区继承。旧缓存不会自动消失；临时调试方式和磁盘处理边界见 [Rust 编译与磁盘占用](../backend/docs/guides/Rust编译与磁盘占用.md)。

`--data-dir` 指定资源服务的父目录。服务启动时会自动创建 `plugin`、`tool`、`config`、`distribution`、`resource` 五个分类目录，以及内容寻址用的 `blobs` 和临时文件用的 `tmp`。上传仍按 SHA-256 保存在 `blobs` 中，分类目录用于后续包、配置和资源的管理扩展，不需要预先手动创建。

Windows 下如果使用已经编译好的程序：

```powershell
.\artifacts\resource-server\release\deviceforge-resource-server.exe --bind 127.0.0.1:7040 --data-dir G:\DeviceForge\market-data
```

执行 `.\deviceforge-resource-server.exe -h` 或 `--help` 可查看参数含义、默认值和示例。帮助命令直接退出，不启动服务或创建数据目录。

主要接口：

- `GET|HEAD /api/v1/capabilities`：只读能力探测，返回 `api_version:1` 与完整发布支持；浏览器应在上传前确认能力，缺接口或版本不兼容时提示升级，并停止资源写入。
- `GET /api/v1/catalog`：组合筛选、FTS5 前缀检索和分页；内部资源默认隐藏。`view=latest` 在筛选后按 ID 选推荐版本再统计分页；省略 `view` 或 `view=all` 保留全部历史，`id` 支持精确查询。规则和示例见[目录版本视图](docs/目录版本视图.md)。
- `POST /api/v1/catalog`：校验并发布 `market.json`，同一 ID/版本拒绝覆盖。
- `POST /api/v1/resources`：流式上传并按 SHA-256 原子发布，使用 `x-resource-filename`、`x-resource-kind` 描述内容。
- `GET|HEAD /api/v1/resources/{sha256}`：支持 ETag、Range、Content-Length 和 Content-Range。
- `GET /api/v1/resources/{sha256}/meta`：读取资源 MIME、大小、文件名和摘要。
- `GET|HEAD /npm/{包名}`：只读 npm 版本查询，支持 `@deviceforge%2fcli`；从公开发行 TGZ 的真实 `package.json` 生成版本与 `latest`，下载仍使用原摘要接口。

## 同事通过 npx 启动与安装插件

部署本次新版资源服务后，同事只需安装 Node.js/npm，首次执行以下配置，只把 `@deviceforge` 作用域指向团队市场：

```powershell
npm config set "@deviceforge:registry" "http://192.168.50.41:7040/npm/"
```

此后使用固定命令启动：

```powershell
npx --yes --prefer-online @deviceforge/cli@latest start --marketplace-url "http://192.168.50.41:7040"
```

无需手动下载；npm 自动下载首次使用的包和新版本，未更新时复用包体缓存。每次使用 `@latest` 和 `--prefer-online` 查询正式最新版；运行中的服务不会被自动替换。不能把 `npx IP地址 包名` 当作 npm 源配置语法。

完整 TGZ 继续按现有方式上传并发布为公开 `distribution` 条目；真实包名必须为 `@deviceforge/cli`，每次新发行递增 TGZ 内 `package.json.version`，例如 `0.1.0` → `0.1.1`，不使用 `+build` 构建元数据。市场展示版本和 `details.package_name` 不参与 npm 版本选择；同包名同版本不同内容会被拒绝，下架也不解除已观察到的版本身份。预发布版本须明确指定，不占用 `latest`。不需要在 npm 官方仓库发布这个包。

新版 CLI 同样支持按市场发布 ID 安装插件。在宿主已经运行时，从另一个终端执行：

```powershell
npx --yes --prefer-online @deviceforge/cli@latest plugin install marketplace@latest --marketplace-url "http://192.168.50.41:7040"
```

安装命令连接默认本机7030宿主；远程宿主用 `--api-url http://宿主地址:7030` 指定。支持固定版本，更新须显式使用 `plugin update` 和旧修订，不覆盖已有配置。旧已上传 TGZ 不会自动获得新 CLI 命令，需重新打包并递增版本。此处仅交付源码和定向单元，未替换7040现有服务或发布新 TGZ。完整使用、边界与验证见 [npx 发行入口](docs/npx发行入口.md)及 [CLI 指南](../cli/README.md)。

## 完整插件发布与资源校验

完整功能发布沿用这组接口：先上传随包资源，再上传固定摘要的 `release.json`，最后提交一个市场条目。条目使用 `resource_id` 引用清单，`details.release_format_version=1/2`、`details.host_api_version=2` 标记完整发布，两项必须与清单一致；内部资源不另外生成可见功能卡片。同一 ID/版本发布后禁止替换内容，删除目录条目也不清除原身份绑定。统一打包与发布命令见 [发布工具说明](../scripts/plugin-releases/README.md)。

第二版 `dependencies` 使用纯公开 `DependencyManifest` 对象（`format_version:1` 与 `dependencies` 数组），服务器不内置工具或插件白名单。市场来源须引用摘要资源并通过真实大小/SHA-256 校验；官方来源只校验完整固定元数据和无凭据 HTTPS URL，无需上传原包，发布时也不从上游下载。同工具同版本的不同归档摘要保持不同内容身份。安装器负责在一个安装动作内自动发现本机及 `.deviceforge` 共享依赖，只下载缺失必需项；不是市场服务执行工具，也不是要求用户再点依赖安装。缺少可用来源或本机兼容项时保留真实缺项，不伪装成功。

在线 `source.kind=market` 只接受本市场摘要或同市场 `/api/v1/resources/<sha256>` 完整 URL，完整 URL 的主机及有效端口须匹配请求 authority/Host；不以浏览器 Origin、转发来源头或本地恰有同摘要资源代替来源校验。反向代理须保留公开 Host。直接调用无请求上下文的 Store 接口时请使用仅摘要引用。离线 ZIP 的 `blobs/<sha256>` 须由发布器转换，不能直接落线上目录；官方来源不做该转换，也不借用市场重包的 SHA/大小。依赖面板用于失败重试、失效修复及可选补装，不作为正常安装的第二步。详细职责和验证缺口见 [统一依赖发布校验](docs/统一依赖发布校验.md)。

能力响应固定为 `{"api_version":1,"release_publication":{"format_versions":[1,2],"host_api_versions":[2],"resource_max_bytes":2147483648,"catalog_last":true,"immutable_versions":true}}`，资源限额与上传处理共用常量。`capabilities.rs` 只生成该声明，`http.rs` 负责路由和传输，`releases.rs` 核对完整发布闭包，`store.rs` 保存资源、目录和永久版本身份。没有服务器接收 ZIP 后解包发布的额外接口；离线 ZIP 的解析和资源编排由调用方完成。

任一完整发布 marker 出现时，两项 marker 都必须为受支持的整数，且条目类型为 `plugin`。所有组件与工具变体必须已上传，清单路径须直接引用同服务摘要，元数据大小和真实文件长度均须匹配。落目录前还会以有界缓冲流式重算每份组件和工具的 SHA-256，拒绝同长度字节损坏；单次提交中相同摘要与长度的资源只读取一次，所有平台和已声明的可选工具变体同样需要通过。缺资源或校验失败不创建目录条目，也不预占永久版本身份；失败前已上传的内容寻址资源可保留，不承诺事务回滚。已绑定的完整发布 ID/版本在删除和重启后仍拒绝另一清单或无 marker 的降级条目；相同原清单允许重新上架，其他尚未绑定的旧条目接口继续兼容。

资源 GET、HEAD 和 ETag 条件请求共用真实文件存在性与长度检查，文件丢失返回 404，文件长度与元数据不符返回 500，不以成功 HEAD 或 304 掩盖存储损坏。HEAD 仍不返回正文，也不读取完整文件计算摘要；浏览器下载校验和发布闭包校验各自保留。目录提交增加的流式读取成本需在正式部署环境单独测量，不视为性能已验收。

验证入口为 `cargo test --manifest-path resource-server/Cargo.toml --target-dir artifacts/resource-server`，按任务追加直接相关的测试文件或名称。`tests/publication_http.rs` 直接调用真实路由，覆盖能力 GET/HEAD、浏览器 CORS 预检、资源 HEAD/Range/ETag、完整多平台闭包、组件/工具及清单摘要与长度不符、marker/身份拒绝、失败不预占身份、删除重启后的永久绑定及旧资源兼容，不启动部署端口，也不代表网页或正式发布已验收。

中文文件名上传时，将 `x-resource-filename` 设为 UTF-8 百分号编码，并附加 `x-resource-filename-encoding: percent`；下载响应使用同样的标记。没有编码标记的旧文件名按原样处理。跨域响应公开文件名、摘要等响应头，浏览器可读取并执行摘要校验。

旧独立资源提交入口最多暂存 256 MiB，超限明确提示；完整离线插件包由浏览器直接流式上传到宿主 `/api/v2/plugin-installations/artifacts`，上限 4 GiB，再进入统一安装任务。资源服务单资源上传上限为 2 GiB，下载支持 Range。工具文件保存在运行宿主的用户根，局域网客户端只访问宿主提供的浏览器组件；资源服务不执行工具。服务端容量与性能需要按部署环境独立测量。

服务默认免鉴权；部署到局域网或公网时应由上层网关提供访问控制。插件安装仍须经过现有安装器和摘要校验。
