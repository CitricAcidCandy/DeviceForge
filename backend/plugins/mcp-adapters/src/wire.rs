//! JSONL v1. Only the writer owns stdout. Never await a host reply on the input loop.
use crate::{Profile, State, http_bridge};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    sync::{mpsc, oneshot},
    task::JoinSet,
};
use tokio_util::sync::CancellationToken;

type Headers = Vec<(String, String)>;

#[derive(Deserialize)]
pub(super) struct Request {
    pub id: u64,
    pub method: String,
    pub uri: String,
    pub headers: Headers,
    pub body: String,
    pub log_id: String,
    pub revision: u64,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Input {
    Request(Request),
    Cancel {
        id: u64,
    },
    Revision {
        revision: u64,
    },
    Reply {
        id: u64,
        seq: u64,
        #[serde(flatten)]
        reply: Reply,
    },
}

// A null result is a valid business value, distinct from a missing result.
#[derive(Deserialize)]
#[serde(untagged)]
enum Reply {
    Error { error: Failure },
    Success { result: Value },
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub(super) struct Failure {
    pub code: Value,
    pub message: String,
}

impl Failure {
    pub fn invalid(message: impl std::fmt::Display) -> Self {
        Self {
            code: "invalid_input".into(),
            message: format!("输入无效：{message}"),
        }
    }

    pub fn transport() -> Self {
        Self {
            code: "mcp_adapter_error".into(),
            message: "宿主 RPC 已关闭或响应无效".into(),
        }
    }
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub(super) enum Output {
    Ready {
        version: u8,
        profile: Profile,
    },
    Rpc {
        id: u64,
        seq: u64,
        op: &'static str,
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

static NEXT_SEQ: AtomicU64 = AtomicU64::new(1);

pub(super) struct Channel {
    pub id: u64,
    pub revision: u64,
    pub log_id: String,
    pub cancel: CancellationToken,
    pub out: mpsc::Sender<Output>,
    pending: Mutex<HashMap<u64, oneshot::Sender<Reply>>>,
}

impl Channel {
    pub async fn rpc(&self, op: &'static str, args: Value) -> Result<Value, Failure> {
        // Process-wide sequences also disambiguate late replies after an id is reused.
        let seq = NEXT_SEQ.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(seq, tx);
        let rpc = Output::Rpc {
            id: self.id,
            seq,
            op,
            args,
        };
        let exchange = async {
            self.out.send(rpc).await.map_err(|_| Failure::transport())?;
            match rx.await.map_err(|_| Failure::transport())? {
                Reply::Success { result } => Ok(result),
                Reply::Error { error } => Err(error),
            }
        };
        tokio::select! {
            biased;
            _ = self.cancel.cancelled() => Err(Failure::transport()),
            result = exchange => result,
        }
    }

    pub async fn invoke(
        &self,
        name: &str,
        arguments: Value,
        revision: u64,
    ) -> Result<Value, Failure> {
        self.invoke_with_result(name, arguments, revision, None)
            .await
    }

    pub async fn invoke_with_result(
        &self,
        name: &str,
        arguments: Value,
        revision: u64,
        result: Option<Value>,
    ) -> Result<Value, Failure> {
        let mut args = json!({"name": name, "arguments": arguments, "revision": revision});
        if let Some(result) = result {
            args["result"] = result;
        }
        self.rpc("invoke", args).await
    }
}

async fn write(mut output: mpsc::Receiver<Output>) -> io::Result<()> {
    let mut stdout = tokio::io::stdout();
    let mut line = Vec::new();
    while let Some(frame) = output.recv().await {
        line.clear();
        serde_json::to_writer(&mut line, &frame)?;
        line.push(b'\n');
        stdout.write_all(&line).await?;
        stdout.flush().await?;
    }
    Ok(())
}

pub async fn run(profile: Profile) -> io::Result<()> {
    let (out, output) = mpsc::channel(32);
    let mut writer = tokio::spawn(write(output));
    out.send(Output::Ready {
        version: 1,
        profile,
    })
    .await
    .expect("writer started");
    let state = Arc::new(State::new(profile));
    let mut input = BufReader::new(tokio::io::stdin()).lines();
    let mut active = HashMap::<u64, Arc<Channel>>::new();
    let mut jobs = JoinSet::new();
    loop {
        let line = tokio::select! {
            biased;
            result = &mut writer => return result?,
            Some(done) = jobs.join_next(), if !jobs.is_empty() => {
                let id = done?;
                active.remove(&id);
                continue;
            }
            line = input.next_line() => line?,
        };
        let Some(line) = line else { break };
        let Ok(frame) = serde_json::from_str::<Input>(&line) else {
            eprintln!("invalid JSONL v1 frame");
            continue;
        };
        match frame {
            Input::Reply { id, seq, reply } => {
                if let Some(request) = active.get(&id)
                    && let Some(tx) = request.pending.lock().unwrap().remove(&seq)
                {
                    let _ = tx.send(reply);
                }
            }
            Input::Cancel { id } => {
                if let Some(request) = active.get(&id) {
                    request.cancel.cancel();
                }
            }
            Input::Revision { revision } => {
                state.changes.send_if_modified(|old| {
                    let changed = *old != Some(revision);
                    *old = Some(revision);
                    changed
                });
            }
            Input::Request(request) => {
                let id = request.id;
                if active.contains_key(&id) {
                    continue;
                }
                let cancel = CancellationToken::new();
                let channel = Arc::new(Channel {
                    id,
                    revision: request.revision,
                    log_id: request.log_id.clone(),
                    cancel: cancel.clone(),
                    out: out.clone(),
                    pending: Mutex::new(HashMap::new()),
                });
                active.insert(id, channel.clone());
                let state = state.clone();
                jobs.spawn(async move {
                    let _guard = cancel.clone().drop_guard();
                    tokio::select! {
                        biased;
                        _ = cancel.cancelled() => (),
                        _ = http_bridge::serve(state, channel.clone(), request) => (),
                    }
                    let _ = channel.out.send(Output::End { id }).await;
                    id
                });
            }
        }
    }
    for request in active.into_values() {
        request.cancel.cancel();
    }
    while jobs.join_next().await.is_some() {}
    drop(out);
    writer.await?
}
