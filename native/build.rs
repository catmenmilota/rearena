fn main() {
    println!("cargo:rerun-if-changed=rearena.ico");
    winres::WindowsResource::new()
        .set_icon("rearena.ico")
        .set("ProductName", "ReArena")
        .set("FileDescription", "ReArena Studio")
        .set("OriginalFilename", "ReArena.exe")
        .compile()
        .expect("Windows resource compilation failed");
}
