/*
 * Deliver more (included by pact.c): a delivery's count raised in the quest's
 * file and goals, and its goal line renumbered in every language.
 */
/* n times (100 + percent) / 100, rounded up. */
static u32 more(u32 n, u32 percent) { return (n * (100 + percent) + 99) / 100; }

/*
 * The quest's goals, which the game copies from the file's (header +0x6C,
 * the delivery's target at +0x70) into the quest object when the quest
 * starts: two of { u32 flags, u16 id, s16 count }, at quest +0x728 with
 * what's left of each, and at +0x738 as set. Every frame (EU 0x0886E36C,
 * FUC 0x0886E364) a delivery's left is worked out again as its count as set
 * less what's been delivered, and the goal is met at 0; the quest's
 * progress shows both. So the count as set is what a delivery asks for.
 */
#define GOALS 2
#define GOAL_DELIVERY 0x12 /* in use (0x10), and a delivery (2) */
#define S_GOAL 4 /* the goal line's offset in a StringPTRs block */

/*
 * The goal lines with the new number, which each language's block is
 * pointed at (the sum wraps, as for the details); blocks with the same line
 * share one.
 */
static char goals[320]; /* EU's largest delivery takes 279 bytes in all */
static u32 goals_at;

/* n's digits into `out` (at most `room`), ASCII or full width (UTF-8 EF BC 90+d); their length, 0 if they don't fit. */
static u32 put_digits(char *out, u32 room, u32 n, int wide) {
  char d[10];
  u32 k = 0, len = 0;
  do d[k++] = (char)(n % 10);
  while (n /= 10);
  if (k * (wide ? 3 : 1) > room) return 0;
  while (k--) {
    if (wide) out[len++] = (char)0xef, out[len++] = (char)0xbc, out[len++] = (char)(0x90 + d[k]);
    else out[len++] = (char)('0' + d[k]);
  }
  return len;
}

/* A digit at s: 1 for ASCII, 3 for full width, else 0. */
static u32 digit_at(const u8 *s, int wide) {
  if (!wide) return s[0] >= '0' && s[0] <= '9';
  return s[0] == 0xef && s[1] == 0xbc && s[2] >= 0x90 && s[2] <= 0x99 ? 3 : 0;
}

/*
 * `line` into `goals` with its first number that reads `was` written as
 * `now`, in the same digits; its address, or 0 where it has no such number
 * or there's no room.
 */
static char *renumber(const u8 *line, u32 was, u32 now) {
  const u32 start = goals_at;
  if (start >= sizeof goals - 1) return 0; /* full */
  u32 out = start, found = 0, i = 0;
  while (line[i] && i < 160) {
    int wide = line[i] == 0xef;
    u32 step = digit_at(line + i, wide), j = i, n = 0;
    while (step && j < 160) {
      n = n * 10 + (wide ? line[j + 2] - 0x90 : line[j] - '0');
      j += step;
      step = digit_at(line + j, wide);
    }
    if (j > i && n == was && !found) {
      const u32 len = put_digits(goals + out, sizeof goals - 1 - out, now, wide);
      if (!len) return 0;
      out += len, i = j, found = 1;
      continue;
    }
    if (j == i) j = i + 1;
    for (; i < j; i++) {
      if (out >= sizeof goals - 1) return 0;
      goals[out++] = (char)line[i];
    }
  }
  if (!found || line[i]) return 0; /* no such number, or a line too long to copy whole */
  goals[out++] = 0;
  goals_at = out;
  return goals + start;
}

static int same_line(const u8 *a, const u8 *b) {
  for (u32 k = 0; k < 160; k++) {
    if (a[k] != b[k]) return 0;
    if (!a[k]) return 1;
  }
  return 0;
}

/* Each language's goal line says the new number. */
static void goal_lines(u8 *header, u32 was, u32 now) {
  const u32 table = *(u32 *)(header + H_STRINGS);
  if (!in_file(table) || (table & 3)) return;
  const u8 *from[LANGUAGES];
  char *to[LANGUAGES];
  goals_at = 0;
  for (u32 lang = 0; lang < LANGUAGES; lang++) {
    from[lang] = 0;
    const u32 block = *(u32 *)(header + table + lang * 4);
    if (!in_file(block) || (block & 3)) continue;
    const u32 at = *(u32 *)(header + block + S_GOAL);
    if (!in_file(at)) continue;
    const u8 *line = header + at;
    char *made = 0;
    for (u32 k = 0; k < lang && !made; k++) {
      if (from[k] && same_line(from[k], line)) made = to[k];
    }
    if (!made) made = renumber(line, was, now);
    if (!made) continue;
    from[lang] = line, to[lang] = made;
    *(u32 *)(header + block + S_GOAL) = (u32)made - (u32)header;
  }
}

/* The delivery asks for more: its target, in the file and the quest's goals, and its goal line. */
static void deliver_more(u8 *q, u8 *header, u32 percent) {
  u16 *num = (u16 *)(header + H_TARGET_NUM);
  const u32 item = *(u16 *)(header + H_TARGET_ID), was = *num;
  u32 raised = 0;
  for (u32 k = 0; k < GOALS; k++) {
    u8 *set = q + Q_GOALS_SET + k * 8;
    if ((*(u32 *)set & GOAL_DELIVERY) != GOAL_DELIVERY || *(u16 *)(set + 4) != item) continue;
    s16 *target = (s16 *)(set + 6), *left = (s16 *)(q + HUD_QUEST + QUEST_GOALS + k * 8 + 6);
    if (*target <= 0) continue;
    const s16 extra = (s16)(more((u32)*target, percent) - (u32)*target);
    *target = (s16)(*target + extra);
    *left = (s16)(*left + extra);
    raised++;
  }
  /* The file and its text say so only where the game asks for more. */
  if (!raised) return;
  *num = (u16)more(was, percent);
  goal_lines(header, was, *num);
}
