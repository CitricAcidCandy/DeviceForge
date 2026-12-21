use crate::protocol::Result;
use apk_plugin_sdk::ArtifactOutput;
use deviceforge_plugin_runtime::{InvocationContext, Output};
use std::{io::Write, path::Path};
use tokio::io::AsyncReadExt;

const MAX: u64 = 32 * 1024 * 1024;
const NAME: &str = "screenshot.png";
const INVALID: &str = "Sonic 截图不完整、无效或超过 32 MiB";
const OUTPUT: &str = "无法在授权目录保存截图，请检查输出目录和文件冲突";

// Validate the encoder's PNG chunk boundaries and CRCs without decompressing device data.
fn valid_png(bytes: &[u8]) -> bool {
    let Some(mut rest) = bytes.strip_prefix(b"\x89PNG\r\n\x1a\n") else {
        return false;
    };
    let mut header = false;
    let mut pixels = false;
    while rest.len() >= 12 {
        let size = u32::from_be_bytes(rest[..4].try_into().unwrap()) as usize;
        if size > rest.len() - 12 {
            return false;
        }
        let kind = &rest[4..8];
        let crc = crc32fast::hash(&rest[4..8 + size]);
        if crc.to_be_bytes() != rest[8 + size..12 + size] {
            return false;
        }
        match kind {
            b"IHDR" if !header && size == 13 => {
                let width = u32::from_be_bytes(rest[8..12].try_into().unwrap());
                let height = u32::from_be_bytes(rest[12..16].try_into().unwrap());
                if width == 0 || height == 0 || width > 16384 || height > 16384 {
                    return false;
                }
                header = true;
            }
            b"IDAT" if header => pixels |= size > 0,
            b"IEND" => return pixels && size == 0 && rest.len() == 12,
            b"IHDR" => return false,
            _ if !header => return false,
            _ => (),
        }
        rest = &rest[12 + size..];
    }
    false
}

pub async fn publish(
    directory: &Path,
    root: &Path,
    receipt: &str,
    context: &InvocationContext,
) -> Result<Output> {
    let source = directory.join(NAME);
    let meta = tokio::fs::symlink_metadata(&source)
        .await
        .map_err(|_| INVALID)?;
    if !meta.is_file()
        || meta.len() > MAX
        || !receipt.starts_with("screenshot to path:")
        || !receipt.ends_with(&format!(" name:{NAME} size:{}bytes", meta.len()))
    {
        return Err(INVALID);
    }
    let mut bytes = Vec::new();
    tokio::fs::File::open(source)
        .await
        .map_err(|_| INVALID)?
        .take(MAX + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| INVALID)?;
    if bytes.len() as u64 != meta.len() || !valid_png(&bytes) {
        return Err(INVALID);
    }
    if !tokio::fs::symlink_metadata(root)
        .await
        .is_ok_and(|meta| meta.is_dir())
    {
        return Err(OUTPUT);
    }
    context.check().map_err(|_| "截图已取消或超时")?;
    let mut output = tempfile::NamedTempFile::new_in(root).map_err(|_| OUTPUT)?;
    output.write_all(&bytes).map_err(|_| OUTPUT)?;
    context.check().map_err(|_| "截图已取消或超时")?;
    output
        .persist_noclobber(root.join(NAME))
        .map_err(|_| OUTPUT)?;
    Ok(Output {
        value: serde_json::Value::Null,
        artifacts: vec![ArtifactOutput {
            filename: NAME.into(),
        }],
    })
}

#[test]
fn accepts_png_and_rejects_corrupt_truncated_or_extra_bytes() {
    let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01\x08\x04\0\0\0\xb5\x1c\x0c\x02\0\0\0\x0bIDAT\x78\xda\x63\x64\xf8\x0f\0\x01\x05\x01\x01\x27\x18\xe3\x66\0\0\0\0IEND\xae\x42\x60\x82".to_vec();
    assert!(valid_png(&png));
    assert!(!valid_png(&png[..png.len() - 1]));
    png.push(0);
    assert!(!valid_png(&png));
    png.pop();
    png[43] ^= 1;
    assert!(!valid_png(&png));
}
