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

// 1257au: Der Pruefer der Faellig-Rechnung (`ReminderDueLogicCheck` im
// `test`-Quellsatz) — OHNE Test-Rahmenwerk. JUnit gibt es im Baum nirgends, auch
// nicht im Gradle-Speicher des Bau-Servers; es aufzunehmen waere eine neue
// Fremd-Abhaengigkeit (P2) und ein Nachladen aus dem Netz mitten im Release-Bau.
// Ein `main` mit Kotlin-Bordmitteln reicht: es geht mit Rueckgabewert != 0
// heraus, und `JavaExec` macht daraus einen roten Bau.
//
// `test`-Quellsatz, damit der Pruefer NICHT in die ausgelieferte AAR wandert.
// Gefahren wird gegen die DEBUG-Variante — sie ist unminifiziert und schneller
// da; geprueft wird reine Rechnerei, die in beiden Varianten dieselbe ist.
//
// Der Klassenpfad ist ABSICHTLICH schmal: die eigenen uebersetzten Klassen plus
// kotlin-stdlib, sonst nichts. Die Android-Konfigurationen des Moduls gehoeren
// NICHT dazu — als reine Dateiliste aufgeloest werden sie mehrdeutig (Gradle
// kann fuer `:tauri-android` keine Variante waehlen und bricht ab). Gebraucht
// werden sie auch nicht: `ReminderDueLogic` ist reines Kotlin und laedt zur
// Laufzeit keine einzige Android-Klasse. Genau deshalb ist die Rechnung
// ueberhaupt pruefbar.
val pruefLaufKlassenpfad: Configuration by configurations.creating
val pruefeFaelligRechnung by tasks.registering(JavaExec::class) {
    group = "verification"
    description = "Faellig-Rechnung der Erinnerungen gegen den echten ReminderDueLogic pruefen."
    dependsOn("compileDebugUnitTestKotlin")
    mainClass.set("eu.aregoland.plugin.nativebridge.ReminderDueLogicCheck")
    classpath = files(
        layout.buildDirectory.dir("tmp/kotlin-classes/debugUnitTest"),
        layout.buildDirectory.dir("tmp/kotlin-classes/debug"),
        pruefLaufKlassenpfad,
    )
}

// 597j: dieselbe Art Pruef-Lauf fuer die reine Logik des Ausfuell-Dienstes
// (2FA-Codes gegen die RFC-Pruefwerte, Zuordnung Seite/App → Eintrag).
val pruefePasskeyLogik by tasks.registering(JavaExec::class) {
    group = "verification"
    description = "Passkey-Bytes (authData, Attestierung, Signatur, rpId-Regel) gegen die gemeinsamen Pruefwerte der App pruefen."
    dependsOn("compileDebugUnitTestKotlin")
    mainClass.set("eu.aregoland.plugin.nativebridge.passkey.PasskeyLogicCheck")
    // 597cw: die Pruefwerte liegen als Textdatei neben dem Pruefer; die App
    // (tests/passkeys.smoke.mjs) liest dieselbe Datei.
    args(layout.projectDirectory.file("src/test/resources/passkey-vectors.txt").asFile.absolutePath)
    classpath = files(
        layout.buildDirectory.dir("tmp/kotlin-classes/debugUnitTest"),
        layout.buildDirectory.dir("tmp/kotlin-classes/debug"),
        pruefLaufKlassenpfad,
    )
}

// 3509p: the sleeping device's call gate — contact rooms for every call, the
// group rooms only for a group ring (CallGateLogic).
val pruefeAnrufTor by tasks.registering(JavaExec::class) {
    group = "verification"
    description = "Anruf-Tor am schlafenden Geraet (Kontakt-/Gruppen-Raeume, Referenz-Vektoren) gegen den echten CallGateLogic pruefen."
    dependsOn("compileDebugUnitTestKotlin")
    mainClass.set("eu.aregoland.plugin.nativebridge.CallGateLogicCheck")
    // 5444: the core's `gate` steps — the same file the service worker's check replays.
    args(layout.projectDirectory.file("../../../native/shared/generated/vectors/ring-gate.json").asFile.absolutePath)
    classpath = files(
        layout.buildDirectory.dir("tmp/kotlin-classes/debugUnitTest"),
        layout.buildDirectory.dir("tmp/kotlin-classes/debug"),
        pruefLaufKlassenpfad,
    )
}

// 4317: which file chooser opens the system photo picker instead of the app
// „Dateien" (PhotoPickerChoice).
val pruefeFotoAuswahl by tasks.registering(JavaExec::class) {
    group = "verification"
    description = "Foto-Auswahl (nur Bilder/Videos -> System-Fotoauswahl) gegen den echten PhotoPickerChoice pruefen."
    dependsOn("compileDebugUnitTestKotlin")
    mainClass.set("eu.aregoland.plugin.nativebridge.PhotoPickerChoiceCheck")
    classpath = files(
        layout.buildDirectory.dir("tmp/kotlin-classes/debugUnitTest"),
        layout.buildDirectory.dir("tmp/kotlin-classes/debug"),
        pruefLaufKlassenpfad,
    )
}

// 4317: the phone gallery's order and paging.
val pruefeHandyGalerie by tasks.registering(JavaExec::class) {
    group = "verification"
    description = "Handy-Galerie: Reihenfolge und Seiten (jedes Foto genau einmal) gegen den echten GalleryCursor pruefen."
    dependsOn("compileDebugUnitTestKotlin")
    mainClass.set("eu.aregoland.plugin.nativebridge.GalleryCursorCheck")
    classpath = files(
        layout.buildDirectory.dir("tmp/kotlin-classes/debugUnitTest"),
        layout.buildDirectory.dir("tmp/kotlin-classes/debug"),
        pruefLaufKlassenpfad,
    )
}

// 4317: the share inbox's names and ids.
val pruefeTeilenEingang by tasks.registering(JavaExec::class) {
    group = "verification"
    description = "Teilen-Eingang: Dateinamen und Eintrags-Ids gegen das echte SharedNames pruefen."
    dependsOn("compileDebugUnitTestKotlin")
    mainClass.set("eu.aregoland.plugin.nativebridge.SharedNamesCheck")
    classpath = files(
        layout.buildDirectory.dir("tmp/kotlin-classes/debugUnitTest"),
        layout.buildDirectory.dir("tmp/kotlin-classes/debug"),
        pruefLaufKlassenpfad,
    )
}

val pruefeAusfuellLogik by tasks.registering(JavaExec::class) {
    group = "verification"
    description = "2FA-Codes und Seiten-Zuordnung des Ausfuell-Dienstes gegen AutofillTotp/AutofillMatch pruefen."
    dependsOn("compileDebugUnitTestKotlin")
    mainClass.set("eu.aregoland.plugin.nativebridge.autofill.AutofillLogicCheck")
    classpath = files(
        layout.buildDirectory.dir("tmp/kotlin-classes/debugUnitTest"),
        layout.buildDirectory.dir("tmp/kotlin-classes/debug"),
        pruefLaufKlassenpfad,
    )
}

dependencies {
    // Nur fuer den Pruef-Lauf oben — kotlin-stdlib liegt ohnehin schon im Baum
    // (das Kotlin-Plugin bringt sie mit), das hier holt sie nur als schlichte
    // Datei-Liste heran. KEINE neue Fremd-Abhaengigkeit.
    pruefLaufKlassenpfad(kotlin("stdlib"))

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
    // Von Aras freigegeben in 597dc (19.10.2026) — Operations/Server.md
    // „Released by Aras". Es traegt nur die Anfrage; Schluessel und Signatur
    // macht unser eigener PasskeyAuthenticator.
    implementation("androidx.credentials:credentials:1.3.0")
}
