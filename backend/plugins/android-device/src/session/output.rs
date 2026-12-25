use super::{FILE_LIMIT, Session, files};
use crate::{Error, Result, rules};
use apk_plugin_sdk::{ArtifactOutput, Request};
use deviceforge_plugin_runtime::Output;
use std::{
    fs::File,
    io::{Read, Write},
    path::{Path, PathBuf},
};

pub(super) enum Capture {
    Screenshot,
    Logcat,
}

impl Session {
    pub(super) async fn capture_output(
        &self,
        request: &Request,
        private: &Path,
        device: &str,
        capture: Capture,
    ) -> Result<Output> {
        let (filename, command) = match capture {
            Capture::Screenshot => ("screenshot.png", ["exec-out", "screencap", "-p"]),
            Capture::Logcat => ("logcat.log", ["shell", "logcat", "-d"]),
        };
        let root = PathBuf::from(
            request
                .artifacts
                .as_ref()
                .and_then(|artifacts| artifacts.output_directory.as_ref())
                .ok_or(Error::Invalid("未获设备产物输出授权"))?,
        );
        let source = private.join(filename);
        let path = source.clone();
        let file = self
            .work(move |check| {
                check()?;
                files::create(&path)
            })
            .await?;
        let args = ["-s", device]
            .into_iter()
            .chain(command)
            .map(String::from)
            .collect();
        self.control.capture_file(args, file).await?;
        let target = root.join(filename);
        let lease = self.control.lease.clone();
        self.work(move |check| {
            check()?;
            files::regular(&root, true)?;
            let metadata = files::regular(&source, false)?;
            if metadata.len() > FILE_LIMIT {
                return Err(Error::TooLarge);
            }
            let mut input = File::open(&source).map_err(|_| Error::Io("设备产物无法打开"))?;
            files::opened(&source, &input, &metadata)?;
            let mut header = [0; 24];
            let prefix = match capture {
                Capture::Screenshot => {
                    input
                        .read_exact(&mut header)
                        .map_err(|_| Error::Invalid("PNG头部不完整"))?;
                    rules::artifacts::png(&header, metadata.len())?;
                    &header[..]
                }
                Capture::Logcat => &[],
            };
            check()?;
            let mut output = files::create(&target)?;
            *lease.output.lock().map_err(|_| Error::CleanupFailed)? = Some(target.clone());
            output
                .write_all(prefix)
                .map_err(|_| Error::Io("授权产物无法写入"))?;
            let mut count = prefix.len() as u64;
            let mut buffer = [0; 64 * 1024];
            loop {
                check()?;
                let read = input
                    .read(&mut buffer)
                    .map_err(|_| Error::Io("设备产物无法读取"))?;
                if read == 0 {
                    break;
                }
                count = count
                    .checked_add(read as u64)
                    .filter(|count| *count <= metadata.len() && *count <= FILE_LIMIT)
                    .ok_or(Error::TooLarge)?;
                check()?;
                output
                    .write_all(&buffer[..read])
                    .map_err(|_| Error::Io("授权产物无法写入"))?;
            }
            if count != metadata.len() {
                return Err(Error::Invalid("产物长度在复制中改变"));
            }
            files::opened(&source, &input, &metadata)?;
            check()?;
            output.flush().map_err(|_| Error::Io("授权产物无法刷新"))?;
            drop(output);
            drop(input);
            let copied = files::regular(&target, false)?;
            if copied.len() != count {
                return Err(Error::Invalid("授权产物长度不一致"));
            }
            check()?;
            Ok(())
        })
        .await?;
        self.control.check()?;
        Ok(Output {
            value: serde_json::Value::Null,
            artifacts: vec![ArtifactOutput {
                filename: filename.into(),
            }],
        })
    }
}
