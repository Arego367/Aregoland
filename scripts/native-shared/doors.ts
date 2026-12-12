/**
 * The doors for the core (Vision 1B.2A.3L sheet N2, step 3642j): every store
 * key the web app declares through `localKey`/`localKeyFamily`
 * (`src/app/lib/local-store.ts`, card 0.78) with its reach answer, read from
 * the source with the TypeScript parser and written as
 * `native/shared/generated/doors/local-keys.json`.
 *
 * The core's build (`core/build.rs`) turns this file and
 * `vectors/delivery-rules.json` (card 0.57) into Rust types: a store key the
 * list does not name, and a send whose kind has no row, do not compile in the
 * core either. Committed, because the core's builds and the land gate's
 * module hash read it; since 6091p nothing compares it on the way to main, so
 * every build that compiles the core writes it fresh first (Android:
 * build-app.sh; the land path's core rebuild: seat-build.sh `wasm-write`,
 * whose zip the Türsteher lays onto the candidate — cover 6303).
 *
 * Only the answer travels (name, family or not, stays/travels and its value);
 * the `why`/`how` sentences stay in the TS source, where the gate
 * (`tests/local-key-reach.smoke.mjs`) holds them non-empty.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

import type { Part } from './types';

const LOCAL_STORE = 'src/app/lib/local-store.ts';
const MAKERS = new Map([
  ['localKey', false],
  ['localKeyFamily', true],
]);

export interface DoorKey {
  name: string;
  family: boolean;
  /** `stays` with its reason, or `travels` with `pot`/`space`/`server`/`guardian`/`sender`. */
  reach: { stays: string } | { travels: string; pot?: string };
  declaredIn: string;
}

function sourceFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = path.join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
    }
  };
  walk(path.join(root, 'src'));
  return out;
}

class Resolver {
  private parsed = new Map<string, ts.SourceFile>();
  constructor(private root: string) {}

  file(abs: string): ts.SourceFile | null {
    if (this.parsed.has(abs)) return this.parsed.get(abs)!;
    let text: string;
    try {
      text = readFileSync(abs, 'utf-8');
    } catch {
      return null;
    }
    const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, false, abs.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    this.parsed.set(abs, sf);
    return sf;
  }

  private importTarget(from: string, spec: string): string | null {
    let base: string;
    if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
    else if (spec.startsWith('@/')) base = path.join(this.root, 'src', spec.slice(2));
    else return null;
    for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) {
      try {
        if (statSync(c).isFile()) return c;
      } catch {
        /* next */
      }
    }
    return null;
  }

  /** The initializer of a top-level `const NAME`, following one import hop at a time. */
  private constInit(sf: ts.SourceFile, name: string, depth = 0): { sf: ts.SourceFile; expr: ts.Expression } | null {
    if (depth > 6) return null;
    for (const st of sf.statements) {
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return { sf, expr: d.initializer };
        }
      }
      if (ts.isImportDeclaration(st) && st.importClause?.namedBindings && ts.isNamedImports(st.importClause.namedBindings)) {
        for (const el of st.importClause.namedBindings.elements) {
          if (el.name.text !== name) continue;
          const target = this.importTarget(sf.fileName, (st.moduleSpecifier as ts.StringLiteral).text);
          const tsf = target ? this.file(target) : null;
          return tsf ? this.constInit(tsf, (el.propertyName ?? el.name).text, depth + 1) : null;
        }
      }
      if (ts.isExportDeclaration(st) && st.moduleSpecifier && st.exportClause && ts.isNamedExports(st.exportClause)) {
        for (const el of st.exportClause.elements) {
          if (el.name.text !== name) continue;
          const target = this.importTarget(sf.fileName, (st.moduleSpecifier as ts.StringLiteral).text);
          const tsf = target ? this.file(target) : null;
          return tsf ? this.constInit(tsf, (el.propertyName ?? el.name).text, depth + 1) : null;
        }
      }
    }
    return null;
  }

  private strip(e: ts.Expression): ts.Expression {
    while (ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e)) {
      e = e.expression;
    }
    return e;
  }

  text(sf: ts.SourceFile, e: ts.Expression): string | null {
    e = this.strip(e);
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const a = this.text(sf, e.left);
      const b = this.text(sf, e.right);
      return a != null && b != null ? a + b : null;
    }
    if (ts.isTemplateExpression(e)) {
      let s = e.head.text;
      for (const span of e.templateSpans) {
        const v = this.text(sf, span.expression);
        if (v == null) return null;
        s += v + span.literal.text;
      }
      return s;
    }
    if (ts.isIdentifier(e)) {
      const hit = this.constInit(sf, e.text);
      return hit ? this.text(hit.sf, hit.expr) : null;
    }
    return null;
  }

  fields(sf: ts.SourceFile, e: ts.Expression): { sf: ts.SourceFile; props: Map<string, ts.Expression> } | null {
    e = this.strip(e);
    if (ts.isIdentifier(e)) {
      const hit = this.constInit(sf, e.text);
      return hit ? this.fields(hit.sf, hit.expr) : null;
    }
    if (!ts.isObjectLiteralExpression(e)) return null;
    const props = new Map<string, ts.Expression>();
    for (const p of e.properties) {
      if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) props.set(p.name.text, p.initializer);
      else if (ts.isShorthandPropertyAssignment(p)) props.set(p.name.text, p.name);
      else if (ts.isSpreadAssignment(p)) {
        const inner = this.fields(sf, p.expression);
        if (!inner) return null;
        for (const [k, v] of inner.props) props.set(k, v);
        if (inner.sf !== sf) return null; // spread across files: values would resolve in the wrong file
      } else return null;
    }
    return { sf, props };
  }
}

/** The local names under which a file imported the two makers. */
function makerNames(sf: ts.SourceFile): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause?.namedBindings) continue;
    const spec = (st.moduleSpecifier as ts.StringLiteral).text;
    if (!/(^|\/)local-store$/.test(spec)) continue;
    const nb = st.importClause.namedBindings;
    if (ts.isNamedImports(nb)) {
      for (const el of nb.elements) {
        const orig = (el.propertyName ?? el.name).text;
        if (MAKERS.has(orig)) out.set(el.name.text, MAKERS.get(orig)!);
      }
    } else if (ts.isNamespaceImport(nb)) {
      for (const [m, fam] of MAKERS) out.set(`${nb.name.text}.${m}`, fam);
    }
  }
  return out;
}

const collected = new Map<string, { keys: DoorKey[]; problems: string[] }>();

/** One read per run: generate and verify ask for the same answer. */
export function collectDoorKeys(root: string): { keys: DoorKey[]; problems: string[] } {
  if (!collected.has(root)) collected.set(root, readDoorKeys(root));
  return collected.get(root)!;
}

function readDoorKeys(root: string): { keys: DoorKey[]; problems: string[] } {
  const resolver = new Resolver(root);
  const keys: DoorKey[] = [];
  const problems: string[] = [];
  for (const abs of sourceFiles(root)) {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (rel === LOCAL_STORE) continue;
    const sf = resolver.file(abs);
    if (!sf) continue;
    const names = makerNames(sf);
    if (names.size === 0) continue;
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const callee = n.expression.getText(sf);
        const family = names.get(callee);
        if (family !== undefined) {
          const where = `${rel}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
          const [nameArg, reachArg] = n.arguments;
          const name = nameArg ? resolver.text(sf, nameArg) : null;
          const f = reachArg ? resolver.fields(sf, reachArg) : null;
          if (name == null) problems.push(`${where}: the key name does not resolve to a fixed text`);
          else if (!f) problems.push(`${where} (${name}): the reach is not a readable object`);
          else {
            const stays = f.props.get('stays');
            const travels = f.props.get('travels');
            if (stays) {
              const v = resolver.text(f.sf, stays);
              if (v == null) problems.push(`${where} (${name}): stays without a readable reason`);
              else keys.push({ name, family, reach: { stays: v }, declaredIn: rel });
            } else if (travels) {
              const v = resolver.text(f.sf, travels);
              const pot = f.props.get('pot');
              const potName = pot ? resolver.text(f.sf, pot) : null;
              if (v == null) problems.push(`${where} (${name}): travels without a readable way`);
              else if (v === 'pot' && potName == null) problems.push(`${where} (${name}): travels by pot without a readable pot name`);
              else keys.push({ name, family, reach: v === 'pot' ? { travels: v, pot: potName! } : { travels: v }, declaredIn: rel });
            } else problems.push(`${where} (${name}): reach without stays or travels`);
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  keys.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : Number(a.family) - Number(b.family)));
  return { keys, problems };
}

const STAY_REASONS = ['secret', 'device', 'transport', 'cache', 'marker', 'diagnostics', 'unserved'];
const CARRIED_VIA = ['pot', 'space', 'server', 'guardian', 'sender'];

export const part: Part = {
  name: 'doors',
  dir: 'doors',
  committed: true,
  async generate(root) {
    const { keys } = collectDoorKeys(root);
    // One entry per name: the TS gate already refuses a second declaration
    // with another answer; an identical repeat collapses here.
    const seen = new Map<string, DoorKey>();
    for (const k of keys) {
      const id = `${k.family ? 'f' : 'k'}:${k.name}`;
      if (!seen.has(id)) seen.set(id, k);
    }
    const doc = {
      format: 'local-keys',
      note: 'Every store key of the web app with its reach answer (card 0.78). Generated by scripts/native-shared/doors.ts; core/build.rs turns it into the core\'s LocalKey type. Do not edit by hand.',
      sources: ['src/app/lib/local-store.ts'],
      keys: [...seen.values()],
    };
    return [{ path: 'doors/local-keys.json', data: `${JSON.stringify(doc, null, 2)}\n` }];
  },
  async verify(root, outputs) {
    const bad: string[] = [];
    const { keys, problems } = collectDoorKeys(root);
    bad.push(...problems);
    if (keys.length < 300) bad.push(`only ${keys.length} declarations found (several hundred expected) — the reader misses the source`);
    const byName = new Map<string, DoorKey>();
    for (const k of keys) {
      const id = `${k.family ? 'f' : 'k'}:${k.name}`;
      const before = byName.get(id);
      if (before && JSON.stringify(before.reach) !== JSON.stringify(k.reach)) {
        bad.push(`${k.name} is declared twice with different reach (${before.declaredIn}, ${k.declaredIn})`);
      }
      byName.set(id, k);
      if ('stays' in k.reach && !STAY_REASONS.includes(k.reach.stays)) bad.push(`${k.name}: unknown stay reason ${k.reach.stays}`);
      if ('travels' in k.reach && !CARRIED_VIA.includes(k.reach.travels)) bad.push(`${k.name}: unknown way ${k.reach.travels}`);
      if (!/^[\x20-\x7e]+$/.test(k.name)) bad.push(`${k.name}: not a plain ASCII key name`);
    }
    if (outputs.length !== 1) bad.push('doors writes exactly one file');
    return bad;
  },
};
