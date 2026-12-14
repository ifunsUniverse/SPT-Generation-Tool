// Followers reference the leader; do not persist independent relationship overrides.
function inheritSquadSettings(document) {
  const leaders = new Map(document.bots.filter(bot => !bot.leaderId).map(bot => [bot.id, bot]));
  for (const bot of document.bots) {
    if (!bot.leaderId) continue;
    const leader = leaders.get(bot.leaderId);
    if (!leader) continue; // Validation reports missing or nested leaders.
    bot.faction = leader.faction || '';
    delete bot.behavior;
  }
  return document;
}
module.exports = { inheritSquadSettings };
