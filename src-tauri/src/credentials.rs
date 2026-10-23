use keyring::Entry;
use serde::{Deserialize, Serialize};

const SERVICE: &str = "VToPCC";
const USER: &str = "vtop-user";

#[derive(Serialize, Deserialize, Clone)]
pub struct Credentials {
    pub username: String,
    pub password: String,
}

fn entry() -> Result<Entry, keyring::Error> {
    Entry::new(SERVICE, USER)
}

#[tauri::command]
pub fn get_credentials() -> Option<Credentials> {
    let data = entry().ok()?.get_password().ok()?;
    serde_json::from_str(&data).ok()
}

#[tauri::command]
pub fn save_credentials(username: String, password: String) -> bool {
    let creds = Credentials { username, password };
    let Ok(data) = serde_json::to_string(&creds) else {
        return false;
    };
    entry().and_then(|e| e.set_password(&data)).is_ok()
}

#[tauri::command]
pub fn clear_credentials() -> bool {
    let _ = entry().and_then(|e| e.delete_credential());
    true
}

#[tauri::command]
pub fn has_credentials() -> bool {
    entry()
        .and_then(|e| e.get_password())
        .map(|p| !p.is_empty())
        .unwrap_or(false)
}
