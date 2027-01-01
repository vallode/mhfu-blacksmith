/*
 * Reads a page of a table kept on the disc into the buffer the tables share
 * (disc-page.h). A page is a few KB, so it's read where it's asked for, on the
 * game's main thread, as the town bank is (runtime.c).
 *
 * Its checksum is the blob's own: a page cut short, or another build's (a
 * savestate from before the disc was patched again), isn't shown.
 */
#include "rf.h"
#include "disc-page.h"

extern const u8 rf_disc_lseek[]; /* sceIoLseek */

#define PATH "disc0:/WHTSTN.BIN" /* code-loader.ts' BLOB_DEVICE_PATH */
#define RETRY 30                 /* frames, after a read that fails */

/* On cache lines of its own, as the disc's driver may write to it past the cache. */
static u8 page[RF_DISC_PAGE_BYTES] __attribute__((aligned(64)));
static u32 held;         /* where in the file what's in it is from; 0 for nothing (the blob is there) */
static u32 failed, wait; /* the page that couldn't be read, and how long until it's tried again */

/* FNV-1a (src/hash.ts). */
u32 rf_disc_check(u32 h, const u8 *p, u32 bytes) {
  while (bytes--) h = (h ^ *p++) * 0x01000193;
  return h;
}

s32 rf_disc_open(u32 at) {
  const s32 fd = sceIoOpen(PATH, 1, 0);
  if (fd < 0) return fd;
  /* The offset is 64 bits, which the PSP passes in $a2 and $a3. */
  rf_call8(rf_disc_lseek, (u32)fd, 0, at, 0, 0, 0, 0, 0);
  return fd;
}

static int read(u32 at, u32 bytes) {
  const s32 fd = rf_disc_open(at);
  if (fd < 0) return 0;
  const s32 got = sceIoRead(fd, page, bytes);
  sceIoClose(fd);
  return got == (s32)bytes;
}

const u8 *rf_disc_page(u32 at, u32 bytes, u32 check) {
  if (held == at) return page;
  if (bytes > sizeof page) return 0;
  if (failed == at && wait) {
    wait--;
    return 0;
  }
  held = 0;
  if (read(at, bytes) && rf_disc_check(RF_DISC_CHECK, page, bytes) == check) {
    held = at;
    failed = 0;
    return page;
  }
  failed = at;
  wait = RETRY;
  return 0;
}
