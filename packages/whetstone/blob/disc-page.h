/*
 * Pages of a table that stays on the disc (disc-page.c): what a book shows one
 * of at a time needn't all be in the blob's room. Its patch gives the table as
 * LoaderPart.disc (src/patches/disc-page.ts), and its name is then where it
 * starts in the blob's file, not an address. An index that is in memory says
 * where each page is, how long, and its checksum.
 */
#ifndef RF_DISC_PAGE_H
#define RF_DISC_PAGE_H

/* The longest page: src/patches/disc-page.ts' DISC_PAGE_BYTES. */
#define RF_DISC_PAGE_BYTES 12288

/*
 * The page at `at` in the file, or 0 if it can't be read (yet): ask again each
 * frame, and it tries again now and then. Every table shares the one buffer, so
 * the page is there only until another is asked for: ask for it each frame it's
 * used in, which costs nothing while it's still there.
 */
const u8 *rf_disc_page(u32 at, u32 bytes, u32 check);

/*
 * The file, open at `at`, for a feature that reads into a buffer of its own, on cache lines of its own: a
 * few KB a frame (sceIoRead), as it's on the calling thread, then sceIoClose. Less than 0 if it can't be.
 */
s32 rf_disc_open(u32 at);

/* The checksum an index has for what was read, of all its pieces in turn: the first goes on from RF_DISC_CHECK. */
#define RF_DISC_CHECK 0x811c9dc5u
u32 rf_disc_check(u32 from, const u8 *p, u32 bytes);

#endif
