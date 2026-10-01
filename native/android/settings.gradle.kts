// Kotlin shell for Android (cover sheet 2711, stage 1). A Gradle project of its
// own, beside the Tauri build — nothing under desktop/ is touched by it.
// Plan and stages: Doku/Operations/Native-Shells.md; the contract it answers:
// 0 App Module.md 0.91.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "aregoland-native-android"
include(":app")
// The plugin's own Kotlin and resources, compiled for this shell (stage 2).
include(":plugin-core")
