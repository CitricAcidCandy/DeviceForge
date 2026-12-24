mod bridge;
mod keyboard;
use apk_plugin_sdk::{
    cooperative::{CleanupOutcome, REQUEST_LIMIT},
    session::{SESSION_CHUNK_LIMIT, SessionOpen, SessionStream},
};
pub(crate) use bridge::status;
use deviceforge_plugin_runtime::{
    Execution, InvocationContext, SessionInput, SessionOptions, SessionOutput,
};
use serde_json::{Value, json};
use std::{io::Cursor, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader},
    time,
};

// 两个协议的首行均有长度上限。保留 BufReader 预读的 Start 和后续控制帧。
pub async fn serve<R: AsyncRead + Unpin, W: AsyncWrite + Unpin>(
    reader: R,
    writer: W,
) -> Result<(), String> {
    let start = time::Instant::now();
    let mut input = BufReader::new(reader);
    let mut first = Vec::new();
    time::timeout(
        Duration::from_secs(5),
        (&mut input)
            .take(REQUEST_LIMIT as u64 + 1)
            .read_until(b'\n', &mut first),
    )
    .await
    .map_err(|_| "握手超时")?
    .map_err(|_| "插件首帧读取失败")?;
    if first.len() > REQUEST_LIMIT || first.last() != Some(&b'\n') {
        return Err("首帧缺失或超限".into());
    }
    let frame: Value = serde_json::from_slice(&first).map_err(|_| "插件首帧不是JSON")?;
    let reader = Cursor::new(first).chain(input);
    match frame.get("protocol_version").and_then(Value::as_u64) {
        Some(4) => {
            deviceforge_plugin_runtime::serve_io_with_context(reader, writer, crate::execute).await
        }
        Some(5) => {
            let options = SessionOptions {
                continuous_output: true,
                handshake_timeout: Duration::from_secs(5)
                    .checked_sub(start.elapsed())
                    .ok_or("握手超时")?,
                ..Default::default()
            };
            deviceforge_plugin_runtime::serve_session_io(reader, writer, options, execute).await
        }
        _ => Err("鸿蒙插件只接受协议4或协议5".into()),
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Mirror {
    device_id: String,
    #[serde(default)]
    touch: bool,
}

async fn open_bridge(
    open: SessionOpen,
    context: &InvocationContext,
) -> Result<(bridge::Bridge, bool), String> {
    if open.operation != "mirror"
        || open
            .artifacts
            .as_ref()
            .is_some_and(|a| !a.inputs.is_empty())
    {
        return Err("HOScrcpy 会话操作或产物输入无效".into());
    }
    let params: Mirror =
        serde_json::from_value(open.input).map_err(|_| "投屏只接受设备标识与可选的触控开关")?;
    crate::rules::serial(&params.device_id).map_err(|e| e.to_string())?;
    Ok((
        bridge::start(context, &params.device_id).await?,
        params.touch,
    ))
}

// 每个会话输入块恰好是一次完整手势，禁止把客户端提供的任意字节转交给 Java。
fn valid_touch(bytes: &[u8]) -> bool {
    if bytes.len() != 10 {
        return false;
    }
    let field = |i| u16::from_be_bytes([bytes[i], bytes[i + 1]]);
    let duration = field(8);
    [0, 2, 4, 6]
        .into_iter()
        .all(|i| (1..=32767).contains(&field(i)))
        && if bytes[..4] == bytes[4..8] {
            duration == 0
        } else {
            (16..=750).contains(&duration)
        }
}

async fn forward_touch(
    mut input: SessionInput,
    pipe: Option<&mut tokio::process::ChildStdin>,
    enabled: bool,
    keys: tokio::sync::mpsc::Sender<Vec<u8>>,
) -> Result<(), String> {
    let pipe = pipe.ok_or("投屏触控管道不可用")?;
    while let Some(bytes) = input.recv().await.map_err(|_| "读取投屏触控数据失败")? {
        // 手势坐标上限 32767，首字节永远不会是 0xff。
        if enabled && bytes.first() == Some(&255) && keyboard::valid(&bytes) {
            keys.try_send(bytes).map_err(|_| "投屏键盘输入过快")?;
            continue;
        }
        if !enabled || !valid_touch(&bytes) {
            return Err("当前会话未开启触控或手势无效".into());
        }
        pipe.write_all(&bytes)
            .await
            .map_err(|_| "投屏触控连接已关闭")?;
    }
    Ok(())
}

async fn execute(
    open: SessionOpen,
    context: InvocationContext,
    input: SessionInput,
    output: SessionOutput,
) -> Execution {
    if open.operation == "performance.stream" {
        return crate::performance::execute(open, context, input, output).await;
    }
    let cancel = context.cancellation();
    let (mut bridge, touch) = tokio::select! {
        biased;
        _ = cancel.cancelled() => return Execution::complete(Err("投屏已取消".into())),
        _ = time::sleep_until(context.deadline().into()) => return Execution::complete(Err("投屏超时".into())),
        result = open_bridge(open, &context) => match result {
            Ok(bridge) => bridge, Err(error) => return Execution::complete(Err(error)),
        }
    };
    let (keys, receiver) = tokio::sync::mpsc::channel(1);
    let result = tokio::select! {
        biased;
        _ = cancel.cancelled() => Err("投屏已取消".into()),
        _ = time::sleep_until(context.deadline().into()), if !context.open_ended() => Err("投屏超时".into()),
        result = forward_touch(input, bridge.child.stdin.as_mut(), touch, keys) =>
            result.map(|_| json!({"stopped":true}).into()),
        error = keyboard::serve(receiver, &context, &bridge.hdc, &bridge.serial, &output) => Err(error),
        error = relay(&mut bridge.video, &output) => Err(error),
    };
    let hdc = bridge.hdc.clone();
    let serial = bridge.serial.clone();
    let stopped = bridge
        .stop(result.is_err() && context.check().is_ok())
        .await;
    // SDK 的视频异常不能区分 USB 授权丢失和编码失败。退出并清理后再确认原设备。
    if stopped.is_ok()
        && result.is_err()
        && context.check().is_ok()
        && let Err(reason) = bridge::check_target(&context, &hdc, &serial).await
    {
        return Execution::complete(Err(reason.into()));
    }
    match stopped {
        Ok(3) => Execution::complete(Err("HOScrcpy 设备离线，请重新连接并授权 HDC".into())),
        Ok(4) => Execution::complete(Err("HOScrcpy 视频流中断".into())),
        Ok(_) => Execution::complete(result),
        Err(error) => Execution {
            outcome: Err(error.into()),
            cleanup: CleanupOutcome::Failed,
        },
    }
}

async fn frame<R: AsyncRead + Unpin>(reader: &mut R) -> Result<Vec<u8>, String> {
    let size = reader
        .read_u32()
        .await
        .map_err(|_| "HOScrcpy 已退出，请检查 JDK、设备授权和 HDC 连接")?;
    if !(4..=4194304).contains(&size) {
        return Err("HOScrcpy 视频帧长度无效".into());
    }
    let mut packet = vec![0; size as usize + 4];
    packet[..4].copy_from_slice(&size.to_be_bytes());
    reader
        .read_exact(&mut packet[4..])
        .await
        .map_err(|_| "HOScrcpy 视频帧不完整")?;
    Ok(packet)
}

async fn relay<R: AsyncRead + Unpin>(reader: &mut R, output: &SessionOutput) -> String {
    let mut first = true;
    loop {
        let result = if first {
            first = false;
            match time::timeout(Duration::from_secs(25), frame(reader)).await {
                Ok(result) => result,
                Err(_) => return "HOScrcpy 首帧超时，请检查设备屏幕状态和投屏服务".into(),
            }
        } else {
            frame(reader).await
        };
        let packet = match result {
            Ok(packet) => packet,
            Err(error) => return error,
        };
        for bytes in packet.chunks(SESSION_CHUNK_LIMIT) {
            if output.send(SessionStream::Stdout, bytes).await.is_err() {
                return "投屏输出已关闭".into();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn touch_packets_require_a_complete_bounded_gesture() {
        assert!(valid_touch(&[0, 1, 0, 2, 0, 1, 0, 2, 0, 0]));
        assert!(valid_touch(&[0, 1, 0, 2, 0, 3, 0, 4, 0, 50]));
        assert!(!valid_touch(&[0, 1, 0, 2, 0, 3, 0, 4, 0, 0]));
        assert!(!valid_touch(&[0, 1, 0, 2, 0, 3, 0, 4, 3, 0]));
        assert!(!valid_touch(&[0; 10]));
        assert!(!valid_touch(&[0; 9]));
    }
    #[tokio::test]
    async fn rejects_truncated_and_oversize_frames_and_preserves_boundaries() {
        let data = [0, 0, 0, 4, 0, 0, 1, 7, 0, 0, 0, 4, 0, 0, 1, 8];
        let mut reader = data.as_slice();
        assert_eq!(frame(&mut reader).await.unwrap(), &data[..8]);
        assert_eq!(frame(&mut reader).await.unwrap(), &data[8..]);
        assert!(frame(&mut &data[..6]).await.is_err());
        assert!(frame(&mut [255u8; 4].as_slice()).await.is_err());
        assert!(frame(&mut [0u8; 4].as_slice()).await.is_err());
    }
}
