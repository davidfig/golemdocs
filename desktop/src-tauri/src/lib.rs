// The menu bar and the self-updater are desktop only (the phone apps are updated through the App Store and Play). The
// vault is on desktop (a folder the person chooses) and on iOS (the app's iCloud Drive folder, see icloud.rs).
#[cfg(desktop)]
mod link;
#[cfg(desktop)]
mod llm;
#[cfg(desktop)]
mod menu;
#[cfg(desktop)]
mod print;
#[cfg(desktop)]
mod update;
#[cfg(desktop)]
mod web;
#[cfg(desktop)]
mod window_buttons;
mod icloud;
mod incoming;
#[cfg(any(desktop, target_os = "ios"))]
mod log;
#[cfg(any(desktop, target_os = "ios"))]
mod media;
#[cfg(any(desktop, target_os = "ios"))]
mod vault;

#[cfg(any(desktop, target_os = "ios"))]
use tauri::Manager;
#[cfg(desktop)]
use tauri::Emitter;

/// The window-state plugin only writes to disk on a clean quit, so a crash, a force-quit or a `tauri dev` restart forgets
/// where the window was. Also save half a second after the window stops moving or resizing.
#[cfg(desktop)]
fn save_window_state_on_change(window: &tauri::WebviewWindow) {
    use std::{sync::mpsc, thread, time::Duration};
    use tauri_plugin_window_state::{AppHandleExt, StateFlags};
    let (changed, changes) = mpsc::channel();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)) {
            let _ = changed.send(());
        }
    });
    let app = window.app_handle().clone();
    thread::spawn(move || {
        while changes.recv().is_ok() {
            while changes.recv_timeout(Duration::from_millis(500)).is_ok() {}
            let _ = app.save_window_state(StateFlags::all());
        }
    });
}

/// The player's requests for a vault file (media.rs), answered off the main thread: a read of a few megabytes must not hold up the window.
#[cfg(any(desktop, target_os = "ios"))]
fn serve_media(ctx: tauri::UriSchemeContext<'_, tauri::Wry>, request: tauri::http::Request<Vec<u8>>, responder: tauri::UriSchemeResponder) {
    let app = ctx.app_handle().clone();
    std::thread::spawn(move || {
        let token = app.state::<media::MediaToken>().0.clone();
        responder.respond(media::serve(&app.state::<vault::Vault>(), &token, &request));
    });
}

#[cfg(desktop)]
fn builder() -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Reopen the window where and at the size the person last left it.
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(vault::Vault::default())
        .manage(media::MediaToken::default())
        .register_asynchronous_uri_scheme_protocol(media::SCHEME, serve_media)
        // golemdocs:// links and Markdown files opened with the app (link.rs); a file from outside the vault comes in as on a phone.
        .manage(link::Links::default())
        .manage(incoming::Incoming::default())
        // The AI chat's model calls (llm.rs).
        .manage(llm::Requests::default())
        // The Mac window's buttons, centred in the page's top row (window_buttons.rs).
        .manage(window_buttons::WindowButtons::default())
        // A click in the native menu bar goes to the page, which knows what each item does.
        .on_menu_event(|app, event| {
            let _ = app.emit("native-menu", event.id().0.clone());
        })
        .setup(|app| {
            app.state::<vault::Vault>().restore(app.handle());
            if let Some(window) = app.get_webview_window("main") {
                save_window_state_on_change(&window);
                window_buttons::follow(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vault::vault_root,
            vault::vault_choose,
            vault::vault_use_default,
            vault::vault_forget,
            vault::vault_reveal,
            vault::vault_reveal_item,
            vault::vault_check,
            vault::vault_open_privacy,
            vault::vault_scan,
            vault::vault_read,
            vault::vault_write,
            vault::vault_remove,
            vault::vault_read_base64,
            vault::vault_write_base64,
            vault::vault_folders,
            vault::vault_make_folder,
            vault::vault_remove_folder,
            vault::vault_set_times,
            vault::vault_downloaded,
            media::vault_media_url,
            log::app_log,
            menu::set_native_menu,
            print::print_open_pdf,
            update::update_check,
            update::update_install,
            link::link_pending,
            link::clipboard_write_text,
            link::link_open_external,
            incoming::incoming_pending,
            incoming::incoming_read,
            incoming::incoming_done,
            llm::llm_providers,
            llm::llm_provider_save,
            llm::llm_provider_remove,
            llm::llm_models,
            llm::llm_stream,
            llm::llm_cancel,
            llm::ollama_status,
            llm::ollama_request,
            llm::ollama_pull,
            llm::ollama_open_download,
            web::web_fetch,
            window_buttons::window_buttons_center,
        ])
}

// A phone has the vault (in iCloud, with nothing to choose) but not the menu bar or the updater.
#[cfg(target_os = "ios")]
fn builder() -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
        .manage(vault::Vault::default())
        .manage(media::MediaToken::default())
        .register_asynchronous_uri_scheme_protocol(media::SCHEME, serve_media)
        .manage(incoming::Incoming::default())
        .setup(|app| {
            // Without iCloud the vault stays unset and the page shows no folder; the documents are still in the account.
            let _ = app.state::<vault::Vault>().use_icloud(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vault::vault_root,
            vault::vault_check,
            vault::vault_scan,
            vault::vault_read,
            vault::vault_write,
            vault::vault_remove,
            vault::vault_read_base64,
            vault::vault_write_base64,
            vault::vault_folders,
            vault::vault_make_folder,
            vault::vault_remove_folder,
            vault::vault_set_times,
            media::vault_media_url,
            log::app_log,
            incoming::incoming_pending,
            incoming::incoming_read,
            incoming::incoming_done,
        ])
}

#[cfg(all(mobile, not(target_os = "ios")))]
fn builder() -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = builder().build(tauri::generate_context!()).expect("error while building GolemDocs");
    app.run(|_app, _event| {
        // Files opened in the iPhone or iPad app (see incoming.rs).
        #[cfg(target_os = "ios")]
        if let tauri::RunEvent::Opened { urls } = _event {
            incoming::opened(_app, urls);
        }
        // golemdocs:// links and files opened with the Mac app (see link.rs).
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            link::opened(_app, urls);
        }
    });
}
