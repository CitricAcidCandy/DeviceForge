//! 服务器试调用只登记原命令历史；业务执行与任务状态仍归原 Job。

use super::{
    config::millis,
    state::{CommandEntry, Phase},
    validation::{self, error},
    *,
};
use serde_json::Value;

fn display(value: &str, maximum: usize) -> String {
    let mut result: String = value
        .chars()
        .take(maximum)
        .map(|character| {
            if character.is_control() {
                '\u{fffd}'
            } else {
                character
            }
        })
        .collect();
    if value.chars().count() > maximum {
        result.push('…');
    }
    result
}

/// 只提取公开入口身份；不读取业务输入，不把自动生成展示名称解释为检查结论。
pub fn invocation_activity_step(kind: &str, id: &str, version: Option<&str>) -> ActivityStep {
    let id = display(id, 200);
    let kind = match kind {
        "service" => "调用服务",
        "operation" => "调用操作",
        _ => "调用命令",
    };
    let version = version
        .map(|version| format!("（版本 {}）", display(version, 128)))
        .unwrap_or_default();
    ActivityStep {
        id: id.clone(),
        tool: AutomationStepTool::Invoke,
        label: Some(format!("{kind} {id}{version}")),
    }
}

impl DebuggerService {
    pub fn begin_server_invocation(
        &self,
        session_id: &str,
        target: &DebugTarget,
        step: ActivityStep,
    ) -> Result<DebugCommandReceipt> {
        validation::identifier(session_id)?;
        validation::target(target)?;
        if target.target_kind != TargetKind::Server
            || step.tool != AutomationStepTool::Invoke
            || step.id.len() > 1024
            || step.id.chars().any(char::is_control)
            || step
                .label
                .as_ref()
                .is_some_and(|label| label.len() > 4096 || label.chars().any(char::is_control))
        {
            return Err(error(ErrorCode::InvalidInput, "服务器调用展示元数据无效"));
        }
        self.with_state(|state, now, config| {
            let session = state.active_session(session_id)?.value.clone();
            if session.target != *target {
                return Err(error(
                    ErrorCode::StaleTarget,
                    "会话目标已变化，服务器调用未派发",
                ));
            }
            if state
                .commands
                .values()
                .filter(|entry| {
                    !entry.result.state.terminal() && entry.target.target_kind == TargetKind::Server
                })
                .count()
                >= config.max_sessions
            {
                return Err(error(ErrorCode::Capacity, "服务器调试调用在途容量已满"));
            }
            let deadline = now
                .checked_add(config.action_timeout)
                .ok_or_else(|| error(ErrorCode::InvalidInput, "调试时钟超出支持范围"))?;
            let sequence = state
                .activity_sequence
                .checked_add(1)
                .filter(|sequence| *sequence <= 9_007_199_254_740_991)
                .ok_or_else(|| error(ErrorCode::Capacity, "调试命令序号已到上限"))?;
            let id = uuid::Uuid::new_v4().to_string();
            let receipt = DebugCommandReceipt {
                command_id: id.clone(),
                session_id: session_id.into(),
                state: CommandState::Delivered,
                timeout_ms: millis(config.action_timeout),
            };
            state.activity_sequence = sequence;
            state.commands.insert(
                id.clone(),
                CommandEntry {
                    activity_sequence: sequence,
                    activity_steps: vec![step],
                    result: DebugCommandResult {
                        command_id: id.clone(),
                        session_id: session_id.into(),
                        state: CommandState::Delivered,
                        response: None,
                    },
                    target: target.clone(),
                    tool: DebugTool::Invoke,
                    parameters: Value::Null,
                    deadline,
                    timeout_ms: receipt.timeout_ms,
                    phase: Phase::Delivered,
                    waiter: None,
                    response_bytes: 0,
                },
            );
            state
                .sessions
                .get_mut(session_id)
                .expect("已验证会话")
                .touched = now;
            for (kind, command_state) in [
                (EventKind::CommandQueued, CommandState::Queued),
                (EventKind::CommandDelivered, CommandState::Delivered),
            ] {
                state.emit(
                    kind,
                    None,
                    Some(session_id.into()),
                    Some(id.clone()),
                    None,
                    Some(command_state),
                    config,
                );
            }
            Ok(receipt)
        })
    }

    /// 取消、到期及已确认终态不被迟到结果覆盖；此接口不取消原任务。
    pub fn finish_server_invocation(
        &self,
        receipt: &DebugCommandReceipt,
        terminal: CommandState,
        response: Option<Value>,
    ) -> Result<()> {
        if !terminal.terminal() {
            return Err(error(ErrorCode::InvalidInput, "服务器调用只能提交终态"));
        }
        if let Some(response) = &response {
            validation::response_for(DebugTool::Invoke, response)?;
        }
        self.with_state(|state, _, config| {
            let entry = state
                .commands
                .get(&receipt.command_id)
                .ok_or_else(|| error(ErrorCode::NotFound, "服务器调试历史已淘汰"))?;
            if entry.target.target_kind != TargetKind::Server
                || entry.result.session_id != receipt.session_id
            {
                return Err(error(
                    ErrorCode::WrongInstance,
                    "服务器调用回执不属于原会话",
                ));
            }
            state.finish_command(&receipt.command_id, terminal, response, config);
            Ok(())
        })
    }
}
