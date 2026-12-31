/*
 * What ppsspp-setup.c's window and the Online row's help say, as literals so
 * they can be translated. In the town bank whole, as the blob's room is short
 * and Online only comes up in the village: read only while rf_town_ready().
 */
#include "rf.h"
#include "ppsspp-text.h"

const char *const rf_setup_says[SETUP_SAYS] = {
    /* The window: 49 columns, and 8 lines over the button's. */
    "~C06PPSSPP is set up for online play.~C00\n\n"
    "Save, close the game and start it again from the\nlist in PPSSPP 1.20 or later. Then go online.\n\n"
    "Whetstone now has PPSSPP settings of its own:\nchange them in its Game Settings.",
    "~C11The settings couldn't be written.~C00\n\n"
    "Close the game, then in PPSSPP's Networking\nsettings turn networking on, set the ad hoc\n"
    "server to adhoc.vallode.com, and set packet\nrelay to Yes. That needs PPSSPP 1.20 or later.",
    " Close",
    /* The Online row's help: 6 lines of 26 columns. */
    "PPSSPP is set up. Save,\nclose the game and start\nit again from the list in\nPPSSPP 1.20 or later.",
};
