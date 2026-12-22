//! 接入进程仅经匿名管道通信，按请求 ID 分流，退出与取消均回收挂起请求。
use super::{Binding, Gateway, Profile};
use axum::{
    body::Body,
    http::{HeaderName, HeaderValue, StatusCode, request::Parts},
    response::Response,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io,
    path::Path,
    process::Stdio,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{ChildStdout, Command},
    sync::mpsc,
    time::timeout,
};
use tokio_util::sync::CancellationToken;

type Headers = Vec<(String, String)>;
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Frame {
    Ready {
        version: u32,
        profile: Profile,
    },
    Rpc {
        id: u64,
        seq: u64,
        op: String,
        args: Value,
    },
    Head {
        id: u64,
        status: u16,
        headers: Headers,
    },
    Chunk {
        id: u64,
        data: Vec<u8>,
    },
    End {
        id: u64,
    },
}
async fn frame(reader: &mut BufReader<ChildStdout>) -> io::Result<Frame> {
    let mut bytes = Vec::new();
    reader
        .take(8 * 1024 * 1024)
        .read_until(b'\n', &mut bytes)
        .await?;
    if bytes.last() != Some(&b'\n') {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(serde_json::from_slice(&bytes)?)
}
type Pending = Arc<Mutex<HashMap<u64, mpsc::Sender<Frame>>>>;
pub(super) struct Process {
    pub binding: Binding,
    tx: mpsc::Sender<Value>,
    pending: Pending,
    next: AtomicU64,
    pub stop: CancellationToken,
}
impl Drop for Process {
    fn drop(&mut self) {
        self.stop.cancel();
    }
}
struct Exchange {
    streaming: bool,
    id: u64,
    process: Arc<Process>,
    rx: mpsc::Receiver<Frame>,
}
impl Drop for Exchange {
    fn drop(&mut self) {
        if self
            .process
            .pending
            .lock()
            .unwrap()
            .remove(&self.id)
            .is_some()
        {
            let _ = self
                .process
                .tx
                .try_send(json!({"type":"cancel","id":self.id}));
        }
    }
}
impl Exchange {
    async fn next(&mut self) -> io::Result<Frame> {
        tokio::select! {
            _=self.process.stop.cancelled()=>Err(io::ErrorKind::BrokenPipe.into()),
            f=self.rx.recv()=>f.ok_or(io::ErrorKind::UnexpectedEof.into()),
        }
    }
}
impl Process {
    pub async fn start(
        root: &Path,
        profile: Profile,
        binding: &Binding,
        gateway: &Gateway,
    ) -> io::Result<Arc<Self>> {
        let name = &binding.executable;
        if name.is_empty()
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b))
            || name.starts_with('.')
        {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let exe = root.join(name);
        if !tokio::fs::symlink_metadata(&exe).await?.is_file() {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let mut file = tokio::fs::File::open(&exe).await?;
        let mut hash = Sha256::new();
        let mut buf = vec![0; 65536];
        loop {
            let n = file.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            hash.update(&buf[..n]);
        }
        if format!("{:x}", hash.finalize()) != binding.sha256 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        let mut command = Command::new(&exe);
        command
            .current_dir(root)
            .env_clear()
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            command.creation_flags(0x08000000);
            if let Some(system) = std::env::var_os("SystemRoot") {
                command.env("SystemRoot", system);
            }
        }
        let mut child = command.spawn()?;
        let mut stdin = child.stdin.take().unwrap();
        let mut reader = BufReader::new(child.stdout.take().unwrap());
        if !matches!(frame(&mut reader).await?,Frame::Ready{version:1,profile:p} if p==profile) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let (tx, mut rx) = mpsc::channel::<Value>(64);
        let stop = gateway.config.cancellation_token.child_token();
        let pending = Pending::default();
        let process = Arc::new(Self {
            binding: binding.clone(),
            tx,
            pending: pending.clone(),
            next: AtomicU64::new(1),
            stop: stop.clone(),
        });
        let mut changes = gateway.adapter.app.subscribe_contributions();
        tokio::spawn(async move {
            let write = async {
                let mut bytes = Vec::new();
                loop {
                    let value = tokio::select! {
                        frame=rx.recv()=>match frame{Some(v)=>v,None=>break},
                        r=changes.changed()=>{if r.is_err(){break} json!({"type":"revision","revision":*changes.borrow_and_update()})}
                    };
                    bytes.clear();
                    serde_json::to_writer(&mut bytes, &value)?;
                    bytes.push(b'\n');
                    stdin.write_all(&bytes).await?;
                }
                Ok::<_, io::Error>(())
            };
            let read = async {
                while let Ok(msg) = frame(&mut reader).await {
                    let id = match &msg {
                        Frame::Ready { .. } => break,
                        Frame::Rpc { id, .. }
                        | Frame::Head { id, .. }
                        | Frame::Chunk { id, .. }
                        | Frame::End { id } => *id,
                    };
                    let target = {
                        let mut map = pending.lock().unwrap();
                        if matches!(msg, Frame::End { .. }) {
                            map.remove(&id)
                        } else {
                            map.get(&id).cloned()
                        }
                    };
                    if let Some(target) = target
                        && timeout(Duration::from_secs(5), target.send(msg))
                            .await
                            .is_err()
                    {
                        pending.lock().unwrap().remove(&id);
                    }
                }
            };
            tokio::select! { _=stop.cancelled()=>{}, _=write=>{}, _=read=>{}, _=child.wait()=>{} }
            stop.cancel();
            pending.lock().unwrap().clear();
            let _ = child.kill().await;
        });
        Ok(process)
    }
    pub async fn request(
        self: &Arc<Self>,
        gateway: &Gateway,
        parts: Parts,
        body: String,
        log_id: &str,
    ) -> io::Result<Response> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel(16);
        self.pending.lock().unwrap().insert(id, tx);
        let mut exchange = Exchange {
            streaming: false,
            id,
            process: self.clone(),
            rx,
        };
        let headers: Headers = parts
            .headers
            .iter()
            .filter(|(name, _)| {
                matches!(
                    name.as_str(),
                    "host" | "accept" | "content-type" | "origin" | "last-event-id"
                ) || name.as_str().starts_with("mcp-")
            })
            .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_owned())))
            .collect();
        let revision = gateway.revision();
        let mut grant = super::Grant::from_body(&body, &parts);
        // 客户端自带的其它查询参数不属于协议，尤其不能把访问凭据转给插件。
        let uri = match super::mode(parts.uri.query()).map_err(|_| io::ErrorKind::InvalidInput)? {
            "index" => "/mcp?mode=index",
            "compact" => "/mcp?mode=compact",
            _ => "/mcp",
        };
        let envelope = json!({
            "type":"request", "id":id, "method":parts.method.as_str(), "uri":uri,
            "headers":headers, "body":body, "log_id":log_id, "revision":revision
        });
        self.tx
            .send(envelope)
            .await
            .map_err(|_| io::ErrorKind::BrokenPipe)?;
        loop {
            match exchange.next().await? {
                Frame::Rpc { seq, op, args, .. } => {
                    let mut reply = json!({"type":"reply","id":id,"seq":seq});
                    match gateway
                        .rpc(&mut grant, &parts, &op, args, &self.binding)
                        .await
                    {
                        Ok(value) => reply["result"] = value,
                        Err(error) => {
                            reply["error"] = json!({"code":error.1.code,"message":error.1.message})
                        }
                    }
                    self.tx
                        .send(reply)
                        .await
                        .map_err(|_| io::ErrorKind::BrokenPipe)?;
                }
                Frame::Head {
                    status, headers, ..
                } => {
                    let mut response = Response::builder().status(
                        StatusCode::from_u16(status).map_err(|_| io::ErrorKind::InvalidData)?,
                    );
                    for (key, value) in headers {
                        if key.eq_ignore_ascii_case("content-type")
                            && value.starts_with("text/event-stream")
                        {
                            exchange.streaming = true;
                        }
                        let name =
                            HeaderName::try_from(key).map_err(|_| io::ErrorKind::InvalidData)?;
                        if matches!(
                            name.as_str(),
                            "content-type" | "cache-control" | "allow" | "retry-after"
                        ) || name.as_str().starts_with("mcp-")
                        {
                            response = response.header(
                                name,
                                HeaderValue::try_from(value)
                                    .map_err(|_| io::ErrorKind::InvalidData)?,
                            );
                        }
                    }
                    // 正常关停时 SSE 以 EOF 结束，普通响应中途断开仍须报告失败。
                    let stream =
                        futures_util::stream::try_unfold(exchange, |mut state| async move {
                            let frame = if state.streaming {
                                state.next().await
                            } else {
                                timeout(Duration::from_secs(120), state.next())
                                    .await
                                    .map_err(|_| io::ErrorKind::TimedOut)?
                            };
                            let next = match frame {
                                Err(_) if state.process.stop.is_cancelled() && state.streaming => {
                                    return Ok(None);
                                }
                                other => other?,
                            };
                            match next {
                                Frame::Chunk { data, .. } => Ok(Some((data, state))),
                                Frame::End { .. } => Ok(None),
                                _ => Err(io::Error::from(io::ErrorKind::InvalidData)),
                            }
                        });
                    return response
                        .body(Body::from_stream(stream))
                        .map_err(|_| io::ErrorKind::InvalidData.into());
                }
                _ => return Err(io::ErrorKind::InvalidData.into()),
            }
        }
    }
}
