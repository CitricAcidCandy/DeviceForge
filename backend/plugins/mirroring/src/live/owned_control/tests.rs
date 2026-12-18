use super::*;
use crate::live::model::{Action, Control};
use deviceforge_plugin_runtime::{Execution, serve_io_with_context};
use serde_json::json;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tokio::{
    io::AsyncWriteExt,
    net::{TcpListener, TcpSocket},
    sync::oneshot,
};

static DEVICES: AtomicU64 = AtomicU64::new(0);

fn parameters() -> Open {
    let ordinal = DEVICES.fetch_add(1, Ordering::Relaxed);
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    serde_json::from_value(json!({
        "device_id": format!("ownership-socket-{}-{timestamp}-{ordinal}", std::process::id()),
        "control": true,
        "audio": false,
        "clipboard_autosync": true,
    }))
    .unwrap()
}

fn config() -> Config {
    Config {
        format_version: 1,
        scrcpy: "unused-scrcpy".into(),
        adb: "missing-ownership-test-adb".into(),
        live: None,
    }
}

async fn context() -> InvocationContext {
    let (mut client, server) = tokio::io::duplex(4096);
    let (reader, writer) = tokio::io::split(server);
    let (sender, receiver) = oneshot::channel();
    let running = tokio::spawn(serve_io_with_context(
        reader,
        writer,
        move |_, context| async move {
            sender.send(context).unwrap();
            Execution::complete(Ok(json!(null).into()))
        },
    ));
    client.write_all(b"{\"protocol_version\":4,\"request_id\":\"owned-control\",\"operation\":\"test\",\"input\":{}}\n{\"protocol_version\":4,\"request_id\":\"owned-control\",\"command\":\"start\",\"remaining_timeout_ns\":60000000000}\n").await.unwrap();
    let context = receiver.await.unwrap();
    running.await.unwrap().unwrap();
    context
}

async fn socket_pair() -> (TcpStream, TcpStream) {
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .unwrap();
    let local = TcpStream::connect(listener.local_addr().unwrap())
        .await
        .unwrap();
    let (remote, _) = listener.accept().await.unwrap();
    (local, remote)
}

async fn socket(control: &mut OwnedControl<'_>) -> TcpStream {
    let (local, remote) = socket_pair().await;
    control.socket = Some(local);
    control.device = Some(Device::new());
    remote
}

async fn video_socket(control: &mut OwnedControl<'_>) -> TcpStream {
    let (local, remote) = socket_pair().await;
    control.bind_video(local.into_split().1);
    remote
}

async fn backpressured_socket(control: &mut OwnedControl<'_>) -> TcpStream {
    let listener = TcpSocket::new_v4().unwrap();
    listener.set_recv_buffer_size(1024).unwrap();
    listener
        .bind((std::net::Ipv4Addr::LOCALHOST, 0).into())
        .unwrap();
    let listener = listener.listen(1).unwrap();
    let local = TcpSocket::new_v4().unwrap();
    local.set_send_buffer_size(1024).unwrap();
    let local = local.connect(listener.local_addr().unwrap()).await.unwrap();
    let (remote, _) = listener.accept().await.unwrap();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    let mut quiet = tokio::time::Instant::now();
    let mut written = 0;
    loop {
        // 小窗口填满后仍等待网络完成在途接收，确保补发 UP 确实需要等待读取端。
        match local.try_write(&[0; 8192]) {
            Ok(count) => {
                written += count;
                quiet = tokio::time::Instant::now();
                assert!(written <= 16 * 1024 * 1024, "测试套接字背压未生效");
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                if quiet.elapsed() >= Duration::from_millis(100) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            Err(error) => panic!("无法填满测试套接字：{error}"),
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "测试套接字未形成稳定背压"
        );
    }
    control.socket = Some(local);
    control.device = Some(Device::new());
    remote
}

fn key(action: Action) -> Vec<u8> {
    Control::Key {
        action,
        keycode: 29,
        repeat: 0,
        meta_state: 0,
    }
    .encode()
    .unwrap()
}

fn touch(action: Action, position: (u32, u32)) -> Vec<u8> {
    Control::Touch {
        action,
        pointer_id: 1,
        x: position.0,
        y: position.1,
        width: 864,
        height: 1920,
        pressure: if matches!(action, Action::Up) {
            0.0
        } else {
            1.0
        },
    }
    .encode()
    .unwrap()
}

async fn no_bytes(remote: &mut TcpStream) {
    let mut buffer = [0_u8; 128];
    assert!(
        tokio::time::timeout(Duration::from_millis(40), remote.read(&mut buffer))
            .await
            .is_err()
    );
}

async fn read_exact(remote: &mut TcpStream, bytes: &mut [u8]) {
    tokio::time::timeout(Duration::from_secs(1), remote.read_exact(bytes))
        .await
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn touch_without_video_must_not_inject_stream_coordinates_as_display_pixels() {
    let config = config();
    let context = context().await;
    let mut owner = OwnedControl::new(&parameters(), "owner", false, &config)
        .await
        .unwrap();
    let mut remote = socket(&mut owner).await;
    let revision = owner
        .clipboard_guard()
        .await
        .unwrap()
        .view()
        .control_revision;
    let result = owner
        .send(&touch(Action::Down, (432, 960)), Some(revision), &context)
        .await;
    assert!(result.is_err());
    no_bytes(&mut remote).await;
    assert!(owner.close().await);
}

#[tokio::test]
async fn current_generation_sends_exact_bytes_and_queued_request_does_not_swallow_key_up() {
    let config = config();
    let parameters = parameters();
    let context = context().await;
    let mut alice = OwnedControl::new(&parameters, "alice", false, &config)
        .await
        .unwrap();
    let mut remote = socket(&mut alice).await;
    let revision = alice
        .clipboard_guard()
        .await
        .unwrap()
        .view()
        .control_revision;
    let down = key(Action::Down);
    alice.send(&down, Some(revision), &context).await.unwrap();
    let mut received = vec![0; down.len()];
    read_exact(&mut remote, &mut received).await;
    assert_eq!(received, down);
    let mut bob = OwnedControl::new(&parameters, "bob", false, &config)
        .await
        .unwrap();
    let changed = bob.command(Command::Request).await.unwrap();
    assert_eq!(changed.control_revision, revision);
    let up = key(Action::Up);
    alice.send(&up, Some(revision), &context).await.unwrap();
    read_exact(&mut remote, &mut received).await;
    assert_eq!(received, up);
    assert!(bob.close().await);
    assert!(alice.close().await);
}

#[tokio::test]
async fn stale_generation_and_non_owner_send_zero_bytes() {
    let config = config();
    let parameters = parameters();
    let context = context().await;
    let mut alice = OwnedControl::new(&parameters, "alice", false, &config)
        .await
        .unwrap();
    let mut remote = socket(&mut alice).await;
    let mut video = video_socket(&mut alice).await;
    let revision = alice
        .clipboard_guard()
        .await
        .unwrap()
        .view()
        .control_revision;
    alice
        .send(&key(Action::Down), revision.checked_sub(1), &context)
        .await
        .unwrap();
    let tap = touch(Action::Down, (432, 960));
    alice
        .send(&tap, revision.checked_sub(1), &context)
        .await
        .unwrap();
    no_bytes(&mut remote).await;
    no_bytes(&mut video).await;
    let mut bob = OwnedControl::new(&parameters, "bob", false, &config)
        .await
        .unwrap();
    let mut bob_remote = socket(&mut bob).await;
    let mut bob_video = video_socket(&mut bob).await;
    bob.send(&key(Action::Down), Some(revision), &context)
        .await
        .unwrap();
    bob.send(&tap, Some(revision), &context).await.unwrap();
    no_bytes(&mut bob_remote).await;
    no_bytes(&mut bob_video).await;
    assert!(bob.close().await);
    assert!(alice.close().await);
}

#[tokio::test]
async fn handoff_releases_keys_and_touches_on_their_original_connections() {
    let config = config();
    let parameters = parameters();
    let context = context().await;
    let mut alice = OwnedControl::new(&parameters, "alice", false, &config)
        .await
        .unwrap();
    let mut remote = socket(&mut alice).await;
    let mut video = video_socket(&mut alice).await;
    let revision = alice
        .clipboard_guard()
        .await
        .unwrap()
        .view()
        .control_revision;
    let down = key(Action::Down);
    alice.send(&down, Some(revision), &context).await.unwrap();
    let mut received = vec![0; down.len()];
    read_exact(&mut remote, &mut received).await;
    assert_eq!(received, down);
    let touch_down = touch(Action::Down, (432, 960));
    let touch_move = touch(Action::Move, (648, 1440));
    for message in [&touch_down, &touch_move] {
        alice.send(message, Some(revision), &context).await.unwrap();
        let mut received = vec![0; message.len()];
        read_exact(&mut video, &mut received).await;
        assert_eq!(&received, message);
    }
    let mut bob = OwnedControl::new(&parameters, "bob", false, &config)
        .await
        .unwrap();
    bob.command(Command::Request).await.unwrap();
    let state = alice
        .command(Command::Respond {
            client_id: "bob".into(),
            accept: true,
        })
        .await
        .unwrap();
    assert!(state.transitioning);
    alice.send(&down, Some(revision), &context).await.unwrap();
    alice
        .send(&touch_down, Some(revision), &context)
        .await
        .unwrap();
    no_bytes(&mut remote).await;
    no_bytes(&mut video).await;
    let finished = alice.refresh(&context).await.unwrap();
    read_exact(&mut remote, &mut received).await;
    assert_eq!(received, key(Action::Up));
    let mut released = [0; 32];
    read_exact(&mut video, &mut released).await;
    assert_eq!(released.as_slice(), touch(Action::Up, (648, 1440)));
    alice.reset_video(&context).await.unwrap();
    let mut reset = [0];
    read_exact(&mut video, &mut reset).await;
    assert_eq!(reset, [17]);
    assert!(!finished.has_control);
    assert_eq!(finished.owner_id.as_deref(), Some("bob"));
    assert!(bob.clipboard_guard().await.unwrap().is_owner());
    assert!(bob.close().await);
    assert!(alice.close().await);
}

#[tokio::test]
async fn slow_key_release_keeps_state_readable_without_granting_control_early() {
    let config = config();
    let parameters = parameters();
    let context = context().await;
    let mut alice = OwnedControl::new(&parameters, "alice", false, &config)
        .await
        .unwrap();
    let mut bob = OwnedControl::new(&parameters, "bob", false, &config)
        .await
        .unwrap();
    let mut readonly_parameters = parameters.clone();
    readonly_parameters.control = false;
    let mut viewer = OwnedControl::new(&readonly_parameters, "viewer", false, &config)
        .await
        .unwrap();
    let mut remote = backpressured_socket(&mut alice).await;
    alice.pressed.record(&key(Action::Down)).unwrap();
    bob.command(Command::Request).await.unwrap();
    alice
        .command(Command::Respond {
            client_id: "bob".into(),
            accept: true,
        })
        .await
        .unwrap();
    let inspect = async {
        tokio::time::sleep(Duration::from_millis(30)).await;
        for control in [&bob, &viewer] {
            let guard = tokio::time::timeout(Duration::from_millis(200), control.clipboard_guard())
                .await
                .expect("慢速补发 UP 不应阻塞其他观看者读取控制状态")
                .unwrap();
            let state = guard.view();
            assert!(state.transitioning);
            assert_eq!(state.owner_id.as_deref(), Some("alice"));
            assert!(!state.has_control);
        }
        let mut received = Vec::new();
        tokio::time::timeout(Duration::from_secs(2), remote.read_to_end(&mut received))
            .await
            .unwrap()
            .unwrap();
        received
    };
    let (finished, received) = tokio::join!(alice.refresh(&context), inspect);
    let finished = finished.unwrap();
    assert_eq!(finished.owner_id.as_deref(), Some("bob"));
    assert!(!finished.transitioning);
    assert!(received.ends_with(&key(Action::Up)));
    assert!(viewer.close().await);
    assert!(bob.close().await);
    assert!(alice.close().await);
}

#[tokio::test]
async fn close_releases_pressed_touch_and_key_before_socket_shutdown() {
    let config = config();
    let parameters = parameters();
    let context = context().await;
    let mut alice = OwnedControl::new(&parameters, "alice", false, &config)
        .await
        .unwrap();
    let mut remote = socket(&mut alice).await;
    let mut video = video_socket(&mut alice).await;
    let revision = alice
        .clipboard_guard()
        .await
        .unwrap()
        .view()
        .control_revision;
    let tap = touch(Action::Down, (432, 960));
    let down = key(Action::Down);
    alice.send(&tap, Some(revision), &context).await.unwrap();
    alice.send(&down, Some(revision), &context).await.unwrap();
    let mut sent = vec![0; tap.len()];
    read_exact(&mut video, &mut sent).await;
    assert_eq!(sent, tap);
    let mut sent = vec![0; down.len()];
    read_exact(&mut remote, &mut sent).await;
    assert_eq!(sent, down);
    assert!(alice.detach_video().await);
    let mut released = Vec::new();
    tokio::time::timeout(Duration::from_secs(1), video.read_to_end(&mut released))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(released, touch(Action::Up, (432, 960)));
    assert!(alice.close().await);
    let mut released = Vec::new();
    tokio::time::timeout(Duration::from_secs(1), remote.read_to_end(&mut released))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(released, key(Action::Up));
}

#[tokio::test]
async fn missing_video_during_release_blocks_handoff_without_misrouting_touch_up() {
    let config = config();
    let context = context().await;
    let mut owner = OwnedControl::new(&parameters(), "owner", false, &config)
        .await
        .unwrap();
    let mut remote = socket(&mut owner).await;
    let mut video = video_socket(&mut owner).await;
    let revision = owner
        .clipboard_guard()
        .await
        .unwrap()
        .view()
        .control_revision;
    owner
        .send(&touch(Action::Down, (432, 960)), Some(revision), &context)
        .await
        .unwrap();
    read_exact(&mut video, &mut [0; 32]).await;
    owner.video_control = None;
    assert!(!owner.detach_video().await);
    no_bytes(&mut remote).await;
    assert!(!owner.close().await);
    assert!(owner.clipboard_guard().await.unwrap().view().blocked);
}

#[tokio::test]
async fn failed_device_cleanup_keeps_handoff_blocked_and_never_grants_successor() {
    let config = config();
    let parameters = parameters();
    let context = context().await;
    let mut alice = OwnedControl::new(&parameters, "alice", false, &config)
        .await
        .unwrap();
    let _remote = socket(&mut alice).await;
    alice.device.as_mut().unwrap().unresolved = true;
    let mut master = OwnedControl::new(&parameters, "master", true, &config)
        .await
        .unwrap();
    master.command(Command::Reclaim).await.unwrap();
    assert!(alice.refresh(&context).await.is_err());
    assert!(!master.clipboard_guard().await.unwrap().is_owner());
    assert!(!alice.close().await);
    let state = master.clipboard_guard().await.unwrap().view();
    assert!(state.blocked);
    assert!(!state.has_control);
    assert!(master.command(Command::Reclaim).await.is_err());
    assert!(master.close().await);
}

#[tokio::test]
async fn missing_socket_with_pressed_input_cannot_report_successful_cleanup() {
    let config = config();
    let parameters = parameters();
    let mut alice = OwnedControl::new(&parameters, "alice", false, &config)
        .await
        .unwrap();
    alice.device = Some(Device::new());
    alice.pressed.record(&key(Action::Down)).unwrap();
    assert!(!alice.pressed.is_empty());
    assert!(!alice.close().await);
    assert!(alice.clipboard_guard().await.unwrap().view().blocked);
}
