// AGP as the Tauri build and the Kotlin shell pin it (toolchain.lock: build
// tools 35.0.0 are AGP 8.11's floor). Kotlin 2 for the Compose compiler plugin.
plugins {
    id("com.android.application") version "8.11.0" apply false
    id("org.jetbrains.kotlin.android") version "2.1.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.1.21" apply false
}
