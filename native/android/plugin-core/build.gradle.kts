// The Tauri plugin's native parts, compiled for the Kotlin shell (2711, stage 2).
//
// The Kotlin under desktop/tauri-plugin-aregolandnative/android is the Android
// half of the app today: the stores, the notifiers, the call service, the
// reminder alarms, the widgets, the hardware key. The shell compiles THE SAME
// FILES — not a copy in this folder — so a fix there reaches both shells, and
// nothing under desktop/ changes for it (the plan, Native-Shells.md section 4).
//
// One file stays out, named below:
//   - AregolandNativePlugin.kt — the Tauri glue (app.tauri.plugin.Plugin). The
//     shell's own glue takes its place (app/…/NativeCommands.kt).
// The Firebase service (AregolandFcmService.kt) is compiled since 2711p, with the
// existing Firebase entry the plugin's res/values/aregoland_firebase.xml carries —
// the one Tauri uses (Aras, 2711l). It reads the activity's visibility from
// AppVisibility, which both glues set.
// The namespace is the plugin's, so `R` in those files resolves as it does there.
// Their manifest and resources come along as they are.
//
// tests/native-shell-contract.smoke.mjs holds the exclusion list to this one.

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

val pluginMain: File = rootProject.projectDir.resolve("../../desktop/tauri-plugin-aregolandnative/android/src/main").canonicalFile
val pluginSources = layout.buildDirectory.dir("generated/pluginSources")

/** Not compiled here — the reason for each stands in the head of this file. */
val leftOut = listOf(
    "eu/aregoland/plugin/nativebridge/AregolandNativePlugin.kt",
)

val pluginSourceCopy by tasks.registering(Sync::class) {
    from(pluginMain.resolve("java")) {
        exclude(leftOut)
    }
    into(pluginSources)
}

android {
    namespace = "eu.aregoland.plugin.nativebridge"
    compileSdk = 36

    defaultConfig {
        // The app's minimum (2711n). The shared files keep their checks for
        // older versions — the Tauri build still runs on them.
        minSdk = 33
    }

    sourceSets["main"].java.srcDir(pluginSources)
    sourceSets["main"].res.srcDir(pluginMain.resolve("res"))
    sourceSets["main"].manifest.srcFile(pluginMain.resolve("AndroidManifest.xml"))

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

tasks.named("preBuild") {
    dependsOn(pluginSourceCopy)
}

dependencies {
    // The plugin's own dependencies (its build.gradle.kts), minus :tauri-android.
    // Nothing new. `api` for the two the shell's glue calls itself (FirebaseMessaging,
    // LocalBroadcastManager).
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.lifecycle:lifecycle-common:2.8.7")
    // The plugin's 4239 entry: ActivityResultRegistry for the photo picker
    // (PhotoPickerChromeClient, 4317) — the lowest version, as there.
    implementation("androidx.activity:activity:1.6.0")
    // 597cw: the passkey provider — released by Aras in 597dc, as in the plugin.
    implementation("androidx.credentials:credentials:1.3.0")
    api("androidx.localbroadcastmanager:localbroadcastmanager:1.1.0")
    api(platform("com.google.firebase:firebase-bom:33.7.0"))
    api("com.google.firebase:firebase-messaging-ktx")
}
