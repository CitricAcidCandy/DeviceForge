// 只识别 HiDumper 指定 PID 的表格。整机 Total 和其他进程行都不是应用 CPU。
pub(super) fn cpu(text: &str, pid: u32) -> Option<f64> {
    let mut lines = text.lines().skip_while(|line| {
        !line
            .split_ascii_whitespace()
            .take(3)
            .eq(["PID", "Total", "Usage"])
    });
    lines.next()?;
    let mut rows = lines.filter_map(|line| {
        let mut fields = line.split_ascii_whitespace();
        (fields.next()?.parse::<u32>().ok()? == pid).then_some(fields)
    });
    let mut row = rows.next()?;
    if rows.next().is_some() {
        return None;
    }
    let value = row.next()?.strip_suffix('%')?.parse::<f64>().ok()?;
    (value.is_finite() && value >= 0.).then_some(value)
}

pub(super) fn pss(text: &str) -> Option<f64> {
    let mut lines = text.lines().map(str::trim).filter(|line| !line.is_empty());
    lines.find(|line| line.split_ascii_whitespace().next() == Some("Pss"))?;
    if lines.next()?.split_ascii_whitespace().next()? != "Total"
        || !lines
            .next()?
            .split_ascii_whitespace()
            .take(3)
            .eq(["(", "kB", ")"])
    {
        return None;
    }
    let mut totals = lines.filter_map(|line| {
        let mut fields = line.split_ascii_whitespace();
        if fields.next()? != "Total" {
            return None;
        }
        // Total Ashmem 等后续小节不属于主表。
        fields.next()?.parse::<u64>().ok()
    });
    let kib = totals.next()?;
    totals.next().is_none().then_some(kib as f64 / 1024.)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn process_usage_can_exceed_one_core_and_never_uses_system_total() {
        let table = "Total: 3.80%\nPID  Total Usage  User Space  Kernel Space  Name\n1 0.00% 0% 0% init\n42 125.50% 100% 25.5% com.demo\n";
        assert_eq!(cpu(table, 42), Some(125.5));
        assert_eq!(cpu(table, 1), Some(0.));
        assert_eq!(cpu(table, 2), None);
        assert_eq!(cpu(&format!("{table}42 9%"), 42), None);
        for bad in ["NaN%", "inf%", "-1%", "0.25"] {
            assert_eq!(cpu(&table.replace("125.50%", bad), 42), None);
        }
    }

    #[test]
    fn memory_requires_pss_total_in_kb() {
        let table = "Pss Shared Private\nTotal Clean Dirty\n( kB ) ( kB ) ( kB )\nGL 7 2 1\nTotal 92998 99204 23452\nTotal Ashmem:144 kB";
        assert_eq!(pss(table), Some(92998. / 1024.));
        assert_eq!(pss(&table.replace("Pss", "Rss")), None);
        assert_eq!(pss(&table.replace("kB", "MB")), None);
        assert_eq!(pss(&format!("{table}\nTotal 8 9 0")), None);
        assert_eq!(pss("Permission denied"), None);
    }
}
