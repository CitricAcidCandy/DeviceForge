use apk_plugin_sdk::session::SessionStream;
use deviceforge_plugin_runtime::{InvocationContext, SessionOutput};
use deviceforge_tool_process::{Environment, ExecutionOptions, ToolCommand, capture};
use std::{fmt::Write, time::Duration};
use tokio::{sync::mpsc::Receiver, time::Instant};

// 0xff、请求序号、1..8 个大端按键码，最高位表示 Shift。只允许常用键盘键。
pub(super) fn valid(bytes: &[u8]) -> bool {
    (4..=18).contains(&bytes.len())
        && bytes[0] == 255
        && bytes.len() % 2 == 0
        && bytes[2..].chunks_exact(2).all(|pair| {
            matches!(
                u16::from_be_bytes([pair[0], pair[1]]) & 0x7fff,
                2000..=2009 | 2012..=2015 | 2017..=2044 | 2050 | 2054..=2064 |
                2068..=2069 | 2071 | 2081..=2083 | 2103..=2119
            )
        })
}

fn command(bytes: &[u8]) -> (String, Vec<u16>) {
    let mut command = String::from("uinput -K");
    let mut released = Vec::new();
    for pair in bytes[2..].chunks_exact(2) {
        let shift = pair[0] & 128 != 0;
        let key = u16::from_be_bytes([pair[0], pair[1]]) & 0x7fff;
        if shift {
            command.push_str(" -d 2047");
        }
        write!(command, " -d {key} -u {key}").unwrap();
        released.push(key);
        if shift {
            command.push_str(" -u 2047");
            released.push(2047);
        }
    }
    (command, released)
}

// 不让设备命令的等待阻塞 SDK 触控或视频。每组在同一进程内抬起，断线不重发。
pub(super) async fn serve(
    mut rx: Receiver<Vec<u8>>,
    context: &InvocationContext,
    hdc: &str,
    serial: &str,
    output: &SessionOutput,
) -> String {
    while let Some(bytes) = rx.recv().await {
        let (script, released) = command(&bytes);
        let args = ["-t".into(), serial.into(), "shell".into(), script];
        let mut cmd = ToolCommand::new(hdc, &args);
        cmd.environment = Environment::Restricted;
        let deadline =
            Instant::from_std(context.deadline()).min(Instant::now() + Duration::from_secs(4));
        let ok = capture(cmd, ExecutionOptions::new(deadline), context.cancellation())
            .await
            .is_ok_and(|result| {
                result.stderr.is_empty()
                    && std::str::from_utf8(&result.stdout).is_ok_and(|text| {
                        text.lines()
                            .map(str::trim)
                            .filter(|line| !line.is_empty())
                            .eq(released
                                .iter()
                                .map(|key| format!("you raised the key {key}")))
                    })
            });
        if output
            .send(SessionStream::Stderr, &[255, bytes[1], u8::from(ok)])
            .await
            .is_err()
        {
            return "投屏键盘回执通道已关闭".into();
        }
    }
    "投屏键盘已关闭".into()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keyboard_packets_are_bounded_and_only_emit_paired_keys() {
        let keys = [255, 1, 135, 225, 8, 6];
        assert!(valid(&keys));
        assert_eq!(
            command(&keys),
            (
                "uinput -K -d 2047 -d 2017 -u 2017 -u 2047 -d 2054 -u 2054".into(),
                vec![2017, 2047, 2054]
            )
        );
        for bad in [
            &keys[0..3],
            &[255, 1, 0, 18],
            &[255, 1, 7, 255],
            &[255; 20],
            &[0, 1, 8, 6],
        ] {
            assert!(!valid(bad));
        }
    }
}
