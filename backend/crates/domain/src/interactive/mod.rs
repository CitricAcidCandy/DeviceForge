//! 独立交互会话的纯契约；实际进程、传输与宿主监督留给适配器和应用层。
mod definition;
mod model;
mod ports;
mod view;

pub use definition::{SessionDefinition, SessionOutputRetention};
pub use model::{
    SessionChunk, SessionCleanup, SessionClient, SessionExit, SessionOutcome, SessionRequest,
    SessionStream,
};
pub use ports::{InteractiveSession, SessionInput, SessionLaunch, SessionProvider};
use std::sync::Arc;
pub use view::{SessionCompletion, SessionFailure, SessionInfo, SessionOutputPage, SessionStatus};

pub const SESSION_PROTOCOL_VERSION: u32 = 5;
/// 仅这三项协议 5 投屏在握手成功后改由取消或断连结束。
/// 不按输出保留方式判断：性能采样等 bounded_tail 会话仍有总时限。
pub fn is_mirror_session(operation: &str) -> bool {
    matches!(
        operation,
        "plugin.mirroring.open" | "plugin.mirroring.open_webrtc" | "plugin.harmony-device.mirror"
    )
}

pub const SESSION_CHUNK_LIMIT: usize = 8192;

/// 共享错误使 ready 和输入失败可以缓存，不要求全局领域错误实现 Clone。
pub type SessionResult<T> = std::result::Result<T, Arc<crate::Error>>;

#[cfg(test)]
mod tests;

#[test]
fn only_exact_mirror_session_ids_can_outlive_the_start_budget() {
    for other in [
        "plugin.harmony-device.performance.stream",
        "plugin.ios-device.performance.stream",
        "plugin.other.open_webrtc",
        "plugin.mirroring.record",
        "plugin.mirroring.open.extra",
    ] {
        assert!(!is_mirror_session(other), "{other}");
    }
}
