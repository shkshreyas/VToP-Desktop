use keyring::Entry;
use serde::{Deserialize, Serialize};

const SERVICE: &str = "VToPCC";
const CRED_USER: &str = "vtop-credentials";
const APIKEY_USER: &str = "vtop-apikey";

#[derive(Serialize, Deserialize, Clone)]
pub struct Credentials {
    pub username: String,
    pub password: String,
}

fn cred_entry() -> Result<Entry, keyring::Error> {
    Entry::new(SERVICE, CRED_USER)
}

fn apikey_entry() -> Result<Entry, keyring::Error> {
    Entry::new(SERVICE, APIKEY_USER)
}

// ── Credential commands ────────────────────────────────────────────────────────

#[tauri::command]
pub fn get_credentials() -> Option<Credentials> {
    let data = cred_entry().ok()?.get_password().ok()?;
    serde_json::from_str(&data).ok()
}

#[tauri::command]
pub fn save_credentials(username: String, password: String) -> bool {
    let creds = Credentials { username, password };
    let Ok(data) = serde_json::to_string(&creds) else {
        return false;
    };
    cred_entry().and_then(|e| e.set_password(&data)).is_ok()
}

#[tauri::command]
pub fn clear_credentials() -> bool {
    let _ = cred_entry().and_then(|e| e.delete_credential());
    true
}

#[tauri::command]
pub fn has_credentials() -> bool {
    cred_entry()
        .and_then(|e| e.get_password())
        .map(|p| !p.is_empty())
        .unwrap_or(false)
}

// ── API key commands ───────────────────────────────────────────────────────────

#[tauri::command]
pub fn save_api_key(provider: String, key: String) -> bool {
    let payload = format!("{}:{}", provider, key);
    apikey_entry()
        .and_then(|e| e.set_password(&payload))
        .is_ok()
}

#[tauri::command]
pub fn get_api_key() -> Option<serde_json::Value> {
    let raw = apikey_entry().ok()?.get_password().ok()?;
    // format: "provider:key"
    let (provider, key) = raw.split_once(':')?;
    Some(serde_json::json!({ "provider": provider, "key": key }))
}

#[tauri::command]
pub fn clear_api_key() -> bool {
    let _ = apikey_entry().and_then(|e| e.delete_credential());
    true
}
