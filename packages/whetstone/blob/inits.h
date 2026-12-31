/*
 * Every feature's init, in the order rf_init calls them: INIT(name) is
 * `void rf_<name>_init(u32 reason, u8 *save)`, called when its object is
 * linked. runtime.c includes this twice, to declare them and to call them, so
 * there's no include guard.
 *
 * The order matters: a callback registered first sees the game's call first.
 * A new feature goes after whatever must hook a shared call before it; say
 * so in a comment when its place matters.
 */
/* First of the pad callbacks: it reads the frame's packets, which the online features' go through. */
INIT(net_share)
/* Before every feature that keeps the pad's buttons from the rest: it times the player's last press. */
INIT(away)
/* Its pad callback rewrites the game's code, not the buttons: its place among them doesn't matter. */
INIT(swap_confirm)
/*
 * Before send-all and every other feature that reads the pad, which its page keeps the buttons from;
 * and before contract_fee, which makes the copy of the save that the last hunt has to be in.
 */
INIT(hunt_stats)
/* Before photo, perks, horn_songs and other pad readers: its START page keeps buttons from them. */
INIT(requests)
/* Before the menu, whose draw they make the game's call ahead of. */
INIT(send_all)
INIT(quest_end)
/* After quest-end, whose End Quest it holds at the last frame of the wait. */
INIT(emergency)
/* Before perks, whose capture/break picker call it observes without handling. */
INIT(reward_colors)
/* Before the Hunter's Pact and the Guild perks, whose rewards hooks add to what it rolls. */
INIT(endless)
/* After the endless hunts, whose board copy it keeps when testing puts both first on one. */
INIT(overrun)
/* Before the Hunter's Pact, whose Added monster and Infested leave a swarm's free slots alone. */
INIT(swarm)
/* Before the features, which add their settings to it. */
INIT(menu)
/* Its setting, which the menu's init would have emptied: its pad callback is registered first of all. */
INIT(swap_confirm_menu)
INIT(ratio)
INIT(hud_show)
INIT(monster_hp)
INIT(pact)
/* After the Hunter's Pact, whose Added monster is in the quest's tables before an emergency's goes in. */
INIT(emergency_plan)
INIT(pact_vote)
INIT(monsters)
/* Where elite's calls of the AI's area ops were: before roam, which hooks them too. */
INIT(chase)
INIT(elite)
INIT(elite_share)
INIT(aggression)
INIT(calm_smalls)
INIT(scent)
INIT(dung)
INIT(roam)
INIT(unknown_quests)
INIT(poogie)
/* Its calls (the town's NPCs') are its own: its place doesn't matter. */
INIT(poogie_follow)
INIT(key_quests)
/* Load pacing takes the load step's call alone, so its place is free. */
INIT(load_pacing)
/*
 * Before damage and hunt_stats_hits, the other readers of a hit (rf_on_hit_taken): the hit that ends a
 * monster's grace builds its statuses, which they tell by the count this one clears.
 */
INIT(sleep_grace)
/* Before them too: it says which hits are primed, which they show, and count, with their third more. */
INIT(primer)
INIT(damage)
/*
 * Before the others that add to the scene's layer 6 (hitboxes, the area exits' glow), at its end: a
 * shadow goes after all it finds there but effects, and that's to be the stage's ground alone.
 */
INIT(monster_shadows)
INIT(hitboxes)
INIT(camera)
INIT(target_camera)
INIT(photo)
INIT(improve_pips)
INIT(harvest)
INIT(farm_upgrades)
INIT(perks)
/* Before item_filters and combine, whose calls it takes while its list is up. */
INIT(combine_list)
/* Before combine and favorites, which make the calls it changes the buttons of. */
INIT(item_filters)
/* After send-all and the menu, which make the menus' draw call first. */
INIT(combine)
/* Its calls are the character select screen's own: its place doesn't matter. */
INIT(save_preview)
INIT(supply_mark)
INIT(item_sets)
INIT(wardrobe)
INIT(put_all)
INIT(quick_equip)
INIT(face_gender)
INIT(gather)
/* After the Guild perks, so a monster the Flute calls goes for its hunter over Provoker's. */
INIT(flute)
/* Its call, the receiver's item effect, is its own. */
INIT(wide_area)
INIT(hall_meals)
INIT(hall_smithy)
INIT(hall_equipment)
INIT(hall_rebuild)
INIT(stay_in_bed)
INIT(save_anywhere)
INIT(contract_fee)
/* Its call, the save file's check, is its own. */
INIT(save_check)
INIT(shared_urgents)
/* Its call, the Village Chief's greeting, is its own. */
INIT(early_tigrex)
/* Before the chefs' bubbles, whose check it answers during a cook-off. */
INIT(chef_duel)
INIT(chef_bubble)
INIT(peddler_pack)
/* Its calls (her shop's, by their targets) are its own: its place doesn't matter. */
INIT(peddler_stock)
INIT(merchant_gear)
INIT(bestiary)
INIT(item_list)
INIT(light_sensitivity)
INIT(helmet)
INIT(mitigation)
INIT(quest_time)
INIT(two_comrades)
/* After it: on a quest's name plate it cuts the name that one put there. */
INIT(felyne_rename)
INIT(felyne_fling)
INIT(colour_blind)
INIT(button_icons)
/* Before new_gear and weapon_tree, so its smithy window and wishlist-first sorting run ahead of them. */
INIT(wishlist)
/* Before the weapon tree, whose callbacks take the smithy's calls. */
INIT(new_gear)
/* No callbacks: runtime.c asks it first. */
INIT(smithy_fill)
/* Before the weapon tree too, for the same reason. */
INIT(decoration_names)
/* Before the weapon tree, which takes every call of the smithy's task. */
INIT(weapon_rite)
INIT(weapon_tree)
INIT(silhouette)
INIT(village_night)
INIT(village_bird)
INIT(area_exits)
INIT(wounds)
INIT(small_hits)
INIT(siege_march)
INIT(horn)
/* After every hit callback that adds to a hit's damage (the Guild perks', monster wounds'), which Bloodthirst counts. */
INIT(pact_hits)
/* After the menu, to which it adds its entries. */
INIT(hunt_stats_hits)
INIT(true_values)
INIT(sharpness_edge)
INIT(lost_stamina)
INIT(horn_songs)
/* Its calls (the quest name plate's icons, by their sites) are its own: its place doesn't matter. */
INIT(buff_timers)
/* After the improve pips, which draw the smithy's grid first. */
INIT(favorites)
/* After favorites, which makes Sort's call first. */
INIT(weapon_history)
INIT(weapon_boon)
INIT(intro)
INIT(extra_hunter)
/* Its call (the session's, by its site) is its own: its place doesn't matter. */
INIT(hunt_rejoin)
INIT(pouch_slots)
INIT(village_ghosts)
/* After it, whose rows its own goes under. */
INIT(languages)
INIT(hall_marks)
/* Before Hunter marks: on a quest name plate the bars take the icon's place, and a mark only shows with them switched off. */
INIT(signal_bars)
INIT(hunter_marks)
/* After the village ghosts, which handle their templates' tags. */
INIT(away_tag)
/* After it too, and for the same reason: its codes go over the name. */
INIT(languages_tag)
/* Its calls (the Gestures page's and the gestures') are its own: its place doesn't matter. */
INIT(new_gestures)
INIT(event_quests)
/* Its calls (the Quest Board's and its file's) are its own: its place doesn't matter. */
INIT(quest_board)
/* Its call (another hunter's follow code, by its target) is its own: its place doesn't matter. */
INIT(hall_moves)
/* Its call (the game's send of a packet, by its target) is its own: its place doesn't matter. */
INIT(net_send)
INIT(hall_entry)
/* Its calls (the quest boards', by their sites) are its own: its place doesn't matter. */
INIT(dlc_quests)
/* Before 60 FPS, which walks the list it has added to. */
INIT(see_through)
/* 60 FPS takes the frame start's swap and show calls alone, so its place is free. */
INIT(frames60)
/* Its call (the one after ○'s part, by its site) is its own: its place doesn't matter. */
INIT(auto_climb)
/* Its calls (the whetstone action's, by their sites) are its own: its place doesn't matter. */
INIT(sharpen_strokes)
/* Its call (a character card's name, by its site) is its own: its place doesn't matter. */
INIT(last_played)
/* Its calls (the Comrade items' fade and fill, by their sites) are its own: its place doesn't matter. */
INIT(empty_comrade)
/* Its pad callback only touches the music's level: its place is its settings' in their tab. */
INIT(sound_levels)
/* After menu, hunt_stats_hits and wishlist: adds its START menu entry. */
INIT(requests_menu)
/* After requests, whose resident helpers and save state it builds on. */
INIT(requests_board)
