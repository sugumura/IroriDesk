//! Query Explain（runQuery の explainOptions）の結果を、画面に出しやすい形にする

use serde::Serialize;
use serde_json::Value;

/// クエリの計画と、実行したときの統計
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryExplain {
    /// true ならクエリを実行した結果（統計あり）。false なら計画だけ
    pub analyzed: bool,
    /// クエリが使うインデックス
    pub indexes_used: Vec<IndexUsed>,
    /// 実行したときの統計（計画だけのときは None）
    pub stats: Option<ExecutionStats>,
    /// Firestore が返した explainMetrics そのまま（形式は今後変わることがある）
    pub raw: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexUsed {
    /// `Collection` または `Collection group`
    pub query_scope: Option<String>,
    /// `(category ASC, __name__ ASC)` のような、インデックスのフィールドと向き
    pub properties: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionStats {
    pub results_returned: Option<u64>,
    /// 課金される読み取りの回数
    pub read_operations: Option<u64>,
    pub execution_duration_ms: Option<f64>,
    pub index_entries_scanned: Option<u64>,
    pub documents_scanned: Option<u64>,
}

/// REST は camelCase、ドキュメントの例は snake_case なので、どちらの名前でも読む
fn get<'a>(v: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    keys.iter().find_map(|k| v.get(k))
}

/// int64 は文字列で返る。数値で返っても読めるようにする
fn as_u64(v: &Value) -> Option<u64> {
    match v {
        Value::String(s) => s.parse().ok(),
        Value::Number(n) => n.as_u64(),
        _ => None,
    }
}

/// `"0.026139s"` のような protobuf の Duration をミリ秒にする
fn duration_ms(v: &Value) -> Option<f64> {
    let secs: f64 = v.as_str()?.strip_suffix('s')?.parse().ok()?;
    Some(secs * 1000.0)
}

fn as_text(v: &Value) -> Option<String> {
    v.as_str().map(str::to_owned)
}

impl QueryExplain {
    /// runQuery の応答の `explainMetrics` から作る
    pub fn from_metrics(metrics: Value) -> Self {
        let indexes_used = get(&metrics, &["planSummary", "plan_summary"])
            .and_then(|p| get(p, &["indexesUsed", "indexes_used"]))
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .map(|i| IndexUsed {
                        query_scope: get(i, &["queryScope", "query_scope"]).and_then(as_text),
                        properties: get(i, &["properties"]).and_then(as_text),
                    })
                    .collect()
            })
            .unwrap_or_default();
        let stats = get(&metrics, &["executionStats", "execution_stats"]).map(|s| {
            let debug = get(s, &["debugStats", "debug_stats"]);
            let debug_u64 = |keys: &[&str]| debug.and_then(|d| get(d, keys)).and_then(as_u64);
            ExecutionStats {
                results_returned: get(s, &["resultsReturned", "results_returned"]).and_then(as_u64),
                read_operations: get(s, &["readOperations", "read_operations"]).and_then(as_u64),
                execution_duration_ms: get(s, &["executionDuration", "execution_duration"])
                    .and_then(duration_ms),
                // ドキュメントによって名前が違う（index_entries_scanned / indexes_entries_scanned）
                index_entries_scanned: debug_u64(&[
                    "index_entries_scanned",
                    "indexes_entries_scanned",
                    "indexEntriesScanned",
                ]),
                documents_scanned: debug_u64(&["documents_scanned", "documentsScanned"]),
            }
        });
        Self {
            analyzed: stats.is_some(),
            indexes_used,
            stats,
            raw: metrics,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_plan_and_stats() {
        let e = QueryExplain::from_metrics(json!({
            "planSummary": {
                "indexesUsed": [
                    { "queryScope": "Collection", "properties": "(category ASC, __name__ ASC)" }
                ]
            },
            "executionStats": {
                "resultsReturned": "1200",
                "executionDuration": "0.026139s",
                "readOperations": "1200",
                "debugStats": {
                    "index_entries_scanned": "1200",
                    "documents_scanned": "1200",
                    "billing_details": { "documents_billable": "1200" }
                }
            }
        }));
        assert!(e.analyzed);
        assert_eq!(
            e.indexes_used,
            vec![IndexUsed {
                query_scope: Some("Collection".into()),
                properties: Some("(category ASC, __name__ ASC)".into()),
            }]
        );
        let s = e.stats.unwrap();
        assert_eq!(s.results_returned, Some(1200));
        assert_eq!(s.read_operations, Some(1200));
        assert!((s.execution_duration_ms.unwrap() - 26.139).abs() < 1e-9);
        assert_eq!(s.index_entries_scanned, Some(1200));
        assert_eq!(s.documents_scanned, Some(1200));
    }

    #[test]
    fn plan_only_has_no_stats() {
        let e = QueryExplain::from_metrics(json!({
            "planSummary": { "indexesUsed": [{ "queryScope": "Collection group", "properties": "(a DESC)" }] }
        }));
        assert!(!e.analyzed);
        assert!(e.stats.is_none());
        assert_eq!(e.indexes_used.len(), 1);
    }

    #[test]
    fn reads_snake_case_and_missing_fields() {
        let e = QueryExplain::from_metrics(json!({
            "plan_summary": { "indexes_used": [{ "query_scope": "Collection" }] },
            "execution_stats": {
                "results_returned": 3,
                "debug_stats": { "indexes_entries_scanned": "7" }
            }
        }));
        assert_eq!(e.indexes_used[0].query_scope.as_deref(), Some("Collection"));
        assert_eq!(e.indexes_used[0].properties, None);
        let s = e.stats.unwrap();
        assert_eq!(s.results_returned, Some(3));
        assert_eq!(s.read_operations, None);
        assert_eq!(s.execution_duration_ms, None);
        assert_eq!(s.index_entries_scanned, Some(7));

        let empty = QueryExplain::from_metrics(json!({}));
        assert!(empty.indexes_used.is_empty());
        assert!(empty.stats.is_none());
    }
}
