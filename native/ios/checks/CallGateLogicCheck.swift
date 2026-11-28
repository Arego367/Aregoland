import Foundation

// The checker of the iPhone's call gate (5452) — against the REAL
// AregolandShell/CallGateLogic.swift, no test framework, no app. It replays
// every `gate` step of the core's vector file and exits non-zero on any miss.
// Run by devices/apple-common.sh `xcode_project` before every Apple build:
//   swiftc -parse-as-library native/ios/AregolandShell/CallGateLogic.swift native/ios/checks/CallGateLogicCheck.swift -o /tmp/gate
//   /tmp/gate native/shared/generated/vectors/ring-gate.json

func fail(_ text: String) -> Never {
    FileHandle.standardError.write(Data("X \(text)\n".utf8))
    exit(1)
}

func json(_ text: String) -> Any {
    guard let v = try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed]) else {
        fail("no JSON: \(text)")
    }
    return v
}

@main
enum CallGateLogicCheck {
    static func main() {
        let args = CommandLine.arguments
        guard args.count > 1 else { fail("ring-gate.json: no path given") }
        guard let raw = try? String(contentsOfFile: args[1], encoding: .utf8),
              let doc = json(raw) as? [String: Any], let steps = doc["steps"] as? [[String: Any]] else {
            fail("ring-gate.json: not readable at \(args[1])")
        }

        var count = 0, bad = 0
        for st in steps where st["fn"] as? String == "gate" {
            count += 1
            let name = st["name"] as? String ?? "?"
            guard let a = json(st["args"] as? String ?? "") as? [Any], a.count == 3,
                  let p = json(a[0] as? String ?? "") as? [String: Any] else { fail("core gate \(name): bad args") }
            let m = CallGateLogic.mirror(p)
            let groupRing = (a[2] as? NSNumber)?.boolValue == true
            let got = CallGateLogic.allows(m, room: a[1] as? String, groupRing: groupRing) ? "true" : "false"
            if got != st["ret"] as? String {
                FileHandle.standardError.write(Data("X core gate \(name)\n  core: \(st["ret"] ?? "?")\n  shell: \(got)\n".utf8))
                bad += 1
            }
        }
        if count < 30 { fail("ring-gate.json: only \(count) gate steps") }
        if bad > 0 { fail("\(bad) of \(count) core gate steps missed") }
        print("OK \(count) gate steps of the core (ring-gate.json)")
    }
}
