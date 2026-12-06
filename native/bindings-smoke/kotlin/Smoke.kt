// The Kotlin bindings smoke (N2 bindings, cover sheet 3997; card 0.133).
//
// Opens a profile through the generated bindings (native/shared/generated/
// bindings/kotlin, JNA), replays native/shared/bindings/smoke.tsv — one action
// per module card, its view model read back — then closes the profile, opens
// the same file again and checks that every row still holds. Run by
// scripts/bindings-smoke.sh (seat build kind `bindings`) on the JVM with the
// core built for the build server; the same calls an Android app makes.
//
// Usage: Smoke <smoke.tsv> <profile file>
package eu.aregoland.bindingssmoke

import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import eu.aregoland.core.CoreFault
import eu.aregoland.core.RequestSigner
import eu.aregoland.core.ServerLine
import java.io.File
import kotlin.system.exitProcess

private class Row(val line: Int, val card: UByte, val verb: String, val input: String, val mustContain: String)

private fun rows(table: File): List<Row> = table.readLines().mapIndexedNotNull { i, raw ->
    if (raw.isBlank() || raw.startsWith("#")) return@mapIndexedNotNull null
    val f = raw.split('\t')
    require(f.size == 4) { "smoke.tsv line ${i + 1}: ${f.size} columns, not 4" }
    Row(i + 1, f[0].toUByte(), f[1], f[2], f[3])
}

private fun fail(msg: String): Nothing {
    System.err.println("[bindings-smoke] kotlin: RED — $msg")
    exitProcess(1)
}

private fun check(core: AppCore, r: Row, answer: String?, phase: String) {
    if (r.mustContain == "-") return
    val seen = if (r.verb == "act") core.read(r.card) else answer ?: core.query(r.card, r.input)
    if (!seen.contains(r.mustContain)) fail("$phase, line ${r.line}, card ${r.card}: `${r.mustContain}` not in ${seen.take(400)}")
}

fun main(args: Array<String>) {
    if (args.size != 2) fail("usage: Smoke <smoke.tsv> <profile file>")
    val table = rows(File(args[0]))
    val path = args[1]
    val key = ByteArray(32) { 0x5a }

    var core = AppCore.open(path, key, "test")
    val carried = core.cards().map { it.toUByte() }.toSet()
    for (c in table.map { it.card }.toSet()) if (c !in carried) fail("the core does not carry card $c")

    // A listener that reads inside its notice: the core told it outside its
    // lock, or this call would wait on itself.
    val heard = mutableListOf<UByte>()
    val listener = object : ChangeListener {
        override fun changed(card: UByte) {
            heard.add(card)
            core.read(card)
        }
    }
    val id = core.subscribe(listener)

    for (r in table) {
        when (r.verb) {
            "act" -> {
                heard.clear()
                core.act(r.card, r.input)
                if (r.card !in heard) fail("line ${r.line}: card ${r.card} acted, but its listener heard $heard")
                check(core, r, null, "first open")
            }
            "query" -> check(core, r, core.query(r.card, r.input), "first open")
            else -> fail("line ${r.line}: verb `${r.verb}`")
        }
    }

    // The three kinds of fault cross as typed exceptions.
    try { core.act(1u, "{}"); fail("card 1 took an action") } catch (e: CoreFault.Format) { }
    try { core.act(r0(table).card, "not json"); fail("an action that is no JSON went through") } catch (e: CoreFault.Format) { }
    core.unsubscribe(id)
    heard.clear()
    core.act(r0(table).card, r0(table).input)
    if (heard.isNotEmpty()) fail("an unsubscribed listener still heard $heard")

    core.close()
    try {
        AppCore.open(path, ByteArray(31), "test").close(); fail("a seal key of 31 bytes opened the profile")
    } catch (e: CoreFault.Format) { }

    // The server face (4476d): the core asks the app's signer through the
    // callback; a signer that says no stops the call before anything is sent
    // (nobody listens on port 9: a sent call would answer CoreFault.Net).
    var asked: String? = null
    val line = ServerLine.open("http://127.0.0.1:9")
    try {
        line.call(
            "eudi-register", "smoke-device", emptyList(), "[]", "[[\"device_id\",\"smoke-device\"],[\"eudi_hash\",\"h\"]]", null, null,
            object : RequestSigner { override fun sign(canonical: String): String? { asked = canonical; return null } },
        )
        fail("a call went on without a signature")
    } catch (e: CoreFault.Refused) {
        if (e.rule != "sign") fail("the refused signature answered rule ${e.rule}")
    }
    if (asked?.contains("smoke-device") != true) fail("the signer was not asked for the canonical string (got $asked)")
    try { line.call("no-such-route", "d", emptyList(), "[]", "[]", null, null, object : RequestSigner { override fun sign(canonical: String): String? = null }); fail("an unknown route went through") } catch (e: CoreFault.Format) { }
    // An open route (4476x, the attestation nonce) is sent without asking any
    // signer: the dead port answers CoreFault.Net, never a signer call.
    try {
        line.call("attestation-challenge", "", emptyList(), "[]", "[]", null, null, object : RequestSigner { override fun sign(canonical: String): String? = fail("an open route asked for a signature") })
        fail("a call to a dead port answered")
    } catch (e: CoreFault.Net) { }
    line.close()

    core = AppCore.open(path, key, "test")
    for (r in table) check(core, r, null, "after reopening")
    core.close()
    println("[bindings-smoke] kotlin: green — ${table.size} rows, ${table.map { it.card }.toSet().size} cards, reopened")
}

private fun r0(table: List<Row>): Row = table.first { it.verb == "act" }
