# 只用公开 SDK 的端到端扩展

这些工程不导入宿主源码，也不要求宿主知道示例插件 ID、设备平台名或流程名。每个子目录只有一份 `manifest.json` 和实际运行的源码，可直接由公开 CLI `deviceforge plugin pack` 打包后导入。

| 目录 | 演示 | 运行边界 |
| --- | --- | --- |
| `ui` | 页面、工作区、并发视图、画面工具、文件预览、任务结果、当前页面的附加面板 | 纯浏览器，不提交任务 |
| `device` | 声明平台 `demo`、发现模拟终端并调用 `echo@1` 写能力 | 模拟设备进程，不是真机 |
| `automation` | 提交多步流程、查询终态、显式取消 | 公开任务；不提供调度器或无代码 DSL |
| `recursive-owner` | 定义扩展面 `extension_owner_demo.board@1`，在页面调用宿主 `present` | 需要 `surface.owner@1` |
| `recursive-middle` | 向所有者贡献视图，并在该视图中定义/呈现 `extension_middle_demo.controls@1` | 可先于所有者安装，贡献保持等待 |
| `recursive-leaf` | 向中间层贡献动作与视图 | 只认识中间层公开引用，不引用所有者或宿主实现 |

`ui` 在 `surface.layouts@1` 可用时提前贡献视图，先装示例再启用文件插件也可接入。选择文件后，在预览标签中查看文件名及媒体类型。任务结果和工作区使用同一视图，各实例订阅各自的目标。可在插件市场的「界面扩展」查看契约和实际状态。

独立开发时只需复制需要的示例目录并将 `@deviceforge/plugin-sdk` 指向交付的 `deviceforge-plugin-sdk-0.3.0.tgz`，浏览器 API 仍为 v2。在仓库根目录的干净副本中安装固定 SDK 开发依赖并做严格类型检查（`checkJs`）：

```powershell
cd examples/extensions
npm install --ignore-scripts --no-audit --no-fund
npm run check
```

打包并安装到隔离宿主（`<deviceforge>` 是含 `plugin pack` 的已构建 CLI，`<api>` 是该宿主地址）：

```powershell
<deviceforge> plugin pack ui/manifest.json --out ../../artifacts/extensions/ui --platform win32-x64
<deviceforge> plugin install ../../artifacts/extensions/ui/extension_ui_demo-0.1.0-win32-x64.zip --api-url <api>
```

设备、自动化、递归三组同理，各自输出到新的目录。统一安装返回的完整发布可能需要按当前部署的启停意图启用；以宿主公开安装/启用状态和页面实际渲染为准。入口期望：

- UI：侧栏“公开界面扩展示例”页面显示两个独立实例；设备画布工具组出现“界面示例”。
- 设备：侧栏“公开设备能力示例”中点击“发现模拟设备”和“调用 echo 能力”，预期发现 `demo-terminal-1` 并得到回显 JSON。设备目录也会公开平台 `demo`。
- 自动化：侧栏“公开自动化流程示例”提交 1–5 步、0–500ms/步的流程；取消或关闭页面不重放已提交作业。
- 递归：侧栏“插件扩展面所有者”页面出现“打开中层面板”；点击打开的宿主浮窗中包含“叶子动作”和“叶子视图”，再由宿主打开第三层窗口。任意安装顺序均应最终达到相同结果。

验收不要只看编译或静态页面：核对安装任务终态和启用代次，实际点击/调用、读取设备任务终态、取消或卸载后核对视图与监听释放。模拟设备、无头浏览器和真实手机分别记录，截图或打包通过不能替代真机。
