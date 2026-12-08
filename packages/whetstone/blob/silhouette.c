/*
 * Left-handed (the hunter.leftHanded option, and a setting in Whetstone's START
 * menu entry) shares this file's hold on the hunter's draw: when it's on, the
 * hunter is drawn mirrored, left to right, in the quest. See "Left-handed" below.
 *
 * Hunter silhouette (the hud.silhouette option, and a setting in Whetstone's
 * START menu entry): in a quest, the part of the player's own hunter that's
 * hidden behind a monster, a wall or anything else solid is tinted faintly
 * over it, in the colour chosen. See src/patches/silhouette.ts, which finds
 * the game's addresses below on each disc.
 *
 * The scene is drawn in layers of buckets, each a list of objects the frame's
 * update put in, farthest bucket first. Everything solid that moves is in one
 * layer, so a monster nearer than the hunter is drawn after them. The main
 * loop's call that draws the scene is hook 8's: before it, an object of ours
 * takes the hunter's place in their bucket, and another goes last in the
 * layer. The first has the hunter draw themselves, when and as they always
 * do, and keeps where the GE commands that made are in the frame's list.
 *
 * The last, with all the solid things in the depth buffer, copies those
 * commands twice, without what they set of light, colour and blending:
 *   1. Where the hunter shows, by the game's own depth test: only the stencil
 *      is written, so no part of them in plain view is tinted, whatever part
 *      of theirs is behind it.
 *   2. Where they lie behind what's there (the depth test turned round), in
 *      one flat colour, blended. The stencil, which the game clears to 0 each
 *      frame and leaves alone, has each pixel blended once, however many
 *      meshes cross it.
 *
 * Built with the FPU (single precision only), like hitboxes.c.
 */
#include "rf.h"

/* Found per disc (src/patches/silhouette.ts). */
extern u32 *rf_silhouette_list[];         /* the global holding where the next GE command goes */
extern u8 *const rf_silhouette_camera[];  /* the global holding the renderer: its projection */
extern const u8 rf_silhouette_draw[];     /* the scene's draw, draw(scene): hook 8's `game` */
/* A constant, not an address: the disc's choice + 1 (an extern's address is never 0). */
extern const u8 rf_silhouette_mode[];
/* The same for the hand: the disc's choice, right 0 or left 1, + 1. */
extern const u8 rf_silhouette_hand[];
/* The town HUD's layer-11 draw, the target of the call that gives us the town's hunter (1 for none). */
extern const u8 rf_silhouette_town[];

/* The colours, as the GE takes them: blue, green, red. */
#define CHOICES 6
static const char *const names[CHOICES] = {"OFF", "WHITE", "BLUE", "GREEN", "GOLD", "RED"};
static const u32 colours[CHOICES] = {0, 0xffffff, 0xff9030, 0x70e840, 0x30c0ff, 0x4040ff};
/* How much of it is blended in, of 0xFF. */
#define ALPHA 0x30

/* The scene: a pointer a layer to its buckets, each its first object. */
#define SCENE_BUCKETS 0x1bc
#define SOLID 5 /* the layer of solid things that move: 32 buckets (silhouette.ts checks) */
#define BUCKETS 32
#define MAX_OBJECTS 256

/* An object in it. */
struct node {
  const void *const *vtable;
  u32 flags;
  struct node *next;
  float depth; /* from the camera */
};
#define DRAW 3 /* its draw's place in the vtable */

#define HUD_HUNTER 0x530

/* Hunter fields for detecting roll/evade animations (perks-bare-isle.c, perks-motion.c). */
#define HUNTER_RUNNING 0xbc  /* u16, bit 0: the animator is playing a motion */
#define HUNTER_GROUP 0x298   /* u8: action group */
#define HUNTER_ACTION 0x299  /* u8: action id */
#define HUNTER_IFRAMES 0x35e /* u16: roll/evade invincibility frames */

/* The projection, 4 × 4: the term its depth comes from, with the point's own. */
#define PROJECTION_DEPTH 0xc38
/*
 * How far in front of the hunter a thing has to be to hide them: the ground
 * and grass their feet sink in don't count, nor what they lean on.
 */
#define CLEARANCE 60.0f

/* GE commands: the number in the top byte. */
#define JUMP 0x08
#define LIGHTING 0x17000000 /* the lights' own switches follow it, and aren't touched */
#define FOG 0x1f000000
#define BLEND 0x21000000
#define STENCIL 0x24000000
#define PROJECTION_NUMBER 0x3e000000
#define PROJECTION_DATA 0x3f000000
#define MATERIAL_UPDATE 0x53000000 /* which of the material's colours a mesh's vertices set */
#define MATERIAL_EMISSIVE 0x54000000
#define MATERIAL_AMBIENT 0x55000000
#define MATERIAL_DIFFUSE 0x56000000
#define MATERIAL_ALPHA 0x58000000
#define TEXTURE_FUNCTION 0xc9000000
#define TEXTURE_COLOUR 0xca000000
#define STENCIL_TEST 0xdc000000
#define STENCIL_OP 0xdd000000
#define DEPTH_TEST 0xde000000
#define BLEND_MODE 0xdf000000
#define BLEND_SOURCE 0xe0000000
#define BLEND_TARGET 0xe1000000
#define DEPTH_KEEP 0xe7000000
#define COLOUR_KEEP 0xe8000000

#define MODULATE 0x100 /* texture times colour, with the texture's alpha: the game's */
#define RECOLOUR 0x102 /* from one colour to another by the texture, here both the same: flat */
#define NEARER_OR_EQUAL 5
#define FARTHER 6
#define BY_ALPHA 0x32 /* the game's blend */
#define BY_FIXED 0xaa /* BLEND_SOURCE times the new, and BLEND_TARGET times the old */
/* Stencil: passes always, or while the pixel's bit isn't set; then sets it. */
#define ALWAYS 0x80ff01
#define NOT_SET 0x80ff03
#define SET 0x020000

/* A hunter's commands are some 2500 words. */
#define MAX_WORDS 0x2000

static struct node *seen;   /* the hunter, from the quest's (or town's) frame to its scene */
static u32 in_quest;        /* whether that frame is a quest's: the silhouette is for those */
static struct node *hunter; /* the one our objects draw */
/* Their commands this frame, from the first object's draw to the last's. */
static const u32 *commands, *commands_end;

/* Left-handed: 1 when the hunter is drawn mirrored. */
#define HANDS 2
static u32 left_handed(void) {
  const struct rf_save_data *d = rf_save_data();
  const u32 c = d ? d->left_handed : 0;
  return (c && c <= HANDS ? c : (u32)rf_silhouette_hand) - 1;
}

static u32 chosen(void) {
  const struct rf_save_data *d = rf_save_data();
  const u32 c = d ? d->silhouette : 0;
  return c && c <= CHOICES ? c - 1 : (u32)rf_silhouette_mode - 1;
}

/* Whether a command of the hunter's sets something the silhouette has its own way. */
static int ours(u32 command) {
  if (command >= 0x53 && command <= 0x57) return 1; /* material colours; not its alpha */
  if (command >= 0x5b && command <= 0x9a) return 1; /* lights */
  switch (command) {
    case LIGHTING >> 24: /* and its four lights */
    case 0x18:
    case 0x19:
    case 0x1a:
    case 0x1b:
    case FOG >> 24:
    case BLEND >> 24:
    case 0x23: /* the depth test */
    case STENCIL >> 24:
    case TEXTURE_FUNCTION >> 24:
    case TEXTURE_COLOUR >> 24:
    case STENCIL_TEST >> 24:
    case STENCIL_OP >> 24:
    case DEPTH_TEST >> 24:
    case BLEND_MODE >> 24:
    case BLEND_SOURCE >> 24:
    case BLEND_TARGET >> 24:
    case DEPTH_KEEP >> 24:
    case 0xff: /* nothing */
      return 1;
  }
  return 0;
}

static u32 depth_term(float value) {
  union {
    float f;
    u32 bits;
  } v = {value};
  return PROJECTION_DATA | v.bits >> 8;
}

/* What the silhouette sets and the hunter's commands do too, with the game's usual values. */
static const u32 usual[] = {
    LIGHTING | 1,
    FOG | 1,
    BLEND,
    MATERIAL_UPDATE | 3,
    MATERIAL_EMISSIVE,
    MATERIAL_AMBIENT | 0xffffff,
    MATERIAL_DIFFUSE | 0xffffff,
    TEXTURE_FUNCTION | MODULATE,
    TEXTURE_COLOUR,
    DEPTH_TEST | NEARER_OR_EQUAL,
    DEPTH_KEEP,
    BLEND_MODE | BY_ALPHA,
    BLEND_SOURCE | 0xffffff,
    BLEND_TARGET | 0xffffff,
};
#define USUAL (sizeof usual / sizeof *usual)
static u32 left[256]; /* by a command's number, the last of it */

static u32 *copy(u32 *out) {
  for (const u32 *c = commands; c < commands_end; c++)
    if (!ours(*c >> 24)) *out++ = *c;
  return out;
}

/*
 * Our objects' draws, called by the game (as every object's is, with the object
 * in $a0). They take none: O32 code may keep arguments in its caller's frame,
 * where the game's has none to spare.
 */
/* The GE's front-face command: 0 the game's winding, 1 the other way round. */
#define FRONT_FACE 0x9b000000
#define WORLD_NUMBER 0x3a000000
#define WORLD_DATA 0x3b
#define SIGN 0x800000 /* a matrix word is a float's top 24 bits: its sign is the highest of those */

/* Whether the commands recorded last were mirrored, so the silhouette's copies are too. */
static u32 mirrored;

/*
 * Roll / evade animations (rolls, side-rolls, sidesteps, dives) move or tilt the
 * hunter sideways in model space; mirroring them flips left and right. Skip
 * mirroring while a roll is playing: the game sets HUNTER_IFRAMES when one
 * starts, and the same (group, action) keeps running until the motion ends.
 */
static const struct node *roll_hunter;
static u8 roll_group, roll_action;

static u32 rolling(const struct node *h) {
  if (!in_quest) {
    roll_hunter = 0;
    return 0;
  }
  const u8 *p = (const u8 *)h;
  if (*(const u16 *)(p + HUNTER_IFRAMES)) {
    roll_hunter = h;
    roll_group = p[HUNTER_GROUP];
    roll_action = p[HUNTER_ACTION];
    return 1;
  }
  if (h == roll_hunter) {
    if (p[HUNTER_GROUP] == roll_group && p[HUNTER_ACTION] == roll_action &&
        (*(const u16 *)(p + HUNTER_RUNNING) & 1)) {
      return 1;
    }
    roll_hunter = 0;
  }
  return 0;
}

/*
 * Left-handed: the hunter's own commands are what the game would make, with the
 * x axis of each world matrix (its first three words, in a matrix's 12) turned
 * round: the bones are in the model's space, so the whole hunter, with the
 * weapon on its joint, is mirrored about their own middle. A mirror turns
 * triangles inside out, so the front face is the other way round for them.
 */
static void mirror(u32 *from, u32 *to) {
  for (u32 *c = from; c < to; c++) {
    if (*c != WORLD_NUMBER) continue;
    u32 *d = c + 1;
    for (u32 k = 0; k < 3 && d < to && *d >> 24 == WORLD_DATA; k++, d++) *d ^= SIGN;
  }
}

static void draw_hunter(void) {
  struct node *h = hunter;
  mirrored = left_handed() && !rolling(h);
  if (mirrored) {
    u32 *out = *rf_silhouette_list;
    *out++ = FRONT_FACE | 1;
    *rf_silhouette_list = out;
  }
  commands = *rf_silhouette_list;
  ((void (*)(struct node *))h->vtable[DRAW])(h);
  commands_end = *rf_silhouette_list;
  if (mirrored) {
    mirror((u32 *)commands, (u32 *)commands_end);
    u32 *out = *rf_silhouette_list;
    *out++ = FRONT_FACE;
    *rf_silhouette_list = out;
  }
}

static void draw_silhouette(void) {
  const float depth = hunter->depth;
  if (!commands || (u32)(commands_end - commands) > MAX_WORDS || depth <= CLEARANCE * 2.0f) return;
  for (u32 k = 0; k < USUAL; k++) left[usual[k] >> 24] = usual[k];
  for (const u32 *c = commands; c < commands_end; c++) {
    const u32 command = *c >> 24;
    /* A jump or the list's end among them isn't what the game makes: leave it be. */
    if (command == JUMP || (command >= 0x0b && command <= 0x0f)) return;
    left[command] = *c;
  }

  if (!in_quest || !chosen()) return; /* town, or only the hand: nothing to tint */
  const u32 colour = colours[chosen()];
  const float term = *(const float *)(*rf_silhouette_camera + PROJECTION_DEPTH);
  u32 *out = *rf_silhouette_list;
  if (mirrored) *out++ = FRONT_FACE | 1;
  /* One colour: what the material gives off, with nothing of the lights or the vertices. */
  *out++ = LIGHTING | 1;
  *out++ = FOG;
  *out++ = MATERIAL_UPDATE;
  *out++ = MATERIAL_EMISSIVE | colour;
  *out++ = MATERIAL_AMBIENT;
  *out++ = MATERIAL_DIFFUSE;
  *out++ = TEXTURE_FUNCTION | RECOLOUR;
  *out++ = TEXTURE_COLOUR | colour;
  *out++ = DEPTH_KEEP | 1;
  *out++ = STENCIL | 1;
  *out++ = STENCIL_OP | SET;

  /* Where they show. */
  *out++ = BLEND;
  *out++ = COLOUR_KEEP | 0xffffff;
  *out++ = STENCIL_TEST | ALWAYS;
  *out++ = DEPTH_TEST | NEARER_OR_EQUAL;
  out = copy(out);

  /* Where they're hidden. */
  *out++ = COLOUR_KEEP;
  *out++ = STENCIL_TEST | NOT_SET;
  *out++ = DEPTH_TEST | FARTHER;
  *out++ = BLEND | 1;
  *out++ = BLEND_MODE | BY_FIXED;
  *out++ = BLEND_SOURCE | ALPHA * 0x010101;
  *out++ = BLEND_TARGET | (0xff - ALPHA) * 0x010101;
  /* A point's depth is this over how far it is, so this brings the hunter CLEARANCE nearer. */
  *out++ = PROJECTION_NUMBER | 14;
  *out++ = depth_term(term * depth / (depth - CLEARANCE));
  out = copy(out);

  /* As the hunter's own commands leave it. */
  *out++ = PROJECTION_NUMBER | 14;
  *out++ = depth_term(term);
  *out++ = STENCIL;
  if (mirrored) *out++ = FRONT_FACE;
  for (u32 k = 0; k < USUAL; k++) *out++ = left[usual[k] >> 24];
  *rf_silhouette_list = out;
}

static const void *const first_vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_hunter};
static const void *const last_vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_silhouette};
static struct node first = {first_vtable, 0, 0, 0.0f};
static struct node last = {last_vtable, 0, 0, 0.0f};

/* The scene's draw: puts our objects among the solid things, in the hunter's place and last. */
static void scene(u8 *arg) {
  const struct rf_menu *m = (const struct rf_menu *)arg;
  if (m->game == rf_silhouette_town) {
    /*
     * Every frame in town (the village, the house, the Gathering Hall), from the town HUD's
     * layer-11 draw: the hunter is the HUD's, as in a quest. It only observes: the game's call
     * goes on.
     */
    if (!left_handed()) return;
    in_quest = 0;
    seen = *(struct node **)(m->args[0] + HUD_HUNTER);
    return;
  }
  if (m->game != rf_silhouette_draw) return;
  struct node *const h = seen;
  seen = 0;
  if (!h) return;
  struct node **buckets = *(struct node ***)(m->args[0] + SCENE_BUCKETS + SOLID * 4);
  if (!buckets) return;
  u32 count = MAX_OBJECTS;
  for (u32 k = 0; k < BUCKETS; k++) {
    for (struct node **at = &buckets[k]; *at && count; at = &(*at)->next, count--) {
      if (*at != h) continue;
      hunter = h;
      commands = 0;
      first.flags = h->flags;
      first.next = h->next;
      first.depth = h->depth;
      *at = &first;
      struct node **tail = &buckets[BUCKETS - 1];
      while (*tail) tail = &(*tail)->next;
      last.next = 0;
      *tail = &last;
      return;
    }
  }
}

/* Every frame of a quest, before its scene is drawn; photo mode's pictures go without. */
static void frame(u8 *hud) {
  in_quest = 1;
  if ((chosen() || left_handed()) && !(rf_photo_on && rf_photo_on())) seen = *(struct node **)(hud + HUD_HUNTER);
}

/* --- The setting, in Whetstone's START menu entry (menu.c), when the disc has it. --- */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

static void set(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < CHOICES) d->silhouette = (u8)(choice + 1);
}
static const struct rf_setting setting = {
    "Hunter silhouette",
    "Your hunter shows faintly,\nin this color, where a\nmonster or anything else\nsolid hides them.",
    names,
    CHOICES,
    chosen,
    set,
};

/* Left-handed's own row. */
static const char *const hand_names[HANDS] = {"OFF", "ON"};
static void set_hand(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < HANDS) d->left_handed = (u8)(choice + 1);
}
static const struct rf_setting hand_setting = {
    "Left-handed",
    "Your hunter holds their\nweapon in the other hand:\nthe hunter is drawn\nmirrored in a quest.",
    hand_names,
    HANDS,
    left_handed,
    set_hand,
};

void rf_silhouette_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_MENU, scene);
  if (rf_add_setting) {
    rf_add_setting(&setting);
    rf_add_setting(&hand_setting);
  }
}
