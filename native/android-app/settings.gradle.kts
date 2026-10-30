// The native Android app (Native-Umbau.md N5, cover sheet 4075): Kotlin with
// Jetpack Compose and Material 3 (Aras 4019b), no WebView. A Gradle project of
// its own beside native/android (the Kotlin WebView shell of 2711) and the
// Tauri build; it becomes the app eu.aregoland.app once N5 switches over.
// Card: 0 App Module.md 0.135.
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
rootProject.name = "aregoland-android-app"
include(":app")
