fn main() {
    #[cfg(target_os = "macos")]
    {
        println!("cargo:rerun-if-changed=src/mpv_macos.m");
        println!("cargo:rerun-if-env-changed=MPV_INCLUDE_DIR");
        let include = std::env::var_os("MPV_INCLUDE_DIR")
            .unwrap_or_else(|| "/opt/homebrew/opt/mpv/include".into());
        cc::Build::new()
            .file("src/mpv_macos.m")
            .include(include)
            .flags(["-fobjc-arc", "-fblocks", "-Wno-deprecated-declarations"])
            .compile("lingoreel_mpv");
        for framework in ["AppKit", "QuartzCore", "OpenGL"] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    tauri_build::build()
}
