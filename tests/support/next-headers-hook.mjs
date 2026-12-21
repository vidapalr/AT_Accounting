// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026): sends "next/headers" (ES import) to the stand-in; everything else loads as usual.
export async function resolve(specifier, context, next) {
  if (specifier === "next/headers" || specifier === "next/headers.js") return { url: new URL("./next-headers-stub.cjs", import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
