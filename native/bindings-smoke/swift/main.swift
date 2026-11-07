// The Swift bindings smoke (N2 bindings, cover sheet 3997; card 0.133).
//
// Opens a profile through the generated bindings (native/shared/generated/
// bindings/swift), replays native/shared/bindings/smoke.tsv — one action per
// module card, its view model read back — then closes the profile, opens the
// same file again and checks that every row still holds. The same calls the
// iPhone and Mac apps make. Built and run on the Mac by
// devices/bindings-swift.sh (`kz-device mac start <folder> bindings-swift`).
//
// Usage: smoke <smoke.tsv> <profile file>
import Foundation

struct Row {
    let line: Int
    let card: UInt8
    let verb: String
    let input: String
    let mustContain: String
}

func fail(_ msg: String) -> Never {
    FileHandle.standardError.write("[bindings-smoke] swift: RED — \(msg)\n".data(using: .utf8)!)
    exit(1)
}

func rows(_ path: String) -> [Row] {
    guard let text = try? String(contentsOfFile: path, encoding: .utf8) else { fail("cannot read \(path)") }
    var out: [Row] = []
    for (i, raw) in text.components(separatedBy: "\n").enumerated() {
        if raw.trimmingCharacters(in: .whitespaces).isEmpty || raw.hasPrefix("#") { continue }
        let f = raw.components(separatedBy: "\t")
        guard f.count == 4, let card = UInt8(f[0]) else { fail("smoke.tsv line \(i + 1): not 4 columns with a card") }
        out.append(Row(line: i + 1, card: card, verb: f[1], input: f[2], mustContain: f[3]))
    }
    return out
}

func check(_ core: AppCore, _ r: Row, _ answer: String?, _ phase: String) throws {
    if r.mustContain == "-" { return }
    let seen = r.verb == "act" ? try core.read(card: r.card) : try answer ?? core.query(card: r.card, query: r.input)
    if !seen.contains(r.mustContain) { fail("\(phase), line \(r.line), card \(r.card): `\(r.mustContain)` not in \(seen.prefix(400))") }
}

final class Heard: ChangeListener, @unchecked Sendable {
    var cards: [UInt8] = []
    weak var core: AppCore?
    func changed(card: UInt8) {
        cards.append(card)
        // Read inside the notice: the core tells outside its lock.
        _ = try? core?.read(card: card)
    }
}

func isFormat(_ e: Error) -> Bool {
    if case CoreFault.Format = e { return true }
    return false
}

func run() throws {
    let args = CommandLine.arguments
    if args.count != 3 { fail("usage: smoke <smoke.tsv> <profile file>") }
    let table = rows(args[1])
    let path = args[2]
    let key = Data(repeating: 0x5a, count: 32)

    var core: AppCore? = try AppCore.open(path: path, sealKey: key, world: "test")
    let carried = Set(core!.cards())
    for c in Set(table.map { $0.card }) where !carried.contains(c) { fail("the core does not carry card \(c)") }

    let heard = Heard()
    heard.core = core
    let id = core!.subscribe(listener: heard)
    for r in table {
        switch r.verb {
        case "act":
            heard.cards = []
            _ = try core!.act(card: r.card, action: r.input)
            if !heard.cards.contains(r.card) { fail("line \(r.line): card \(r.card) acted, but its listener heard \(heard.cards)") }
            try check(core!, r, nil, "first open")
        case "query":
            try check(core!, r, try core!.query(card: r.card, query: r.input), "first open")
        default:
            fail("line \(r.line): verb `\(r.verb)`")
        }
    }

    // The three kinds of fault cross as typed errors.
    let first = table.first { $0.verb == "act" }!
    do { _ = try core!.act(card: 1, action: "{}"); fail("card 1 took an action") } catch { if !isFormat(error) { throw error } }
    do { _ = try core!.act(card: first.card, action: "not json"); fail("an action that is no JSON went through") } catch { if !isFormat(error) { throw error } }
    core!.unsubscribe(id: id)
    heard.cards = []
    _ = try core!.act(card: first.card, action: first.input)
    if !heard.cards.isEmpty { fail("an unsubscribed listener still heard \(heard.cards)") }

    core = nil // the last reference: the profile closes
    do { _ = try AppCore.open(path: path, sealKey: Data(count: 31), world: "test"); fail("a seal key of 31 bytes opened the profile") } catch { if !isFormat(error) { throw error } }

    let again = try AppCore.open(path: path, sealKey: key, world: "test")
    for r in table { try check(again, r, nil, "after reopening") }
    print("[bindings-smoke] swift: green — \(table.count) rows, \(Set(table.map { $0.card }).count) cards, reopened")
}

do { try run() } catch { fail("\(error)") }
