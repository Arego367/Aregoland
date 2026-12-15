// The shared source reader for tests (2373).
//
// A test that holds a BEHAVIOUR claim by reading source text is only as good as
// what it reads. A regex over the raw file is fooled by three things, each
// measured at 1352h: a `// ` in front of the bolt (the wording stays), an
// `if (false)` around it, and a call whose result nobody looks at. This module
// is the one place that reads source for a test, and it reads it the way the
// compiler does — through the TypeScript parser, not through a regex.
//
// Three levels, strongest last. Use the strongest one the code allows.
//
//  1. `code(path)` — the file with comments removed (and, on request, string
//     contents blanked), same length and same line breaks. A drop-in for a
//     test that still matches text: a commented-out line is gone.
//  2. The FORM of a bolt — `guardsIn(fn, …)`, `isLive(node, fn)`,
//     `resultUsed(call)`: a guard is an `if (!x(…)[.pass]) return;` that
//     stands on a path that runs. Its name alone is not asked for.
//  3. `cut(path, locate)` + `drive(text, scope)` — the function itself, cut
//     out of the file and run. Every free name it reads resolves through the
//     scope the test hands in; a name the test did not hand in becomes a
//     recording stub (or throws, with `strict`). What the code touched is the
//     measurement, so a branch that runs where it must not is seen — however
//     its wording stands. `group-guardian-admission` did this first for the
//     invitation path; this is the same move, shared.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, extname } from "node:path";
import tsModule from "typescript";

export const ts = tsModule;
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const abs = (p) => (p instanceof URL ? fileURLToPath(p) : p.startsWith("/") ? p : resolve(ROOT, p));

/** The raw file. `path` is repo-relative, absolute, or a URL. */
export function read(path) {
  return readFileSync(abs(path), "utf8");
}

const parsed = new Map();
/** The file as the compiler sees it (cached per path). */
export function parse(path) {
  const p = abs(path);
  if (!parsed.has(p)) parsed.set(p, parseText(read(p), p));
  return parsed.get(p);
}

/** Parse a text; the extension of `name` decides TS or TSX. */
export function parseText(text, name = "x.ts") {
  const ext = extname(name);
  const kind = ext === ".tsx" ? ts.ScriptKind.TSX : ext === ".js" || ext === ".mjs" ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  return ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, kind);
}

// ── 1. Code without comments ────────────────────────────────────────────────

const STRINGISH = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.RegularExpressionLiteral,
  ts.SyntaxKind.JsxText,
]);

/**
 * The text with every comment replaced by blanks (line breaks kept, so offsets
 * and line numbers stay those of the file). With `strings: false` the contents
 * of string, template and regex literals and JSX text are blanked as well —
 * their delimiters stay, so `"…"` still reads as a string.
 */
export function stripText(text, { name = "x.ts", strings = true } = {}) {
  const sf = parseText(text, name);
  const out = text.replace(/[^\n]/g, " ").split("");
  const keep = (from, to) => { for (let i = from; i < to; i++) out[i] = text[i]; };
  const visit = (node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const kids = node.getChildren(sf);
    if (kids.length === 0) {
      const start = node.getStart(sf);
      if (!strings && STRINGISH.has(node.kind)) {
        // Keep the delimiters, blank the inside.
        const t = text.slice(start, node.end);
        const open = 1;
        const close = node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle ? 2
          : node.kind === ts.SyntaxKind.JsxText ? 0
          : node.kind === ts.SyntaxKind.RegularExpressionLiteral ? t.length - t.lastIndexOf("/") : 1;
        if (node.kind !== ts.SyntaxKind.JsxText) {
          keep(start, start + open);
          keep(node.end - close, node.end);
        }
        return;
      }
      keep(start, node.end);
      return;
    }
    for (const k of kids) visit(k);
  };
  visit(sf);
  return out.join("");
}

/** `stripText` over a file. */
export function code(path, opts = {}) {
  return stripText(read(path), { name: abs(path), ...opts });
}

// ── 2. Nodes, forms, liveness ───────────────────────────────────────────────

/** Every node under `root` (depth first) for which `pred` holds. */
export function findAll(root, pred) {
  const hits = [];
  const walk = (n) => { if (pred(n)) hits.push(n); ts.forEachChild(n, walk); };
  walk(root);
  return hits;
}

const isFunctionLike = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n)
  || ts.isMethodDeclaration(n) || ts.isGetAccessor(n) || ts.isSetAccessor(n) || ts.isConstructorDeclaration(n);

/**
 * The function called `name` in `root`: a declaration, a method, or a
 * `const name = (…) => …` / `function` expression. With several, the first.
 */
export function findFunction(root, name) {
  const hits = findAll(root, (n) => {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name?.getText() === name && n.body) return true;
    if (ts.isVariableDeclaration(n) && n.name.getText() === name && n.initializer
      && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) return true;
    return false;
  });
  if (!hits.length) return null;
  const h = hits[0];
  return ts.isVariableDeclaration(h) ? h.initializer : h;
}

/** The name a callee is called by: `f(…)` → f, `a.b.f(…)` → f. */
export function calleeName(call) {
  let e = call.expression;
  while (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return null;
}

/** The full callee text with comments and spaces removed: `manager.onGroupEvent`. */
export function calleeText(call) {
  return call.expression.getText().replace(/\s+/g, "");
}

/** Every call under `root` whose callee name is `name` (or matches it, if a RegExp/function). */
export function callsTo(root, name) {
  const match = typeof name === "function" ? name : name instanceof RegExp ? (n) => name.test(n) : (n) => n === name;
  return findAll(root, (n) => ts.isCallExpression(n) && match(calleeName(n) ?? ""));
}

const unwrap = (e) => {
  while (e && (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e) || ts.isNonNullExpression(e)
    || ts.isAsExpression(e) || ts.isTypeAssertionExpression?.(e) || ts.isSatisfiesExpression?.(e))) e = e.expression;
  return e;
};

/**
 * What a constant expression is worth, or `undefined` if it is not constant.
 * Enough to see `if (false)`, `if (0)`, `if (!1)`, `false && …`, `void 0`.
 */
export function constantValue(e) {
  e = unwrap(e);
  if (!e) return undefined;
  switch (e.kind) {
    case ts.SyntaxKind.TrueKeyword: return true;
    case ts.SyntaxKind.FalseKeyword: return false;
    case ts.SyntaxKind.NullKeyword: return null;
    case ts.SyntaxKind.NumericLiteral: return Number(e.text);
    case ts.SyntaxKind.StringLiteral:
    case ts.SyntaxKind.NoSubstitutionTemplateLiteral: return e.text;
    case ts.SyntaxKind.ObjectLiteralExpression:
    case ts.SyntaxKind.ArrayLiteralExpression:
    case ts.SyntaxKind.ArrowFunction:
    case ts.SyntaxKind.FunctionExpression: return {};
  }
  if (ts.isIdentifier(e) && e.text === "undefined") return undefined;
  if (ts.isVoidExpression(e)) return undefined;
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
    const v = constantValue(e.operand);
    return isConstant(e.operand) ? !v : undefined;
  }
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken && isConstant(e.left) && !constantValue(e.left)) return constantValue(e.left);
    if (op === ts.SyntaxKind.BarBarToken && isConstant(e.left) && constantValue(e.left)) return constantValue(e.left);
    if ((op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) && isConstant(e.left) && isConstant(e.right)) {
      return op === ts.SyntaxKind.AmpersandAmpersandToken ? (constantValue(e.left) && constantValue(e.right)) : (constantValue(e.left) || constantValue(e.right));
    }
  }
  return undefined;
}

/** Is `e` a compile-time constant (in the narrow sense of `constantValue`)? */
export function isConstant(e) {
  e = unwrap(e);
  if (!e) return false;
  if ([ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword, ts.SyntaxKind.NumericLiteral,
    ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.ObjectLiteralExpression,
    ts.SyntaxKind.ArrayLiteralExpression, ts.SyntaxKind.ArrowFunction, ts.SyntaxKind.FunctionExpression].includes(e.kind)) return true;
  if (ts.isIdentifier(e) && e.text === "undefined") return true;
  if (ts.isVoidExpression(e)) return true;
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) return isConstant(e.operand);
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return isConstant(e.left) && (!constantValue(e.left) || isConstant(e.right));
    if (op === ts.SyntaxKind.BarBarToken) return isConstant(e.left) && (!!constantValue(e.left) || isConstant(e.right));
  }
  return false;
}

/** Does this statement leave its block on every path (return/throw/break/continue)? */
export function alwaysExits(s) {
  if (!s) return false;
  if (ts.isReturnStatement(s) || ts.isThrowStatement(s) || ts.isBreakStatement(s) || ts.isContinueStatement(s)) return true;
  if (ts.isBlock(s)) return s.statements.some(alwaysExits);
  if (ts.isIfStatement(s)) {
    if (isConstant(s.expression)) return alwaysExits(constantValue(s.expression) ? s.thenStatement : s.elseStatement);
    return alwaysExits(s.thenStatement) && alwaysExits(s.elseStatement);
  }
  return false;
}

/**
 * Does `node` run whenever `container` (a function or the file) runs up to it?
 * False when it sits behind a constant-false condition, after a statement that
 * always leaves, or inside a nested function (which may never be called) —
 * unless `crossFunctions` lets nested functions count.
 */
export function isLive(node, container, { crossFunctions = false } = {}) {
  let child = node;
  let p = node.parent;
  while (p && child !== container) {
    if (p !== container && isFunctionLike(p) && !crossFunctions && child === p.body) return false;
    if (ts.isIfStatement(p) && child !== p.expression && isConstant(p.expression)) {
      const v = !!constantValue(p.expression);
      if (child === p.thenStatement && !v) return false;
      if (child === p.elseStatement && v) return false;
    }
    if (ts.isConditionalExpression(p) && child !== p.condition && isConstant(p.condition)) {
      const v = !!constantValue(p.condition);
      if (child === p.whenTrue && !v) return false;
      if (child === p.whenFalse && v) return false;
    }
    if (ts.isBinaryExpression(p) && child === p.right && isConstant(p.left)) {
      const v = !!constantValue(p.left);
      if (p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && !v) return false;
      if (p.operatorToken.kind === ts.SyntaxKind.BarBarToken && v) return false;
    }
    if ((ts.isWhileStatement(p) || ts.isForStatement(p)) && child === p.statement
      && p.condition !== undefined && isConstant(p.expression ?? p.condition) && !constantValue(p.expression ?? p.condition)) return false;
    const list = ts.isBlock(p) || ts.isSourceFile(p) || ts.isCaseClause(p) || ts.isDefaultClause(p) || ts.isModuleBlock(p) ? p.statements : null;
    if (list) {
      for (const s of list) {
        if (s === child) break;
        if (alwaysExits(s)) return false;
      }
    }
    child = p;
    p = p.parent;
  }
  return child === container || container === undefined;
}

/**
 * Is the value of this call looked at? Not when it stands alone as a
 * statement, behind `void`, or as the left side of a comma.
 */
export function resultUsed(call) {
  let n = call;
  let p = n.parent;
  while (p && (ts.isParenthesizedExpression(p) || ts.isAwaitExpression(p) || ts.isNonNullExpression(p)
    || (ts.isPropertyAccessExpression(p) && p.expression === n))) { n = p; p = p.parent; }
  if (!p) return false;
  if (ts.isExpressionStatement(p) || ts.isVoidExpression(p)) return false;
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.CommaToken && p.left === n) return false;
  return true;
}

/**
 * The guards of the form `if (!<call>(…)[.<prop>]) <leave>` under `root`,
 * where `<call>` is `name` (string, RegExp or predicate) and `<leave>` always
 * exits. `prop` (e.g. "pass", "ok") is required when given. The call may be
 * awaited. Returns the IfStatements; use `isLive` for whether they run.
 */
export function guardsIn(root, name, { prop } = {}) {
  const match = typeof name === "function" ? name : name instanceof RegExp ? (n) => name.test(n) : (n) => n === name;
  return findAll(root, (n) => {
    if (!ts.isIfStatement(n)) return false;
    const c = unwrap(n.expression);
    if (!c || !ts.isPrefixUnaryExpression(c) || c.operator !== ts.SyntaxKind.ExclamationToken) return false;
    let e = unwrap(c.operand);
    if (prop) {
      if (!ts.isPropertyAccessExpression(e) || e.name.text !== prop) return false;
      e = unwrap(e.expression);
    }
    if (!ts.isCallExpression(e) || !match(calleeName(e) ?? "")) return false;
    return alwaysExits(n.thenStatement);
  });
}

/** The 1-based line of a node. */
export function lineOf(node) {
  const sf = node.getSourceFile();
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

/** Does `name` resolve, at `node`, to a binding declared inside `container`? (a local shadow) */
export function shadowedLocally(name, node, container) {
  let p = node.parent;
  while (p) {
    const decls = [];
    if (ts.isBlock(p) || ts.isSourceFile(p) || ts.isCaseClause(p) || ts.isDefaultClause(p)) {
      for (const s of p.statements) {
        if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) decls.push(d.name);
        if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) decls.push(s.name);
      }
    }
    if (isFunctionLike(p)) for (const prm of p.parameters) decls.push(prm.name);
    const names = [];
    const collect = (b) => {
      if (ts.isIdentifier(b)) names.push(b.text);
      else if (ts.isObjectBindingPattern(b) || ts.isArrayBindingPattern(b)) b.elements.forEach((el) => el.name && collect(el.name));
    };
    decls.forEach(collect);
    if (names.includes(name)) return true;
    if (p === container) return false;
    p = p.parent;
  }
  return false;
}

// ── 3. Cut and drive ────────────────────────────────────────────────────────

/**
 * The text of a function (or any expression) cut out of a file.
 * `locate` is a function name, or `{ callArg: "manager.onGroupEvent", index: 0 }`
 * for the callback handed to a call, or a predicate over nodes.
 * Returns `{ text, node, sf }`; `text` is '' when nothing was found.
 */
export function cut(path, locate) {
  const sf = parse(path);
  let node = null;
  if (typeof locate === "string") node = findFunction(sf, locate);
  else if (typeof locate === "function") node = findAll(sf, locate)[0] ?? null;
  else if (locate?.callArg) {
    const call = findAll(sf, (n) => ts.isCallExpression(n) && calleeText(n) === locate.callArg)[0];
    node = call?.arguments[locate.index ?? 0] ?? null;
  }
  if (!node) return { text: "", node: null, sf };
  // A declaration (`export async function f(…) {…}`, a method) becomes the
  // expression `async function f(…) {…}`, so it can be built on its own.
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name) {
    const isAsync = (node.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
    const star = node.asteriskToken ? "*" : "";
    const rest = sf.text.slice(node.name.getStart(sf), node.end);
    return { text: `${isAsync ? "async " : ""}function${star} ${rest}`, node, sf };
  }
  return { text: node.getText(sf), node, sf };
}

/** A stub that stands for any value: callable, every property is another stub. */
function stub(label, log) {
  const f = function () {};
  return new Proxy(f, {
    get(_t, k) {
      if (k === "then") return undefined;
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === Symbol.iterator) return function* () {};
      if (k === Symbol.asyncIterator) return async function* () {};
      if (typeof k === "symbol") return undefined;
      if (k === "length") return 0;
      return stub(`${label}.${k}`, log);
    },
    apply(_t, _this, args) {
      log.push({ name: label, call: true, args });
      return stub(`${label}()`, log);
    },
    construct() { return stub(`new ${label}`, log); },
  });
}

/**
 * Build `text` (a TS/TSX function or expression) into a live value.
 *
 * Every free name it reads resolves through `scope`. A name not in `scope` and
 * not a global becomes a recording stub — or throws, with `strict: true`.
 * Returns `{ value, log, touched(), reset() }`: `log` lists every read of a
 * scope/stub name (`{ name }`) and every stub call (`{ name, call, args }`) in
 * order. Hand in your own `log` array and wrap scope functions with
 * `spy(name, fn, log)` to see their calls, with arguments, in the same log.
 *
 * The names a test hands in are the whole contract: a local shadow inside the
 * cut text (`const gate = () => true`) wins over the scope, exactly as it would
 * over the import — which is what makes the drive see it.
 */
export function drive(text, scope = {}, { strict = false, name = "cut.tsx", log = [] } = {}) {
  const js = ts.transpileModule(`(${text})`, {
    fileName: name,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.React },
  }).outputText.replace(/^"use strict";\s*/, "").replace(/;\s*$/, "").replace(/^export \{\};\s*/m, "");
  const env = new Proxy(Object.create(null), {
    has(_t, k) {
      if (typeof k !== "string") return false;
      if (k in scope) return true;
      if (k in globalThis) return false;
      return true;
    },
    get(_t, k) {
      if (k === Symbol.unscopables) return undefined;
      if (typeof k !== "string") return undefined;
      if (k in scope) { log.push({ name: k }); return scope[k]; }
      if (strict) throw new ReferenceError(`drive: \`${k}\` is not in the scope the test handed in`);
      log.push({ name: k, stub: true });
      return stub(k, log);
    },
    set(_t, k, v) { if (k in scope) { scope[k] = v; return true; } log.push({ name: String(k), set: true }); return true; },
  });
  // eslint-disable-next-line no-new-func
  const value = new Function("__env", `with (__env) { return (${js}); }`)(env);
  return {
    value,
    log,
    touched: () => [...new Set(log.map((e) => e.name.split(/[.(]/)[0]))],
    reset: () => { log.length = 0; },
  };
}

/** Wrap `fn` so each call lands in `log` as `{ name, call: true, args }` and still runs. */
export function spy(name, fn, log) {
  return function (...args) { log.push({ name, call: true, args }); return fn.apply(this, args); };
}

/** Let pending microtasks and immediates run out (for handlers that fire and forget). */
export async function settle(rounds = 20) {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r));
}

/**
 * The real values behind `names`, taken from the file's OWN import lines — the
 * same module, under the same local name. So a drive's scope is what the file
 * really imports, not what the test believes it imports. A name the file does
 * not import throws: that is a stage error, not a measurement.
 * `@/…` resolves into `src/`; relative specifiers from the file's folder.
 */
export async function importsFor(path, names) {
  const sf = parse(path);
  const from = dirname(abs(path));
  const want = new Set(names);
  const out = {};
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !s.importClause || s.importClause.isTypeOnly) continue;
    const spec = s.moduleSpecifier.text;
    const bindings = [];
    const nb = s.importClause.namedBindings;
    if (s.importClause.name) bindings.push([s.importClause.name.text, "default"]);
    if (nb && ts.isNamedImports(nb)) for (const e of nb.elements) if (!e.isTypeOnly) bindings.push([e.name.text, (e.propertyName ?? e.name).text]);
    if (nb && ts.isNamespaceImport(nb)) bindings.push([nb.name.text, "*"]);
    const hit = bindings.filter(([local]) => want.has(local));
    if (!hit.length) continue;
    const base = spec.startsWith("@/") ? resolve(ROOT, "src", spec.slice(2)) : spec.startsWith(".") ? resolve(from, spec) : null;
    let mod;
    if (base) {
      const { existsSync } = await import("node:fs");
      const file = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((f) => existsSync(f) && !f.endsWith("/") && extname(f));
      if (!file) throw new Error(`importsFor: cannot resolve ${spec} from ${path}`);
      mod = await import(file);
    } else {
      mod = await import(spec);
    }
    for (const [local, exported] of hit) { out[local] = exported === "*" ? mod : mod[exported]; want.delete(local); }
  }
  if (want.size) throw new Error(`importsFor: ${path} does not import ${[...want].join(", ")}`);
  return out;
}

/**
 * The value of a top-level `const NAME = <literal>` in a file (string, number,
 * boolean, or a JSON-like object/array literal). For the constants a cut
 * function reads from its own file, so the test does not re-type them.
 */
export function topConst(path, name) {
  const sf = parse(path);
  for (const s of sf.statements) {
    if (!ts.isVariableStatement(s)) continue;
    for (const d of s.declarationList.declarations) {
      if (d.name.getText(sf) !== name || !d.initializer) continue;
      let e = d.initializer;
      while (ts.isAsExpression(e) || ts.isSatisfiesExpression?.(e) || ts.isParenthesizedExpression(e)) e = e.expression;
      const js = ts.transpileModule(`(${e.getText(sf)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
      // eslint-disable-next-line no-new-func
      return new Function(`return ${js.replace(/^"use strict";\s*/, "").replace(/;\s*$/, "")}`)();
    }
  }
  throw new Error(`topConst: no top-level const ${name} in ${path}`);
}
