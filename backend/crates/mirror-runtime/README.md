# 投屏会话适配层

上游：[DeviceForge-SDK rust/plugin-runtime 0.1.0](https://github.com/CitricAcidCandy/DeviceForge-SDK/tree/df16a683cdb12a988c0a142114a3f0c649dea4ba/rust/plugin-runtime)，固定修订 df16a683cdb12a988c0a142114a3f0c649dea4ba，MIT，见 LICENSE。

仅供 mirroring、harmony-device 两个独立插件使用，不依赖宿主。协议 4 调用、Execution、Output、ContextError 继续使用工作区锁定的上游运行库；协议 5 的帧模型和校验直接使用 apk-plugin-sdk。上游 session 的握手、控制、I/O、传输和监督共享私有的固定 deadline，无法仅从业务处理器移除。因此保留该部分、限长读帧及最小上下文适配，不复制 services、stdio 或协议 4 的实现。

宿主仅对 plugin.mirroring.open、plugin.mirroring.open_webrtc、plugin.harmony-device.mirror 向子进程传入 DEVICEFORGE_MIRROR_SESSION（会话 ID）。协议 5 Open 使用短名 open、open_webrtc、mirror。Start 仍按原预算校验；仅启动时未过期、短名匹配且 ID 一致的会话免除运行期总时限。取消、断连、进程退出、资源限额、独立建连和清理期限仍生效。没有授权时保留有限预算，因此升级时宿主与两个插件必须配套更新。

后续迁移：上游支持按会话取消而非固定总期限后，同步更新工作区 SDK 固定修订，改两插件直接使用上游接口，移除本适配层、环境变量及其架构例外。迁移前保留跨两小时读写、取消、断连、过期启动、非投屏超时及传输清理回归。
