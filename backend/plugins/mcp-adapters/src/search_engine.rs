//! 离线确定性双语搜索引擎：ASCII 标识符切分 + 中文 2-gram + 内建中英同义词表。
//! 全部词表常驻插件进程内存，不增加 tools/list 的初始上下文。

use std::collections::BTreeSet;

/// 每个内建分组内的词互为同义词/意图关联词（均为小写）。
const SYNONYM_GROUPS: &[&[&str]] = &[
    &[
        "界面", "页面", "视图", "窗口", "工作台", "ui", "page", "view", "window", "workbench",
        "snapshot", "tree", "dom", "结构树", "快照",
    ],
    &[
        "元素", "控件", "按钮", "输入框", "下拉框", "节点", "element", "elements", "button",
        "control", "node", "query", "textbox", "combobox", "link", "dialog", "弹窗",
    ],
    &[
        "点击", "点按", "填写", "输入", "操作", "滚动", "导航", "选择", "自动化", "click", "fill",
        "input", "action", "scroll", "navigate", "select", "automation", "wait", "pick",
    ],
    &[
        "断言", "校验", "检查", "比较", "差异", "assert", "diff", "check", "verify", "inspect",
    ],
    &[
        "手机", "设备", "安卓", "苹果", "鸿蒙", "连接", "在线", "列表", "device", "devices",
        "android", "ios", "harmony", "list_devices", "refresh_devices", "provider",
    ],
    &[
        "应用", "软件", "安装包", "安装", "卸载", "启动", "停止", "app", "apps", "apk", "package",
        "packages", "install", "uninstall", "start", "stop", "launch",
    ],
    &[
        "任务", "作业", "进度", "状态", "取消", "事件", "job", "jobs", "task", "status", "cancel",
        "events", "get_job", "cancel_job", "job_events",
    ],
    &[
        "插件", "扩展", "加载", "重载", "恢复", "依赖", "市场", "plugin", "plugins", "load",
        "unload", "reload", "recover", "dependencies", "installation", "marketplace",
    ],
    &[
        "日志", "错误", "报错", "诊断", "调试", "实例", "地址", "端口", "log", "logs", "error",
        "debug", "debugger", "instance", "instance_info", "targets", "debug_targets", "activity",
        "guide", "指南",
    ],
    &[
        "结果", "缓存", "分页", "续读", "释放", "result", "result_id", "read_result",
        "release_result", "cursor",
    ],
    &[
        "截图", "截屏", "投屏", "录屏", "屏幕", "画面", "screen", "screenshot", "capture",
        "mirror", "record",
    ],
    &[
        "会话", "交互", "终端", "session", "sessions", "interactive", "terminal",
    ],
    &[
        "产物", "文件", "归档", "artifact", "archive", "report", "报告",
    ],
];

pub(crate) fn is_cjk(c: char) -> bool {
    matches!(c, '\u{4e00}'..='\u{9fff}' | '\u{3400}'..='\u{4dbf}')
}

/// 将查询拆分为小写搜索词，保留原始多词顺序并去重（不含空词）。
pub(crate) fn split_query_terms(query: &str) -> Vec<String> {
    let mut terms = Vec::new();
    for raw in query.split(|c: char| c.is_whitespace() || matches!(c, ',' | '，' | '、' | ';' | '；'))
    {
        let term = raw.trim().to_lowercase();
        if !term.is_empty() && !terms.contains(&term) {
            terms.push(term);
        }
    }
    terms
}

/// 提取标识符词元：按分隔符与驼峰边界拆分 ASCII；中文提取连续 2-gram。
pub(crate) fn tokenize(text: &str) -> BTreeSet<String> {
    let mut tokens = BTreeSet::new();
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c.is_ascii_alphanumeric() {
            let start = i;
            let mut cur = String::new();
            while i < chars.len() && chars[i].is_ascii_alphanumeric() {
                let ch = chars[i];
                if !cur.is_empty()
                    && ch.is_ascii_uppercase()
                    && chars[i - 1].is_ascii_lowercase()
                {
                    tokens.insert(cur.to_lowercase());
                    cur.clear();
                }
                cur.push(ch);
                i += 1;
            }
            if !cur.is_empty() {
                tokens.insert(cur.to_lowercase());
            }
            let full: String = chars[start..i].iter().collect::<String>().to_lowercase();
            if full.len() >= 2 {
                tokens.insert(full);
            }
        } else if is_cjk(c) {
            let start = i;
            while i < chars.len() && is_cjk(chars[i]) {
                i += 1;
            }
            let run = &chars[start..i];
            if run.len() == 1 {
                tokens.insert(run[0].to_string());
            } else {
                for w in run.windows(2) {
                    let mut bg = String::with_capacity(6);
                    bg.push(w[0]);
                    bg.push(w[1]);
                    tokens.insert(bg);
                }
                if run.len() <= 6 {
                    let full: String = run.iter().collect();
                    tokens.insert(full);
                }
            }
        } else {
            i += 1;
        }
    }
    tokens
}

/// 返回某查询词的同义词集合（包含自身及所属全部同义词组）。
pub(crate) fn expand_term(term: &str) -> Vec<&'static str> {
    let mut expanded = Vec::new();
    let sub_tokens = tokenize(term);
    for group in SYNONYM_GROUPS {
        let matched = group.iter().any(|&kw| {
            kw == term
                || (term.chars().count() >= 2 && (kw.contains(term) || term.contains(kw)))
                || sub_tokens.iter().any(|t| t == kw)
        });
        if matched {
            for &kw in *group {
                if !expanded.contains(&kw) {
                    expanded.push(kw);
                }
            }
        }
    }
    expanded
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum MatchTier {
    Partial = 1,
    AllExpanded = 2,
    AllDirect = 3,
    ExactId = 4,
}

impl MatchTier {
    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::ExactId => "exact",
            Self::AllDirect => "direct",
            Self::AllExpanded => "expanded",
            Self::Partial => "partial",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct RankScore {
    pub tier: MatchTier,
    pub direct_id_hits: usize,
    pub direct_hits: usize,
    pub expanded_hits: usize,
    pub score: usize,
}

/// 预计算单个查询的全部词元、同义词与中文 2-gram 扩展，避免在工具循环内重复分词。
pub(crate) struct PreparedQuery {
    pub terms: Vec<String>,
    pub expanded_terms: Vec<Vec<&'static str>>,
    pub cjk_grams: Vec<(String, Vec<&'static str>)>,
    /// 单个含点号的 ASCII 标识符（如 plugin.test.echo_0）视为精确 ID 查询，不做同义词噪音扩展。
    pub id_lookup: bool,
}

impl PreparedQuery {
    pub(crate) fn new(query: &str) -> Self {
        let terms = split_query_terms(query);
        let id_lookup = terms.len() == 1
            && terms[0].contains('.')
            && !terms[0].chars().any(is_cjk);
        if id_lookup {
            return Self {
                terms,
                expanded_terms: vec![Vec::new()],
                cjk_grams: Vec::new(),
                id_lookup: true,
            };
        }
        let expanded_terms: Vec<Vec<&'static str>> =
            terms.iter().map(|t| expand_term(t)).collect();
        let mut cjk_grams: Vec<(String, Vec<&'static str>)> = Vec::new();
        for term in &terms {
            if term.chars().any(is_cjk) {
                for gram in tokenize(term) {
                    if gram.chars().count() < 2 {
                        continue;
                    }
                    if !cjk_grams.iter().any(|(g, _)| g == &gram) {
                        let syns = expand_term(&gram);
                        cjk_grams.push((gram, syns));
                    }
                }
            }
        }
        Self {
            terms,
            expanded_terms,
            cjk_grams,
            id_lookup: false,
        }
    }
}

/// 对单条工具进行双语加权打分。
pub(crate) fn rank_entry(
    name: &str,
    category: &str,
    text: &str,
    id_tokens: &BTreeSet<String>,
    text_tokens: &BTreeSet<String>,
    prepared: &PreparedQuery,
) -> Option<RankScore> {
    let terms = &prepared.terms;
    let expanded_terms = &prepared.expanded_terms;
    if terms.is_empty() {
        return Some(RankScore {
            tier: MatchTier::AllDirect,
            direct_id_hits: 0,
            direct_hits: 0,
            expanded_hits: 0,
            score: 0,
        });
    }
    if terms.len() == 1 && terms[0] == name {
        return Some(RankScore {
            tier: MatchTier::ExactId,
            direct_id_hits: 1,
            direct_hits: 1,
            expanded_hits: 0,
            score: 10_000,
        });
    }

    let mut direct_id_hits = 0;
    let mut direct_hits = 0;
    let mut expanded_hits = 0;
    let mut score = 0;

    for (idx, term) in terms.iter().enumerate() {
        let t = term.as_str();
        let in_id = name.contains(t) || id_tokens.contains(t);
        let in_cat = category.contains(t);
        let in_text = text.contains(t) || text_tokens.contains(t);

        if in_id {
            direct_id_hits += 1;
            direct_hits += 1;
            score += 40;
            if id_tokens.contains(t) {
                score += 15;
            }
        } else if in_cat {
            direct_hits += 1;
            score += 25;
        } else if in_text {
            direct_hits += 1;
            score += 15;
        } else if !prepared.id_lookup {
            // 同义词扩展命中
            let syn_in_id = expanded_terms[idx]
                .iter()
                .any(|&kw| name.contains(kw) || id_tokens.contains(kw));
            let syn_in_cat = !syn_in_id && expanded_terms[idx].iter().any(|&kw| category == kw);
            let syn_in_text = !syn_in_id
                && !syn_in_cat
                && expanded_terms[idx]
                    .iter()
                    .any(|&kw| text_tokens.contains(kw) || text.contains(kw));
            if syn_in_id {
                expanded_hits += 1;
                score += 20;
            } else if syn_in_cat {
                expanded_hits += 1;
                score += 12;
            } else if syn_in_text {
                expanded_hits += 1;
                score += 8;
            }
        }
    }

    // 针对连续中文长查询（如 "当前界面有什么元素"），使用预计算的 2-gram 进行二次召回
    if direct_hits == 0 && expanded_hits == 0 && !prepared.cjk_grams.is_empty() {
        let mut gram_hits = 0;
        for (gram, syns) in &prepared.cjk_grams {
            if text_tokens.contains(gram) || id_tokens.contains(gram) {
                gram_hits += 1;
                score += 6;
            } else if syns
                .iter()
                .any(|&syn| id_tokens.contains(syn) || text_tokens.contains(syn))
            {
                gram_hits += 1;
                score += 4;
            }
        }
        if gram_hits > 0 {
            return Some(RankScore {
                tier: MatchTier::Partial,
                direct_id_hits: 0,
                direct_hits: 0,
                expanded_hits: gram_hits,
                score,
            });
        }
        return None;
    }

    if direct_hits == 0 && expanded_hits == 0 {
        return None;
    }

    let total_matched = direct_hits + expanded_hits;
    let tier = if direct_hits == terms.len() {
        MatchTier::AllDirect
    } else if total_matched == terms.len() {
        MatchTier::AllExpanded
    } else {
        MatchTier::Partial
    };

    Some(RankScore {
        tier,
        direct_id_hits,
        direct_hits,
        expanded_hits,
        score,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_camel_case_and_extracts_chinese_bigrams() {
        let id_tokens = tokenize("plugin.android-device.listDevices");
        assert!(id_tokens.contains("android"));
        assert!(id_tokens.contains("device"));
        assert!(id_tokens.contains("list"));
        assert!(id_tokens.contains("devices"));

        let zh = tokenize("当前界面元素");
        assert!(zh.contains("界面"));
        assert!(zh.contains("元素"));
    }

    #[test]
    fn chinese_ui_query_matches_english_ui_tool_via_synonyms() {
        let name = "deviceforge.debug_ui_tree";
        let cat = "deviceforge";
        let text = "读取基础结构树";
        let id_tokens = tokenize(name);
        let text_tokens = tokenize(text);
        let prepared = PreparedQuery::new("界面");
        let rank = rank_entry(name, cat, text, &id_tokens, &text_tokens, &prepared);
        assert!(rank.is_some());
        assert_eq!(rank.unwrap().tier, MatchTier::AllExpanded);
    }

    #[test]
    fn chinese_sentence_recalls_ui_snapshot_and_devices() {
        let prepared = PreparedQuery::new("手机连接");
        let rank = rank_entry(
            "deviceforge.list_devices",
            "deviceforge",
            "列出设备",
            &tokenize("deviceforge.list_devices"),
            &tokenize("列出设备"),
            &prepared,
        );
        assert!(rank.is_some());
    }

    #[test]
    fn dotted_id_query_does_not_expand_synonyms() {
        let prepared = PreparedQuery::new("plugin.test.echo_0");
        assert!(prepared.id_lookup);
        let rank = rank_entry(
            "deviceforge.debug_reload",
            "deviceforge",
            "只重载明确选定的本地插件",
            &tokenize("deviceforge.debug_reload"),
            &tokenize("只重载明确选定的本地插件"),
            &prepared,
        );
        assert!(rank.is_none());
    }
}
