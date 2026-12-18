use std::{
    collections::BTreeMap,
    fs::File,
    io::{Read, Seek},
    time::{Duration, Instant},
};

use base64::{Engine, engine::general_purpose::STANDARD};
use flate2::read::GzDecoder;
use semver::Version;
use serde_json::{Value, json};
use sha2::{Digest, Sha512};

use crate::{ResourceRecord, Store, store::StoreError};

const ARCHIVE_LIMIT: u64 = 256 * 1024 * 1024;
const EXPANDED_LIMIT: u64 = 1024 * 1024 * 1024;
const MANIFEST_LIMIT: u64 = 256 * 1024;

struct TimedReader<Reader> {
    reader: Reader,
    deadline: Instant,
}

impl<Reader: Read> Read for TimedReader<Reader> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        if Instant::now() >= self.deadline {
            return Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "npm发行读取超时",
            ));
        }
        self.reader.read(buffer)
    }
}

pub(crate) fn valid_name(name: &str) -> bool {
    let part = |value: &str| {
        !value.is_empty()
            && value.as_bytes()[0].is_ascii_alphanumeric()
            && value.bytes().all(|byte| {
                byte.is_ascii_lowercase() || byte.is_ascii_digit() || b"._-".contains(&byte)
            })
    };
    name.len() <= 214
        && if let Some(scoped) = name.strip_prefix('@') {
            scoped
                .split_once('/')
                .is_some_and(|(scope, package)| part(scope) && part(package))
        } else {
            part(name)
        }
}

fn invalid(message: &str) -> StoreError {
    StoreError::Metadata(message.into())
}

fn load_manifest(
    store: &Store,
    record: &ResourceRecord,
    deadline: Instant,
) -> Result<Value, StoreError> {
    let mut file = File::open(store.resource_path(record)?)?;
    if file.metadata()?.len() != record.size || record.size > ARCHIVE_LIMIT {
        return Err(invalid("npm发行包长度不符或超过256MiB"));
    }
    if let Some(cached) = store.npm_manifest(&record.sha256)? {
        return Ok(cached);
    }
    let mut hash = Sha512::new();
    let mut content_hash = sha2::Sha256::new();
    let mut buffer = [0; 65536];
    loop {
        if Instant::now() >= deadline {
            return Err(invalid("npm发行读取超过时间预算"));
        }
        let length = file.read(&mut buffer)?;
        if length == 0 {
            break;
        }
        hash.update(&buffer[..length]);
        content_hash.update(&buffer[..length]);
    }
    if format!("{:x}", content_hash.finalize()) != record.sha256 {
        return Err(invalid("npm发行包摘要不符"));
    }
    file.rewind()?;
    let decoder = GzDecoder::new(TimedReader {
        reader: file,
        deadline,
    })
    .take(EXPANDED_LIMIT + 1);
    let mut archive = tar::Archive::new(decoder);
    let mut manifest = None;
    for (index, entry) in archive.entries()?.enumerate() {
        if index >= 20000 {
            return Err(invalid("npm发行包成员超过上限"));
        }
        let mut entry = entry?;
        if entry.path()?.as_ref() != std::path::Path::new("package/package.json") {
            continue;
        }
        if manifest.is_some()
            || !entry.header().entry_type().is_file()
            || entry.size() > MANIFEST_LIMIT
        {
            return Err(invalid("npm包清单重复、类型无效或过大"));
        }
        let mut bytes = Vec::new();
        entry
            .by_ref()
            .take(MANIFEST_LIMIT + 1)
            .read_to_end(&mut bytes)?;
        manifest = Some(
            serde_json::from_slice::<Value>(&bytes)
                .map_err(|_| invalid("npm包清单不是有效JSON"))?,
        );
    }
    let mut decoder = archive.into_inner();
    std::io::copy(&mut decoder, &mut std::io::sink())?;
    if decoder.limit() == 0 {
        return Err(invalid("npm发行包展开超过1GiB"));
    }
    let manifest = manifest.ok_or_else(|| invalid("npm发行包缺少package/package.json"))?;
    let name = manifest["name"]
        .as_str()
        .ok_or_else(|| invalid("npm包缺少名称"))?;
    let version = manifest["version"]
        .as_str()
        .ok_or_else(|| invalid("npm包缺少版本"))?;
    if !valid_name(name) || Version::parse(version).is_err() {
        return Err(invalid("npm包名或语义版本无效"));
    }
    if manifest["bin"]
        .as_object()
        .is_none_or(|entries| entries.is_empty())
        && !manifest["bin"].is_string()
    {
        return Err(invalid("npm发行包缺少可执行入口"));
    }
    let mut output = serde_json::Map::new();
    for key in [
        "name",
        "version",
        "description",
        "bin",
        "engines",
        "os",
        "cpu",
        "dependencies",
        "optionalDependencies",
        "peerDependencies",
        "peerDependenciesMeta",
    ] {
        if let Some(value) = manifest.get(key) {
            output.insert(key.into(), value.clone());
        }
    }
    output.insert(
        "dist".into(),
        json!({"integrity": format!("sha512-{}", STANDARD.encode(hash.finalize()))}),
    );
    let result = Value::Object(output);
    store.cache_npm_manifest(&record.sha256, &result)?;
    Ok(result)
}

pub(crate) fn packument(
    store: &Store,
    name: &str,
    origin: &str,
) -> Result<Option<Value>, StoreError> {
    let started = Instant::now();
    let deadline = started + Duration::from_secs(60);
    let mut versions = BTreeMap::<Version, (Value, String)>::new();
    for record in store.distribution_resources()? {
        if started.elapsed() > Duration::from_secs(60) {
            return Err(invalid("npm发行查询超过60秒预算，请重试以复用已核验缓存"));
        }
        if !record.filename.ends_with(".tgz") && !record.filename.ends_with(".tar.gz") {
            continue;
        }
        let mut manifest = match load_manifest(store, &record, deadline) {
            Ok(manifest) => manifest,
            Err(_) if Instant::now() >= deadline => {
                return Err(invalid("npm发行查询超过60秒预算，请重试以复用已核验缓存"));
            }
            Err(StoreError::Io(_) | StoreError::Metadata(_)) => {
                tracing::warn!(resource_id = %record.id, "跳过无效npm发行资源");
                continue;
            }
            Err(error) => return Err(error),
        };
        if manifest["name"].as_str() != Some(name) {
            continue;
        }
        let version = Version::parse(manifest["version"].as_str().unwrap_or_default())
            .map_err(|_| invalid("缓存中的npm版本无效"))?;
        if !version.build.is_empty() {
            tracing::warn!(resource_id = %record.id, "跳过npm不支持准确安装的构建元数据版本");
            continue;
        }
        if versions.contains_key(&version) {
            return Err(invalid(
                "同一npm包名和版本存在不同内容，请递增package.json.version",
            ));
        }
        manifest["dist"]["tarball"] = json!(format!("{origin}/api/v1/resources/{}", record.sha256));
        versions.insert(version, (manifest, record.sha256));
    }
    if versions.is_empty() {
        return Ok(None);
    }
    for (version, (_, digest)) in &versions {
        store.bind_npm_identity(name, &version.to_string(), digest)?;
    }
    let latest = versions
        .keys()
        .rev()
        .find(|version| version.pre.is_empty())
        .map(ToString::to_string);
    let entries: serde_json::Map<String, Value> = versions
        .into_values()
        .map(|(manifest, _)| {
            (
                manifest["version"].as_str().unwrap_or_default().to_owned(),
                manifest,
            )
        })
        .collect();
    let result = json!({"name": name, "dist-tags": latest.map_or_else(|| json!({}), |version| json!({"latest":version})), "versions":entries});
    if serde_json::to_vec(&result)
        .map_err(|_| StoreError::Conflict)?
        .len()
        > 8 * 1024 * 1024
    {
        return Err(invalid("npm元数据超过8MiB上限"));
    }
    Ok(Some(result))
}
