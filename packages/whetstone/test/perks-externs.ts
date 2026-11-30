/**
 * Every Guild perks track's externs, as on a disc where the track's code
 * wasn't found: its flag 0 and its sites none. A track's test spreads these
 * first, so the blob, which holds every track, links with the others off.
 */
const NO_SITE = 0xffff;

export const PERKS_OFF: Record<string, number> = {
  rf_chart_stage_lists: 0,
  rf_chart_stage_manager: 0,
  rf_perks_charts: 0,
  rf_perks_carves_rewards: 0,
  rf_perks_carves_rewards_site: NO_SITE,
  rf_perks_climate: 0,
  rf_stage: 0,
  rf_perks_gathering: 0,
  rf_perks_gathering_site: NO_SITE,
  rf_gathering_nodes: 0,
  rf_gathering_quest: 0,
  rf_gathering_table: 0,
  rf_perks_tools_pouch: 0,
  rf_perks_tools_pouch_site: NO_SITE,
  rf_item_table: 0,
  rf_perks_tactician_items: 0,
  rf_perks_tactician_items_tactician: 0,
  rf_perks_tactician_items_bombs: 0,
  rf_perks_tactician_items_site: NO_SITE,
  rf_perks_tactician_items_tactician_site: NO_SITE,
  rf_perks_tactician_items_bombs_site: NO_SITE,
  rf_perks_tactician_items_bombs_flag_site: NO_SITE,
  rf_perks_tactician: 0,
  rf_perks_tactician_site: NO_SITE,
  rf_perks_tactician_calls: 0,
  rf_perks_monsters: 0,
  rf_perks_em_chunks: 0,
  rf_perks_camera: 0,
  rf_perks_felyne: 0,
  rf_perks_felyne_site: NO_SITE,
  rf_perks_gates: 0,
  rf_gates_cleared: 0,
};
