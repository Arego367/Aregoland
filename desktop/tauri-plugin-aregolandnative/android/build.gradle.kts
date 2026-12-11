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
    // Android 16 (API 36) — das von Google Play ab 31.08.2026 geforderte
    // Ziel-Level. compileSdk ist hier das Entscheidende: es bestimmt, gegen
    // welche Plattform-API dieses Modul überhaupt kompilieren darf (z.B.
    // Service.onTimeout, neue ServiceInfo-Typen). Das LAUFZEIT-Verhalten legt
    // dagegen allein der targetSdk des App-Moduls fest (gen/android) — in einem
    // com.android.library-Modul ist targetSdk seit AGP 7 nur noch Lint-Hinweis.
    // Beide werden trotzdem gleich geführt, damit Lint dieselben Regeln prüft,
    // die zur Laufzeit gelten, und die beiden Werte nie auseinanderlaufen.
    compileSdk = 36

    defaultConfig {
        minSdk = 24
        targetSdk = 36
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
    // Lifecycle-Zustand der Activity lesen (isAppVisible-Initialisierung, 739):
    // Teil der AndroidX-Plattform wie androidx.core — keine Wahl-Abhängigkeit.
    // Explizit deklariert, damit der Kotlin-Compile nicht von transitiver
    // Sichtbarkeit über core-ktx abhängt.
    implementation("androidx.lifecycle:lifecycle-common:2.8.7")
    implementation(project(":tauri-android"))
    // 4239: the folder picker's answer (`ActivityResult` in Tauri's own
    // @ActivityCallback). Part of the AndroidX platform; tauri-android brings it
    // already through appcompat — declared so the compile does not lean on
    // that transitive visibility. The lowest version, the build picks the tree's.
    implementation("androidx.activity:activity:1.6.0")

    // FCM-Wecksignal (Aufgabe 497p). firebase-messaging = der Google-Plattform-
    // Push — keine Wahl-Abhängigkeit (Plattform-Dienst, ausdrücklich erlaubt,
    // KZ Inhalt.md „Plattform ≠ Fremd-Lib"); identische Lib + BOM-Version wie die
    // alte Kotlin-Hülle (android/app/build.gradle), damit derselbe Push-Kanal
    // greift. Initialisiert ohne das google-services-Gradle-Plugin über die
    // String-Ressourcen in res/values/aregoland_firebase.xml.
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-messaging-ktx")
    // Entkoppelt den FirebaseMessagingService von der (ggf. toten) WebView:
    // Dienst -> LocalBroadcast -> Plugin feuert das JS-Event.
    implementation("androidx.localbroadcastmanager:localbroadcastmanager:1.1.0")
    // Passkey-Anbieter (597cw): Googles offizielles Jetpack-Baustueck fuer
    // Androids Credential Manager (CredentialProviderService, PendingIntentHandler).
    // Von Aras freigegeben in 597dc (19.10.2026) — Vision 1B.2D.3A The servers
    // „Released by Aras". Es traegt nur die Anfrage; Schluessel und Signatur
    // macht unser eigener PasskeyAuthenticator.
    implementation("androidx.credentials:credentials:1.3.0")
}
