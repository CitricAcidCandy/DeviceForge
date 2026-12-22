use crate::{Error, Result};

pub(super) struct Receipt {
    pub body: String,
    pub status: u8,
}

pub(super) fn parse(bytes: &[u8], token: &str, stage: &str) -> Result<Receipt> {
    let raw = std::str::from_utf8(bytes)
        .map_err(|_| Error::Dependency("Harmony输入回执不是有效UTF-8"))?;
    let text =
        crate::rules::receipt_lines(raw).ok_or(Error::Dependency("Harmony输入缺少完整终端回执"))?;
    let mut frames = text
        .lines()
        .filter(|line| line.starts_with("DF_INPUT_DONE:"));
    let frame = frames
        .next()
        .ok_or(Error::Dependency("Harmony输入缺少完整终端回执"))?;
    if frames.next().is_some() || text.lines().last() != Some(frame) {
        return Err(Error::Dependency("Harmony输入回执重复或不是终端帧"));
    }
    let prefix = format!("DF_INPUT_DONE:{token}:{stage}:");
    let status = frame
        .strip_prefix(&prefix)
        .ok_or(Error::Dependency("Harmony输入回执标识或阶段不一致"))?;
    if status.is_empty()
        || !status.bytes().all(|byte| byte.is_ascii_digit())
        || (status.len() > 1 && status.starts_with('0'))
    {
        return Err(Error::Dependency("Harmony输入回执退出码无效"));
    }
    let status = status
        .parse::<u8>()
        .map_err(|_| Error::Dependency("Harmony输入回执退出码无效"))?;
    let body = text
        .strip_suffix(&format!("{frame}\n"))
        .ok_or(Error::Dependency("Harmony输入终端帧边界无效"))?
        .to_owned();
    Ok(Receipt { body, status })
}

pub(super) fn version(body: &str) -> Result<()> {
    // 版本只用来确认工具响应，是否支持输入由本次 help 的命令签名决定。
    let mut parts = body.trim().split('.');
    if !(0..4).all(|_| {
        parts.next().is_some_and(|part| {
            !part.is_empty()
                && part.bytes().all(|b| b.is_ascii_digit())
                && part.parse::<u32>().is_ok()
        })
    }) || parts.next().is_some()
    {
        return Err(Error::Dependency("设备uitest未返回有效的四段版本号"));
    }
    Ok(())
}

pub(super) fn help(body: &str) -> Result<()> {
    let lines = body
        .lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .collect::<Vec<_>>();
    if lines.iter().any(|line| {
        let lower = line.to_ascii_lowercase();
        [
            "[fail]",
            "error",
            "failed",
            "not found",
            "permission denied",
        ]
        .iter()
        .any(|word| lower.contains(word))
    }) {
        return Err(Error::Dependency("设备uitest资格探测返回失败诊断"));
    }
    // 7.0 在参数末尾增加可选显示屏编号，且把速度说明放到了紧随其后的行。
    // 只接受同一命令的说明，不能借用 fling 的速度范围或组合按键的签名。
    for (command, description) in [
        (
            "click/doubleClick/longClick <x> <y>",
            "click on the target coordinates",
        ),
        (
            "swipe/drag <from_x> <from_y> <to_x> <to_y> [velocity]",
            "velocity ranges from 200 to 40000, default 600",
        ),
        ("keyEvent <keyID/Back/Home/Power>", "inject keyEvent"),
        (
            "inputText <x> <y> <text>",
            "inputText at the target coordinate point",
        ),
    ] {
        let mut found = false;
        for (index, line) in lines.iter().enumerate() {
            let Some(tail) = line.strip_prefix(command) else {
                continue;
            };
            let tail = tail.strip_prefix(" [displayId]").unwrap_or(tail);
            let valid = tail.strip_prefix(' ') == Some(description)
                || (tail.is_empty()
                    && lines.get(index + 1).map(String::as_str) == Some(description));
            if !valid || found {
                return Err(Error::Dependency(
                    "设备uitest输入命令缺失、重复或参数不兼容",
                ));
            }
            found = true;
        }
        if !found {
            return Err(Error::Dependency(
                "设备uitest输入命令缺失、重复或参数不兼容",
            ));
        }
    }
    Ok(())
}

pub(super) fn focused_text(body: &str) -> Result<()> {
    let mut commands = body
        .lines()
        .map(str::split_whitespace)
        .filter(|parts| parts.clone().next() == Some("text"));
    let Some(parts) = commands.next() else {
        return Err(Error::Dependency(
            "当前设备不支持焦点输入，请使用坐标文本输入",
        ));
    };
    let line = parts.collect::<Vec<_>>().join(" ");
    if commands.next().is_some()
        || !matches!(
            line.as_str(),
            "text <text> [displayId] input text at the location where is already focused"
                | "text <text> input text at the location where is already focused"
        )
    {
        return Err(Error::Dependency(
            "设备 uitest 焦点输入命令重复或参数不兼容",
        ));
    }
    Ok(())
}

pub(super) fn success(body: &str) -> Result<()> {
    if body.trim() != "No Error" {
        return Err(Error::Dependency("Harmony输入未返回固定档案的明确成功诊断"));
    }
    Ok(())
}
