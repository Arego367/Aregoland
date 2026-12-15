// The Kotlin shell's app module (cover sheet 2711, stages 1 and 2).
//
// Everything the shell shares with the Tauri build is READ from where Tauri
// keeps it, never copied into this folder — a copy drifts, a read cannot:
//   - the web bundle: the repo's dist/ (vite build), served as the app's assets
//   - the content security policy: app.security.csp in tauri.conf.json
//   - the pin set, the backup exclusion, the permissions, services, receivers
//     and widgets: the plugin's manifest and res/, through :plugin-core
//   - the plugin's Kotlin (stores, notifiers, call service, alarms, widgets,
//     hardware key): through :plugin-core (stage 2)
//   - the launcher icon: desktop/src-tauri/icons/icon.png
//   - the IPC shim: native/shared/ipc-shim.js (the same file the iOS shell uses)
// tests/native-shell-contract.smoke.mjs holds these reads in place.

import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val repoRoot: File = rootProject.projectDir.resolve("../..").canonicalFile
val webBundle: File = repoRoot.resolve("dist")
val tauriConf: File = repoRoot.resolve("desktop/src-tauri/tauri.conf.json")
val shellIcon: File = repoRoot.resolve("desktop/src-tauri/icons/icon.png")
val ipcShim: File = repoRoot.resolve("native/shared/ipc-shim.js")

// The page runs under the same policy as in Tauri (0.91 „Content security
// policy"). Loosening script-src here would remove the one barrier that keeps a
// hijacked server from injecting script — so it is not a value of this file.
@Suppress("UNCHECKED_CAST")
val contentSecurityPolicy: String = run {
    val conf = JsonSlurper().parse(tauriConf) as Map<String, Any?>
    val security = (conf["app"] as Map<String, Any?>)["security"] as Map<String, Any?>
    val csp = security["csp"] as? String
    require(!csp.isNullOrBlank()) { "app.security.csp missing in $tauriConf" }
    csp
}

val generatedRes = layout.buildDirectory.dir("generated/shellRes")

val shellResources by tasks.registering(Copy::class) {
    from(shellIcon) {
        rename { "ic_launcher.png" }
        into("mipmap-xxxhdpi")
    }
    from(ipcShim) {
        rename { "ipc_shim.js" }
        into("raw")
    }
    into(generatedRes)
}

// Without the bundle the APK would install and show nothing. Fail the build
// instead (build-shell.sh runs vite build first).
val checkWebBundle by tasks.registering {
    doLast {
        if (!webBundle.resolve("index.html").isFile) {
            throw GradleException("Web bundle missing: $webBundle/index.html — run vite build first (native/android/build-shell.sh does).")
        }
    }
}

android {
    namespace = "eu.aregoland.shell"
    compileSdk = 36

    defaultConfig {
        // Test shell: installed BESIDE the Tauri app, never over it. The switch to
        // eu.aregoland.app is stage 4 of the plan and keeps the person's data
        // only with the same signing key, origin and data folder (0.91).
        applicationId = "eu.aregoland.app.kotlin"
        // Android 13 at the least (Aras, 2711n): the notification permission is
        // a run-time one on every device the shell installs on, and the shell
        // carries no path for older ones. The Tauri build keeps its own minimum.
        minSdk = 33
        targetSdk = 36
        versionCode = 2
        versionName = "stage2"
        val escaped = contentSecurityPolicy.replace("\\", "\\\\").replace("\"", "\\\"")
        buildConfigField("String", "CONTENT_SECURITY_POLICY", "\"$escaped\"")
    }

    // 3653d (card 0.130): one source, two apps. `store` is the real app — its
    // page the embedded bundle, nothing of the test world in it; `devapp` is
    // the test app beside it (its own package, so its own data, Keystore and
    // push token), whose page is https://dev.aregoland.eu. What differs lives
    // only in src/<flavor>/…/AppVariant.kt; the store-shell check
    // (scripts/check-store-shell.mjs) holds the store APK free of the test one's.
    // „devapp" (its page is dev's): a flavor name may not start with „test".
    flavorDimensions += "app"
    productFlavors {
        create("store") {
            dimension = "app"
        }
        create("devapp") {
            dimension = "app"
            applicationIdSuffix = ".test"
        }
    }

    sourceSets["main"].assets.srcDir(webBundle)
    sourceSets["main"].res.srcDir(generatedRes)

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

tasks.named("preBuild") {
    dependsOn(shellResources, checkWebBundle)
}

dependencies {
    implementation(project(":plugin-core"))
    // The two WebView features the bridge stands on: addWebMessageListener and
    // addDocumentStartJavaScript. Part of the Tauri Android build and of the
    // old Kotlin shell already.
    implementation("androidx.webkit:webkit:1.11.0")
    // Insets for the native call covers — the plugin's own dependency.
    implementation("androidx.core:core-ktx:1.13.1")
}
