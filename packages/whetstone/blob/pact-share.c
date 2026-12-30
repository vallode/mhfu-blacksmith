/*
 * The host's cards, online (included by pact.c): the penalties are drawn alike
 * on every disc, but what a card pays depends on the hunter (the pieces they
 * have, their Guild perks) and the pool of their disc. So the host's disc
 * says what its cards pay (deal_out, sent with its votes), and every other
 * hunter's cards show and pay that (take_hosts), the host's perks and all.
 */
/* Frames a guest's window waits for the host's cards: past it (a host or a server from before them), it opens with its own. */
#define DEAL_WAIT 45
_Static_assert(OFFERS == RF_VOTE_CARDS, "the vote carries every card");

/* Your Terms, if it can be used: online, the host's cards are the host's to change, a guest's own the guest's. */
static int has_terms(void) { return HAS(RF_PACT_TERMS) && (!voted || hosting() || !vote->dealt); }

/* What an offer pays, as the vote carries it. */
static struct rf_vote_card card_of(const rf_offer *o) {
  struct rf_vote_card c = {o->penalty, o->reward, 0, 0, NO_ITEM, 0, 0};
  if (o->reward == R_ZENNY || o->reward == R_JACKPOT) c.zenny = bonus(quest_seen, o);
  if (o->reward == R_DRAWS) c.amount = (u8)o->value;
  if (gives_entry(o)) {
    const rf_entry e = entry(o->value);
    c.type = e.type;
    c.id = e.id;
    c.amount = e.type != ITEM ? 1 : (u8)(o->reward == R_JACKPOT ? jackpot_amount(o, &e) : item_amount(o, &e));
  }
  return c;
}

/*
 * The host's cards, to the vote. A host the vote passed on to (the first one
 * left) says nothing, so the party's cards stay, until it changes one.
 */
static void deal_out(void) {
  if (!vote->dealt) deal_mine = 1;
  if (!deal_mine) return;
  struct rf_vote_card cards[OFFERS];
  for (u32 k = 0; k < OFFERS; k++) cards[k] = card_of(&offer[k]);
  rf_vote_deal(cards);
}

/* The pool's entry for an item or piece, of any rank or grade, or NONE. */
static u32 find_entry(u32 type, u32 id) {
  const rf_span *last = span(BANDS - 1, EQUIPMENT_KIND);
  const u32 pieces = pool_head()->entries;
  const u32 end = type == ITEM ? pieces : (u32)last->first + last->count;
  for (u32 v = type == ITEM ? 0 : pieces; v < end; v++) {
    const rf_entry e = entry(v);
    if (e.id == id && e.type == type) return v;
  }
  return NONE;
}

/*
 * The host's cards over this hunter's. One that makes no sense here (another
 * penalty, or an item or piece this disc's pool hasn't: another release's)
 * leaves this hunter's own, as does a piece with no room for it in the
 * equipment box, which would pay nothing.
 */
static void take_hosts(void) {
  deal_seen = vote->dealt;
  for (u32 k = 0; k < OFFERS; k++) {
    const struct rf_vote_card *c = &vote->cards[k];
    rf_offer *o = &offer[k];
    if (c->penalty != o->penalty || c->reward >= REWARDS || c->zenny > ZENNY_MAX) continue;
    if ((c->reward == R_JACKPOT) != (o->reward == R_JACKPOT)) continue;
    rf_offer n = {o->penalty, c->reward, 0, 1, c->amount, c->zenny};
    if (c->reward == R_DRAWS) {
      if (!c->amount || c->amount > MAX_DRAWS) continue;
      n.value = c->amount;
    } else if (c->reward == R_JACKPOT && c->id == NO_ITEM) {
      n.value = NO_ITEM;
    } else if (c->reward != R_ZENNY) {
      const u32 v = find_entry(c->type, c->id);
      if (v == NONE || !c->amount || c->amount > STACK) continue;
      if (c->reward != R_JACKPOT && (c->reward == R_ITEM) != (c->type == ITEM)) continue;
      if (c->type != ITEM && free_slot() == NO_SLOT) continue;
      n.value = (u16)v;
    }
    /* Changed while the window shows it: the card flashes, as the host's did. */
    if (state == OPEN) {
      const struct rf_vote_card was = card_of(o);
      if (!rf_same((const u8 *)&was, (const u8 *)c, sizeof was)) flash_age[k] = 0;
    }
    *o = n;
  }
}

/* --- For the server's log (rf.h). --- */

u32 rf_pact_said(void) {
  if (state == IDLE) return 0;
  if (vote_lost) return RF_PACT_SAID_NO_VOTE;
  if (state != SEALED) return 0;
  return taken | (u32)(sealed & taken) << 8 | (u32)paid << 16 | (u32)jackpot_lost << RF_PACT_SAID_LOST |
         (failed_spent >= 0 ? RF_PACT_SAID_FAILED : 0) | (winded ? RF_PACT_SAID_WIND : 0);
}

_Static_assert(FIRST_JACKPOT < RF_PACT_FIRST_JACKPOT && RF_PACT_FIRST_JACKPOT + JACKPOTS <= 128,
               "a card's number is 7 bits, the jackpots' apart");
u32 rf_pact_record(void) {
  if (state != SEALED || vote_lost) return 0;
  u32 held = sealed & taken;
  u32 all = (u32)taken << RF_PACT_TAKEN_SHIFT | (failed_spent >= 0 ? RF_PACT_RECORD_FAILED : 0);
  for (u32 k = 0; k < OFFERS; k++) {
    const u32 p = offer[k].penalty;
    if (jackpot_lost && offer[k].reward == R_JACKPOT) held &= ~(1u << k); /* its penalty goes on, unpaid */
    all |= (p < FIRST_JACKPOT ? p + 1 : RF_PACT_FIRST_JACKPOT + p - FIRST_JACKPOT) << RF_PACT_CARD_SHIFT(k);
  }
  return all | held << RF_PACT_HELD_SHIFT;
}

u32 rf_pact_cards_said(struct rf_vote_card *cards) {
  for (u32 k = 0; k < OFFERS; k++) cards[k] = card_of(&offer[k]);
  return perked;
}
