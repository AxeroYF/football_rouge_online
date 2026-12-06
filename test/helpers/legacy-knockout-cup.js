// Recreate a saved knockout-only cup from before the Swiss format was introduced.
export function startLegacyKnockoutCup(service) {
  service.startCup();
  const cup = service.state.cup;
  Object.assign(cup, { format:'knockout-16-v1', stage:'roundOf16', swissRounds:[], events:[] });
  service.createKnockoutStage('roundOf16', cup.participants);
  service.save();
}
