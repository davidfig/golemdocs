//! Model calls for the AI chat (docs/ai-chat.md). The page is the live website: WebKit won't let it reach `localhost`, and an API
//! key must never be readable by its code. So the shell makes every call.
//!
//! - A **provider** is an endpoint the person set up: Anthropic, or an OpenAI-compatible address (Jan, Ollama, another cloud). The
//!   list is kept in the app's config folder (`llm-providers.json`); it holds no secrets.
//! - Its **key** is kept in the system Keychain, under the provider's id, and is bound to the provider's address: changing the
//!   address forgets the key unless a new one comes with it, so page code can't send a stored key somewhere else. No command
//!   returns a key.
//! - **Addresses** are Anthropic's own, any `https` address, or `http` on this computer only (a local runtime).
//! - A **request** streams its response to the page line by line through a Tauri channel, and can be cancelled by its id.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::sync::Mutex;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

const PROVIDERS_FILE: &str = "llm-providers.json";
const ANTHROPIC_BASE: &str = "https://api.anthropic.com";
const ANTHROPIC_VERSION: &str = "2023-06-01";
/// The longest error body passed back to the page.
const MAX_ERROR: usize = 2000;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Anthropic,
    Openai,
}

/// A provider as it is kept on disk (no key).
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct Stored {
    id: String,
    kind: Kind,
    label: String,
    base_url: String,
}

/// A provider as the page sees it.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    id: String,
    kind: Kind,
    label: String,
    base_url: String,
    has_key: bool,
}

/// What the page sends to add or change a provider. `key`: a new key (`Some("")` forgets it; `None` keeps it, if the address is
/// unchanged).
#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInput {
    id: Option<String>,
    kind: Kind,
    label: String,
    base_url: Option<String>,
    key: Option<String>,
}

/// The requests running now, by the id the page gave each, so Stop can end one.
#[derive(Default)]
pub struct Requests {
    /// How to stop each (the task's abort handle, kept without naming tokio's type).
    running: Mutex<HashMap<String, Box<dyn Fn() + Send>>>,
    client: Mutex<Option<reqwest::Client>>,
}

impl Requests {
    fn client(&self) -> Result<reqwest::Client, String> {
        let mut client = self.client.lock().unwrap();
        if client.is_none() {
            // reqwest is built without a crypto provider of its own: use ring, as the updater does (installing it twice is fine).
            let _ = rustls::crypto::ring::default_provider().install_default();
            *client = Some(
                reqwest::Client::builder()
                    .connect_timeout(Duration::from_secs(15))
                    .read_timeout(Duration::from_secs(300))
                    .build()
                    .map_err(|e| e.to_string())?,
            );
        }
        Ok(client.clone().unwrap())
    }
}

// --- Addresses ----------------------------------------------------------------------------------------------------------------

/// The address a provider of this kind may use, cleaned up: no trailing slash, no user name or password, no query.
fn checked_base(kind: Kind, base: Option<&str>) -> Result<String, String> {
    if kind == Kind::Anthropic {
        return Ok(ANTHROPIC_BASE.to_string());
    }
    let raw = base.unwrap_or("").trim();
    let url = reqwest::Url::parse(raw).map_err(|_| format!("Not a web address: {raw}"))?;
    if !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
        return Err("The address can't have a user name, password, query or fragment".into());
    }
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]" | "::1"));
    match url.scheme() {
        "https" => {}
        "http" if local => {}
        "http" => return Err("Use https, or http only for a model on this computer (localhost)".into()),
        _ => return Err("Use an http or https address".into()),
    }
    Ok(url.as_str().trim_end_matches('/').to_string())
}

fn endpoint(kind: Kind, base: &str, what: &str) -> String {
    match (kind, what) {
        (Kind::Anthropic, "chat") => format!("{base}/v1/messages"),
        (Kind::Anthropic, _) => format!("{base}/v1/models"),
        (Kind::Openai, "chat") => format!("{base}/chat/completions"),
        (Kind::Openai, _) => format!("{base}/models"),
    }
}

// --- Keys ---------------------------------------------------------------------------------------------------------------------

#[cfg(target_vendor = "apple")]
mod keys {
    use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};
    const SERVICE: &str = "com.golemdocs.desktop.llm";
    pub fn get(id: &str) -> Option<String> {
        get_generic_password(SERVICE, id).ok().and_then(|b| String::from_utf8(b).ok())
    }
    pub fn set(id: &str, key: &str) -> Result<(), String> {
        set_generic_password(SERVICE, id, key.as_bytes()).map_err(|e| e.to_string())
    }
    pub fn forget(id: &str) {
        let _ = delete_generic_password(SERVICE, id);
    }
}

/// No key store yet on Windows and Linux: providers without keys (a local runtime) still work.
#[cfg(not(target_vendor = "apple"))]
mod keys {
    pub fn get(_id: &str) -> Option<String> {
        None
    }
    pub fn set(_id: &str, _key: &str) -> Result<(), String> {
        Err("Keys can't be kept on this system yet".into())
    }
    pub fn forget(_id: &str) {}
}

// --- The list -----------------------------------------------------------------------------------------------------------------

fn read_list(app: &AppHandle) -> Vec<Stored> {
    let Ok(dir) = app.path().app_config_dir() else { return vec![] };
    fs::read_to_string(dir.join(PROVIDERS_FILE)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn write_list(app: &AppHandle, list: &[Stored]) -> Result<(), String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(dir.join(PROVIDERS_FILE), text).map_err(|e| e.to_string())
}

fn shown(s: &Stored) -> Provider {
    Provider { id: s.id.clone(), kind: s.kind, label: s.label.clone(), base_url: s.base_url.clone(), has_key: keys::get(&s.id).is_some() }
}

fn new_id(list: &[Stored]) -> String {
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let mut id = format!("p{stamp:x}");
    while list.iter().any(|p| p.id == id) {
        id.push('x');
    }
    id
}

/// The providers set up on this computer.
#[tauri::command]
pub fn llm_providers(app: AppHandle) -> Vec<Provider> {
    read_list(&app).iter().map(shown).collect()
}

/// Adds a provider (no `id`) or changes one, and returns it.
#[tauri::command]
pub fn llm_provider_save(input: ProviderInput, app: AppHandle) -> Result<Provider, String> {
    let mut list = read_list(&app);
    let base_url = checked_base(input.kind, input.base_url.as_deref())?;
    let label = input.label.trim().chars().take(80).collect::<String>();
    let label = if label.is_empty() { if input.kind == Kind::Anthropic { "Anthropic".to_string() } else { base_url.clone() } } else { label };
    let at = input.id.as_ref().and_then(|id| list.iter().position(|p| &p.id == id));
    let id = match at {
        Some(i) => {
            let was = &list[i];
            // A key belongs to the address it was given for: a new address needs it given again.
            if (was.base_url != base_url || was.kind != input.kind) && input.key.is_none() {
                keys::forget(&was.id);
            }
            list[i] = Stored { id: was.id.clone(), kind: input.kind, label, base_url };
            list[i].id.clone()
        }
        None => {
            let id = new_id(&list);
            list.push(Stored { id: id.clone(), kind: input.kind, label, base_url });
            id
        }
    };
    match input.key.as_deref().map(str::trim) {
        Some("") => keys::forget(&id),
        Some(key) => keys::set(&id, key)?,
        None => {}
    }
    write_list(&app, &list)?;
    Ok(shown(list.iter().find(|p| p.id == id).unwrap()))
}

/// Removes a provider and forgets its key.
#[tauri::command]
pub fn llm_provider_remove(id: String, app: AppHandle) -> Result<(), String> {
    let mut list = read_list(&app);
    list.retain(|p| p.id != id);
    keys::forget(&id);
    write_list(&app, &list)
}

// --- Requests -----------------------------------------------------------------------------------------------------------------

fn request(client: &reqwest::Client, provider: &Stored, what: &str, body: Option<String>) -> reqwest::RequestBuilder {
    let url = endpoint(provider.kind, &provider.base_url, what);
    let mut req = match body {
        Some(body) => client.post(url).header("content-type", "application/json").body(body),
        None => client.get(url),
    };
    let key = keys::get(&provider.id);
    match provider.kind {
        Kind::Anthropic => {
            req = req.header("anthropic-version", ANTHROPIC_VERSION);
            if let Some(key) = key {
                req = req.header("x-api-key", key);
            }
        }
        Kind::Openai => {
            if let Some(key) = key {
                req = req.bearer_auth(key);
            }
        }
    }
    req
}

/// A failed response as the page reads it: `{"status": 401, "body": "..."}` (status 0: it never got an answer).
fn failure(status: u16, body: &str) -> String {
    let body: String = body.chars().take(MAX_ERROR).collect();
    serde_json::json!({ "status": status, "body": body }).to_string()
}

fn find(app: &AppHandle, id: &str) -> Result<Stored, String> {
    read_list(app).into_iter().find(|p| p.id == id).ok_or_else(|| failure(0, "This model provider isn't set up on this computer"))
}

/// The models a provider offers: its `/models` answer, as it came (the page reads it).
#[tauri::command]
pub async fn llm_models(provider: String, app: AppHandle, requests: State<'_, Requests>) -> Result<String, String> {
    let stored = find(&app, &provider)?;
    let response = request(&requests.client()?, &stored, "models", None).send().await.map_err(|e| failure(0, &e.to_string()))?;
    let status = response.status().as_u16();
    let text = response.text().await.map_err(|e| failure(status, &e.to_string()))?;
    if (200..300).contains(&status) { Ok(text) } else { Err(failure(status, &text)) }
}

/// Sends a chat request (`body`: the API's own JSON, built by the page) and streams the response's lines to `on_event` as they
/// come. Returns the HTTP status once the stream ends; a failed one returns its status and body. `id` names it for `llm_cancel`.
#[tauri::command]
pub async fn llm_stream(provider: String, body: String, id: String, on_event: Channel<String>, app: AppHandle, requests: State<'_, Requests>) -> Result<u16, String> {
    let stored = find(&app, &provider)?;
    let builder = request(&requests.client()?, &stored, "chat", Some(body));
    let task = tauri::async_runtime::spawn(async move { stream(builder, &on_event).await });
    let abort = task.inner().abort_handle();
    requests.running.lock().unwrap().insert(id.clone(), Box::new(move || abort.abort()));
    // An aborted task ends with an error: that is Stop.
    let result = task.await.unwrap_or_else(|_| Err(failure(0, "cancelled")));
    requests.running.lock().unwrap().remove(&id);
    result
}

async fn stream(builder: reqwest::RequestBuilder, on_event: &Channel<String>) -> Result<u16, String> {
    let mut response = builder.send().await.map_err(|e| failure(0, &e.to_string()))?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) {
        let text = response.text().await.unwrap_or_default();
        return Err(failure(status, &text));
    }
    // Lines are sent whole: a chunk can end in the middle of one, or of a character.
    let mut pending: Vec<u8> = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| failure(status, &e.to_string()))? {
        pending.extend_from_slice(&chunk);
        while let Some(end) = pending.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = pending.drain(..=end).collect();
            let text = String::from_utf8_lossy(&line).trim_end_matches(['\r', '\n']).to_string();
            if !text.is_empty() {
                on_event.send(text).map_err(|e| failure(status, &e.to_string()))?;
            }
        }
    }
    let rest = String::from_utf8_lossy(&pending).trim().to_string();
    if !rest.is_empty() {
        on_event.send(rest).map_err(|e| failure(status, &e.to_string()))?;
    }
    Ok(status)
}

/// Ends a running request (Stop). Its `llm_stream` returns `cancelled`.
#[tauri::command]
pub fn llm_cancel(id: String, requests: State<'_, Requests>) {
    if let Some(abort) = requests.running.lock().unwrap().remove(&id) {
        abort();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anthropic_always_uses_its_own_address() {
        assert_eq!(checked_base(Kind::Anthropic, Some("https://evil.example")).unwrap(), ANTHROPIC_BASE);
    }

    #[test]
    fn local_http_and_any_https_are_allowed() {
        assert_eq!(checked_base(Kind::Openai, Some("http://localhost:1337/v1/")).unwrap(), "http://localhost:1337/v1");
        assert_eq!(checked_base(Kind::Openai, Some("http://127.0.0.1:11434/v1")).unwrap(), "http://127.0.0.1:11434/v1");
        assert_eq!(checked_base(Kind::Openai, Some("https://api.example.com/v1")).unwrap(), "https://api.example.com/v1");
    }

    #[test]
    fn plain_http_elsewhere_and_odd_addresses_are_refused() {
        assert!(checked_base(Kind::Openai, Some("http://192.168.1.5:1337/v1")).is_err());
        assert!(checked_base(Kind::Openai, Some("http://example.com/v1")).is_err());
        assert!(checked_base(Kind::Openai, Some("https://user:pw@example.com/v1")).is_err());
        assert!(checked_base(Kind::Openai, Some("https://example.com/v1?x=1")).is_err());
        assert!(checked_base(Kind::Openai, Some("file:///etc/passwd")).is_err());
        assert!(checked_base(Kind::Openai, Some("not a url")).is_err());
    }

    #[test]
    fn endpoints_follow_the_kind() {
        assert_eq!(endpoint(Kind::Anthropic, ANTHROPIC_BASE, "chat"), "https://api.anthropic.com/v1/messages");
        assert_eq!(endpoint(Kind::Openai, "http://localhost:1337/v1", "chat"), "http://localhost:1337/v1/chat/completions");
        assert_eq!(endpoint(Kind::Openai, "http://localhost:1337/v1", "models"), "http://localhost:1337/v1/models");
    }

    /// Needs the network (run with `--ignored`): the client's TLS works (the crypto provider comes from the updater's rustls), and
    /// Anthropic answers a request without a key with 401.
    #[test]
    #[ignore]
    fn reaches_anthropic_over_tls() {
        let requests = Requests::default();
        let client = requests.client().unwrap();
        let stored = Stored { id: "test-no-key".into(), kind: Kind::Anthropic, label: "t".into(), base_url: ANTHROPIC_BASE.into() };
        let status = tauri::async_runtime::block_on(async { request(&client, &stored, "models", None).send().await.map(|r| r.status().as_u16()) }).unwrap();
        assert_eq!(status, 401);
    }

    #[test]
    fn failures_are_json_the_page_can_read() {
        let v: serde_json::Value = serde_json::from_str(&failure(401, "bad key")).unwrap();
        assert_eq!(v["status"], 401);
        assert_eq!(v["body"], "bad key");
    }
}
