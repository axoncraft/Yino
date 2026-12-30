//! Yino 移动端桌面预览入口。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    yino_mobile_lib::run();
}
