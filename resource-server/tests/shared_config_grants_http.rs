use deviceforge_resource_server::{Store, router_with_grants};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{net::SocketAddr, path::Path};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    task::JoinHandle,
};

const MANAGER: &str = "fixture-manager-987";
const DEV: &str = "fixture-developer-123";
const OTHER: &str = "fixture-developer-456";
const API: &str = "/api/v1/shared-config-grants";
const PUBLISH: &str = "/api/v1/shared-configs/groups";

struct Server(SocketAddr, JoinHandle<()>);

impl Server {
    async fn start(root: &Path, manager: Option<&str>) -> Self {
        let app = router_with_grants(
            Store::open(root).unwrap(),
            Some("legacy-writer".into()),
            None,
            manager.map(String::from),
        );
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        Self(
            addr,
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() }),
        )
    }
    async fn stop(self) {
        self.1.abort();
        let _ = self.1.await;
    }
    async fn post(
        &self,
        path: &str,
        token: &str,
        plugin: &str,
        data: &Value,
        status: u16,
    ) -> Value {
        let mut stream = TcpStream::connect(self.0).await.unwrap();
        let mut request = format!(
            "POST {path} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\nContent-Type: application/json\r\n",
            self.0
        );
        if !token.is_empty() {
            request.push_str(&format!("Authorization: Bearer {token}\r\n"));
        }
        if !plugin.is_empty() {
            request.push_str(&format!("x-deviceforge-plugin-id: {plugin}\r\n"));
        }
        let data = data.to_string();
        request.push_str(&format!("Content-Length: {}\r\n\r\n{data}", data.len()));
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).await.unwrap();
        let (headers, body) = response.split_once("\r\n\r\n").unwrap();
        assert_eq!(
            headers.split_whitespace().nth(1).unwrap(),
            status.to_string(),
            "{path}: {body}"
        );
        assert!(!body.contains(DEV) && !body.contains(MANAGER));
        serde_json::from_str(body).unwrap()
    }
    async fn manage(&self, data: Value, status: u16) -> Value {
        self.post(API, MANAGER, "", &data, status).await
    }
}

fn fingerprint(token: &str) -> String {
    format!("{:x}", Sha256::digest(token))
}
fn grant(token: &str, plugin: &str, ids: &[&str]) -> Value {
    json!({"action":"grant","fingerprint":fingerprint(token),"plugin_id":plugin,"config_ids":ids})
}
fn publication() -> Value {
    json!({"expected_revision":"","version":"1.0.0","name":"Groups","schema_version":1,
        "schema":{},"content":{"groups":[1]},"applies_to":["deviceforge"]})
}

#[tokio::test]
async fn management_is_separate_and_strict() {
    let dir = tempfile::tempdir_in("target").unwrap();
    let list = json!({"action":"list"});
    let disabled = Server::start(dir.path(), None).await;
    disabled.manage(list.clone(), 403).await;
    disabled.stop().await;
    let server = Server::start(dir.path(), Some(MANAGER)).await;
    for key in ["", DEV, "legacy-writer"] {
        server.post(API, key, "", &list, 401).await;
    }
    server
        .post(PUBLISH, MANAGER, "alpha", &publication(), 403)
        .await;
    for invalid in [
        json!({"action":"list","token":"bad"}),
        json!({"action":"revoke","fingerprint":"A".repeat(64)}),
        grant(DEV, "alpha", &["*"]),
        grant(DEV, "alpha", &[]),
        grant(DEV, "alpha", &["groups", "groups"]),
        grant(MANAGER, "alpha", &["groups"]),
    ] {
        server.manage(invalid, 400).await;
    }
    assert_eq!(server.manage(list, 200).await, json!({"grants":[]}));
    server.stop().await;
}

#[tokio::test]
async fn exact_scope_replacement_restart_and_revocation() {
    let dir = tempfile::tempdir_in("target").unwrap();
    let server = Server::start(dir.path(), Some(MANAGER)).await;
    server
        .manage(grant(DEV, "alpha", &["groups", "extra"]), 200)
        .await;
    server.manage(grant(OTHER, "beta", &["other"]), 200).await;
    server.manage(grant(OTHER, "beta", &["groups"]), 409).await;
    server.manage(grant(DEV, "beta", &["new"]), 409).await;
    let replaced = server.manage(grant(DEV, "alpha", &["groups"]), 200).await;
    assert_eq!(replaced["grants"].as_array().unwrap().len(), 2);
    for (token, plugin, id) in [(DEV, "alpha", "groups"), (OTHER, "beta", "other")] {
        assert!(replaced["grants"].as_array().unwrap().contains(
            &json!({"fingerprint":fingerprint(token),"plugin_id":plugin,"config_ids":[id]})
        ));
    }
    server.stop().await;
    let server = Server::start(dir.path(), Some(MANAGER)).await;
    assert_eq!(server.manage(json!({"action":"list"}), 200).await, replaced);
    let mut body = publication();
    body["publisher"] = json!("beta");
    server.post(PUBLISH, DEV, "", &body, 401).await;
    for (token, plugin) in [
        (DEV, "beta"),
        (OTHER, "alpha"),
        (OTHER, "beta"),
        (&*fingerprint(DEV), "alpha"),
    ] {
        server.post(PUBLISH, token, plugin, &body, 403).await;
    }
    for id in ["extra", "groups.more"] {
        server
            .post(
                &format!("/api/v1/shared-configs/{id}"),
                DEV,
                "alpha",
                &body,
                403,
            )
            .await;
    }
    for secret in [DEV, MANAGER, "legacy-writer"] {
        let mut bad = body.clone();
        bad["content"]["nested"] = json!([format!("value: {secret}")]);
        server.post(PUBLISH, DEV, "alpha", &bad, 400).await;
    }
    let mut bad = body.clone();
    bad["archived"] = json!(true);
    server.post(PUBLISH, DEV, "alpha", &bad, 403).await;
    bad["archived"] = json!(false);
    bad["applies_to"] = json!(["beta"]);
    server.post(PUBLISH, DEV, "alpha", &bad, 403).await;
    let entry = server.post(PUBLISH, DEV, "alpha", &body, 201).await;
    assert_eq!(entry["details"]["plugin_id"], "alpha");
    assert_eq!(entry["details"]["publisher"], "alpha");
    body["expected_revision"] = entry["details"]["revision"].clone();
    body["version"] = json!("1.0.1");
    body["content"]["groups"] = json!([2]);
    let remaining = server
        .manage(
            json!({"action":"revoke","fingerprint":fingerprint(DEV)}),
            200,
        )
        .await;
    assert_eq!(remaining["grants"].as_array().unwrap().len(), 1);
    server.post(PUBLISH, DEV, "alpha", &body, 403).await;
    server.stop().await;
    let server = Server::start(dir.path(), Some(MANAGER)).await;
    server.post(PUBLISH, DEV, "alpha", &body, 403).await;
    server.manage(grant(OTHER, "beta", &["groups"]), 409).await;
    server.stop().await;
    let db = std::fs::read(dir.path().join("resources.sqlite")).unwrap();
    for secret in [DEV, OTHER, MANAGER] {
        assert!(!db.windows(secret.len()).any(|w| w == secret.as_bytes()));
    }
}
