import groovy.json.JsonSlurper
import java.security.MessageDigest
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import javax.xml.parsers.DocumentBuilderFactory
import org.gradle.api.artifacts.component.ModuleComponentIdentifier
import org.gradle.api.artifacts.result.ResolvedArtifactResult
import org.gradle.maven.MavenModule
import org.gradle.maven.MavenPomArtifact
import org.w3c.dom.Element

// The native Android app, module :app (cover sheet 4075, card 0 App Module.md 0.135).
//
// What it takes from the shared generator (`pnpm native:gen`, card 0.131), never
// a copy of its own:
//   * the theme   native/shared/generated/tokens/android/*.kt  (package eu.aregoland.tokens;
//                 gitignored since 6303, build-app.sh writes it first — the
//                 emergency/legal content in generated/content likewise)
//   * the glyphs  native/shared/generated/glyphs/android/ic_*.xml (gitignored since
//                 6217; build-app.sh writes them first; copied into a res folder
//                 `drawable/` at build time — the generator writes them flat)
//   * the logo    icon/02_Android.zip 03_Web/android-chrome-512.png (0.1.66, copied
//                 into `drawable-nodpi/aregoland_logo.png` at build time)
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
// The core (cover 4076b, card 0.133/0.135): build-app.sh builds
// libaregoland_core.so per ABI with the NDK of toolchain.lock into this folder
// (AREGOLAND_CORE_JNILIBS). It is not committed.
val coreJniLibs: File = System.getenv("AREGOLAND_CORE_JNILIBS")?.let(::File)
    ?: layout.buildDirectory.dir("generated/aregoland/jniLibs").get().asFile
// libwebrtc, built by ourselves from a pinned Google revision (6147, Aras
// Q1538; recipe native/android-app/webrtc/build-libwebrtc.sh, card 0.135): the
// AAR from the build server's cache, never committed. build-app.sh exports
// AREGOLAND_WEBRTC_AAR (the cache's `current`); checkWebrtc fails without it.
val webrtcAar: File = File(
    System.getenv("AREGOLAND_WEBRTC_AAR")
        ?: "/mnt/HC_Volume_106260231/cache/libwebrtc-android/current/libwebrtc.aar",
)

// versionCode: above every Tauri Android release, so this app installs as an
// update over the Tauri app (same applicationId, Vision 1B.2A.3L §4.2). Tauri
// counts up by one per release from its committed value (desktop/android-next-release.sh);
// checkVersionAboveTauri fails the build the day Tauri would catch up.
val nativeVersionCode = 100_000

// „Stand der App" in the status block of „Sicherheit & Datenschutz" (6097at), as
// the web's __GIT_HASH__ · __BUILD_DATE__ (vite.config.ts): the short commit and
// the commit's time, fixed to Europe/Berlin so the text depends only on the commit.
// build-app.sh exports AREGOLAND_COMMIT; without it (a hand build) both stay empty.
val buildCommit: String = System.getenv("AREGOLAND_COMMIT").orEmpty().take(7)
val buildDate: String = run {
    val epoch = System.getenv("SOURCE_DATE_EPOCH")?.trim()?.toLongOrNull()
        ?: providers.exec {
            commandLine("git", "-C", repoRoot.path, "log", "-1", "--format=%ct")
            isIgnoreExitValue = true
        }.standardOutput.asText.get().trim().toLongOrNull()
    if (epoch == null) {
        ""
    } else {
        DateTimeFormatter.ofPattern("dd.MM.yyyy, HH:mm")
            .withZone(ZoneId.of("Europe/Berlin"))
            .format(Instant.ofEpochSecond(epoch))
    }
}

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
        // Which world the core opens (CoreSession): the store build the real one.
        resValue("string", "aregoland_core_world", "real")
        resValue("string", "aregoland_build_commit", buildCommit)
        resValue("string", "aregoland_build_date", buildDate)
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
    }

    buildTypes {
        // Only debug builds until the switch-over release (N5 part 5, cover 4079).
        debug {
            isMinifyEnabled = false
            // 6147ap: a debug build installs BESIDE the Tauri apps on the one test
            // Galaxy (eu.aregoland.app and its test app), never over them — the
            // store build keeps eu.aregoland.app (the switch-over release, 4079).
            applicationIdSuffix = ".native"
            // Debug builds go to the test devices: the test world (card 0.130).
            resValue("string", "aregoland_core_world", "test")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = false
        resValues = true
    }

    sourceSets["main"].apply {
        kotlin.srcDir(generated.resolve("tokens/android"))
        // The core's Kotlin face, generated by scripts/core-bindings.sh (3997, card 0.133).
        kotlin.srcDir(generated.resolve("bindings/kotlin"))
        jniLibs.srcDir(coreJniLibs)
        // Content as the web app holds it (part `content` of the generator, 4076c):
        // the emergency hotlines.
        assets.srcDir(generated.resolve("content"))
        // The manual (6097g): written by build-app.sh from public/bedienung, never committed.
        assets.srcDir(generated.resolve("manual"))
        // The third-party list for „Lizenzen" (6097an): written by the task writeLicences.
        assets.srcDir(layout.buildDirectory.dir("generated/aregoland/licences"))
        res.srcDir(glyphRes)
        res.srcDir(generated.resolve("strings/android"))
    }

    lint {
        // Android lint with its accessibility rules as errors (Vision 1B.2A.3L §6,
        // row Android UI). The Compose rules ship inside the Compose libraries.
        abortOnError = true
        checkReleaseBuilds = false
        lintConfig = file("lint.xml")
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

// The logo (0.1.66): the finished file from the brand package, never redrawn —
// the tile with the atom at 512 px, drawn at 76 dp on the first run's welcome.
val copyLogo by tasks.registering(Copy::class) {
    description = "Copies the logo from icon/02_Android.zip into a res/drawable-nodpi folder"
    from(zipTree(repoRoot.resolve("icon/02_Android.zip"))) {
        include("03_Web/android-chrome-512.png")
        eachFile { path = "aregoland_logo.png" }
    }
    includeEmptyDirs = false
    into(glyphRes.map { it.dir("drawable-nodpi") })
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

val checkCoreLibs by tasks.registering {
    description = "Fails when the core's libaregoland_core.so is missing for an ABI"
    doLast {
        for (abi in listOf("arm64-v8a", "x86_64")) {
            if (!coreJniLibs.resolve("$abi/libaregoland_core.so").isFile) {
                throw GradleException("no libaregoland_core.so for $abi in $coreJniLibs — native/android-app/build-app.sh builds it")
            }
        }
    }
}

val checkWebrtc by tasks.registering {
    description = "Fails when the self-built libwebrtc AAR or its licence notice is missing"
    doLast {
        if (!webrtcAar.isFile) {
            throw GradleException("no libwebrtc.aar at $webrtcAar — the button webrtc-build builds it on the build server (6147); AREGOLAND_WEBRTC_AAR names another")
        }
        if (!webrtcAar.resolveSibling("LICENSE.md").isFile) {
            throw GradleException("no LICENSE.md beside $webrtcAar — the recipe writes it with the AAR")
        }
    }
}

// The third-party list for „Lizenzen" (6097an, card 2.3.11): Aregoland itself,
// the core's crates (build-app.sh writes them from cargo metadata into
// AREGOLAND_CORE_LICENCES, crate-licences.py) and every Android library the
// APK carries (debugRuntimeClasspath, their licences read from the POMs,
// a parent POM's when the module names none). Each licence text once, by
// SHA-256 — the web's licences.json shape with `android` for `web`. A library
// whose licence has no text here fails the build: a page that leaves one out
// would be a notice we owe and do not give. Apache-2.0 is our own LICENSE.
val licencesDir = layout.buildDirectory.dir("generated/aregoland/licences")
val writeLicences by tasks.registering {
    description = "Writes licences.json: Aregoland, the core's crates and the Android libraries with their licence texts"
    val out = licencesDir.map { it.file("licences.json") }
    outputs.file(out)
    outputs.upToDateWhen { false }
    doLast {
        fun sha(t: String) = MessageDigest.getInstance("SHA-256").digest(t.toByteArray()).joinToString("") { "%02x".format(it) }
        val texts = sortedMapOf<String, String>()
        fun keep(t: String): String = sha(t).also { texts[it] = t }
        val own = repoRoot.resolve("LICENSE").readText()
        val apache = keep(own)
        // MPL-2.0 names no holder: its standard text is the notice (hpke-rs and uniffi
        // ship no licence file), the same text the web's list takes (3901a).
        val mpl = keep(repoRoot.resolve("scripts/licence-texts/MPL-2.0.txt").readText())
        val standard = mapOf("Apache-2.0" to apache, "MPL-2.0" to mpl)
        val mitBody = repoRoot.resolve("scripts/licences.ts").readText().substringAfter("const MIT_BODY = `").substringBefore("`")
        val problems = mutableListOf<String>()

        // The core's crates, as crate-licences.py wrote them.
        val coreFile = System.getenv("AREGOLAND_CORE_LICENCES")?.let(::File)
        if (coreFile == null || !coreFile.isFile) {
            throw GradleException("no core crate list (AREGOLAND_CORE_LICENCES) — native/android-app/build-app.sh writes it")
        }
        @Suppress("UNCHECKED_CAST")
        val coreJson = JsonSlurper().parse(coreFile) as Map<String, Any?>
        @Suppress("UNCHECKED_CAST")
        (coreJson["texts"] as Map<String, String>).forEach { (h, t) -> texts[h] = t }
        @Suppress("UNCHECKED_CAST")
        val core = (coreJson["crates"] as List<Map<String, Any?>>).map { LinkedHashMap(it) }
        for (row in core) {
            @Suppress("UNCHECKED_CAST")
            if ((row["files"] as List<Any?>).isNotEmpty()) { row.remove("author"); continue }
            val choices = (row["license"] as String).split(Regex("\\s+(?:OR|/)\\s+|[()]")).map { it.trim() }.filter { it.isNotEmpty() }
            val std = choices.firstNotNullOfOrNull { standard[it] }
            val author = row.remove("author") as String?
            when {
                std != null -> row["files"] = listOf(mapOf("file" to "LICENSE (standard text)", "text" to std))
                "MIT" in choices && author != null ->
                    row["files"] = listOf(mapOf("file" to "LICENSE (standard text, holder from Cargo.toml)", "text" to keep("MIT License\n\nCopyright (c) $author\n\n$mitBody")))
                else -> problems += "core: ${row["name"]}@${row["version"]} (${row["license"]}) ships no licence text"
            }
        }

        // The Android libraries: each module's POM, its parent's when it names no licence.
        fun pom(group: String, name: String, version: String): Element? {
            val file = dependencies.createArtifactResolutionQuery()
                .forModule(group, name, version)
                .withArtifacts(MavenModule::class.java, MavenPomArtifact::class.java)
                .execute().resolvedComponents
                .flatMap { it.getArtifacts(MavenPomArtifact::class.java) }
                .filterIsInstance<ResolvedArtifactResult>()
                .firstOrNull()?.file ?: return null
            return DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).documentElement
        }
        fun Element.child(tag: String): Element? =
            (0 until childNodes.length).map { childNodes.item(it) }.filterIsInstance<Element>().firstOrNull { it.tagName == tag }
        fun Element.children(tag: String): List<Element> =
            (0 until childNodes.length).map { childNodes.item(it) }.filterIsInstance<Element>().filter { it.tagName == tag }
        fun spdx(name: String, url: String): String? {
            val s = "$name $url".lowercase()
            return when {
                "apache" in s && ("2.0" in s || "license-2" in s) -> "Apache-2.0"
                "lgpl" in s && "2.1" in s -> "LGPL-2.1-or-later"
                Regex("\\bmit\\b").containsMatchIn(s) -> "MIT"
                else -> null
            }
        }
        val ids = configurations.getByName("debugRuntimeClasspath").incoming.resolutionResult.allComponents
            .mapNotNull { it.id as? ModuleComponentIdentifier }
            .distinctBy { "${it.group}:${it.module}:${it.version}" }
            .sortedBy { "${it.group}:${it.module}" }
        val android: List<Map<String, Any>> = ids.map { id: ModuleComponentIdentifier ->
            var p = pom(id.group, id.module, id.version)
            val homepage = p?.child("url")?.textContent?.trim().orEmpty().ifEmpty { p?.child("scm")?.child("url")?.textContent?.trim().orEmpty() }
            var licences = p?.child("licenses")?.children("license").orEmpty()
            var depth = 0
            while (licences.isEmpty() && p != null && depth++ < 4) {
                val parent = p.child("parent") ?: break
                p = pom(parent.child("groupId")?.textContent.orEmpty().trim(), parent.child("artifactId")?.textContent.orEmpty().trim(), parent.child("version")?.textContent.orEmpty().trim())
                licences = p?.child("licenses")?.children("license").orEmpty()
            }
            val named = licences.map { l -> l.child("name")?.textContent?.trim().orEmpty() to l.child("url")?.textContent?.trim().orEmpty() }
            val ids2 = named.map { (n, u) -> spdx(n, u) ?: n.ifEmpty { u } }.distinct()
            val expression = ids2.joinToString(" OR ").ifEmpty { "see library" }
            val text = ids2.firstNotNullOfOrNull { standard[it] }
            if (text == null) problems += "android: ${id.group}:${id.module}@${id.version} ($expression) has no licence text here"
            val files: List<Map<String, String>> =
                if (text != null) listOf(mapOf("file" to "LICENSE (standard text)", "text" to text)) else emptyList()
            mapOf<String, Any>(
                "name" to "${id.group}:${id.module}",
                "version" to id.version,
                "license" to expression,
                "repository" to homepage,
                "files" to files,
            )
        }
        // libwebrtc (6147): no Maven module, so no POM — its notice is the
        // LICENSE.md build_aar.py writes beside the AAR (WebRTC and every
        // third-party part linked in), its version the pinned commit of BUILD.txt.
        val webrtcBuild = webrtcAar.resolveSibling("BUILD.txt").takeIf { it.isFile }?.readLines().orEmpty()
        fun buildLine(key: String) = webrtcBuild.firstOrNull { it.startsWith("$key: ") }?.substringAfter(": ")?.trim().orEmpty()
        val webrtcNotice = webrtcAar.resolveSibling("LICENSE.md").takeIf { it.isFile }?.readText()
        if (webrtcNotice == null) problems += "android: libwebrtc has no LICENSE.md beside $webrtcAar"
        val webrtc: Map<String, Any> = mapOf(
            "name" to "org.webrtc:libwebrtc",
            "version" to listOf(buildLine("branch"), buildLine("commit").take(12)).filter { it.isNotEmpty() }.joinToString(" @ "),
            "license" to "BSD-3-Clause AND others (see text)",
            "repository" to "https://webrtc.googlesource.com/src",
            "files" to (webrtcNotice?.let { listOf(mapOf("file" to "LICENSE.md (build_aar.py)", "text" to keep(it))) } ?: emptyList()),
        )
        if (problems.isNotEmpty()) throw GradleException("the third-party list is incomplete:\n  " + problems.joinToString("\n  "))

        val list = mapOf<String, Any>(
            "v" to 1,
            "commit" to System.getenv("AREGOLAND_COMMIT").orEmpty(),
            "own" to mapOf("name" to "Aregoland", "license" to "Apache-2.0", "text" to apache),
            "core" to core,
            "android" to android + webrtc,
            "texts" to texts,
        )
        val file = out.get().asFile
        file.parentFile.mkdirs()
        file.writeText(groovy.json.JsonOutput.toJson(list))
        logger.lifecycle("licences.json: ${core.size} crates, ${android.size + 1} Android libraries, ${texts.size} texts")
    }
}

tasks.named("preBuild") { dependsOn(copyGlyphs, copyLogo, checkStrings, checkVersionAboveTauri, checkCoreLibs, checkWebrtc, writeLicences) }

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2025.05.01")
    implementation(composeBom)
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.core:core-ktx:1.16.0")
    // UniFFI's Kotlin calls go through JNA (Aras' yes 3642g, Q424; card 0.133):
    // the aar carries libjnidispatch for the phone ABIs.
    implementation("net.java.dev.jna:jna:5.19.1@aar")
    // libwebrtc, self-built (6147, see webrtcAar above): the data channel and,
    // later, calls. Nothing of Google's prebuilt package (Q1538).
    implementation(files(webrtcAar))

}
