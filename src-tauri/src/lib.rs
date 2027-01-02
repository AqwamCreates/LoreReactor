use tauri_plugin_shell::ShellExt;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_shell::init())
    .setup(|app| {
      if cfg!(debug_assertions) {
        let _ = app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        );
      }

      // 1. Spawn the Express backend sidecar
      let sidecar_command = app.handle().shell().sidecar("server")
          .expect("Failed to initialize sidecar command. Is 'server' defined in tauri.conf.json externalBin?");
          
      let (mut rx, _child) = sidecar_command
          .spawn()
          .expect("Failed to spawn Express backend sidecar");

      // Keep draining the backend's output so it never stalls on a full pipe.
      // Don't wait for it here: that freezes the window. The frontend waits instead.
      tauri::async_runtime::spawn(async move { while rx.recv().await.is_some() {} });

      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("Error while building tauri application");
}