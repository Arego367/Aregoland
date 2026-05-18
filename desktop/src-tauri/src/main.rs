// Aregoland Desktop — Tauri-Wrapper (Aufgabe 1227a, Card 10.4 PC-Wolke).
//
// Schmaler Einstiegspunkt — die Logik lebt in lib.rs (Tauri-2-Konvention:
// lib + dünner main, damit mobile-Targets denselben Code teilen können).
// windows_subsystem = "windows" unterdrückt das Konsolen-Fenster auf
// Windows-Release-Builds.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    aregoland_desktop_lib::run();
}
