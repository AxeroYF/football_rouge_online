// A closed season cannot accept more results. Keep the fixture identities so
// even callers without a schedule binding cannot reuse a retired job.
export function retirePastSettlements(state) {
  const journal = state.v4LocalSettlements;
  if (!journal) return;
  for (const [id, pin] of Object.entries(journal.pins ?? {})) {
    if (!pin.seasonId || pin.seasonId === state.season.id) continue;
    journal.retired ??= {};
    Object.defineProperty(journal.retired, id, {
      value:pin.identityDigest ?? pin.seasonId, enumerable:true, writable:true, configurable:true
    });
    delete journal.pins[id];
    delete journal.receipts[id];
    journal.revision++;
  }
}
