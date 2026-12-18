use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, Uri, header},
    response::{IntoResponse, Redirect, Response},
    routing::get,
};
use serde_json::json;

use crate::{
    AppState,
    npm_registry::{packument, valid_name},
    store::StoreError,
};

pub(crate) fn router() -> Router<AppState> {
    Router::new()
        .route("/npm/{*name}", get(metadata))
        .route("/{package}/-/{filename}", get(public_tarball))
        .route(
            "/{scope}/{package}/-/{filename}",
            get(scoped_public_tarball),
        )
}

fn redirect_tarball(name: &str, filename: &str) -> Response {
    if !valid_name(name)
        || name.starts_with("@deviceforge/")
        || filename.len() > 300
        || !filename.ends_with(".tgz")
        || !filename
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
    {
        return failure(StatusCode::NOT_FOUND, "npm依赖包体地址无效");
    }
    Redirect::temporary(&format!("https://registry.npmjs.org/{name}/-/{filename}")).into_response()
}

async fn public_tarball(Path((package, filename)): Path<(String, String)>) -> Response {
    redirect_tarball(&package, &filename)
}

async fn scoped_public_tarball(
    Path((scope, package, filename)): Path<(String, String, String)>,
) -> Response {
    if !scope.starts_with('@') {
        return failure(StatusCode::NOT_FOUND, "npm依赖作用域无效");
    }
    redirect_tarball(&format!("{scope}/{package}"), &filename)
}

fn failure(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({"error":message}))).into_response()
}

async fn metadata(
    State(state): State<AppState>,
    Path(name): Path<String>,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if !valid_name(&name) {
        return failure(StatusCode::BAD_REQUEST, "npm包名无效");
    }
    let authority = uri.authority().map(|value| value.as_str()).or_else(|| {
        headers
            .get(header::HOST)
            .and_then(|value| value.to_str().ok())
    });
    let Some(authority) = authority else {
        return failure(StatusCode::BAD_REQUEST, "缺少市场地址");
    };
    let scheme = headers
        .get("x-forwarded-proto")
        .and_then(|value| value.to_str().ok())
        .filter(|value| matches!(*value, "http" | "https"))
        .or_else(|| uri.scheme_str())
        .unwrap_or("http");
    let origin = format!("{scheme}://{authority}");
    if url::Url::parse(&origin).is_err() {
        return failure(StatusCode::BAD_REQUEST, "市场地址无效");
    }
    let Ok(permit) = state.npm_queries.try_acquire_owned() else {
        return failure(
            StatusCode::SERVICE_UNAVAILABLE,
            "npm元数据正在准备，请稍后重试",
        );
    };
    let wanted = name.clone();
    let result = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        packument(&state.store, &wanted, &origin)
    })
    .await;
    let mut response = match result {
        Ok(Ok(Some(value))) => Json(value).into_response(),
        Ok(Ok(None)) if !name.starts_with("@deviceforge/") => {
            let escaped = name.replace('/', "%2f");
            Redirect::temporary(&format!("https://registry.npmjs.org/{escaped}")).into_response()
        }
        Ok(Ok(None)) => failure(StatusCode::NOT_FOUND, "市场尚未上架该npm包"),
        Ok(Err(StoreError::Metadata(message))) => failure(StatusCode::CONFLICT, &message),
        _ => failure(StatusCode::INTERNAL_SERVER_ERROR, "npm发行查询失败"),
    };
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        "no-cache, max-age=0".parse().unwrap(),
    );
    response
}
