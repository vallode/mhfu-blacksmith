# Languages

`online.languages` (on, with `online.play`; `src/patches/languages.ts`,
`blob/languages.c`): each player ticks the languages they speak, and the
others online see them as two-letter codes, those both speak in yellow:

- over the name on a hunter's name tag, in Pokke Village and the Online
  Gathering Hall;
- on the [list of halls](online-hall.md#the-list), after each hall's dots: two,
  the shared ones first, then the most spoken. The hall under the cursor has up
  to seven, at the right of its name in the window beside the list;
- in Discord, on [Mossie's online card](../../../apps/mossie/README.md#the-server-status):
  the two most spoken in each hall, all in yellow, as nobody's own are known there.

Nobody has any ticked to start with, and nothing shows for a player until they
tick one, nor for one on an older Whetstone. Language tags, the row under
Languages (on; `language_tags_hidden` in the save), turned off hides the codes
over every name on one's own screen, one's own too: the others still see them,
and the list of halls keeps them. It keeps nobody from anything: it
only says who can talk to whom.

## The languages

Sixteen, in this order: English (EN), Spanish (ES), Portuguese (PT), French
(FR), German (DE), Italian (IT), Polish (PL), Russian (RU), Japanese (JA),
Chinese (ZH), Korean (KO), Indonesian (ID), Filipino (TL), Vietnamese (VI),
Thai (TH) and Arabic (AR). Saves, packets and the server know a language by its
place in the list (`codes` in `blob/languages.c`), so the order never changes
and a new one goes at the end, there and in the card's
(`LANGUAGES` in `apps/blacksmith/src/lib/online-card.ts`; a test compares them). The save's mask is 16 bits, so a seventeenth
needs a wider field; the hall's packet has 32.

The window names each in the language itself where the game's font has its
letters (Latin-1, Cyrillic and Japanese's), and in English where it hasn't
(Korean, Thai, Arabic, Vietnamese). Codes, not flags: a flag is a country's,
and Spanish, Portuguese and English are each spoken in many.

## The window

START → Whetstone → Online → Languages, whose value is the codes ticked ("EN ES
PT", or with more "EN ES+2"), or □ on the list of halls, in the village
or in a hall. × ticks and unticks (○ where it confirms), and it's kept with the
save (`languages`, a bit each).

On the list of halls the window is drawn in the list's place (the layer's text
is printed over all its boxes, so the list would show through), and
`hall-marks.c` keeps every button from the game until it has closed and they're
let go.

## How it's told

- **In the village** in the ghosts' [identity](village-ghosts.md), the last of
  the ten u16s of its name: a name is eight characters and its end, so older
  discs and servers never read it. It goes out again as soon as it changes.
- **In the hall** on the [shared socket](online-hall.md#the-features-shared-socket),
  broadcast to the hall: `LNG1` and a u32, a bit a language. Three times, 10
  frames apart, on entering a hall (as the first packet of any kind is heard there) and when it changes, every 5 seconds while
  any is ticked, and once as someone new is heard. With none ticked it's said
  only if the last said weren't none, as the server may have those still. Not
  from a quest, where nothing shows it. What was heard is forgotten with the
  socket, as a hall is left, and a hunter's when they haven't been heard for 16
  seconds, as they've left.
- **On the list of halls** by the server, a peer in each hall
  (`apps/adhoc-server/src/languages.ts`): it keeps each login's, that of one
  lost in the middle of a quest until they're back, tells the linked servers, and adds an entry a hall to the
  [roster](online-hall.md#whos-in-each-hall), its group name up to eight
  languages by their numbers from 1. A server from before this sends none, and
  the list has none; name tags don't need it. It says them on `/status` too, by
  their numbers, where Mossie reads them.

## The list's text

The printer keeps 128 runs of text a layer, one a colour, and 24 halls with two
languages in two colours are 96 by themselves. So `rf_languages_print` draws
what's queued once there are more than 60, before the window beside the list
adds its own.

## The tags

Hook 8 takes the tag loop's second print, as [Away hunters](away-hunters.md)
does (the call is hooked once; both know it by its site), and the ghosts' own
tags in the village call `rf_languages_tag`. The codes are 12 × 12 a glyph
(at 10 an N looks like a Y), centred 13 above the name with a shadow of their own: three at most, the shared
ones first, then a "+". A player's own are white. In the village only tags at
the game's full size have them: a far one's couldn't be read. A tag's codes are
up to five of the printer's 128 runs a layer (each colour starts one), so past 90 what's
queued is drawn first.

`hunt party languages` shows them in the village, in a hall and on the list.
