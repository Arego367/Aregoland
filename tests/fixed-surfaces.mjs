/**
 * Every surface in the app's source that is fixed to the window — read from the
 * source itself, not from a list (Deckblatt 1966, finding 1966af, card 0.35).
 *
 * Shared by `tests/listen-notice-cover.smoke.mjs` (every surface has a form that
 * keeps it off the shut-latch notice) and `tests/listen-latch-banner.spec.ts`
 * (each of those forms, rendered in the running app, really stays below it).
 *
 * WHAT COUNTS. The TypeScript parser walks every `.ts`/`.tsx` file under `src/`
 * and collects
 *   - class strings: a string or template literal with the token `fixed` (any
 *     variant, `sm:fixed` too) or one of the two utilities that bring
 *     `position: fixed` themselves, `inset-visible` and `inset-gate`;
 *   - style objects: `position: "fixed"`;
 *   - inline CSS text: `position:fixed` inside a string.
 * A `${…}` inside a template literal is dropped — it adds a z-index or a colour,
 * never an edge (checked by the smoke test: the literal still has to carry its
 * form on its own).
 *
 * Comments are not literals, so prose that says „fixed" never counts; a literal
 * that is exactly the word `fixed` (a value such as a booking's slot type) is not
 * a class string and is skipped — unless it sits in a style object under
 * `position`.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(full);
  }
  return out;
}

const SURFACE_TOKEN = /^(?:[a-z0-9-]+:)*(fixed|inset-visible|inset-gate)$/;

/**
 * @returns {{ file: string, line: number, kind: 'class' | 'style' | 'css', text: string, tokens: string[] }[]}
 */
export function fixedSurfaces() {
  const found = [];
  for (const full of walk(path.join(ROOT, 'src'), [])) {
    const file = path.relative(ROOT, full);
    const text = readFileSync(full, 'utf8');
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const at = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    const visit = (node) => {
      let literal = null;
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) literal = node.text;
      else if (ts.isTemplateExpression(node)) {
        literal = node.head.text + node.templateSpans.map((s) => ` ${s.literal.text}`).join('');
      }
      if (literal !== null) {
        const tokens = literal.split(/\s+/).filter(Boolean);
        const parent = node.parent;
        const inPositionProp = parent && ts.isPropertyAssignment(parent) && parent.initializer === node
          && (ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name)) && parent.name.text === 'position';
        if (inPositionProp && literal.trim() === 'fixed') {
          found.push({ file, line: at(node), kind: 'style', text: literal, tokens });
        } else if (/position\s*:\s*fixed/.test(literal)) {
          found.push({ file, line: at(node), kind: 'css', text: literal, tokens });
        } else if (tokens.length > 1 || tokens[0] === 'inset-visible' || tokens[0] === 'inset-gate') {
          if (tokens.some((t) => SURFACE_TOKEN.test(t))) {
            found.push({ file, line: at(node), kind: 'class', text: literal, tokens });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

/** The locks and update constraints that cover everything, the notice included (`inset-gate`). */
export const GATE_FILES = [
  'src/app/components/AccountLockedModal.tsx',
  'src/app/components/LockScreen.tsx',
  'src/app/components/SecurityGateScreen.tsx',
  'src/app/components/UpdateRequiredScreen.tsx',
  'src/app/components/NativeUpdateRequiredScreen.tsx',
];

/**
 * Which form keeps a class surface off the notice — or `null` if none does.
 *   `gate`      — `inset-gate`, only in {@link GATE_FILES};
 *   `visible`   — `inset-visible` (top edge at the notice);
 *   `notice`    — its own edge or height cap names `--listen-notice-bottom`;
 *   `invisible` — a measuring copy nobody sees (`invisible`).
 */
export function surfaceForm(surface) {
  const { tokens, text } = surface;
  if (tokens.some((t) => /(^|:)inset-gate$/.test(t))) return 'gate';
  if (tokens.some((t) => /(^|:)inset-visible$/.test(t))) return 'visible';
  if (text.includes('--listen-notice-bottom')) return 'notice';
  if (tokens.includes('invisible')) return 'invisible';
  return null;
}
