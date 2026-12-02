#[macro_use]
mod i18n;
mod auth;
mod connection;
mod error;
mod export;
mod firebase_auth;
mod firestore;
mod gcloud;
mod mcp;
mod menu;

use std::sync::{Arc, RwLock};

use auth::{AdcTokenSource, TokenSource};
use connection::ConnectionConfig;
use error::AppResult;
use firebase_auth::{AuthClient, DisplayUser, LookupKind, UserPage};
use firestore::document::{DisplayDocument, DocumentPage, QueryResult};
use firestore::explain::QueryExplain;
use firestore::query::QuerySpec;
use firestore::{FirestoreApi, RestClient};

pub(crate) struct AppState {
    http: reqwest::Client,
    /// 再読み込みで作り直せるよう差し替え可能にしておく
    adc: RwLock<Arc<AdcTokenSource>>,
    gcloud_tokens: Arc<gcloud::GcloudTokenCache>,
}

impl AppState {
    pub(crate) fn new() -> Self {
        Self {
            http: firestore::build_http_client(),
            adc: RwLock::new(Arc::default()),
            gcloud_tokens: Arc::default(),
        }
    }

    /// 接続にアカウントが指定されていれば gcloud、なければ ADC
    fn production_tokens(&self, conn: &ConnectionConfig) -> Arc<dyn TokenSource> {
        match conn.account() {
            Some(account) => Arc::new(gcloud::GcloudTokenSource {
                account: account.to_owned(),
                cache: self.gcloud_tokens.clone(),
            }),
            None => self.adc.read().expect("adc lock").clone(),
        }
    }

    pub(crate) fn client(&self, conn: &ConnectionConfig) -> AppResult<RestClient> {
        RestClient::from_connection(conn, self.http.clone(), self.production_tokens(conn))
    }

    pub(crate) fn auth_client(&self, conn: &ConnectionConfig) -> AppResult<AuthClient> {
        AuthClient::from_connection(conn, self.http.clone(), self.production_tokens(conn))
    }
}

/// `parentPath` が空ならルートコレクション、ドキュメントパスならそのサブコレクション
#[tauri::command]
async fn list_collection_ids(
    state: tauri::State<'_, AppState>,
    connection: ConnectionConfig,
    parent_path: Option<String>,
) -> AppResult<Vec<String>> {
    state
        .client(&connection)?
        .list_collection_ids(parent_path.as_deref().unwrap_or(""))
        .await
}

#[tauri::command]
async fn get_document(
    state: tauri::State<'_, AppState>,
    connection: ConnectionConfig,
    path: String,
) -> AppResult<DisplayDocument> {
    state.client(&connection)?.get_document(&path).await
}

#[tauri::command]
async fn list_documents(
    state: tauri::State<'_, AppState>,
    connection: ConnectionConfig,
    collection_path: String,
    page_size: u32,
    page_token: Option<String>,
) -> AppResult<DocumentPage> {
    state
        .client(&connection)?
        .list_documents(&collection_path, page_size, page_token.as_deref())
        .await
}

#[tauri::command]
async fn run_query(
    state: tauri::State<'_, AppState>,
    connection: ConnectionConfig,
    spec: QuerySpec,
) -> AppResult<QueryResult> {
    state.client(&connection)?.run_query(&spec).await
}

/// クエリを実行せずに、計画（使うインデックス）だけを取得する
#[tauri::command]
async fn explain_query(
    state: tauri::State<'_, AppState>,
    connection: ConnectionConfig,
    spec: QuerySpec,
) -> AppResult<QueryExplain> {
    state.client(&connection)?.explain_query(&spec).await
}

#[tauri::command]
async fn count_documents(
    state: tauri::State<'_, AppState>,
    connection: ConnectionConfig,
    spec: QuerySpec,
) -> AppResult<u64> {
    state.client(&connection)?.count(&spec).await
}

#[tauri::command]
async fn list_indexes(
    state: tauri::State<'_, AppState>,
    connection: ConnectionConfig,
    collection_id: String,
) -> AppResult<firestore::indexes::CollectionIndexes> {
    state
        .client(&connection)?
        .list_indexes(&collection_id)
        .await
}

#[tauri::command]
async fn list_auth_users(
    state: tauri::State<'_, AppState>,
    connection: ConnectionConfig,
    page_size: u32,
    page_token: Option<String>,
) -> AppResult<UserPage> {
    state
        .auth_client(&connection)?
        .list_users(page_size, page_token.as_deref())
        .await
}

#[tauri::command]
async fn lookup_auth_users(
    state: tauri::State<'_, AppState>,
    connection: ConnectionConfig,
    kind: LookupKind,
    value: String,
) -> AppResult<Vec<DisplayUser>> {
    state.auth_client(&connection)?.lookup(kind, &value).await
}

#[tauri::command]
async fn list_gcloud_accounts() -> AppResult<Vec<gcloud::GcloudAccount>> {
    gcloud::list_accounts().await
}

/// ブラウザで Google にログインして gcloud にアカウントを追加する（account 指定で再ログイン）
#[tauri::command]
async fn gcloud_login(
    state: tauri::State<'_, AppState>,
    account: Option<String>,
) -> AppResult<Vec<gcloud::GcloudAccount>> {
    gcloud::login(account.as_deref()).await?;
    state.gcloud_tokens.clear().await;
    gcloud::list_accounts().await
}

/// ADC の読み直しと、gcloud のトークンキャッシュの破棄（アカウントを切り替えたとき用）
#[tauri::command]
async fn reload_credentials(state: tauri::State<'_, AppState>) -> AppResult<()> {
    *state.adc.write().expect("adc lock") = Arc::default();
    state.gcloud_tokens.clear().await;
    Ok(())
}

/// 旧名（Firestore Viewer）の識別子で保存された設定を、初回起動時に引き継ぐ
/// ADC をブラウザでログインし直して作り直す。終わったら読み直す
#[tauri::command]
async fn adc_login(state: tauri::State<'_, AppState>) -> AppResult<()> {
    gcloud::adc_login().await?;
    *state.adc.write().expect("adc lock") = Arc::default();
    state.gcloud_tokens.clear().await;
    Ok(())
}

/// 接続の認証の状態（画面の「接続の状態」用）。トークンそのものは返さない
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct TokenStatus {
    /// "adc" / "gcloud" / "emulator"
    source: &'static str,
    account: Option<String>,
    /// アクセストークンの残り秒数（自動で更新されるため、切れても接続は続く）
    expires_in_secs: Option<i64>,
}

#[tauri::command]
async fn token_status(
    state: tauri::State<'_, AppState>,
    connection: ConnectionConfig,
) -> AppResult<TokenStatus> {
    if connection.kind == connection::ConnectionKind::Emulator {
        return Ok(TokenStatus {
            source: "emulator",
            account: None,
            expires_in_secs: None,
        });
    }
    let token = state.production_tokens(&connection).bearer_token().await?;
    // Google のトークン情報のエンドポイントで残り時間を確かめる（トークンは Google にだけ送る）
    let info: serde_json::Value = state
        .http
        .post("https://oauth2.googleapis.com/tokeninfo")
        // アクセストークンは URL で安全な文字だけでできている
        .header(
            reqwest::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        )
        .body(format!("access_token={token}"))
        .send()
        .await?
        .json()
        .await?;
    let expires_in_secs = info.get("expires_in").and_then(|v| match v {
        serde_json::Value::String(s) => s.parse().ok(),
        serde_json::Value::Number(n) => n.as_i64(),
        _ => None,
    });
    Ok(TokenStatus {
        source: if connection.account().is_some() {
            "gcloud"
        } else {
            "adc"
        },
        account: connection.account().map(str::to_owned).or_else(|| {
            info.get("email")
                .and_then(|v| v.as_str())
                .map(str::to_owned)
        }),
        expires_in_secs,
    })
}

/// 設定で指定した gcloud の場所を反映する（空なら自動で探す）。トークンのキャッシュは捨てる
#[tauri::command]
async fn set_gcloud_path(path: Option<String>, state: tauri::State<'_, AppState>) -> AppResult<()> {
    let path = path
        .map(|p| p.trim().to_owned())
        .filter(|p| !p.is_empty())
        .map(std::path::PathBuf::from);
    gcloud::set_custom_path(path);
    state.gcloud_tokens.clear().await;
    Ok(())
}

/// 使う gcloud の場所とバージョン（設定画面の表示用）
#[tauri::command]
async fn gcloud_status() -> gcloud::GcloudStatus {
    gcloud::status().await
}

/// gcloud の実行ファイルを選ぶダイアログ。キャンセル時は None
#[tauri::command]
async fn pick_gcloud_path(app: tauri::AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_file(move |path| {
        let _ = tx.send(path);
    });
    rx.await
        .ok()
        .flatten()
        .and_then(|p| p.into_path().ok())
        .map(|p| p.display().to_string())
}

/// AI エージェント（MCP）の設定例に出す、このアプリの実行ファイルの場所と記録ファイルの場所
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AgentInfo {
    command: String,
    log_path: Option<String>,
}

#[tauri::command]
fn agent_info() -> AgentInfo {
    AgentInfo {
        command: std::env::current_exe()
            .map(|p| p.display().to_string())
            .unwrap_or_default(),
        log_path: mcp::log::path().map(|p| p.display().to_string()),
    }
}

/// AI エージェントの記録（agent-log.jsonl）をテキストエディタで開く
#[tauri::command]
fn open_agent_log(app: tauri::AppHandle) -> Result<(), String> {
    let path = mcp::log::path().ok_or("no data directory")?;
    if !path.exists() {
        return Err(tr!(
            "まだ記録がありません（AI エージェントがツールを使うと記録されます）",
            "There is no log yet (it is written when an AI agent uses a tool)"
        ));
    }
    // .jsonl は開くアプリが決まっていないことが多いため、テキストエディタを指定して開く
    open_as_text(&app, &path)
}

/// テキストファイルとして開く（macOS はテキストエディット、Windows はメモ帳。それ以外は既定のアプリ）
fn open_as_text(app: &tauri::AppHandle, path: &std::path::Path) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let editor = if cfg!(target_os = "macos") {
        Some("TextEdit")
    } else if cfg!(windows) {
        Some("notepad")
    } else {
        None
    };
    app.opener()
        .open_path(path.to_string_lossy(), editor)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_licenses(app: tauri::AppHandle) -> Result<(), String> {
    menu::open_licenses(&app)
}

fn migrate_legacy_settings(app: &tauri::AppHandle) {
    use tauri::Manager;
    const LEGACY_IDENTIFIER: &str = "dev.sugumura.firestore-viewer";
    const SETTINGS_FILE: &str = "settings.json";
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    let target = dir.join(SETTINGS_FILE);
    let Some(legacy) = dir
        .parent()
        .map(|p| p.join(LEGACY_IDENTIFIER).join(SETTINGS_FILE))
    else {
        return;
    };
    if target.exists() || !legacy.exists() {
        return;
    }
    // 失敗しても起動は続ける（既定の設定で動く）
    if std::fs::create_dir_all(&dir).is_ok() {
        let _ = std::fs::copy(&legacy, &target);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// `irori-desk mcp`: 画面を出さずに、AI エージェント向けの MCP サーバーとして標準入出力で動く（docs/MCP.md）
pub fn run_mcp() {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("tokio runtime");
    if let Err(e) = runtime.block_on(mcp::serve()) {
        eprintln!("irori-desk mcp: {e}");
        std::process::exit(1);
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            migrate_legacy_settings(app.handle());
            // macOS ではショートカットをアプリメニューに登録する
            menu::rebuild(app.handle());
            Ok(())
        })
        .on_menu_event(|app, event| menu::on_event(app, event.id().as_ref()))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            list_collection_ids,
            get_document,
            list_documents,
            run_query,
            explain_query,
            list_indexes,
            count_documents,
            export::save_text_file,
            export::open_text_file,
            list_auth_users,
            lookup_auth_users,
            list_gcloud_accounts,
            gcloud_login,
            reload_credentials,
            set_gcloud_path,
            adc_login,
            token_status,
            gcloud_status,
            pick_gcloud_path,
            open_licenses,
            agent_info,
            open_agent_log,
            i18n::set_locale
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
