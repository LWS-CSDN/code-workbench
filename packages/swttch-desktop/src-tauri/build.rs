fn main() {
    println!("cargo:rerun-if-changed=native/bridge.js");
    println!("cargo:rerun-if-changed=catalogs");
    println!("cargo:rerun-if-changed=../renderer/dist");
    #[cfg(feature = "desktop")]
    tauri_build::build();
}
