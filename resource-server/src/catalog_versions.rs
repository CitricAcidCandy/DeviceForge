use std::{cmp::Ordering, collections::HashMap};

use semver::Version;

use crate::{MarketEntry, shared_configs::is_shared};

/// 正式语义版本优先于预发布，预发布优先于旧格式；平局按原字符串确定顺序。
pub(crate) fn compare_catalog_versions(left: &str, right: &str) -> Ordering {
    let parsed_left = Version::parse(left).ok();
    let parsed_right = Version::parse(right).ok();
    let priority = |version: &Option<Version>| match version {
        Some(version) if version.pre.is_empty() => 2,
        Some(_) => 1,
        None => 0,
    };
    priority(&parsed_left)
        .cmp(&priority(&parsed_right))
        .then_with(|| match (parsed_left, parsed_right) {
            (Some(left), Some(right)) => left.cmp_precedence(&right),
            _ => compare_legacy_versions(left.as_bytes(), right.as_bytes()),
        })
        .then_with(|| left.cmp(right))
}

/// 只处理已经通过筛选的条目，保留各 ID 首次出现的位置，不改动历史记录。
pub(crate) fn select_latest_versions(entries: Vec<MarketEntry>) -> Vec<MarketEntry> {
    let mut positions = HashMap::<String, usize>::new();
    let mut selected = Vec::<MarketEntry>::new();
    for entry in entries {
        if let Some(&position) = positions.get(&entry.id) {
            let current = &selected[position];
            // Shared configs use the same SemVer head for reads and optimistic writes.
            // Other catalog resources still prefer stable releases over prereleases.
            let newer = if is_shared(&entry)
                && is_shared(current)
                && let (Ok(left), Ok(right)) = (
                    Version::parse(&entry.version),
                    Version::parse(&current.version),
                ) {
                left.cmp_precedence(&right)
            } else {
                compare_catalog_versions(&entry.version, &current.version)
            };
            if newer.is_gt() {
                selected[position] = entry;
            }
        } else {
            positions.insert(entry.id.clone(), selected.len());
            selected.push(entry);
        }
    }
    selected
}

fn compare_legacy_versions(mut left: &[u8], mut right: &[u8]) -> Ordering {
    while let (Some(&left_first), Some(&right_first)) = (left.first(), right.first()) {
        let order = if left_first.is_ascii_digit() && right_first.is_ascii_digit() {
            let left_end = left.iter().take_while(|byte| byte.is_ascii_digit()).count();
            let right_end = right
                .iter()
                .take_while(|byte| byte.is_ascii_digit())
                .count();
            // 去掉前导零后比较长度与字节，不转换整数，避免长数字溢出。
            let significant = |digits: &[u8]| {
                digits
                    .iter()
                    .position(|byte| *byte != b'0')
                    .unwrap_or(digits.len())
            };
            let left_digits = &left[significant(&left[..left_end])..left_end];
            let right_digits = &right[significant(&right[..right_end])..right_end];
            let order = left_digits
                .len()
                .cmp(&right_digits.len())
                .then_with(|| left_digits.cmp(right_digits));
            left = &left[left_end..];
            right = &right[right_end..];
            order
        } else {
            left = &left[1..];
            right = &right[1..];
            left_first.cmp(&right_first)
        };
        if order != Ordering::Equal {
            return order;
        }
    }
    left.len().cmp(&right.len())
}

#[cfg(test)]
#[path = "catalog_versions_tests.rs"]
mod tests;
