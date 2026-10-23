#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ai;
mod credentials;

use tauri::{WebviewUrl, WebviewWindowBuilder};

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            // credentials
            credentials::get_credentials,
            credentials::save_credentials,
            credentials::clear_credentials,
            credentials::has_credentials,
            // api key
            credentials::save_api_key,
            credentials::get_api_key,
            credentials::clear_api_key,
            // ai
            ai::ask_ai,
        ])
        .setup(|app| {
            let injection = include_str!("../injection/autologin.js");

            WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::External(
                    "https://vtopcc.vit.ac.in/vtop/open/page".parse().unwrap(),
                ),
            )
            .title("VToPCC")
            .inner_size(1280.0, 860.0)
            .min_inner_size(800.0, 600.0)
            .initialization_script(injection)
            .user_agent(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) \
                 AppleWebKit/537.36 (KHTML, like Gecko) \
                 Chrome/120.0.0.0 Safari/537.36",
            )
            .build()?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
