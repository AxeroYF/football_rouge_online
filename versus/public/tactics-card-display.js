// Adapted from game_test/.worktrees/Rougelite/client/tactics/card-display-controller.js.
// Keep the original node as the drag target, tooltip owner and position anchor.
export function applyTacticsCardDisplay(root, mode, getPlayer, renderCard) {
  if (!root) return;
  for (const node of root.querySelectorAll('#league-tactics-pitch [data-league-magnet]')) {
    const player = mode === 'cards' ? getPlayer(node.dataset.leagueMagnet) : null;
    const enabled = Boolean(player);
    node.classList.toggle('is-card-mode', enabled);
    const existing = node.querySelector(':scope > .league-magnet-card');
    const cardId = player?.activeCardId ?? '';
    const favorite = player?.cards?.find(card => card.id === cardId)?.favorite === true;
    if (enabled && (!existing || existing.dataset.cardId !== cardId || Boolean(existing.querySelector('.card-favorite-mark')) !== favorite)) {
      const overall = Number(node.querySelector(':scope > i')?.textContent);
      const role = node.querySelector(".league-magnet-role")?.textContent ?? player.role;
      const card = renderCard({...player, role, effectiveOverall:Number.isFinite(overall) ? overall : player.effectiveOverall});
      const wrapper = existing ?? node.ownerDocument.createElement('div');
      wrapper.className = 'league-magnet-card';
      wrapper.setAttribute('aria-hidden','true');
      wrapper.dataset.cardId = cardId;
      wrapper.innerHTML = card;
      if (!existing) node.prepend(wrapper);
    }
    if (!enabled) existing?.remove();
  }
}
