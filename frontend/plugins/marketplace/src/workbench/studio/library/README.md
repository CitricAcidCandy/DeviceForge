# 市场直接采用的来源组件

## 当前入口：官方Card、标题下青绿Tag与竖向油漆

20按用户标注将版本移到标题下方8px，与标题左侧20px对齐；最新色值按用户指定使用`antd`6.7.1原生`Tag color="#87d068" variant="solid"`。19曾直接接入该库，20继续使用真实组件并撤除六项按背景分配版本色的映射；不消费Flowbite版本签或自配的Tailwind色表。根依赖、市场依赖和锁文件均固定6.7.1，安装包MIT原文为`LICENSE.ant-design.txt`。实际包的Tag、基础样式及预设样式源已归档在`frontend/docs/resources/ant-design/`；不是手写一个外形相似的span。

版本签采用组件默认的12px正常字重、20px行高、左右7px、1px透明边及4px圆角，单行约22px；库的自定义颜色solid能力将`#87d068`作为背景并配白字，没有本地背景、字色、字号、阴影或内距覆盖。Card只提供最大宽度，内部span用Tailwind换行完整长版本；标题区纵向排列、最小100px，长值自然增高。右上16px只放必要未知／更新状态，无状态时不渲空容器。未导入Ant Design全局重置样式，不修改宿主主题，库内部样式由其自身能力提供；本地没有新增CSS或手写规则。

下面保留14至19的来源与选择历史；Flowbite、旧shadcn版本签及19右上多色版本签不再作为当前位置与颜色依据。真实业务状态所用shadcn Badge保留。

## 此前Flowbite方案与来源

18历史版本曾采用饱和色修订。用户先指出16灰色无颜色，又明确退回17浅色底；18保留Flowbite小矩形结构，按主题方式改为饱和底色。该方案随后被用户以Ant Design Tag具体参考退回，颜色与尺寸不作为19的实施依据；原资料仅用于来源追溯。

2026年11月17日起，发现与已安装直接使用 [shadcn/ui Card](https://ui.shadcn.com/docs/components/card) 的完整组合：`card.tsx` 保留Card／Header／Title／Description／Action／Content／Footer官方节点、槽位和类名。原始registry保存在`frontend/docs/resources/magicui/shadcn-card.registry.json`，快照SHA-256为`c7ebaa49ba2a0613838558f3892c5007523c2dc26d6b36a244145d454a796106`，沿用随附shadcn MIT许可。`cn`仅改为公开宿主入口，不跨宿主私有源码。

当前按14竖卡规格、15方向及20版本签修订设置Card根`py-0 gap-0`、最小380px，媒体224px、标题区最小100px、Footer最小56px。媒体左下为56px通用身份块与28px Package；标题在下方稳定阅读面，以20／28真实h3和独立导航Button呈现，其后仅有一次青绿版本Tag，已安装显示当前安装版本，未安装显示当前市场版本。CardAction只在媒体右上放必要未知／更新状态。长名称、完整长版本及真实反馈自然增高，Content只在真实反馈存在时出现；Footer左为启停／核对／安装／更新，右为详情。发现不追加类型或用途副标题。这些是完整官方Card支持的布局参数；13横向与09的192px规格已转历史，详情10／11同屏结构保留。

Flowbite版本签的结构来源为[v3.1.2 Default badge示例](https://github.com/themesberg/flowbite/blob/v3.1.2/content/components/badge.md)，完整静态HTML源归档为`frontend/docs/resources/magicui/flowbite-badge-v3.1.2.source.md`，SHA-256为`4f7947dcf077d783fc38473e68308a9d3b8b9971a3e578a92a389938806cd1f8`，MIT原文见`LICENSE.flowbite.txt`。`flowbite-badge.tsx`将该span转为TSX、公开`cn`与属性接线；共同尺寸类保留，颜色由18主题定制。卡片使用`me-0`消除示例的相邻标签外距，并补`inline-block min-w-0 max-w-full break-words`以承接完整长版本，未新增控件机制或依赖。小圆角4px、左右10／上下2、12／16中等字重、单行20px，无胶囊、边框或阴影；右／上16px、上限卡宽减32px、业务状态在其下8px保持不变。16原中性灰色仅保留历史，不描述为当前版本签。

业务状态继续使用局部完整[shadcn/ui Badge](https://ui.shadcn.com/r/styles/new-york-v4/badge.json)。原始registry存于`frontend/docs/resources/magicui/shadcn-badge.registry.json`，SHA-256为`0f988b37cf1c56e7ecc83b1dcf24c9af4e73ce4341da5caf2c9d9b07a551319b`；基础类、全部变体和默认值与快照一致，仅将`cn`改为公开宿主入口并调整代码格式，沿用已有MIT许可。15使用该组件制作的白色28px版本胶囊已被用户再次退回，不将它或旧图审作为当前审美依据。版本及业务标签均不带旧`.ui-badge`类，没有修改宿主全局Badge。

用户明确授权“用css或者tailwindcss画，这样可以自定义颜色”后，新增私有`paint-background.tsx`，仅承担市场通用油漆底面：两笔不规则多边形、8粒漆滴，全部通过Tailwind工具类和色变量实现。不新增CSS文件、位图、Canvas、外部请求或动画核心；Card、Button、Switch及Motion继续复用成熟实现。几何与14稿生成器相同，不称为插件作者提供的功能媒体，也不以通用图案推导插件能力。

`paint-theme.ts`提供六组高饱和对比色，各自以`--paint-base`／`--paint-primary`／`--paint-accent`定制。首次生成一个随机种子并保存到固定本地偏好键；以后以`kind:id`稳定选择，版本、来源晚到、查询、分页和详情往返不重抽。15保留原颜色分配，从同一身份哈希的另一组位选择八向：原向、水平／垂直镜像、180度及90／270度和对应镜像；同一配色可以有不同方向。只有笔触与漆滴内层变换，母底和所有文字／控件固定；90度组以本地尺寸容器交换内层宽高后转向，不新增JavaScript测量。仅保存一个种子，没有逐条无限增长的缓存；存储不可用时仍在当前模块实例保持稳定。颜色和方向不代表业务状态、类别或推荐程度。

`grid-pattern.tsx`及其[Magic UI Grid Pattern](https://magicui.design/docs/components/grid-pattern)官方快照继续留档，SHA-256为`537129ff91a194954e2ab8e2c98feaaecc0f5e65b80b9ca5f33c59c03c199456`，许可沿用Magic UI MIT。14卡片与详情身份已改为用户授权的油漆底面，正常入口不再导入GridPattern；不能将上一版淡色网格描述为当前外观。

Tabs、Select、Input、Alert、Switch和Button及其余位置的Badge消费公开`hostUi()`控件，保留既有键盘、聚焦与选择机制。竖卡目录按有效容器560／840／1000／1320px转为二／三／四／五列，其下单列，间距20px；1424参考整窗每卡266px、940每卡310px、1755每卡275px。骨架同步媒体、标题和Footer比例，普通已安装项同行伸展，异常反馈仍归自己的资源，不制造随机高度。

`blur-fade.tsx`采用Magic UI官方[Blur Fade](https://magicui.design/docs/components/blur-fade)源码，与已安装公共组件同源；插件显式依赖`motion`14.14.0，不从宿主私有组件路径跨界导入。组级过渡采用4px、2px、180ms，不逐卡排长队；减少动态和隐藏直接呈现终态。不再使用旧AnimatedContent驱动同一目录或详情节点。BentoCard的营销CTA没有独立启停与更新槽，本轮未强套。

卡片通过成熟Motion参数回应悬停与内部焦点：160ms内上移4px，图标另移2px、详情箭头右移3px，离开并退出焦点后140ms回位。焦点仍在卡内时保持强调，不增加卡片tab停点。整卡没有按下效果或导航事件，Switch和Button分别命中；实际管理结果不重放整组入场。减少动态取消这些位移，保留即时边线和控件焦点。静态背景不等于没有交互动效，组件不采用自写计时器、持续测量或插值循环。

市场不按名称或关键词制作专属封面、功能图形或模拟过程。所有缺图条目仍使用现成Package，随机油漆只作已授权的通用视觉环境。插件作者负责其真实素材，图标仍为可选；当前MarketplaceEntry尚无正式媒体字段，本轮不假装已接入作者图片、不增加SDK／后端契约。历史Fluent Emoji素材与许可仅留档，不再被正常入口导入。

详情使用72px身份块、28px名称及真实版本／作者；身份块复用所属主题的油漆缩略，中心48px实底保护Package辨认。正文没有市场编写的问答或步骤。内部概览／技术Tabs已撤，管理组紧接身份；有效宽至少960px时正文与370px技术阅读Card并列，间距48px含竖分隔，窄幅按管理、正文、资料顺排。配置／依赖／调试／卸载使用完整宿主Button，不支持的能力不填占位，低频管理不回填CardFooter。无作者正文和主页时技术Card使用全宽，不补说明。真实错误独立呈现，原版本核对、返焦、隐藏与晚到结果保护继续使用。所有本地样式使用Tailwind。

最新设计、独立审核及稿实差异位于`frontend/docs/design_docs/2026-11-17-插件市场官方组件重整/`。旧加载横线已撤除，由骨架与官方BlurFade表达等待和结果进入；静态图与源码回稿不能代签连续动画、生产窗口或用户审美确认。

## 历史来源保留

此前HyperUI媒体卡、竖向改造Item、Shadcn Space Card 20、Avatar及自然续流对应源码、快照与许可保留历史；新版正常目录不再消费这些卡片。这些文件不构成本轮卡片规范，也不表示用户认可旧方向。

## 来源

- <https://raw.githubusercontent.com/markmead/hyperui/main/public/examples/marketing/blog-cards/2.html>
- <https://github.com/markmead/hyperui/blob/main/LICENSE>
- <https://raw.githubusercontent.com/shadcn-ui/ui/main/apps/v4/registry/new-york-v4/examples/item-image.tsx>
- <https://raw.githubusercontent.com/shadcn-ui/ui/main/apps/v4/registry/new-york-v4/ui/item.tsx>
- <https://github.com/shadcn-ui/ui/blob/main/LICENSE.md>
- <https://ui.shadcn.com/r/styles/new-york-v4/card.json>
- <https://magicui.design/r/blur-fade.json>
- <https://magicui.design/r/grid-pattern.json>
- 历史Card 20：<https://shadcnspace.com/r/card-20.json>、<https://shadcnspace.com/license>

原始下载只用于来源与许可对照，不作为构建入口。
