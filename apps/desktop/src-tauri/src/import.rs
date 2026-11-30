//! m1.7 导入文件读取：只把本地文件字节交给前端解析（不联网、不写盘）。
//! 上限由前端传入（20MB）；超过直接拒绝，避免一次性把超大文件读进内存。
use std::path::Path;

#[tauri::command]
pub fn read_import_file(path: String, max_bytes: u64) -> Result<Vec<u8>, String> {
    let p = Path::new(&path);
    let meta = std::fs::metadata(p).map_err(|e| format!("无法读取文件：{e}"))?;
    if !meta.is_file() {
        return Err("不是文件".into());
    }
    if meta.len() > max_bytes {
        return Err(format!("文件超过 {}MB", max_bytes / 1024 / 1024));
    }
    std::fs::read(p).map_err(|e| format!("读取失败：{e}"))
}
