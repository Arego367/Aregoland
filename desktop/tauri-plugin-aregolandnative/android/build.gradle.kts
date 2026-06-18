// Gradle-Modul des Tauri-Plugins (Aufgabe 497y). Wird bei `cargo tauri android
// init` automatisch ins generierte gen/android-Projekt eingebunden (build.rs
// meldet den android/-Pfad). `project(":tauri-android")` liefert die Tauri-
// Plugin-Basisklassen (app.tauri.plugin.Plugin/Invoke/JSObject).
plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "eu.aregoland.plugin.nativebridge"
    compileSdk = 34

    defaultConfig {
        minSdk = 24
        targetSdk = 34
        consumerProguardFiles("proguard-rules.pro")
    }

    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation(project(":tauri-android"))
}
