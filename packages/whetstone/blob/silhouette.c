/*
 * Left-handed (the hunter.leftHanded option, and a setting in Whetstone's START
 * menu entry) shares this file's hold on the hunter's draw: when it's on, the
 * player's hunter is mirrored, left to right, in town and in a quest: their
 * bones, so the weapon, its hits and what follows it are mirrored with them.
 * See "Left-handed" below.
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
 * No part of them in plain view may be tinted, whatever part of theirs is
 * behind it, so the stencil, which the game clears to 0 each frame and leaves
 * alone, keeps where they show: their own draw marks it, and whatever is
 * drawn over them after that takes the mark off again. What's see-through
 * takes it off too, though they still show: a cloaked monster (pact-cloak.c)
 * or a particle, which write no depth. When there's any, the hunter is drawn
 * into the stencil alone once more, by the finished depth buffer.
 *
 * The last, with all the solid things in the depth buffer, copies those
 * commands once more, without what they set of light, colour and blending:
 * where they lie behind what's there (the depth test turned round) and
 * aren't marked, in one flat colour, blended. That marks too, so each pixel
 * is blended once, however many meshes cross it.
 *
 * Built with the FPU (single precision only), like hitboxes.c.
 */
/* @fpu */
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
/* A hunter's skeleton update, skeleton(hunter): the target of the call that runs it each frame. */
extern const u8 rf_silhouette_skeleton[];

/* The colours, as the GE takes them: blue, green, red. */
#define CHOICES 6
static const char *const names[CHOICES] = {"OFF", "WHITE", "BLUE", "GREEN", "GOLD", "RED"};
static const u32 colours[CHOICES] = {0, 0xffffff, 0xff9030, 0x70e840, 0x30c0ff, 0x4040ff};
/* How much of it is blended in, of 0xFF. */
#define ALPHA 0x30

/* The scene: a pointer a layer to its buckets, each its first object. */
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

/*
 * How far in front of the hunter a thing has to be to hide them: the ground
 * and grass their feet sink in don't count, nor what they lean on.
 */
#define CLEARANCE 60.0f

/* GE commands: the number in the top byte. */
#define JUMP 0x08
#define LIGHTING 0x17000000 /* the lights' own switches follow it, and aren't touched */
#define FOG 0x1f000000
#define DEPTH_TESTED 0x23000000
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
#define CLEAR 0x010000

/* A hunter's commands are some 2500 words. */
#define MAX_WORDS 0x2000

static struct node *seen;   /* the hunter, from the quest's (or town's) frame to its scene */
static u32 in_quest;        /* whether that frame is a quest's: the silhouette is for those */
static u32 outlined;        /* and it's drawn that frame: photo mode's pictures go without */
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
    case DEPTH_TESTED >> 24:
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

/*
 * Left-handed. A hunter's skeleton update (`rf_silhouette_skeleton`) animates
 * their bones, then works out each bone's matrices from the root down: in the
 * model's own space (+0x90), in the world's (+0xD0, the model's times the
 * hunter's world matrix at hunter + 0x10) and the one the draw skins the mesh
 * with (+0x50, the bone's inverse bind pose at +0x10 times the model's). Right
 * after it, the player's hunter has the x axis of each bone's model matrix
 * turned round (its first column), and the other two worked out again from
 * it: the whole hunter is mirrored about their own middle. Everything after
 * reads these bones: the draw, the weapon (which hangs from a hand's or the
 * back's), where its hits land and its trail. A mirror turns triangles inside
 * out, so the hunter's draw has the front face the other way round. It's a
 * precaution: a quest's lists have culling off (0x1D) throughout, and each
 * mesh's own list sets the front face back.
 */
struct bone {
  const void *vtable;
  u8 pad4[0xc];
  float bind[16];  /* +0x10: the inverse bind pose */
  float skin[16];  /* +0x50 */
  float model[16]; /* +0x90 */
  float world[16]; /* +0xd0 */
  u8 pad110[0x38];
  struct bone *next;  /* +0x148: the next of its parent's children */
  struct bone *child; /* +0x14c: its first child */
};
#define MODEL 0x80          /* the hunter's model */
#define MODEL_SKELETONS 0x110 /* its skeletons' roots */
#define MODEL_COUNT 0x120     /* u16: how many */
#define MAX_SKELETONS 4
#define MAX_DEPTH 32 /* a hunter's tree is 21 bones */
#define MAX_BONES 64  /* a skeleton's */

static void multiply(float *out, const float *a, const float *b) {
  for (u32 r = 0; r < 16; r += 4)
    for (u32 c = 0; c < 4; c++)
      out[r + c] = a[r] * b[c] + a[r + 1] * b[4 + c] + a[r + 2] * b[8 + c] + a[r + 3] * b[12 + c];
}

static u32 bones_left;
static void mirror(struct bone *b, const float *world, u32 depth) {
  for (; b && bones_left && depth < MAX_DEPTH; b = b->next) {
    bones_left--;
    for (u32 r = 0; r < 16; r += 4) b->model[r] = -b->model[r];
    multiply(b->world, b->model, world);
    multiply(b->skin, b->bind, b->model);
    mirror(b->child, world, depth + 1);
  }
}

static u8 *mine;    /* the player's hunter, from the HUD: in a quest's frame, or town's draw */
static u8 *flipped; /* the hunter whose bones are mirrored: mine, when left-handed */
/*
 * With no town call found, only a quest's frame gives `mine` (every frame, its pauses and
 * menus too): past a few scenes drawn without it the quest is over, and the hunter at that
 * address in town may not be ours. These count them.
 */
static u32 unseen;
#define STALE 4

/* Hunter `h`, whose skeleton update has just run, turned round if they're the player's and left-handed. */
void rf_mirror_hunter(u8 *h) {
  if (h != mine || !left_handed()) return;
  u8 *const model = h + MODEL;
  const u32 count = *(const u16 *)(model + MODEL_COUNT);
  for (u32 k = 0; k < count && k < MAX_SKELETONS; k++) {
    bones_left = MAX_BONES;
    mirror(((struct bone **)(model + MODEL_SKELETONS))[k], (const float *)(h + 0x10), 0);
  }
  flipped = h;
}

/* Hook 8's call of a hunter's skeleton update. */
static void skeleton(struct rf_menu *m) {
  u8 *const h = (u8 *)m->args[0];
  if (h != mine || !left_handed()) {
    /* The game's update has just made their bones its own again. */
    if (h == flipped) flipped = 0;
    return;
  }
  rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  m->result = 0;
  rf_mirror_hunter(h);
}

/* Whether the hunter just drawn was mirrored, so the silhouette's copies are too. */
static u32 mirrored;
/* Whether the stencil is on, from the hunter's draw to the silhouette's. */
static u32 marking;

static void draw_hunter(void) {
  struct node *h = hunter;
  mirrored = (u8 *)h == flipped;
  if (mirrored) {
    u32 *out = *rf_silhouette_list;
    *out++ = FRONT_FACE | 1;
    *rf_silhouette_list = out;
  }
  marking = in_quest && outlined && h->depth > CLEARANCE * 2.0f;
  if (marking) {
    u32 *out = *rf_silhouette_list;
    *out++ = STENCIL_TEST | ALWAYS;
    *out++ = STENCIL_OP | SET;
    *out++ = STENCIL | 1;
    *rf_silhouette_list = out;
  }
  commands = *rf_silhouette_list;
  ((void (*)(struct node *))h->vtable[DRAW])(h);
  commands_end = *rf_silhouette_list;
  if (marking) {
    u32 *out = *rf_silhouette_list;
    *out++ = STENCIL_OP | CLEAR; /* what's drawn over them from here on */
    *rf_silhouette_list = out;
  }
  if (mirrored) {
    u32 *out = *rf_silhouette_list;
    *out++ = FRONT_FACE;
    *rf_silhouette_list = out;
  }
}

/* Whether anything drawn from the hunter to `end` may have unmarked them without covering them: it wrote no depth. */
static int seen_through(const u32 *end) {
  for (const u32 *c = commands_end; c < end; c++) {
    const u32 command = *c >> 24;
    if (command == JUMP || *c == DEPTH_TESTED) return 1;
    if (command == DEPTH_KEEP >> 24 && *c != DEPTH_KEEP) return 1;
  }
  return 0;
}

/* The hunter's commands once more, over where they're hidden: `out` as it was if they can't be copied. */
static u32 *silhouette_of(u32 *out) {
  if ((u32)(commands_end - commands) > MAX_WORDS) return out;
  for (u32 k = 0; k < USUAL; k++) left[usual[k] >> 24] = usual[k];
  for (const u32 *c = commands; c < commands_end; c++) {
    const u32 command = *c >> 24;
    /* A jump or the list's end among them isn't what the game makes: leave it be. */
    if (command == JUMP || (command >= 0x0b && command <= 0x0f)) return out;
    left[command] = *c;
  }

  /*
   * With 60 FPS on, a frame with one copy more than the last has nothing to
   * pair it with (frames60.c), so the tint is half a frame off in the one
   * in-between frame before it. It's a sixtieth of a second and faint, and
   * pairing it would take room for a copy of every matrix.
   */
  const int again = seen_through(out);
  const u32 colour = colours[chosen()];
  const float depth = hunter->depth;
  const float term = *(const float *)(*rf_silhouette_camera + PROJECTION_DEPTH);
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
  if (again) {
    *out++ = BLEND;
    *out++ = COLOUR_KEEP | 0xffffff;
    *out++ = STENCIL_TEST | ALWAYS;
    *out++ = DEPTH_TEST | NEARER_OR_EQUAL;
    out = copy(out);
    *out++ = COLOUR_KEEP;
  }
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
  if (mirrored) *out++ = FRONT_FACE;
  for (u32 k = 0; k < USUAL; k++) *out++ = left[usual[k] >> 24];
  return out;
}

static void draw_silhouette(void) {
  if (!marking) return; /* town, only the hand, a photo or a hunter at the camera: nothing to tint */
  marking = 0;
  u32 *out = silhouette_of(*rf_silhouette_list);
  *out++ = STENCIL;
  *rf_silhouette_list = out;
}

static const void *const first_vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_hunter};
static const void *const last_vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_silhouette};
static struct node first = {first_vtable, 0, 0, 0.0f};
static struct node last = {last_vtable, 0, 0, 0.0f};

/* The scene's draw: puts our objects among the solid things, in the hunter's place and last. */
static void scene(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->game == rf_silhouette_skeleton) {
    skeleton(m);
    return;
  }
  if (m->game == rf_silhouette_town) {
    /*
     * Every frame in town (the village, the house, the Gathering Hall), from the town HUD's
     * layer-11 draw: the hunter is the HUD's, as in a quest. It only observes: the game's call
     * goes on.
     */
    mine = *(u8 **)(m->args[0] + HUD_HUNTER);
    unseen = 0;
    if (!left_handed()) return;
    in_quest = 0;
    seen = (struct node *)mine;
    return;
  }
  if (m->game != rf_silhouette_draw) return;
  if ((u32)rf_silhouette_town == 1 && unseen < STALE && ++unseen == STALE) mine = 0;
  struct node *h = seen;
  seen = 0;
  if (!h && flipped) {
    /*
     * Mirrored bones the HUD didn't give this frame (the first of a scene, or one with no HUD
     * for us): their draw still needs the front face turned round, and nothing more.
     */
    h = (struct node *)flipped;
    in_quest = 0;
  }
  if (!h) return;
  struct node **buckets = *(struct node ***)(m->args[0] + SCENE_BUCKETS + SOLID * 4);
  if (!buckets) return;
  u32 count = MAX_OBJECTS;
  for (u32 k = 0; k < BUCKETS; k++) {
    for (struct node **at = &buckets[k]; *at && count; at = &(*at)->next, count--) {
      if (*at != h) continue;
      hunter = h;
      marking = 0;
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
  outlined = chosen() && !(rf_photo_on && rf_photo_on());
  mine = *(u8 **)(hud + HUD_HUNTER);
  unseen = 0;
  if (outlined || left_handed()) seen = (struct node *)mine;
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
    RF_GROUP_GRAPHICS,
};

/* Left-handed's own row. */
static const char *const hand_names[HANDS] = {"OFF", "ON"};
static void set_hand(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < HANDS) d->left_handed = (u8)(choice + 1);
}
static const struct rf_setting hand_setting = {
    "Left-handed",
    "Your hunter holds their\nweapon in the other hand,\nmirrored left to right,\nand hits on that side.",
    hand_names,
    HANDS,
    left_handed,
    set_hand,
    RF_GROUP_HUNTER,
    .kind = RF_ROW_SWITCH,
};

void rf_silhouette_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_MENU, scene);
  if (rf_add_setting) {
    rf_add_setting(&setting);
    /* Left-handed needs the skeleton update, which some EBOOT may not have as we know it. */
    if ((u32)rf_silhouette_skeleton != 1) rf_add_setting(&hand_setting);
  }
}
