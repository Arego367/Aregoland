// The C# bindings smoke (N2 bindings, cover sheet 3997; card 0.133).
//
// Opens a profile through the generated bindings, replays
// native/shared/bindings/smoke.tsv — one action per module card, its view
// model read back — then closes the profile, opens the same file again and
// checks that every row still holds. The same calls the Windows app makes.
//
// Usage: dotnet run -- <smoke.tsv> <profile file>
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Aregoland.Core;

namespace Aregoland.BindingsSmoke;

record Row(int Line, byte Card, string Verb, string Input, string MustContain);

sealed class Heard : ChangeListener {
    public readonly List<byte> Cards = new();
    public AppCore Core;
    public void Changed(byte card) {
        Cards.Add(card);
        // Read inside the notice: the core tells outside its lock.
        Core.Read(card);
    }
}

static class Smoke {
    static void Fail(string msg) {
        Console.Error.WriteLine($"[bindings-smoke] cs: RED — {msg}");
        Environment.Exit(1);
    }

    static List<Row> Rows(string path) {
        var rows = new List<Row>();
        var lines = File.ReadAllLines(path);
        for (int i = 0; i < lines.Length; i++) {
            var raw = lines[i];
            if (raw.Trim().Length == 0 || raw.StartsWith("#")) continue;
            var f = raw.Split('\t');
            if (f.Length != 4) Fail($"smoke.tsv line {i + 1}: {f.Length} columns, not 4");
            rows.Add(new Row(i + 1, byte.Parse(f[0]), f[1], f[2], f[3]));
        }
        return rows;
    }

    static void Check(AppCore core, Row r, string answer, string phase) {
        if (r.MustContain == "-") return;
        var seen = r.Verb == "act" ? core.Read(r.Card) : answer ?? core.Query(r.Card, r.Input);
        if (!seen.Contains(r.MustContain, StringComparison.Ordinal))
            Fail($"{phase}, line {r.Line}, card {r.Card}: `{r.MustContain}` not in {seen.Substring(0, Math.Min(400, seen.Length))}");
    }

    static void Expect<T>(Action call, string what) where T : Exception {
        try { call(); } catch (T) { return; }
        Fail(what);
    }

    static int Main(string[] args) {
        if (args.Length != 2) Fail("usage: <smoke.tsv> <profile file>");
        var table = Rows(args[0]);
        var path = args[1];
        var key = Enumerable.Repeat((byte)0x5a, 32).ToArray();

        var core = AppCore.Open(path, key, "test");
        var carried = core.Cards().ToHashSet();
        foreach (var c in table.Select(r => r.Card).Distinct())
            if (!carried.Contains(c)) Fail($"the core does not carry card {c}");

        var heard = new Heard { Core = core };
        var id = core.Subscribe(heard);
        foreach (var r in table) {
            switch (r.Verb) {
                case "act":
                    heard.Cards.Clear();
                    core.Act(r.Card, r.Input);
                    if (!heard.Cards.Contains(r.Card)) Fail($"line {r.Line}: card {r.Card} acted, but its listener heard [{string.Join(",", heard.Cards)}]");
                    Check(core, r, null, "first open");
                    break;
                case "query":
                    Check(core, r, core.Query(r.Card, r.Input), "first open");
                    break;
                default:
                    Fail($"line {r.Line}: verb `{r.Verb}`");
                    break;
            }
        }

        // The three kinds of fault cross as typed exceptions.
        var first = table.First(r => r.Verb == "act");
        Expect<CoreFault.Format>(() => core.Act(1, "{}"), "card 1 took an action");
        Expect<CoreFault.Format>(() => core.Act(first.Card, "not json"), "an action that is no JSON went through");
        core.Unsubscribe(id);
        heard.Cards.Clear();
        core.Act(first.Card, first.Input);
        if (heard.Cards.Count > 0) Fail("an unsubscribed listener still heard");

        core.Dispose();
        Expect<CoreFault.Format>(() => AppCore.Open(path, new byte[31], "test").Dispose(), "a seal key of 31 bytes opened the profile");

        core = AppCore.Open(path, key, "test");
        foreach (var r in table) Check(core, r, null, "after reopening");
        core.Dispose();
        Console.WriteLine($"[bindings-smoke] cs: green — {table.Count} rows, {table.Select(r => r.Card).Distinct().Count()} cards, reopened");
        return 0;
    }
}
