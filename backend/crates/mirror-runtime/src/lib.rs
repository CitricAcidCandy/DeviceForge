//! 投屏专用协议 5 适配；普通操作委托给锁定版本的 SDK。
mod framing;
pub mod session;
pub use deviceforge_plugin_runtime::{ContextError, Execution, Output};
pub use session::{SessionInput, SessionIoError, SessionOptions, SessionOutput, serve_session_io};
use std::{future::Future, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    time::Instant,
};
use tokio_util::sync::CancellationToken;

#[derive(Clone, Debug)]
pub struct InvocationContext {
    deadline: Instant,
    open_ended: bool,
    cancellation: CancellationToken,
}

impl InvocationContext {
    pub fn deadline(&self) -> std::time::Instant {
        self.deadline.into_std()
    }

    pub fn open_ended(&self) -> bool {
        self.open_ended
    }

    /// 单次设备命令保持有界，重连不复用已过期的启动预算。
    pub fn command_deadline(&self) -> Instant {
        if self.open_ended {
            Instant::now() + Duration::from_secs(30)
        } else {
            self.deadline
        }
    }

    pub fn cancellation(&self) -> CancellationToken {
        self.cancellation.clone()
    }

    /// 同时到期和取消时报告到期，不在检查时重新授予预算。
    pub fn check(&self) -> Result<(), ContextError> {
        if !self.open_ended && Instant::now() >= self.deadline {
            return Err(ContextError::Timeout);
        }
        if self.cancellation.is_cancelled() {
            return Err(ContextError::Cancelled);
        }
        Ok(())
    }

    pub(crate) fn from_start(origin: Instant, remaining_timeout_ns: u64) -> Result<Self, String> {
        let deadline = origin
            .checked_add(Duration::from_nanos(remaining_timeout_ns))
            .ok_or("本地执行期限无法表示")?;
        Ok(Self {
            deadline,
            open_ended: false,
            cancellation: CancellationToken::new(),
        })
    }
}

pub async fn serve_io_with_context<R, W, F, Fut>(
    reader: R,
    writer: W,
    handler: F,
) -> Result<(), String>
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
    F: FnOnce(apk_plugin_sdk::Request, InvocationContext) -> Fut,
    Fut: Future<Output = Execution>,
{
    deviceforge_plugin_runtime::serve_io_with_context(reader, writer, |request, context| {
        handler(
            request,
            InvocationContext {
                deadline: Instant::from_std(context.deadline()),
                cancellation: context.cancellation(),
                open_ended: false,
            },
        )
    })
    .await
}
