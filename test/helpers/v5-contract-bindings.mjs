// Only redirect imports made by the explicitly reused contract suites.
// Shared mechanics keep their real module identities in both engines.
const suites = new Set([
  'engine-v4-availability.test.js', 'engine-v4-effects.test.js', 'engine-v4-competition.test.js',
  'engine-v4-periods.test.js', 'engine-v4-rules.test.js', 'engine-v4-opportunity.test.js',
]);
const bindings = {
  '../versus/v4/engine.js': '../../versus/v5/core/engine.js',
  '../versus/v4/world.js': '../../versus/v5/core/world.js',
  '../versus/v4/scenarios.js': '../../versus/v5/lab/scenarios.js',
  '../versus/v4/tempo.js': '../../versus/v5/ai/tempo.js',
  '../versus/v4/tasks.js': './v5-task-contract.mjs',
};

export function resolve(specifier, context, nextResolve) {
  const parent = context.parentURL;
  if (parent && suites.has(parent.slice(parent.lastIndexOf('/')+1)) && Object.hasOwn(bindings,specifier)) {
    return nextResolve(new URL(bindings[specifier],import.meta.url).href,context);
  }
  return nextResolve(specifier,context);
}
