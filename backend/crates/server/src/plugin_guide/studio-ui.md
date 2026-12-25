## Studio 公共控件：统一设计语言，不统一外形

先确定用户要完成的动作、主要信息与当前状态，再选组件。让人看得出它们属于同一套工具，也能看出哪些能点、哪些可编辑、哪些只是读数。

- **共同点**：同一页面共享语义色、字阶、图标笔画、间距和反馈节奏。同一操作在不同位置保持名称、状态含义和交互方式一致。
- **差异点**：用轮廓表达用途。普通输入留出安静的书写区，主动作可以突出，进度强调读数。先做普通版，再为有明确理由的重点选一种特别造型。去掉装饰后若层级更清楚，就不加。不要把某次认可的斜切、胶囊或异形复制到所有控件。
- **例子**：设备连接表单用普通地址框和一个连体启动键；不要给每行输入框贴斜切色块。异形只改变外观，连体键是一个点击目标；主操作外还有其他命令时用真正的分裂按钮。

### 接入与调用

配套下载：[SDK 与组件库 0.2.0 联合发行](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/tag/business-kit-v0.2.0)。版本号 0.2.0 指组件库，本指南使用浏览器 SDK 0.4.3，旧发行链接不保证包含该版本。

从同一次 SDK 完整发行的 manifest.json 查 compatibility.browser_packages，按 SHA256SUMS.txt 核对附件并将以下三个 TGZ 放进插件工程的 vendor/。仅当清单确认下列版本兼容且已取得本地包时执行：

```sh
npm install -D ./vendor/deviceforge-plugin-sdk-0.4.3.tgz ./vendor/deviceforge-contracts-0.1.1.tgz ./vendor/deviceforge-business-kit-0.2.0.tgz
```

已有其他版本时按实际清单统一替换，避免混用。使用 React 19.3 配套类型，示例图标需直接依赖 lucide-react。组件库不是可安装到市场的插件，也不随单独的 plugin-sdk 包提供。React 实现与声明来自组件库，主题和样式来自宿主；CSS 更新需配套宿主。无需检出宿主仓库。

使用与目标宿主配套、实际包含下列导出的 `@deviceforge/business-kit` 开发包。先检查本地包的 exports、声明和宿主样式，不假定旧包、公共 registry 或 `hostUi()` 已提供同名控件。插件只从公开子路径具名导入，不引用宿主源码。缺少导出时应升级配套包或使用 SDK 已有基础控件；静态导入缺失不能靠运行时判空补救。

```tsx
import { useState } from 'react';
import { Play } from 'lucide-react';
import { WorkbenchButton, WorkbenchInput, WorkbenchSelect } from '@deviceforge/business-kit/react';

export function ConnectForm({ connect, busy }: {
  connect: (address: string, mode: string) => void; busy: boolean;
}) {
  const [address, setAddress] = useState('');
  const [mode, setMode] = useState('auto');
  return <form style={{ display: 'grid', gap: 16 }} onSubmit={event => {
    event.preventDefault();
    if (!busy && address.trim()) connect(address.trim(), mode);
  }}>
    <WorkbenchInput label="地址" required value={address}
      onChange={event => setAddress(event.currentTarget.value)} />
    <WorkbenchSelect appearance="studio" label="画质" value={mode} onValueChange={setMode}
      options={[{ value: 'auto', label: '自动' }, { value: 'hd', label: '高清' }]} />
    <div><WorkbenchButton type="submit" shape="link" icon={<Play />}
      disabled={!address.trim()} busy={busy}>连接</WorkbenchButton></div>
  </form>;
}
```

示例图标库需由插件声明。React 使用宿主共享实例；连接、权限、错误、异步状态和取消逻辑由调用方负责。

### 选型速查

下列组件统一从 `@deviceforge/business-kit/react` 具名导入。WorkbenchSelect 也保留 `@deviceforge/business-kit/select-field` 的 SelectField 入口。

- 动作：WorkbenchButton 的 tone 为 primary / secondary / quiet / danger，shape 为 pill / link / stub / leaf；link、stub 需要 icon。WorkbenchIconButton 必须给 label，可选 pin / bloom。WorkbenchSplitButton 用 onClick 和 actions 区分主命令与菜单。
- 录入：WorkbenchInput 可传 unit、hint、error，名称字段可选 shape="tab"。WorkbenchTextarea 的 shape="pocket" 搭配受控 value 和 maxLength。WorkbenchSearch、WorkbenchSelect 用 appearance="studio"。多标签用 WorkbenchTagInput。
- 选择：单选用 WorkbenchRadio 或 WorkbenchSegments，多选用 WorkbenchFilters。WorkbenchIconRail 的 onReorder(from,to) 只报告位置，调用方更新顺序与选中项。布尔状态用 WorkbenchSwitch；整数调节用 WorkbenchRuler 或 WorkbenchStepper。
- 层次：WorkbenchChoiceCard 用 selected、onSelect；WorkbenchFeatureCard 的 variant 为 folder（分组）、ticket（任务凭证）或 orbit（重点读数），提供 onOpen 才是按钮。不要嵌套第二个按钮。导航用 WorkbenchBreadcrumbs、WorkbenchPagination，低频内容用 WorkbenchDisclosure。
- 反馈：WorkbenchProgressRing 表示完成进度，WorkbenchMeter 表示占用，percent 为 0–100。WorkbenchTimeline 用 done / current / waiting 表示阶段。WorkbenchNotice 展示状态；WorkbenchShortcut 仅展示按键，不注册快捷键。

### 交付前

异形控件先看轮廓的接缝。文件夹的凸肩、票根的内凹、连接按钮的收腰、输入框页签和计数区都应与直边平滑相切。优先选用公共变体，不用半圆挖孔或叠加矩形重画；自定义轮廓只作用于背景层，保留焦点和命中区域。

组件和 Portal 都继承主题插件的语义变量，尤其是 --studio-control-ink / --studio-control-on-ink、--studio-control-accent / --studio-control-on-accent、--studio-control-danger。不要在业务页面覆盖根主题或写死皮肤颜色。常规矩形用连续圆角，胶囊和正圆保持原形。核对默认与替换主题、撤销恢复、窄窗口长文案、键盘焦点、禁用／加载／错误、减少动态效果；不靠颜色或动效单独传递状态。
