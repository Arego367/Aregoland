// Module hook (4459w): `better-sqlite3` resolves to `sqlite-shim.mjs`.
const shim = new URL('./sqlite-shim.mjs', import.meta.url).href;
export async function resolve(specifier, context, next) {
  if (specifier === 'better-sqlite3') return { url: shim, shortCircuit: true };
  return next(specifier, context);
}
