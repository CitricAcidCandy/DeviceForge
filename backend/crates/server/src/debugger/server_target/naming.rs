//! 调试动作名称只来自显式展示字段或精确目标目录，不读取业务输入。

use super::{
    ApiError, Application, DebugTarget, InvokeInput, InvokeKind, StatusCode,
    invocation_activity_step,
};
use apk_application::debugger::ActivityStep;
use serde::Deserialize;
use serde_json::Value;

const INVALID_LABEL: &str = "服务器调用 parameters.label 必须为1到80个字符的非全空白字符串，不允许 null 或控制字符；该名称仅用于展示";

fn valid_label(label: &str) -> bool {
    !label.trim().is_empty() && label.chars().count() <= 80 && !label.chars().any(char::is_control)
}

pub(super) fn deserialize_label<'de, D: serde::Deserializer<'de>>(
    decoder: D,
) -> Result<Option<String>, D::Error> {
    let label = String::deserialize(decoder)?;
    if !valid_label(&label) {
        return Err(serde::de::Error::custom(INVALID_LABEL));
    }
    Ok(Some(label))
}

pub(super) fn validate_request_label(parameters: &Value) -> Result<(), ApiError> {
    if parameters
        .get("label")
        .is_some_and(|label| !label.as_str().is_some_and(valid_label))
    {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "debugger_invalid_input",
            INVALID_LABEL,
        ));
    }
    Ok(())
}

pub(super) fn activity_step(
    app: &Application,
    target: &DebugTarget,
    input: &InvokeInput,
) -> ActivityStep {
    let kind = if input.kind == InvokeKind::Service {
        "service"
    } else {
        "operation"
    };
    let mut step = invocation_activity_step(kind, &input.id, input.version.as_deref());
    if let Some(label) = input
        .label
        .clone()
        .or_else(|| operation_title(app, target, input))
    {
        step.label = Some(label);
    }
    step
}

fn operation_title(app: &Application, target: &DebugTarget, input: &InvokeInput) -> Option<String> {
    let operation = if input.kind == InvokeKind::Operation {
        input.id.clone()
    } else {
        let version = input.version.as_deref()?;
        app.services()
            .ok()?
            .into_iter()
            .find(|service| {
                service.service.id == input.id
                    && service.service.version == version
                    && service.provider.id == target.plugin_id
                    && Some(service.provider.generation.as_str()) == target.generation.as_deref()
            })?
            .operation
    };
    // 目录读取失败只影响名称回退，不能替代原提交对当前代次和准入的核对。
    app.debug_operations(target)
        .ok()?
        .into_iter()
        .find(|entry| entry.id == operation)
        .map(|entry| entry.title)
        .filter(|title| valid_label(title))
}
