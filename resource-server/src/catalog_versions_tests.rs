use std::{fs, path::PathBuf};

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use serde_json::{Value, json};
use tower::ServiceExt;

use super::{compare_catalog_versions, select_latest_versions};
use crate::{CatalogQuery, CatalogView, MarketEntry, Store, router};

struct TestDirectory {
    path: PathBuf,
}

impl TestDirectory {
    fn new(name: &str) -> Self {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("artifacts/test-temp/resource-server-catalog");
        fs::create_dir_all(&root).expect("创建固定测试父目录");
        let path = root.canonicalize().unwrap().join(name);
        fs::create_dir(&path).expect("创建本用例固定目录；不覆盖遗留数据或并行用例");
        Self { path }
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        // 仅回收本用例成功创建的目录，递归删除前核对解析后的绝对路径。
        if self.path.canonicalize().ok().as_ref() == Some(&self.path) {
            fs::remove_dir_all(&self.path).expect("回收本用例目录");
        }
    }
}

fn entry(id: &str, version: &str) -> MarketEntry {
    serde_json::from_value(json!({
        "metadata_version":1,"id":id,"kind":"plugin","name":"目录测试功能",
        "version":version,"summary":"设备分析","description":"设备分析与自动化",
        "applies_to":["deviceforge"],"supports_mcp":"both","supports_agent":true,
        "restart_policy":"plugin_reload","platforms":["windows"],
        "architectures":["x64"],"categories":["function"],"details":{}
    }))
    .unwrap()
}

fn latest_query() -> CatalogQuery {
    CatalogQuery {
        view: CatalogView::Latest,
        ..CatalogQuery::default()
    }
}

#[test]
fn compares_semver_numbers_and_prerelease_identifiers() {
    for (higher, lower) in [
        ("1.10.0", "1.9.0"),
        ("10.0.0", "9.99.99"),
        ("1.0.10", "1.0.9"),
        ("2.0.0-beta.10", "2.0.0-beta.9"),
        ("2.0.0-rc.1", "2.0.0-beta.99"),
    ] {
        assert!(
            compare_catalog_versions(higher, lower).is_gt(),
            "{higher} > {lower}"
        );
        assert!(compare_catalog_versions(lower, higher).is_lt());
    }
}

#[test]
fn prefers_stable_then_prerelease_then_legacy_without_mixing_comparison_rules() {
    for (higher, lower) in [
        ("1.0.0", "99.0.0-beta.1"),
        ("0.1.0-alpha.1", "release-999"),
        ("1.0.0", "unknown"),
    ] {
        assert!(compare_catalog_versions(higher, lower).is_gt());
    }
    let ordered = ["release-9", "release-10", "0.1.0-alpha.1", "1.0.0"];
    for left in 0..ordered.len() {
        for right in left + 1..ordered.len() {
            assert!(compare_catalog_versions(ordered[left], ordered[right]).is_lt());
        }
    }
}

#[test]
fn compares_legacy_versions_naturally_and_breaks_ties_deterministically() {
    for (higher, lower) in [
        ("release-10", "release-9"),
        ("1.10", "1.9"),
        ("test_0,10,0", "test_0,9,0"),
        ("未知10", "未知9"),
        (
            "r10000000000000000000000000000000000000",
            "r9999999999999999999999999999999999999",
        ),
        ("r1", "r01"),
        ("r00b", "r0a"),
        ("unknown-z", "unknown-a"),
        ("1.0.0+z", "1.0.0+a"),
    ] {
        assert!(
            compare_catalog_versions(higher, lower).is_gt(),
            "{higher} > {lower}"
        );
        assert!(compare_catalog_versions(lower, higher).is_lt());
    }
    assert!(compare_catalog_versions("unknown", "unknown").is_eq());
}

#[test]
fn selects_one_version_per_exact_id_preserving_first_id_position_and_legacy_only_ids() {
    let entries = vec![
        entry("demo", "1.9.0"),
        entry("demo-other", "release-9"),
        entry("demo", "1.10.0"),
        entry("demo-other", "release-10"),
        entry("preview", "3.0.0-beta.9"),
        entry("preview", "3.0.0-beta.10"),
        entry("demo", "99.0.0-beta.1"),
        entry("unknown-only", "未知"),
    ];
    let mut reversed = entries.clone();
    reversed.reverse();
    let selected = select_latest_versions(entries);
    let identities = |entries: Vec<MarketEntry>| {
        entries
            .into_iter()
            .map(|entry| (entry.id, entry.version))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        identities(selected.clone()),
        vec![
            ("demo".into(), "1.10.0".into()),
            ("demo-other".into(), "release-10".into()),
            ("preview".into(), "3.0.0-beta.10".into()),
            ("unknown-only".into(), "未知".into()),
        ]
    );
    let mut forward_versions = identities(selected);
    let mut reverse_versions = identities(select_latest_versions(reversed));
    forward_versions.sort();
    reverse_versions.sort();
    assert_eq!(forward_versions, reverse_versions);
}

#[test]
fn filters_platform_architecture_search_and_visibility_before_aggregation() {
    let directory = TestDirectory::new("filters-before-aggregation");
    let store = Store::open(&directory.path).unwrap();
    let old = entry("demo", "1.9.0");
    let mut newer = entry("demo", "1.10.0");
    newer.platforms = vec!["linux".into()];
    newer.architectures = vec!["arm64".into()];
    newer.name = "其他用途".into();
    newer.summary = "其他用途".into();
    newer.description = "其他用途".into();
    let mut internal = entry("demo", "9.0.0");
    internal.visibility = crate::model::Visibility::Internal;
    for value in [old, newer, internal] {
        store.insert_market_entry(&value).unwrap();
    }
    for query in [
        CatalogQuery {
            platform: Some("windows".into()),
            ..latest_query()
        },
        CatalogQuery {
            architecture: Some("x64".into()),
            ..latest_query()
        },
        CatalogQuery {
            q: Some("设备".into()),
            ..latest_query()
        },
    ] {
        let result = store.catalog(&query).unwrap();
        assert_eq!(result.total, 1);
        assert_eq!(result.entries[0].version, "1.9.0");
    }
    let unfiltered = store.catalog(&latest_query()).unwrap();
    assert_eq!(unfiltered.total, 1);
    assert_eq!(unfiltered.entries[0].version, "1.10.0");
}

#[test]
fn aggregates_before_total_and_pagination_even_across_page_boundaries() {
    let directory = TestDirectory::new("total-and-pagination");
    let store = Store::open(&directory.path).unwrap();
    for id in ["alpha", "beta", "gamma"] {
        for version in ["1.9.0", "1.10.0"] {
            store.insert_market_entry(&entry(id, version)).unwrap();
        }
    }
    for (offset, expected_id) in [
        (0, Some("alpha")),
        (1, Some("beta")),
        (2, Some("gamma")),
        (3, None),
    ] {
        let result = store
            .catalog(&CatalogQuery {
                offset: Some(offset),
                limit: Some(1),
                ..latest_query()
            })
            .unwrap();
        assert_eq!(result.total, 3);
        assert_eq!((result.offset, result.limit), (offset, 1));
        assert_eq!(
            result.entries.first().map(|entry| entry.id.as_str()),
            expected_id
        );
        if let Some(value) = result.entries.first() {
            assert_eq!(value.version, "1.10.0");
        }
    }
}

#[test]
fn all_and_default_keep_every_version_and_the_original_pagination_order() {
    let directory = TestDirectory::new("all-and-default");
    let store = Store::open(&directory.path).unwrap();
    for version in ["1.9.0", "1.10.0", "2.0.0-beta.1", "旧版"] {
        store.insert_market_entry(&entry("demo", version)).unwrap();
    }
    assert_eq!(store.catalog(&latest_query()).unwrap().total, 1);
    for query in [
        CatalogQuery::default(),
        CatalogQuery {
            view: CatalogView::All,
            ..CatalogQuery::default()
        },
    ] {
        let result = store.catalog(&query).unwrap();
        assert_eq!(result.total, 4);
        let versions = result
            .entries
            .into_iter()
            .map(|entry| entry.version)
            .collect::<Vec<_>>();
        assert_eq!(versions, ["1.10.0", "1.9.0", "2.0.0-beta.1", "旧版"]);
        let page = store
            .catalog(&CatalogQuery {
                offset: Some(1),
                limit: Some(1),
                ..query
            })
            .unwrap();
        assert_eq!(page.total, 4);
        assert_eq!(page.entries[0].version, "1.9.0");
    }
}

#[test]
fn exact_id_keeps_history_separate_from_prefix_matches() {
    let directory = TestDirectory::new("exact-id-history");
    let store = Store::open(&directory.path).unwrap();
    for (id, version) in [
        ("demo", "1.9.0"),
        ("demo", "1.10.0"),
        ("demo-other", "9.0.0"),
    ] {
        store.insert_market_entry(&entry(id, version)).unwrap();
    }
    let history = CatalogQuery {
        id: Some("demo".into()),
        ..CatalogQuery::default()
    };
    let result = store.catalog(&history).unwrap();
    assert_eq!(result.total, 2);
    assert!(result.entries.iter().all(|entry| entry.id == "demo"));
    let result = store
        .catalog(&CatalogQuery {
            view: CatalogView::Latest,
            ..history
        })
        .unwrap();
    assert_eq!(result.total, 1);
    assert_eq!(result.entries[0].version, "1.10.0");
    for id in ["Demo", "dem", "", "missing"] {
        assert_eq!(
            store
                .catalog(&CatalogQuery {
                    id: Some(id.into()),
                    ..latest_query()
                })
                .unwrap()
                .total,
            0
        );
    }
}

#[test]
fn query_deserialization_defaults_to_all_and_rejects_unknown_views() {
    assert_eq!(
        serde_json::from_value::<CatalogQuery>(json!({}))
            .unwrap()
            .view,
        CatalogView::All
    );
    assert_eq!(
        serde_json::from_value::<CatalogQuery>(json!({"view":"latest"}))
            .unwrap()
            .view,
        CatalogView::Latest
    );
    assert_eq!(
        serde_json::from_value::<CatalogQuery>(json!({"view":"all"}))
            .unwrap()
            .view,
        CatalogView::All
    );
    for view in ["", "LATEST", "newest"] {
        assert!(serde_json::from_value::<CatalogQuery>(json!({"view":view})).is_err());
    }
}

async fn get(app: &Router, uri: &str) -> (StatusCode, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(uri)
                .header("host", "market.invalid")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    (
        status,
        to_bytes(response.into_body(), 1024 * 1024)
            .await
            .unwrap()
            .to_vec(),
    )
}

async fn get_json(app: &Router, uri: &str) -> Value {
    let (status, bytes) = get(app, uri).await;
    assert_eq!(status, StatusCode::OK);
    serde_json::from_slice(&bytes).unwrap()
}

#[tokio::test]
async fn http_same_id_two_versions_support_latest_all_history_and_pagination() {
    let directory = TestDirectory::new("http-two-versions");
    let store = Store::open(&directory.path).unwrap();
    for (id, version) in [("demo", "1.9.0"), ("demo", "1.10.0"), ("other", "1.0.0")] {
        store.insert_market_entry(&entry(id, version)).unwrap();
    }
    let app = router(store);
    let latest = get_json(&app, "/api/v1/catalog?view=latest&id=demo").await;
    assert_eq!(latest["total"], 1);
    assert_eq!(latest["entries"].as_array().unwrap().len(), 1);
    assert_eq!(latest["entries"][0]["version"], "1.10.0");
    for uri in [
        "/api/v1/catalog?id=demo",
        "/api/v1/catalog?view=all&id=demo",
    ] {
        let history = get_json(&app, uri).await;
        assert_eq!(history["total"], 2);
        assert_eq!(history["entries"].as_array().unwrap().len(), 2);
    }
    let page = get_json(&app, "/api/v1/catalog?view=latest&offset=1&limit=1").await;
    assert_eq!(page["total"], 2);
    assert_eq!(page["entries"][0]["id"], "other");
    assert_eq!(get_json(&app, "/api/v1/catalog?view=all").await["total"], 3);
}

#[tokio::test]
async fn http_invalid_view_is_rejected_by_query_deserialization() {
    let directory = TestDirectory::new("http-invalid-view");
    let app = router(Store::open(&directory.path).unwrap());
    for view in ["", "LATEST", "newest"] {
        let (status, _) = get(&app, &format!("/api/v1/catalog?view={view}")).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
}

fn publish_distribution(store: &Store, root: &std::path::Path, version: &str) {
    let manifest = serde_json::to_vec(&json!({
        "name":"@deviceforge/cli","version":version,
        "bin":{"deviceforge":"bin/deviceforge.mjs"}
    }))
    .unwrap();
    let encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    let mut archive = tar::Builder::new(encoder);
    let mut header = tar::Header::new_gnu();
    header.set_size(manifest.len() as u64);
    header.set_mode(0o644);
    header.set_cksum();
    archive
        .append_data(&mut header, "package/package.json", manifest.as_slice())
        .unwrap();
    let bytes = archive.into_inner().unwrap().finish().unwrap();
    // 本用例串行复用一个固定文件，不调用随机暂存路径。
    let temporary = root.join("npm-package.tgz");
    fs::write(&temporary, &bytes).unwrap();
    use sha2::{Digest, Sha256};
    let digest = format!("{:x}", Sha256::digest(&bytes));
    let resource = store
        .publish_blob(
            &temporary,
            "cli.tgz",
            "application/gzip",
            "distribution",
            bytes.len() as u64,
            &digest,
        )
        .unwrap();
    let mut value = entry("host", version);
    value.kind = crate::ResourceKind::Distribution;
    value.categories.clear();
    value.resource_id = Some(resource.id);
    value.details = json!({"package_name":"@deviceforge/cli","entrypoint":"deviceforge"});
    store.insert_market_entry(&value).unwrap();
}

#[tokio::test]
async fn http_latest_catalog_does_not_remove_same_id_history_from_npm_versions_or_change_latest() {
    let directory = TestDirectory::new("npm-history");
    let store = Store::open(&directory.path).unwrap();
    for version in ["1.9.0", "1.10.0", "99.0.0-beta.1"] {
        publish_distribution(&store, &directory.path, version);
    }
    let app = router(store);
    let catalog = get_json(&app, "/api/v1/catalog?view=latest&id=host").await;
    assert_eq!(catalog["total"], 1);
    assert_eq!(catalog["entries"][0]["version"], "1.10.0");
    let npm = get_json(&app, "/npm/@deviceforge/cli").await;
    assert_eq!(npm["dist-tags"]["latest"], "1.10.0");
    assert_eq!(npm["versions"].as_object().unwrap().len(), 3);
    for version in ["1.9.0", "1.10.0", "99.0.0-beta.1"] {
        assert!(npm["versions"].get(version).is_some());
    }
    assert_eq!(
        get_json(&app, "/api/v1/catalog?view=all&id=host").await["total"],
        3
    );
}
