//! Publication credentials belong to the developer host, not to plugin snapshots.
mod vault;
use super::*;
use reqwest::{Client, Url};
use sha2::{Digest, Sha256};

pub(crate) const PUBLISH: &str = "deviceforge.publish_shared_config";
pub(crate) const LATEST: &str = "deviceforge.get_shared_config_revision";

pub(super) fn client() -> Result<Client> {
    Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "client_error")
}

// Only configured markets are considered. Never resolve names to decide LAN trust.
fn allowed_source(source: &str) -> bool {
    Url::parse(source).is_ok_and(|u| {
        u.username().is_empty()
            && u.password().is_none()
            && u.query().is_none()
            && u.fragment().is_none()
            && (u.scheme() == "https"
                || (u.scheme() == "http"
                    && u.host_str().is_some_and(|host| {
                        matches!(host, "[::1]" | "localhost")
                            || host
                                .parse::<std::net::Ipv4Addr>()
                                .is_ok_and(|ip| ip.is_loopback() || ip.is_private())
                    })))
    })
}

// An anonymous LAN host must not act as a signing proxy for its Windows user.
fn local_host() -> bool {
    std::env::var("APK_BIND").map_or(true, |bind| {
        bind.parse::<std::net::SocketAddr>()
            .is_ok_and(|a| a.ip().is_loopback())
    })
}

fn field<'a>(v: &'a Value, name: &str) -> Result<&'a str> {
    v[name].as_str().ok_or("invalid_request")
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Grant {
    fingerprint: String,
    plugin_id: String,
    config_ids: Vec<String>,
}
impl Grant {
    fn valid(&self) -> bool {
        market::digest(&self.fingerprint)
            && valid_plugin(&self.plugin_id)
            && !self.config_ids.is_empty()
            && self.config_ids.iter().all(|id| valid_id(id))
    }
}

async fn manage(source: &str, input: &Value) -> Result<Value> {
    let token = field(input, "manager_token")?;
    if token.is_empty() || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("invalid_token");
    }
    let request = &input["request"];
    let body = match field(request, "action")? {
        "list" => json!({"action":"list"}),
        "revoke" if market::digest(field(request, "fingerprint")?) => {
            json!({"action":"revoke","fingerprint":request["fingerprint"]})
        }
        "grant" => {
            let grant: Grant = serde_json::from_value(json!({
                "fingerprint":request["fingerprint"],"plugin_id":request["plugin_id"],
                "config_ids":request["config_ids"]
            }))
            .map_err(|_| "invalid_request")?;
            if !grant.valid() {
                return Err("invalid_id");
            }
            json!({"action":"grant","fingerprint":grant.fingerprint,"plugin_id":grant.plugin_id,"config_ids":grant.config_ids})
        }
        _ => return Err("invalid_request"),
    };
    let response = client()?
        .post(format!("{source}/api/v1/shared-config-grants"))
        .bearer_auth(token)
        .header("Content-Type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(market::network)?;
    match response.status().as_u16() {
        200 | 201 => (),
        401 | 403 => return Err("grant_denied"),
        409 => return Err("grant_conflict"),
        _ => return Err("market_http_error"),
    }
    #[derive(Deserialize)]
    struct List {
        grants: Vec<Grant>,
    }
    let bytes = market::bounded(response, MAX).await?;
    let list: List = serde_json::from_slice(&bytes).map_err(|_| "invalid_metadata")?;
    if !list.grants.iter().all(Grant::valid) {
        return Err("invalid_metadata");
    }
    Ok(json!({"grants":list.grants}))
}

fn workstation_token(directory: &Path, source: &str) -> Result<String> {
    vault::load(&directory.join("lan"), source, "workstation").map(|v| format!("df-lan-{v}"))
}

async fn workstation(directory: std::path::PathBuf, source: String, op: &str) -> Result<Value> {
    if !matches!(op, "status" | "enable" | "disable") {
        return Err("invalid_request");
    }
    let enable = op == "enable";
    let token = tokio::task::spawn_blocking({
        let source = source.clone();
        move || {
            if enable {
                vault::create(&directory.join("lan"), &source, "workstation")?;
            }
            workstation_token(&directory, &source)
        }
    })
    .await
    .map_err(|_| "storage_error")?;
    let token = match token {
        Ok(value) => value,
        Err("credential_missing") if op == "status" => format!(
            "df-lan-{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        ),
        Err(code) => return Err(code),
    };
    let response = client()?
        .post(format!("{source}/api/v1/shared-config-workstation"))
        .bearer_auth(token)
        .header("Content-Type", "application/json")
        .body(json!({"action":op}).to_string())
        .send()
        .await
        .map_err(market::network)?;
    if response.status().as_u16() == 404 && op == "status" {
        return Ok(json!({"lan":false,"enabled":false}));
    }
    if !response.status().is_success() {
        return Err("market_http_error");
    }
    let data: Value = serde_json::from_slice(&market::bounded(response, 4096).await?)
        .map_err(|_| "invalid_metadata")?;
    let lan = data["lan"].as_bool().ok_or("invalid_metadata")?;
    let enabled = data["enabled"].as_bool().ok_or("invalid_metadata")?;
    if op != "status" && (!lan || enabled != enable) {
        return Err("grant_denied");
    }
    Ok(json!({"lan":lan,"enabled":enabled}))
}

impl Engine {
    async fn publisher_sources(&self) -> Result<Vec<String>> {
        if !local_host() {
            return Err("local_host_required");
        }
        Ok(self
            .state
            .lock()
            .await
            .sources
            .iter()
            .filter(|s| allowed_source(s))
            .cloned()
            .collect())
    }
    pub(super) async fn publisher_command(&self, action: &str, input: &Value) -> Result<Value> {
        let sources = self.publisher_sources().await?;
        let directory = self.store.0.join("publishing");
        if action == "publisher_status" {
            let credentials = tokio::task::spawn_blocking({
                let sources = sources.clone();
                move || vault::list(&directory, &sources)
            })
            .await
            .map_err(|_| "storage_error")??;
            return Ok(json!({"sources":sources,"credentials":credentials}));
        }
        let source = field(input, "source")?.to_owned();
        if !sources.contains(&source) {
            return Err("invalid_source");
        }
        if action == "publisher_workstation" {
            return workstation(directory, source, field(input, "operation")?).await;
        }
        if action == "publisher_grants" {
            return manage(&source, input).await;
        }
        let plugin = field(input, "plugin_id")?.to_owned();
        if action != "publisher_create" || !valid_plugin(&plugin) {
            return Err("invalid_id");
        }
        tokio::task::spawn_blocking(move || vault::create(&directory, &source, &plugin))
            .await
            .map_err(|_| "storage_error")?
    }

    async fn publish_mcp(self: &Arc<Self>, tool: &str, mut input: Value) -> Result<Value> {
        let sources = self.publisher_sources().await?;
        let source = match input.get("source") {
            Some(s) => sources
                .iter()
                .find(|source| Some(source.as_str()) == s.as_str())
                .ok_or("invalid_source")?,
            None if sources.len() == 1 => &sources[0],
            None if sources.is_empty() => return Err("secure_market_required"),
            None => return Err("select_market_source"),
        };
        if tool == PUBLISH && input.is_object() {
            if input.get("applies_to").is_some() {
                return Err("invalid_request");
            }
            input["applies_to"] = json!([input["plugin_id"]]);
            // Omission is create-only, never implicitly overwrite an existing revision.
            if input.get("expected_revision").is_none() {
                input["expected_revision"] = json!("");
            }
        }
        let id = field(&input, "id")?;
        if !valid_id(id) {
            return Err("invalid_id");
        }
        if tool == LATEST {
            if input
                .as_object()
                .is_none_or(|o| o.keys().any(|k| k != "id" && k != "source"))
            {
                return Err("invalid_request");
            }
            self.market.invalidate_catalog(source, id).await;
            let entries = self.market.catalog(source, Some(id), true).await?;
            return match entries.iter().find(|e| e["id"] == id) {
                Some(entry) => receipt(entry, entry),
                None => Ok(json!({"id":id,"found":false})),
            };
        }
        let plugin = field(&input, "plugin_id")?;
        if tool != PUBLISH
            || !valid_plugin(plugin)
            || input.as_object().is_none_or(|o| {
                o.keys().any(|k| {
                    !matches!(
                        k.as_str(),
                        "source"
                            | "id"
                            | "plugin_id"
                            | "expected_revision"
                            | "version"
                            | "name"
                            | "description"
                            | "schema_version"
                            | "schema"
                            | "content"
                            | "notes"
                            | "applies_to"
                            | "compatible_range"
                    )
                })
            })
        {
            return Err("invalid_request");
        }
        let revision = field(&input, "expected_revision")?;
        if (!revision.is_empty() && !market::digest(revision))
            || semver::Version::parse(field(&input, "version")?).is_err()
            || field(&input, "name")?.trim().is_empty()
            || input["schema_version"].as_u64().unwrap_or_default() == 0
            || !input["schema"].is_object()
            || !input["content"].is_object()
            || !input["applies_to"].is_array()
        {
            return Err("invalid_request");
        }
        let directory = self.store.0.join("publishing");
        let token = tokio::task::spawn_blocking({
            let source = source.to_owned();
            let plugin = plugin.to_owned();
            move || match vault::load(&directory, &source, &plugin) {
                Err("credential_missing") => workstation_token(&directory, &source),
                other => other,
            }
        })
        .await
        .map_err(|_| "storage_error")?
        .map_err(|code| {
            if code == "credential_missing" {
                "configure_workstation_in_market"
            } else {
                code
            }
        })?;
        let response = match self.publish(source, id, &input, &token, Some(plugin)).await {
            Err("publisher_denied") if !token.starts_with("df-lan-") => {
                let directory = self.store.0.join("publishing");
                let url = source.to_owned();
                let lan = tokio::task::spawn_blocking(move || workstation_token(&directory, &url))
                    .await
                    .map_err(|_| "storage_error")?
                    .map_err(|_| "publisher_denied")?;
                self.publish(source, id, &input, &lan, Some(plugin)).await?
            }
            result => result?,
        };
        let bytes = axum::body::to_bytes(response.into_body(), 4096)
            .await
            .map_err(|_| "invalid_metadata")?;
        let mut result: Value = serde_json::from_slice(&bytes).map_err(|_| "invalid_metadata")?;
        // A failed read-back must not turn a committed version into a retry.
        let verified = async {
            let history = self.market.catalog(source, Some(id), false).await?;
            let entry = history
                .iter()
                .find(|e| e["details"]["revision"] == result["revision"])
                .ok_or("not_found")?;
            if receipt(entry, &input)? != result {
                return Err("invalid_metadata");
            }
            let (_, content) = self.market.download(&Release::parse(entry)?).await?;
            Ok(content == input["content"])
        }
        .await;
        result["verified"] = json!(verified.unwrap_or(false));
        Ok(result)
    }
}

pub(super) fn receipt(entry: &Value, input: &Value) -> Result<Value> {
    let revision = field(&entry["details"], "revision")?;
    let resource = field(entry, "resource_id")?;
    if !market::digest(revision)
        || !market::digest(resource)
        || entry["version"] != input["version"]
        || semver::Version::parse(field(entry, "version")?).is_err()
        || entry["details"]["config_type"] != "shared"
    {
        return Err("invalid_metadata");
    }
    Ok(
        json!({"id":entry["id"],"version":entry["version"],"revision":revision,"resource_id":resource}),
    )
}

pub(crate) async fn invoke(name: &str, input: Value) -> apk_domain::Result<Value> {
    let engine = HOST
        .read()
        .await
        .clone()
        .filter(|e| !e.shutdown.is_cancelled())
        .ok_or_else(|| apk_domain::Error::Dependency("共享配置服务未启动".into()))?;
    engine
        .publish_mcp(name, input)
        .await
        .map_err(|code| apk_domain::Error::Invalid(format!("共享配置：{code}")))
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn market_transport_policy() {
        for url in [
            "http://192.168.50.41:7040",
            "http://10.1.2.3",
            "http://172.16.0.1",
            "http://172.31.255.254",
            "http://127.0.0.1",
            "http://[::1]",
            "https://market.example",
        ] {
            assert!(allowed_source(url));
        }
        for url in [
            "http://172.15.0.1",
            "http://172.32.0.1",
            "http://192.169.1.1",
            "http://169.254.169.254",
            "http://192.168.1.1.example",
            "http://192.168.1.1@market.example",
            "http://market.example",
        ] {
            assert!(!allowed_source(url));
        }
    }
    #[tokio::test]
    #[ignore = "requires a locally built resource-server in DEVICEFORGE_TEST_SERVER"]
    async fn workstation_roundtrip() {
        roundtrip(false).await
    }
    #[tokio::test]
    #[ignore = "requires DEVICEFORGE_TEST_SERVER"]
    async fn lan_roundtrip() {
        roundtrip(true).await
    }
    async fn roundtrip(lan: bool) {
        let tmp = tempfile::tempdir().unwrap();
        let bind = std::env::var("DEVICEFORGE_TEST_LAN_IP")
            .unwrap_or_else(|_| "127.0.0.1".into())
            .parse::<std::net::Ipv4Addr>()
            .unwrap();
        assert!(bind.is_loopback() || bind.is_private());
        let addr = std::net::TcpListener::bind((bind, 0))
            .unwrap()
            .local_addr()
            .unwrap();
        let source = format!("http://{addr}");
        let manager = uuid::Uuid::new_v4().simple().to_string();
        let mut server =
            tokio::process::Command::new(std::env::var_os("DEVICEFORGE_TEST_SERVER").unwrap())
                .args(["--publish-auth", if lan { "lan" } else { "strict" }])
                .args(["--bind", &addr.to_string(), "--data-dir"])
                .arg(tmp.path().join("market"))
                .env_remove("DEVICEFORGE_SHARED_CONFIG_ADMIN_TOKEN")
                .env_remove("DEVICEFORGE_SHARED_CONFIG_PUBLISH_TOKEN")
                .env(
                    "DEVICEFORGE_SHARED_CONFIG_GRANT_TOKEN",
                    if lan { "" } else { manager.as_str() },
                )
                .kill_on_drop(true)
                .spawn()
                .unwrap();
        for _ in 0..100 {
            if std::net::TcpStream::connect(addr).is_ok() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let open =
            || Engine::open(tmp.path(), vec![source.clone()], CancellationToken::new()).unwrap();
        let e = open();
        let access = |op: &str| json!({"source":source,"operation":op});
        let action = "publisher_workstation";
        assert_eq!(
            e.publisher_command(action, &access("status"))
                .await
                .unwrap(),
            json!({"lan":lan,"enabled":false})
        );
        if lan {
            let enabled = e
                .publisher_command(action, &access("enable"))
                .await
                .unwrap();
            assert_eq!(enabled, json!({"lan":true,"enabled":true}));
            let e = open();
            assert_eq!(
                e.publisher_command(action, &access("status"))
                    .await
                    .unwrap(),
                enabled
            );
            let mut doc = json!({"plugin_id":"demo_alpha","id":"demo_lan","version":"1.0.0","name":"Colors","schema_version":1,"schema":{"type":"object"},"content":{"color":"blue"}});
            let first = e.publish_mcp(PUBLISH, doc.clone()).await.unwrap();
            assert_eq!(first["verified"], true);
            doc["version"] = json!("1.0.1");
            doc["content"]["color"] = json!("red");
            doc["expected_revision"] = first["revision"].clone();
            doc["plugin_id"] = json!("demo_beta");
            assert_eq!(
                e.publish_mcp(PUBLISH, doc.clone()).await.unwrap_err(),
                "publisher_denied"
            );
            doc["plugin_id"] = json!("demo_alpha");
            let second = e.publish_mcp(PUBLISH, doc.clone()).await.unwrap();
            assert_eq!(second["verified"], true);
            assert_eq!(
                e.publisher_command(action, &access("disable"))
                    .await
                    .unwrap()["enabled"],
                false
            );
            doc["version"] = json!("1.0.2");
            doc["content"]["color"] = json!("green");
            doc["expected_revision"] = second["revision"].clone();
            assert_eq!(
                e.publish_mcp(PUBLISH, doc).await.unwrap_err(),
                "publisher_denied"
            );
            server.kill().await.unwrap();
            return;
        }
        assert!(
            e.publisher_command(action, &access("enable"))
                .await
                .is_err()
        );
        let plugin = "demo_publisher";
        let id = "demo_colors";
        assert_eq!(
            e.publish_mcp(LATEST, json!({"id":id,"source":"http://10.0.0.2:7040"}))
                .await
                .unwrap_err(),
            "invalid_source"
        );
        assert_eq!(
            e.publish_mcp(LATEST, json!({"id":id})).await.unwrap()["found"],
            false
        );
        let anonymous = client()
            .unwrap()
            .post(format!("{source}/api/v1/shared-configs/{id}"))
            .header("x-deviceforge-plugin-id", plugin)
            .body("{}")
            .send()
            .await
            .unwrap();
        assert!(matches!(anonymous.status().as_u16(), 401 | 403));
        let ctx = json!({"source":source,"plugin_id":plugin});
        let key = e.publisher_command("publisher_create", &ctx).await.unwrap();
        let e = open();
        assert_eq!(
            key,
            e.publisher_command("publisher_create", &ctx).await.unwrap()
        );
        let mut payload = json!({"plugin_id":plugin,"id":id,"version":"1.0.0","name":"Colors","schema_version":1,"schema":{"type":"object"},"content":{"color":"blue"}});
        assert_eq!(
            e.publish_mcp(PUBLISH, payload.clone()).await.unwrap_err(),
            "publisher_denied"
        );
        let mut request = json!({"source":source,"manager_token":manager,"request":{"action":"grant","fingerprint":key["fingerprint"],"plugin_id":plugin,"config_ids":[id]}});
        e.publisher_command("publisher_grants", &request)
            .await
            .unwrap();
        let mut outside = payload.clone();
        outside["id"] = json!("demo_outside");
        assert_eq!(
            e.publish_mcp(PUBLISH, outside).await.unwrap_err(),
            "publisher_denied"
        );
        let first = e.publish_mcp(PUBLISH, payload.clone()).await.unwrap();
        assert_eq!(first["verified"], true);
        let latest = e.publish_mcp(LATEST, json!({"id":id})).await.unwrap();
        assert_eq!(latest["revision"], first["revision"]);
        payload["version"] = json!("1.0.1");
        payload["content"]["color"] = json!("red");
        assert_eq!(
            e.publish_mcp(PUBLISH, payload.clone()).await.unwrap_err(),
            "revision_conflict"
        );
        payload["expected_revision"] = latest["revision"].clone();
        let next = e.publish_mcp(PUBLISH, payload.clone()).await.unwrap();
        assert_eq!(next["verified"], true);
        request["request"] = json!({"action":"revoke","fingerprint":key["fingerprint"]});
        e.publisher_command("publisher_grants", &request)
            .await
            .unwrap();
        payload["expected_revision"] = next["revision"].clone();
        payload["version"] = json!("1.0.2");
        assert_eq!(
            e.publish_mcp(PUBLISH, payload).await.unwrap_err(),
            "publisher_denied"
        );
        server.kill().await.unwrap();
    }
}
