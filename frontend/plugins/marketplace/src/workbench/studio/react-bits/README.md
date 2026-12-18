# React Bits 动画组件适配

`animated-content.tsx`根据React Bits的AnimatedContent TypeScript／Tailwind版本改编，来源修订为`cbfda76dcc097f643af20cf18940fc0279dbee25`：

https://github.com/DavidHDev/react-bits/blob/cbfda76dcc097f643af20cf18940fc0279dbee25/src/ts-tailwind/Animations/AnimatedContent/AnimatedContent.tsx

保留GSAP作用域、位移／透明度入场、方向、错峰与清理的核心，依赖固定为`gsap@3.15.1`。按官方支持的手动源码安装方式接入，许可保留于同目录LICENSE.txt。

市场内容由真实结果和页面状态触发，不依赖窗口滚动触发器。适配移除了ScrollTrigger、默认不可见类、旋转／倾斜／模糊／蒙版及自动消失；增加active、animationKey和动态减少运动支持，缺少媒体查询能力时直接显示完整内容。itemsSelector可选定实际条目，replayOnResume=false用于目录同结果返回时不重播。错峰尾部最多160ms，所有业务按钮从挂载起即可使用，不通过动画完成回调触发业务或解锁输入。
