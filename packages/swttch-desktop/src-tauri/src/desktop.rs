#![cfg_attr(
    all(target_os = "windows", not(debug_assertions)),
    windows_subsystem = "windows"
)]

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    Manager,
};
use tokio::sync::oneshot;
struct HostShutdown(Mutex<Option<oneshot::Sender<()>>>);
struct NativeHost(Arc<swttch_desktop_host::service::Service>);
fn trace_native_drop(scope: &str, event: &tauri::DragDropEvent) {
    if std::env::var_os("SWTTCH_NATIVE_DROP_TRACE").is_none() {
        return;
    }
    match event {
        tauri::DragDropEvent::Enter { paths, position } => {
            eprintln!("NATIVE_DROP:{scope}:enter:{}:{position:?}", paths.len())
        }
        tauri::DragDropEvent::Drop { paths, position } => {
            eprintln!("NATIVE_DROP:{scope}:drop:{}:{position:?}", paths.len())
        }
        tauri::DragDropEvent::Over { position } => {
            eprintln!("NATIVE_DROP:{scope}:over:{position:?}")
        }
        tauri::DragDropEvent::Leave => eprintln!("NATIVE_DROP:{scope}:leave"),
        _ => {}
    }
}
struct ExitState {
    quitting: AtomicBool,
    confirming: AtomicBool,
}
#[tauri::command]
async fn select_directory() -> Result<Option<String>, String> {
    swttch_desktop_host::native::select_directory()
        .await
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn start_drag(window: tauri::WebviewWindow) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}
fn request_exit(handle: &tauri::AppHandle) {
    let state = handle.state::<ExitState>();
    if state.quitting.load(Ordering::SeqCst) || state.confirming.swap(true, Ordering::SeqCst) {
        return;
    }
    let handle = handle.clone();
    tauri::async_runtime::spawn(async move {
        let mut dialog=rfd::AsyncMessageDialog::new().set_title("Swttch").set_description("Swttch를 종료할까요? 앱이 실행한 채팅 서버와 작업은 종료되며, 별도로 실행한 서버는 유지됩니다.").set_buttons(rfd::MessageButtons::YesNo);
        let window = handle.get_webview_window("main");
        if let Some(window) = window.as_ref() {
            dialog = dialog.set_parent(window);
        }
        let result = dialog.show().await;
        let state = handle.state::<ExitState>();
        state.confirming.store(false, Ordering::SeqCst);
        if result == rfd::MessageDialogResult::Yes {
            state.quitting.store(true, Ordering::SeqCst);
            handle.state::<NativeHost>().0.stop().await;
            handle.exit(0);
        }
    });
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let context = tauri::generate_context!();
    let arguments = std::env::args().collect::<Vec<_>>();
    let directory = arguments
        .iter()
        .any(|argument| argument == "--select-directory");
    if directory || arguments.iter().any(|argument| argument == "--pick-files") {
        let mode = if directory {
            "folders".to_owned()
        } else {
            arguments.get(2).cloned().unwrap_or_else(|| "files".into())
        };
        let multiple = !directory && arguments.get(3).is_some_and(|value| value == "multiple");
        tauri::Builder::default()
            .build(context)?
            .run(move |handle, event| {
                if matches!(event, tauri::RunEvent::Ready) {
                    let paths = swttch_desktop_host::native::pick_files_sync(&mode, multiple);
                    let value = if directory {
                        serde_json::json!(paths.first())
                    } else {
                        serde_json::json!(paths)
                    };
                    println!("{value}");
                    handle.exit(0);
                }
            });
        return Ok(());
    }
    let app = tauri::Builder::default()
        .on_menu_event(|app, event| {
            if event.id().as_ref() == "quit" {
                request_exit(app);
            }
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !window.state::<ExitState>().quitting.load(Ordering::SeqCst) {
                    api.prevent_close();
                    request_exit(window.app_handle());
                }
            }
        })
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .invoke_handler(tauri::generate_handler![select_directory, start_drag])
        .manage(ExitState {
            quitting: AtomicBool::new(false),
            confirming: AtomicBool::new(false),
        })
        .setup(|app| {
            swttch_desktop_host::native::set_native_event_loop();
            let resources = app.path().resource_dir()?.join("runtime");
            if resources.join("backend/backend.mjs").exists() {
                if std::env::var_os("SWTTCH_RUNTIME_DIR").is_none() {
                    std::env::set_var("SWTTCH_RUNTIME_DIR", resources.join("backend"));
                }
                if std::env::var_os("SWTTCH_WEBVIEW_DIR").is_none() {
                    std::env::set_var("SWTTCH_WEBVIEW_DIR", resources.join("webview"));
                }
                if std::env::var_os("SWTTCH_NODE_EXECUTABLE").is_none() {
                    std::env::set_var(
                        "SWTTCH_NODE_EXECUTABLE",
                        resources.join(if cfg!(windows) { "node.exe" } else { "node" }),
                    );
                }
            }
            let (listener, router, service) =
                tauri::async_runtime::block_on(swttch_desktop_host::bind(0))
                    .map_err(|error| std::io::Error::other(error.to_string()))?;
            let host_url: tauri::Url =
                format!("http://127.0.0.1:{}", listener.local_addr()?.port()).parse()?;
            println!("DESKTOP_PORT:{}", listener.local_addr()?.port());
            let url = std::env::var("SWTTCH_RENDERER_URL")
                .ok()
                .and_then(|value| value.parse::<tauri::Url>().ok())
                .filter(|url| {
                    url.scheme() == "http"
                        && matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
                        && std::env::var("SWTTCH_DEV_ORIGIN")
                            .is_ok_and(|origin| origin == url.origin().ascii_serialization())
                })
                .unwrap_or(host_url);
            app.manage(NativeHost(service.clone()));
            let origin = url.origin();
            let (shutdown, stopped) = oneshot::channel();
            app.manage(HostShutdown(Mutex::new(Some(shutdown))));
            tauri::async_runtime::spawn(async move {
                if let Err(error) = axum::serve(listener, router)
                    .with_graceful_shutdown(async move {
                        let _ = stopped.await;
                        service.stop().await;
                    })
                    .await
                {
                    eprintln!("Desktop HTTP host failed: {error}");
                }
            });
            let menu = Menu::with_items(
                app,
                &[
                    &Submenu::with_items(
                        app,
                        "Swttch",
                        true,
                        &[
                            &PredefinedMenuItem::about(app, None, None)?,
                            &PredefinedMenuItem::separator(app)?,
                            &MenuItem::with_id(
                                app,
                                "quit",
                                "Quit Swttch",
                                true,
                                Some("CmdOrCtrl+Q"),
                            )?,
                        ],
                    )?,
                    &Submenu::with_items(
                        app,
                        "Edit",
                        true,
                        &[
                            &PredefinedMenuItem::undo(app, None)?,
                            &PredefinedMenuItem::redo(app, None)?,
                            &PredefinedMenuItem::separator(app)?,
                            &PredefinedMenuItem::cut(app, None)?,
                            &PredefinedMenuItem::copy(app, None)?,
                            &PredefinedMenuItem::paste(app, None)?,
                            &PredefinedMenuItem::select_all(app, None)?,
                        ],
                    )?,
                    &Submenu::with_items(
                        app,
                        "View",
                        true,
                        &[&PredefinedMenuItem::fullscreen(app, None)?],
                    )?,
                ],
            )?;
            app.set_menu(menu)?;
            let initialization =
                format!("({})(window,document)", include_str!("../native/bridge.js"));
            let window =
                tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::External(url))
                    .title("Swttch")
                    .inner_size(1120.0, 800.0)
                    .min_inner_size(680.0, 520.0)
                    .initialization_script_for_all_frames(initialization)
                    .on_navigation(move |url| {
                        if url.origin() == origin {
                            true
                        } else {
                            swttch_desktop_host::native::open_external(url);
                            false
                        }
                    })
                    .on_new_window(|url, _| {
                        swttch_desktop_host::native::open_external(&url);
                        tauri::webview::NewWindowResponse::Deny
                    })
                    .build()?;
            let drop_window = window.clone();
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop {
                    paths,
                    position,
                }) = event
                {
                    let window = drop_window.clone();
                    let paths = paths.clone();
                    // Wry's AppKit handler supplies NSView points; WebView2 supplies pixels.
                    let scale = if cfg!(target_os = "macos") {
                        1.0
                    } else {
                        window.scale_factor().unwrap_or(1.0)
                    };
                    let position = serde_json::json!({"x":position.x/scale,"y":position.y/scale});
                    tauri::async_runtime::spawn(async move {
                        let entries = swttch_desktop_host::native_drop::read_entries(paths).await;
                        if let Ok(payload) = serde_json::to_string(&entries) {
                            let _ = window
                                .eval(format!("window.__swttchNativeDrop?.({payload},{position})"));
                        }
                    });
                }
            });
            let signal_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                swttch_desktop_host::shutdown_signal().await;
                signal_handle
                    .state::<ExitState>()
                    .quitting
                    .store(true, Ordering::SeqCst);
                signal_handle.state::<NativeHost>().0.stop().await;
                signal_handle.exit(0);
            });
            Ok(())
        })
        .build(context)?;
    app.run(|handle, event| match event {
        tauri::RunEvent::WindowEvent {
            event: tauri::WindowEvent::DragDrop(event),
            ..
        } => trace_native_drop("window", &event),
        tauri::RunEvent::WebviewEvent {
            event: tauri::WebviewEvent::DragDrop(event),
            ..
        } => trace_native_drop("webview", &event),
        tauri::RunEvent::ExitRequested { api, .. } => {
            if !handle.state::<ExitState>().quitting.load(Ordering::SeqCst) {
                api.prevent_exit();
                request_exit(handle);
            }
        }
        tauri::RunEvent::Exit => {
            if let Some(shutdown) = handle.state::<HostShutdown>().0.lock().unwrap().take() {
                let _ = shutdown.send(());
            }
        }
        _ => {}
    });
    Ok(())
}
