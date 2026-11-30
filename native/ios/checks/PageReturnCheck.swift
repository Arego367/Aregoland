import Foundation

// The checker of the shell's page return (5492) — against the REAL
// AregolandShell/PageReturn.swift, no test framework, no app. Each case is a
// row of events and the actions they must give; exits non-zero on any miss.
// Run by devices/apple-common.sh `xcode_project` before every Apple build:
//   swiftc -parse-as-library native/ios/AregolandShell/PageReturn.swift native/ios/checks/PageReturnCheck.swift -o /tmp/page
//   /tmp/page

typealias E = PageReturn.Event
typealias A = PageReturn.Action

var misses = 0

func expect(_ name: String, _ rows: [(E, A)]) {
    var r = PageReturn()
    for (i, (event, want)) in rows.enumerated() {
        let got = r.on(event)
        if got != want {
            FileHandle.standardError.write(Data("X \(name): event \(i + 1) \(event) gave \(got), wanted \(want)\n".utf8))
            misses += 1
            return
        }
    }
    print("ok \(name)")
}

@main
enum PageReturnCheck {
    static func main() {
        // 29.11.2026: the page's process killed for memory, the one load after it brought nothing.
        expect("a killed page is loaded at once", [
            (.loadAsked, .none), (.committed, .none), (.finished, .none),
            (.terminated, .loadNow),
        ])
        expect("the load after the kill that never commits is made again by the watchdog", [
            (.loadAsked, .none), (.finished, .none),
            (.terminated, .loadNow), (.loadAsked, .none),
            (.watchdog, .loadAfter(2)),
        ])
        expect("a failed load is tried again with a growing pause", [
            (.loadAsked, .none), (.loadFailed(cancelled: false), .loadNow),
            (.loadAsked, .none), (.loadFailed(cancelled: false), .loadAfter(2)),
            (.loadAsked, .none), (.loadFailed(cancelled: false), .loadAfter(5)),
            (.loadAsked, .none), (.loadFailed(cancelled: false), .loadAfter(15)),
            (.loadAsked, .none), (.loadFailed(cancelled: false), .loadAfter(30)),
            (.loadAsked, .none), (.loadFailed(cancelled: false), .loadAfter(60)),
            (.loadAsked, .none), (.loadFailed(cancelled: false), .loadAfter(60)),
        ])
        expect("our own next load cancelling the one before is no failure", [
            (.loadAsked, .none), (.loadFailed(cancelled: true), .none),
            (.becameActive, .none),
        ])
        expect("a finished page starts the tries again", [
            (.loadAsked, .none), (.loadFailed(cancelled: false), .loadNow),
            (.loadAsked, .none), (.loadFailed(cancelled: false), .loadAfter(2)),
            (.loadAsked, .none), (.committed, .none), (.finished, .none),
            (.terminated, .loadNow),
        ])
        expect("a page that dies on every load before finishing backs off", [
            (.loadAsked, .none), (.finished, .none),
            (.terminated, .loadNow), (.loadAsked, .none), (.committed, .none),
            (.terminated, .loadAfter(2)), (.loadAsked, .none), (.committed, .none),
            (.terminated, .loadAfter(5)),
        ])
        expect("a broken page is loaded when the app comes to the front", [
            (.loadAsked, .none), (.finished, .none),
            (.terminated, .loadNow), (.loadAsked, .none),
            (.loadFailed(cancelled: false), .loadAfter(2)),
            (.becameActive, .loadNow),
        ])
        expect("a healthy page is left alone at the front and by a late watchdog", [
            (.loadAsked, .none), (.becameActive, .none),
            (.committed, .none), (.watchdog, .none), (.finished, .none),
            (.becameActive, .none), (.watchdog, .none),
        ])
        expect("a page that drew is no longer broken", [
            (.loadAsked, .none), (.finished, .none),
            (.terminated, .loadNow), (.loadAsked, .none), (.committed, .none),
            (.becameActive, .none),
        ])
        // 5496: the page's own reload renews an aged process, never in a call.
        let bound = PageReturn.renewAfterSeconds
        let renewRows: [(String, Double, Bool, Bool)] = [
            ("a young process keeps the reload", bound - 1, false, false),
            ("an aged process is renewed at the reload", bound, false, true),
            ("a two-day process is renewed", 48 * 3600, false, true),
            ("not while the camera or microphone runs", 48 * 3600, true, false),
            ("the bound lies between 6 h and 24 h", 6 * 3600 - 1, false, false),
        ]
        for (name, age, capturing, want) in renewRows {
            let got = PageReturn.renewAtReload(processAgeSeconds: age, capturing: capturing)
            if got != want {
                FileHandle.standardError.write(Data("X \(name): age \(age) capturing \(capturing) gave \(got)\n".utf8))
                misses += 1
            } else {
                print("ok \(name)")
            }
        }
        if bound > 24 * 3600 {
            FileHandle.standardError.write(Data("X the bound \(bound) s is past a day: the kills came from 42 h\n".utf8))
            misses += 1
        }
        if misses > 0 { exit(1) }
        print("page return: all cases green")
    }
}
