import groovy.json.JsonSlurper

// The native Android app, module :app (cover sheet 4075, card 0 App Module.md 0.135).
//
// What it takes from the shared generator (`pnpm native:gen`, card 0.131), never
// a copy of its own:
//   * the theme   native/shared/generated/tokens/android/*.kt  (package eu.aregoland.tokens)
//   * the glyphs  native/shared/generated/glyphs/android/ic_*.xml (copied into a
//                 res folder `drawable/` at build time — the generator writes them flat)
//   * the words   native/shared/generated/strings/android/values*/strings.xml
//                 (gitignored, 119 MB for all platforms; build-app.sh writes them first)
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val repoRoot: File = rootDir.resolve("../..").canonicalFile
val generated: File = repoRoot.resolve("native/shared/generated")
val glyphRes = layout.buildDirectory.dir("generated/aregoland/glyphs")

// versionCode: above every Tauri Android release, so this app installs as an
// update over the Tauri app (same applicationId, Native-Umbau.md §4.2). Tauri
// counts up by one per release from its committed value (desktop/android-next-release.sh);
// checkVersionAboveTauri fails the build the day Tauri would catch up.
val nativeVersionCode = 100_000

android {
    namespace = "eu.aregoland.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "eu.aregoland.app"
        // Tauri's floor (tauri.android.conf.json): every phone that runs the
        // Tauri app can take this one as its update.
        minSdk = 24
        targetSdk = 36
        versionCode = nativeVersionCode
        versionName = "0.1.0"
    }

    buildTypes {
        // Only debug builds until the switch-over release (N5 part 5, cover 4079).
        debug {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = false
    }

    sourceSets["main"].apply {
        kotlin.srcDir(generated.resolve("tokens/android"))
        res.srcDir(glyphRes)
        res.srcDir(generated.resolve("strings/android"))
    }

    testOptions {
        unitTests {
            // Robolectric reads the merged resources (strings in 27 languages, glyphs).
            isIncludeAndroidResources = true
            all { test ->
                test.maxHeapSize = "3g"
                // Roborazzi writes the gallery pictures (record, never compare: the
                // pictures are the Designer's capture, Bauplan-Entwurf.md §7).
                test.systemProperty("roborazzi.test.record", "true")
                test.systemProperty(
                    "aregoland.gallery.dir",
                    layout.buildDirectory.dir("gallery").get().asFile.absolutePath,
                )
                test.outputs.dir(layout.buildDirectory.dir("gallery"))
            }
        }
    }

    lint {
        // Android lint with its accessibility rules as errors (Native-Umbau.md §6,
        // row Android UI). The Compose rules ship inside the Compose libraries.
        abortOnError = true
        checkReleaseBuilds = false
        error += setOf(
            "ContentDescription",
            "ClickableViewAccessibility",
            "KeyboardInaccessibleWidget",
            "LabelFor",
            "GetContentDescriptionOverride",
            "AccessibilityFocus",
            "AccessibilityScrollActions",
            "AccessibilityWindowStateChangedEvent",
            "SmallSp",
        )
        // The words are generated from the 27 locale files and checked there
        // (scripts/native-shared/strings.ts): a language without a plural form the
        // web lacks too falls back as the web does, and most keys are not used yet.
        // The wording rules behind ImpliedQuantity and TypographyEllipsis are held by
        // that check (cover 4093): „..." is refused, and a translated `one` form must
        // name its number where the language's `one` means more numbers. What lint
        // would still report is not wrong: unit words beside a number field
        // (`daySettings.unit_days_one` „день" fits 21 too), German texts standing in
        // for missing translations, and „SSP5-8.5", a scenario's name (TypographyDashes).
        disable += setOf(
            "MissingQuantity", "UnusedQuantity", "ImpliedQuantity", "UnusedResources", "MissingTranslation",
            "ExtraTranslation", "Typos", "PluralsCandidate", "StringFormatCount", "StringFormatInvalid",
            "TypographyDashes",
            // Versions are pinned on purpose; a bump is its own change.
            "GradleDependency", "NewerVersionAvailable",
        )
        htmlReport = true
        xmlReport = false
        textReport = true
        textOutput = file("build/reports/lint.txt")
    }
}

kotlin {
    jvmToolchain(17)
}

val copyGlyphs by tasks.registering(Sync::class) {
    description = "Copies the generated glyph VectorDrawables into a res/drawable folder"
    from(generated.resolve("glyphs/android")) { include("ic_*.xml") }
    into(glyphRes.map { it.dir("drawable") })
}

val checkStrings by tasks.registering {
    description = "Fails when the generated string resources are missing"
    val values = generated.resolve("strings/android/values/strings.xml")
    doLast {
        if (!values.isFile) {
            throw GradleException("no ${values.relativeTo(repoRoot)} — run `pnpm native:gen strings` first (native/android-app/build-app.sh does)")
        }
    }
}

val checkVersionAboveTauri by tasks.registering {
    description = "Fails when the Tauri Android versionCode reached this app's"
    val conf = repoRoot.resolve("desktop/src-tauri/tauri.android.conf.json")
    inputs.file(conf)
    doLast {
        @Suppress("UNCHECKED_CAST")
        val bundle = (JsonSlurper().parse(conf) as Map<String, Any?>)["bundle"] as Map<String, Any?>
        val tauri = ((bundle["android"] as Map<String, Any?>)["versionCode"] as Number).toInt()
        if (tauri >= nativeVersionCode) {
            throw GradleException("Tauri's versionCode $tauri is not below the native app's $nativeVersionCode — raise nativeVersionCode in native/android-app/app/build.gradle.kts")
        }
        logger.lifecycle("versionCode: native $nativeVersionCode above Tauri $tauri")
    }
}

tasks.named("preBuild") { dependsOn(copyGlyphs, checkStrings, checkVersionAboveTauri) }

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2025.05.01")
    implementation(composeBom)
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.core:core-ktx:1.16.0")

    // Test tools only (3273c): the gallery on the JVM, the Accessibility Test
    // Framework through Roborazzi's check.
    testImplementation(composeBom)
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.15.1")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.43.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.43.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-junit-rule:1.43.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-accessibility-check:1.43.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
