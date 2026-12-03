import {register} from 'node:module';
import {describe} from 'node:test';

register('./helpers/v5-contract-bindings.mjs',import.meta.url);

describe('V5 against shared Patch 35 competition, availability, traits, rules and shooting contracts', async () => {
  await import('./engine-v4-availability.test.js');
  await import('./engine-v4-effects.test.js');
  await import('./engine-v4-competition.test.js');
  await import('./engine-v4-periods.test.js');
  await import('./engine-v4-rules.test.js');
  await import('./engine-v4-opportunity.test.js');
});
