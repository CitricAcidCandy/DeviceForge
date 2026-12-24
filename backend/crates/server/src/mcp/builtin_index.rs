//! 无外部绑定时复用独立接入插件的索引和输出契约。只缓存名称与说明，按需取 Schema。
use super::{McpAdapter, index, ingress, result_store::ResultControl};
use crate::ApiError;
use apk_domain::Error;
use axum::http::request::Parts;
use rmcp::{RoleServer, ServerHandler, model::Tool, service::RequestContext};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex, OnceLock};

#[derive(Default)]
pub(super) struct Catalog {
    fixed: OnceLock<Vec<(String, String)>>,
    by_revision: Mutex<Option<(u64, Arc<index::Index>)>>,
}

pub(super) fn requested(context: &RequestContext<RoleServer>) -> bool {
    let parts = context.extensions.get::<Parts>();
    ingress::mode(parts.and_then(|p| p.uri.query())) == Ok("index")
}

impl McpAdapter {
    pub(super) fn catalog_titles(&self) -> (u64, Vec<(String, String)>) {
        let (revision, mut titles) = self.app.contribution_titles();
        let fixed = self.catalog.fixed.get_or_init(|| {
            let mut tools = crate::interactive_mcp::tools();
            tools.extend(crate::mcp_tools::management_tools(self.plugins.is_some()));
            tools.extend(crate::device_mcp::tools());
            self.extend_catalog(&mut tools);
            tools
                .into_iter()
                .map(|t| {
                    (
                        t.name.into_owned(),
                        t.description.unwrap_or_default().into_owned(),
                    )
                })
                .collect()
        });
        titles.extend_from_slice(fixed);
        (revision, titles)
    }

    fn current_index(&self) -> (u64, Arc<index::Index>) {
        let mut slot = self
            .catalog
            .by_revision
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some((revision, index)) = slot.as_ref()
            && *revision == *self.app.subscribe_contributions().borrow()
        {
            return (*revision, index.clone());
        }
        let (revision, titles) = self.catalog_titles();
        let tools: Vec<_> = titles
            .into_iter()
            .map(|(id, description)| Tool::new(id, description, serde_json::Map::new()))
            .collect();
        let index = Arc::new(index::Index::new(revision, &tools));
        *slot = Some((revision, index.clone()));
        (revision, index)
    }

    pub(super) async fn invoke_index(
        &self,
        name: &str,
        input: Value,
        context: &RequestContext<RoleServer>,
    ) -> Result<Value, ApiError> {
        let (revision, catalog) = self.current_index();
        match name {
            "deviceforge.search" => {
                catalog.search_with(input, |id| async move {
                    let tool = self.get_tool(&id).ok_or_else(|| "工具已卸载，请重新搜索".to_owned())?;
                    if revision != *self.app.subscribe_contributions().borrow() {
                        return Err("工具目录已变化，请重新搜索".to_owned());
                    }
                    Ok(json!(tool))
                }).await.map_err(|message| Error::Invalid(message).into())
            }
            "deviceforge.execute" => {
                let (id, args, view) = catalog.target(input).map_err(Error::Invalid)?;
                let control: ResultControl = view.map(super::decode).transpose()?.unwrap_or_default();
                if revision != *self.app.subscribe_contributions().borrow() {
                    return Err(ApiError::new(axum::http::StatusCode::CONFLICT, "stale_revision", "工具目录已变化，请重新搜索"));
                }
                self.dispatch_http_with_result(&id, args, context.extensions.get(), Some(&control)).await
            }
            _ => Err(Error::Invalid("默认入口请用 deviceforge.execute({id,arguments})；直接调用原工具请连接 /mcp?mode=full。".into()).into()),
        }
    }
}
