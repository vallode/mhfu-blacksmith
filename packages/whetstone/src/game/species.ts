/**
 * Great Thunderbug's emID. Its species has a stat set in `game_task`'s
 * monster table (`emChunk +0x14F`), as large monsters' do (set 1, base HP 40),
 * but it is a small monster. The blob's `EM_GREAT_THUNDERBUG` (`blob/game.h`).
 */
export const GREAT_THUNDERBUG = 56;

/**
 * The emIDs of the NPCs met on hunts, neither large nor small monsters. The
 * miner Wyverian's species has a stat set too (set 1, base HP 3000); the
 * Veggie Elder's has none. The blob's `EM_VEGGIE_ELDER` and `EM_MINER`.
 */
export const VEGGIE_ELDER = 10;
export const MINER = 74;
export const isNpc = (emId: number): boolean => emId === VEGGIE_ELDER || emId === MINER;

/** Whether a species with this stat set is a large monster, as the blob's `rf_em_is_large` has it. */
export const isLargeSpecies = (emId: number, multiplierSet: number): boolean =>
  emId > 0 && emId !== GREAT_THUNDERBUG && !isNpc(emId) && multiplierSet > 0;

/** King Shakalaka's and Vespoid Queen's emIDs. */
export const KING_SHAKALAKA = 79;
export const VESPOID_QUEEN = 80;
