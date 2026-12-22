# 自动化工作区插件

身份和版本由唯一 `manifest.json` 提供，工厂入口不维护第二份版本。公开出口为 `.`、`./model`、`./services`、`./view`。

保留设备步骤、桌面操作、输入录制与回放三个视图，页签隐藏时保留草稿。调用沿公开 SDK 的操作目录、完整设备引用、Job 与产物通道；不导入宿主产品对象，也不建立新的执行器。

真实鼠标和回放仍需用户确认。回执只确认派发与服务器结果，不把派发成功说成界面效果通过。停止页面等待不自动重发或取消未知后台任务。

启用时登记 `/automation` 和可选扩展，打开视图才读取设备与操作能力。扩展 ID 的前缀来自当前插件身份，下表使用清单默认值。版本均为 `1`。

| 扩展面 | 布局及贡献 | 上下文 |
| --- | --- | --- |
| `deviceforge_automation.workspace-tools` | `toolbar`，action / view | `workspace` 为 device、desktop 或 trace |
| `deviceforge_automation.run-result` | `menu`，action / view | `jobId`、`operation`（sequence.run 或 click.repeat）、`dispatched`、`historical`（设备已切换） |
| `deviceforge_automation.step-editor` | `inline`，仅 view | `editId`、从零起算的 `index`、`at_ms`、`min_ms`、`max_ms`、`action`。文本仅含 `kind` |

没有 `surface.layouts@1` 时使用默认工具栏。没有可用贡献时不显示锚点。

## 编辑选中步骤

内置贡献 `deviceforge_automation.edit-parameters` 挂载视图 `deviceforge_automation.step-properties`。第三方视图同样从 `instance.snapshot().target.context` 读取选中步骤。用户确认修改后，通过公开服务提交绝对执行时间，单位为毫秒。

```ts
await context.extensions.callService('deviceforge_automation.step.apply', '1', {
  editId: selected.editId,
  at_ms: selected.min_ms,
}, instance.signal);
```

示例将步骤调至允许的最早时间。省略 `action` 保留原动作，传入时需要提供同类型的完整动作，按正式流程规则校验。时间须在相邻步骤限定的闭区间内。成功返回 `data: { applied: true }`，仅更新当前页面草稿。切换步骤、设备或页签、关闭页面及保存成功都会使本次 `editId` 失效。运行仍需用户点击原有运行按钮。
