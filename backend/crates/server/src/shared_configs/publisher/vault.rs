use super::*;
use std::{fs, io::Write};

fn key(source: &str, plugin: &str) -> String {
    format!(
        "{:x}",
        Sha256::digest(format!("DeviceForge.shared.v1\n{source}\n{plugin}"))
    )
}

#[cfg(windows)]
fn crypt(bytes: &[u8], context: &str, encrypt: bool) -> Result<Vec<u8>> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
        },
    };
    let blob = |b: &[u8]| CRYPT_INTEGER_BLOB {
        cbData: b.len() as u32,
        pbData: b.as_ptr().cast_mut(),
    };
    let input = blob(bytes);
    let entropy = blob(context.as_bytes());
    let mut output = CRYPT_INTEGER_BLOB::default();
    // DPAPI reads both input slices synchronously; the OS allocates the output.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &input,
                null(),
                &entropy,
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                null_mut(),
                &entropy,
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 || output.pbData.is_null() {
            return Err("credential_unavailable");
        }
        let data = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let copy = data.to_vec();
        data.fill(0);
        LocalFree(output.pbData.cast());
        Ok(copy)
    }
}

#[cfg(not(windows))]
fn crypt(_: &[u8], _: &str, _: bool) -> Result<Vec<u8>> {
    Err("credential_store_unsupported")
}

#[derive(Serialize, Deserialize)]
struct Record {
    source: String,
    plugin_id: String,
    encrypted: Vec<u8>,
}

fn read(path: &Path) -> Result<Record> {
    let meta = fs::symlink_metadata(path).map_err(|_| "credential_missing")?;
    if !meta.is_file() || meta.len() > 32768 {
        return Err("credential_unavailable");
    }
    serde_json::from_slice(&fs::read(path).map_err(|_| "storage_error")?)
        .map_err(|_| "credential_unavailable")
}

pub(super) fn load(dir: &Path, source: &str, plugin: &str) -> Result<String> {
    let context = key(source, plugin);
    let record = read(&dir.join(format!("{context}.dpapi")))?;
    if record.source != source || record.plugin_id != plugin {
        return Err("credential_unavailable");
    }
    let token = String::from_utf8(crypt(&record.encrypted, &context, false)?)
        .map_err(|_| "credential_unavailable")?;
    if !market::digest(&token) {
        return Err("credential_unavailable");
    }
    Ok(token)
}

fn public(dir: &Path, source: &str, plugin: &str) -> Result<Value> {
    let token = load(dir, source, plugin)?;
    let fingerprint = format!("{:x}", Sha256::digest(token.as_bytes()));
    Ok(json!({"source":source,"plugin_id":plugin,"fingerprint":fingerprint}))
}

pub(super) fn create(dir: &Path, source: &str, plugin: &str) -> Result<Value> {
    let context = key(source, plugin);
    let path = dir.join(format!("{context}.dpapi"));
    if !path.try_exists().map_err(|_| "storage_error")? {
        let token = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let record = Record {
            source: source.into(),
            plugin_id: plugin.into(),
            encrypted: crypt(token.as_bytes(), &context, true)?,
        };
        fs::create_dir_all(dir).map_err(|_| "storage_error")?;
        let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|_| "storage_error")?;
        tmp.write_all(&serde_json::to_vec(&record).map_err(|_| "storage_error")?)
            .map_err(|_| "storage_error")?;
        tmp.as_file().sync_all().map_err(|_| "storage_error")?;
        if let Err(error) = tmp.persist_noclobber(path)
            && error.error.kind() != std::io::ErrorKind::AlreadyExists
        {
            return Err("storage_error");
        }
    }
    public(dir, source, plugin)
}

pub(super) fn list(dir: &Path, sources: &[String]) -> Result<Vec<Value>> {
    if !dir.try_exists().map_err(|_| "storage_error")? {
        return Ok(vec![]);
    }
    let mut out = Vec::new();
    for item in fs::read_dir(dir).map_err(|_| "storage_error")? {
        let path = item.map_err(|_| "storage_error")?.path();
        if path.extension().is_none_or(|ext| ext != "dpapi") {
            continue;
        }
        if let Ok(r) = read(&path)
            && sources.contains(&r.source)
            && valid_plugin(&r.plugin_id)
            && path == dir.join(format!("{}.dpapi", key(&r.source, &r.plugin_id)))
            && let Ok(value) = public(dir, &r.source, &r.plugin_id)
        {
            out.push(value);
        }
    }
    Ok(out)
}
