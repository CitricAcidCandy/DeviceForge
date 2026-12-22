# DeviceForge 界面插件开发包

解压后先看 `ui/browser/index.js`。这个示例可以独立打包，并在文件预览、任务结果、自己的工作区和设备画布上提供功能。开发只需要浏览器 SDK 和公开指南。打包需要带 `plugin pack` 的 DeviceForge CLI，运行需要支持对应能力的宿主与目标插件。

## 在本地检查和打包

本包提供 `deviceforge-plugin-sdk-0.3.0.tgz`，浏览器 API 为 v2。准备 Node.js 22.18 或更高版本、可在命令行执行的 TypeScript 5.9 和 tar。在新解压的目录中执行以下命令。四个示例均使用原生 DOM，只从 SDK 读取类型声明，离线检查不需要安装 React。

```powershell
New-Item -ItemType Directory -Path node_modules/@deviceforge/plugin-sdk -Force | Out-Null
tar -xzf deviceforge-plugin-sdk-0.3.0.tgz -C node_modules/@deviceforge/plugin-sdk --strip-components 1
npm run check
New-Item -ItemType Directory -Path output -Force | Out-Null
deviceforge plugin pack ui/manifest.json --out output/ui --platform win32-x64
```

示例检查启用了 `strict` 和 `checkJs`，跳过第三方声明文件内部检查。开发使用 React 组件的完整工程时，请按 SDK 的 `peerDependencies` 准备配套依赖并正常执行 `npm install`。

首次接入可以直接导入 `packages` 内的示例 ZIP。开发自己的插件时请修改清单 ID、版本、路由和名称。各示例的贡献 ID 由插件身份生成。更改递归示例的身份时还要同步下游引用。不要覆盖已安装插件的同版本包。

## 验证接入

1. 导入并启用 `extension_ui_demo`。打开「公开界面扩展示例」，检查两个独立视图及下方的工作区标识。在文件页面选择两个不同的产物，「文件摘要」应跟随更新。打开有结果的任务，检查「任务摘要」。
2. 打开插件市场的「界面扩展」，核对定义者、精确版本、Schema、贡献和当前挂载状态。目标缺失时贡献等待，安装或重新启用后自动匹配。没有选中对象时可能没有挂载点。旧宿主可通过 `context.extensions?.surfaces?.features` 判断能力，未提供 `surface.layouts@1` 时保留原入口。
3. 依次启用 `recursive-leaf`、`recursive-middle` 和 `recursive-owner`。打开「插件扩展面所有者」页面，点击「打开中层面板」，再点击「叶子视图」。停用中间插件后原页面应保留，重新启用后可再次打开。三个插件只通过公开 ID 和版本连接。

## 编写自己的扩展

- 只添加操作时向目标贡献 `action`。需要绘制内容时先用 `ui.register` 登记自己的视图，再贡献 `view`。通过实例的 `snapshot().target` 读取目标，并订阅变化。挂载、订阅和异步调用都要随实例和插件释放。
- 需要开放二次扩展时，参照中间插件的 `surfaces.define` 和 `surfaces.present`。由当前插件定义上下文、允许的贡献和自身 DOM 中的锚点，宿主管理呈现、选择和清理。不要访问其他插件的 DOM、内部状态或私有源码。
- 仅在工具互相替代时填写相同的 `key`。默认按有效候选的优先级选择，用户手选项不可用时自动回落。文件内容、设备写入和任务执行仍受各自公开接口的授权约束。

完整的 12 项位置、布局、上下文以及自动化草稿服务见 `composition.md` 中的「业务插件提供的位置」。`plugin-guide.json` 是 v8 的 16 个主题快照，正文版本不代表当前运行实例已更新。
