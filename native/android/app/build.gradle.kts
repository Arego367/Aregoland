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
    // page the embedded bundle, nothing of the test world in it; `testapp` is
    // the test app beside it (its own package, so its own data, Keystore and
    // push token), whose page is https://dev.aregoland.eu. What differs lives
    // only in src/<flavor>/…/AppVariant.kt; the store-shell check
    // (scripts/check-store-shell.mjs) holds the store APK free of the test one's.
    // „testapp", not „test": a flavor may not start with „test" (unit tests).
    flavorDimensions += "app"
    productFlavors {
        create("store") {
            dimension = "app"
        }
        create("testapp") {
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

// 3041n: the NativeHttp target and redirect guard (2941cm/2941co) checked
// against the real companion functions — WITHOUT a test framework, the same
// way and for the same reason as `pruefeFaelligRechnung` in the plugin
// (desktop/tauri-plugin-aregolandnative/android/build.gradle.kts): JUnit is
// nowhere in the tree. The check lives in the `test` source set, so it never
// goes into the APK; its classpath is the compiled classes plus kotlin-stdlib,
// nothing else (`NativeHttp` loads no Android class). build-shell.sh runs it
// before assembleDebug, so a broken guard turns the shell build red.
val checkRunClasspath: Configuration by configurations.creating
val checkNativeHttpGuard by tasks.registering(JavaExec::class) {
    group = "verification"
    description = "NativeHttp redirect and target guard against the real NativeHttp."
    dependsOn("compileStoreDebugUnitTestKotlin")
    mainClass.set("eu.aregoland.shell.core.NativeHttpGuardCheck")
    classpath = files(
        layout.buildDirectory.dir("tmp/kotlin-classes/storeDebugUnitTest"),
        layout.buildDirectory.dir("tmp/kotlin-classes/storeDebug"),
        checkRunClasspath,
    )
}

// 3346: which picker the file chooser opens (3338b) — the same way as above,
// against the real MediaPickerChoice (no Android class either).
val checkMediaPickerChoice by tasks.registering(JavaExec::class) {
    group = "verification"
    description = "File chooser picker choice against the real MediaPickerChoice."
    dependsOn("compileStoreDebugUnitTestKotlin")
    mainClass.set("eu.aregoland.shell.core.MediaPickerChoiceCheck")
    classpath = files(
        layout.buildDirectory.dir("tmp/kotlin-classes/storeDebugUnitTest"),
        layout.buildDirectory.dir("tmp/kotlin-classes/storeDebug"),
        checkRunClasspath,
    )
}

dependencies {
    // Only for checkNativeHttpGuard and checkMediaPickerChoice above — kotlin-stdlib is in the tree anyway
    // (the Kotlin plugin brings it); this fetches it as a plain file list.
    checkRunClasspath(kotlin("stdlib"))
    implementation(project(":plugin-core"))
    // The two WebView features the bridge stands on: addWebMessageListener and
    // addDocumentStartJavaScript. Part of the Tauri Android build and of the
    // old Kotlin shell already.
    implementation("androidx.webkit:webkit:1.11.0")
    // Insets for the native call covers — the plugin's own dependency.
    implementation("androidx.core:core-ktx:1.13.1")
}
