/*
 * Vallode, the bird (village.bird): a small bird sits on a fence post in
 * Pokke Village. It's me.
 *
 * It's the songbird the game draws in the Hunter's House, perched on the
 * sill when you walk in: its perched mesh (blob/bird-mesh.h, from
 * scripts/bird-mesh.ts) in vertex colours with their light baked in, drawn by us as a node at the tail of the scene's
 * layer 5 (the solid things that move), the way village-night.c draws its
 * fireflies. The frame's pose gives it a world matrix, so it pecks and
 * hops while it talks, tipping about its feet for a peck. The arrow is a small
 * mesh of our own, drawn the same way.
 *
 * Hooks: the menu hook's call of the scene's draw (adds the nodes) and of the
 * town HUD's layer-11 draw (finds the hunter and shows the window with the
 * game's show_message); the pad hook reads the buttons and keeps them from
 * the game while it talks. See src/patches/village-bird.ts.
 */
/* @fpu: the bird's poses and its matrices */
#include "rf.h"
#include "rf-util.h"
#include "pad-lock.h"
#include "bird-mesh.h"

/* Found per disc (src/patches/village-bird.ts). */
extern u32 *rf_bird_list[];        /* global holding where the next GE command goes */
extern u8 *const rf_bird_camera[]; /* global holding the renderer (view matrix at +0xB80) */
extern const u8 rf_bird_draw[];    /* scene draw(scene): hook 8's `game` */
extern const u8 rf_bird_town[];    /* town HUD layer-11 draw: gives us the hunter */
extern const u8 rf_bird_message[]; /* show_message(hud, text, progress, kind, flag) */

/* Its post, on the fence by the cliff (Pokke Village's coordinates): where its feet are. */
#define BIRD_X 9463.6f
#define BIRD_Y -622.4f
#define BIRD_Z 9972.3f
/* The way it faces (a direction on the ground). */
#define REST_X 0.3f
#define REST_Z 0.954f

/* A hunter this close (ground distance) is in reach, and the button talks. */
#define TALK_RANGE 160.0f
#define TALK_HEIGHT 140.0f

#define SOLID 5
#define BUCKETS 32
#define DRAW 3

/* PSP GE command opcodes (as village-night.c). */
#define GE_VADDR 0x01u
#define GE_IADDR 0x02u
#define GE_PRIM 0x04u
#define GE_BASE 0x10u
#define GE_VTYPE 0x12u
#define GE_OFFSET 0x13u
#define GE_LIGHTING 0x17u
#define GE_CULL 0x1du
#define GE_TEXTURE 0x1eu
#define GE_BLEND 0x21u
#define GE_ALPHA_TEST 0x22u
#define GE_DEPTH_TEST 0x23u
#define GE_WORLD_NUM 0x3au
#define GE_WORLD_DATA 0x3bu
#define GE_SHADE 0x50u
#define GE_DEPTH_FUNC 0xdeu
#define UNCACHED 0x40000000u

/* The bird's size, in matrix terms: a model unit is 1/BIRD_UNIT of a game unit, s16s are /32768. */
#define BIRD_SIZE 1.5f
/* The model's origin is under its tail, not its middle: the body's middle is this far ahead of it, along the way it faces (24 model units, drawn BIRD_SIZE times larger). The arrow goes over the middle. */
#define BODY_AHEAD (24.0f * BIRD_SIZE)
/* The perched bird's height in game units; the arrow floats above it. */
#define BIRD_HEIGHT ((float)BIRD_TOP * BIRD_SIZE / (float)BIRD_UNIT)
#define SCALE (32768.0f * BIRD_SIZE / (float)BIRD_UNIT)

struct node {
  const void *const *vtable;
  u32 flags;
  struct node *next;
  float depth;
};

/*
 * The arrow's mesh, in 1/16 of a game unit: a pyramid on its point, a lighter top.
 * Four sides (a vertex each, so each is one flat colour), then the top's four corners.
 */
#define ARROW_UNIT 16.0f
#define ARROW_VERTS 16u
#define ARROW_INDICES 18u
#define ARROW_HALF 90
#define ARROW_HEIGHT 220
#define ARROW_SIDE_A 0xff2018d8u
#define ARROW_SIDE_B 0xff1810a0u
#define ARROW_TOP 0xff6058ffu

/* What the GE reads: our meshes copied to RAM the GE sees as it is (the uncached view), dimmed at night. */
static struct bird_vert bird_buf[BIRD_VERTS] __attribute__((aligned(16)));
static struct bird_vert arrow_buf[ARROW_VERTS] __attribute__((aligned(16)));
static u16 bird_ix[BIRD_INDICES] __attribute__((aligned(16)));
static u16 arrow_ix[ARROW_INDICES] __attribute__((aligned(16)));
static u32 built_dim; /* the brightness the buffers hold, in 256ths; 0 before the first build */

static u16 town_stage; /* the hunter's area as the town HUD last drew; 0 once a scene draw has used it */
static u16 drawn_stage; /* the last scene's */
static float hunter[3];
static u32 frame_tick;

/* How it holds itself: tipped forward for a peck, in 256ths of a turn about its feet. It faces one way, REST. */
static float look_pitch;

/* Whether the button talks right now (set by the town draw, read by the pad hook), and the talk. */
static u32 can_talk;
static u32 frames;     /* the pad hook's count */
static u32 last_drawn; /* the frame the town HUD last drew */
static u32 open;       /* it's talking */
static u32 closing;    /* frames left of telling the game the window is shut */
static u32 swallow;
static u16 held;
static RF_RESIDENT u32 talk_no; /* which talk it gives next */
static u32 page;    /* which page of it */
static u32 typed;   /* the page's typing, in the game's own units; 0xffff once it's all there */
static u32 cost;    /* the same page's length in them */

/*
 * What it says: pages of the game's message window, 22 columns and six lines at
 * most, a different talk each time. `~C05` is the highlight colour, `~C00` back.
 */
#define TALKS 6u
#define PAGES 3u
static const char *const talks[TALKS][PAGES] = {
    {"Tweet! Hello, hunter!\n"
     "I'm Vallode. I make\n"
     "this mod you're\n"
     "playing!",
     "Make sure to check\n"
     "out our website.\n"
     "~C05whetstone.vallode.com~C00",
     "Thank you for\n"
     "playing~"},
    {"Found a bug, or have\n"
     "an idea for the game?",
     "Tell me about it at\n"
     "~C05whetstone.vallode.com~C00",
     0},
    {"Did you know?\n"
     "You can change 29\n"
     "Whetstone settings\n"
     "in game, from the\n"
     "START menu.",
     0,
     0},
    {"Did you know?\n"
     "Whetstone has had 48\n"
     "releases since\n"
     "December 1st.",
     0,
     0},
    {"Did you know?\n"
     "2,627 tests keep\n"
     "Whetstone from\n"
     "breaking.",
     0,
     0},
    {"Did you know?\n"
     "Over 58,000 lines of\n"
     "C run inside the\n"
     "game.",
     0,
     0},
};

/* --- Small maths --- */

static float sqrt_f(float x) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(x));
  return r;
}

static float absf(float x) { return x < 0.0f ? -x : x; }

/* sin of a turn in 256ths (Bhaskara's: within 0.2%). */
static float sin_u(s32 a) {
  u32 p = (u32)a & 255u;
  float sign = 1.0f;
  if (p >= 128u) {
    p -= 128u;
    sign = -1.0f;
  }
  const float x = (float)p * (3.14159265f / 128.0f);
  const float y = x * (3.14159265f - x);
  return sign * 16.0f * y / (49.348022f - 4.0f * y);
}
static float cos_u(s32 a) { return sin_u(a + 64); }

static u32 cmd(u32 op, u32 arg) { return (op << 24) | (arg & 0xffffffu); }

static u32 fcmd(u32 op, float v) {
  union {
    float f;
    u32 u;
  } x;
  x.f = v;
  return (op << 24) | (x.u >> 8);
}

struct m3 {
  float m[3][3]; /* row j, column k: world j from model k */
};

static struct m3 mul(const struct m3 *a, const struct m3 *b) {
  struct m3 r;
  for (u32 i = 0; i < 3u; i++) {
    for (u32 j = 0; j < 3u; j++) {
      r.m[i][j] = a->m[i][0] * b->m[0][j] + a->m[i][1] * b->m[1][j] + a->m[i][2] * b->m[2][j];
    }
  }
  return r;
}

/* A turn about x, positive pitching the nose down, `ax` in 256ths. */
static struct m3 tip(s32 ax) {
  const float cx = cos_u(ax), sx = sin_u(ax);
  const struct m3 x = {{{1.0f, 0.0f, 0.0f}, {0.0f, cx, -sx}, {0.0f, sx, cx}}};
  return x;
}

/* --- The buffers --- */

static void build(u32 dim) {
  if (dim == built_dim) return;
  built_dim = dim;
  struct bird_vert *vb = (struct bird_vert *)((u32)bird_buf | UNCACHED);
  for (u32 k = 0; k < BIRD_VERTS; k++) {
    vb[k] = bird_verts[k];
    const u32 c = bird_verts[k].colour;
    vb[k].colour = 0xff000000u | (((c >> 16 & 255u) * dim >> 8) << 16) | (((c >> 8 & 255u) * dim >> 8) << 8) | ((c & 255u) * dim >> 8);
  }
  u16 *ib = (u16 *)((u32)bird_ix | UNCACHED), *ia = (u16 *)((u32)arrow_ix | UNCACHED);
  for (u32 k = 0; k < BIRD_INDICES; k++) ib[k] = bird_index[k];
  /* The arrow: a side per corner pair round the point, then the top's two triangles. */
  static const s8 ring[4][2] = {{-1, -1}, {1, -1}, {1, 1}, {-1, 1}};
  struct bird_vert *va = (struct bird_vert *)((u32)arrow_buf | UNCACHED);
  for (u32 k = 0; k < 4u; k++) {
    const u32 side = (k & 1u) ? ARROW_SIDE_B : ARROW_SIDE_A;
    const u32 dim_side = 0xff000000u | (((side >> 16 & 255u) * dim >> 8) << 16) | (((side >> 8 & 255u) * dim >> 8) << 8) | ((side & 255u) * dim >> 8);
    const u32 j = (k + 1u) & 3u;
    struct bird_vert *v = &va[k * 3u];
    v[0].colour = dim_side;
    v[0].x = v[0].y = v[0].z = 0;
    v[1].colour = v[2].colour = dim_side;
    v[1].x = (s16)(ring[k][0] * ARROW_HALF);
    v[1].y = ARROW_HEIGHT;
    v[1].z = (s16)(ring[k][1] * ARROW_HALF);
    v[2].x = (s16)(ring[j][0] * ARROW_HALF);
    v[2].y = ARROW_HEIGHT;
    v[2].z = (s16)(ring[j][1] * ARROW_HALF);
    v[0].pad = v[1].pad = v[2].pad = 0;
    ia[k * 3u] = (u16)(k * 3u);
    ia[k * 3u + 1u] = (u16)(k * 3u + 1u);
    ia[k * 3u + 2u] = (u16)(k * 3u + 2u);
    struct bird_vert *t = &va[12u + k];
    const u32 top = 0xff000000u | (((ARROW_TOP >> 16 & 255u) * dim >> 8) << 16) | (((ARROW_TOP >> 8 & 255u) * dim >> 8) << 8) | ((ARROW_TOP & 255u) * dim >> 8);
    t->colour = top;
    t->x = (s16)(ring[k][0] * ARROW_HALF);
    t->y = ARROW_HEIGHT;
    t->z = (s16)(ring[k][1] * ARROW_HALF);
    t->pad = 0;
  }
  ia[12] = 12;
  ia[13] = 13;
  ia[14] = 14;
  ia[15] = 12;
  ia[16] = 14;
  ia[17] = 15;
}

/* --- Its behaviour --- */

/* Eases `v` towards `to` by a share of the way. */
static float ease(float v, float to, float k) { return v + (to - v) * k; }

struct pose {
  s32 pitch; /* positive tips its beak down */
  float hop; /* how far above its post, in game units, never below */
};

static struct pose pose_now;

/* The frame's pose: what it's saying, and the time. It sits where it is and never turns: a peck or two, and while it talks it hops on the spot, level, and never dips below its post. */
static void update_pose(u32 talking) {
  const u32 t = frame_tick;
  float aim_pitch = 0.0f;
  const float breathe = 2.0f * sin_u((s32)(t * 3u));
  const u32 ph = t % 300u;
  if (ph >= 220u && ph < 264u) aim_pitch = 30.0f * (sin_u((s32)((ph - 220u) * 6u)) > 0.0f ? sin_u((s32)((ph - 220u) * 6u)) : 0.0f);
  float hop = 0.0f;
  if (talking) {
    aim_pitch = 0.0f;
    const float s = sin_u((s32)(t * 10u));
    hop = s > 0.0f ? 2.5f * s : 0.0f;
  }
  if (!rf_photo_holds()) look_pitch = ease(look_pitch, aim_pitch, 0.25f);
  pose_now.pitch = (s32)(look_pitch + (talking ? 0.0f : breathe));
  pose_now.hop = hop;
}

/* --- Drawing --- */

/* One mesh, at (ox, oy, oz) and turned by `m`, `scale` the matrix's for its units. */
static u32 *emit_mesh(u32 *out, const float *V, const struct m3 *m, float scale, float ox, float oy, float oz, u32 vat, u32 iat, u32 indices) {
  *out++ = cmd(GE_WORLD_NUM, 0u);
  for (u32 k = 0; k < 3u; k++) {
    for (u32 c = 0; c < 3u; c++) {
      const float w = m->m[0][k] * V[c] + m->m[1][k] * V[4u + c] + m->m[2][k] * V[8u + c];
      *out++ = fcmd(GE_WORLD_DATA, w * scale);
    }
  }
  for (u32 c = 0; c < 3u; c++) {
    *out++ = fcmd(GE_WORLD_DATA, ox * V[c] + oy * V[4u + c] + oz * V[8u + c] + V[12u + c]);
  }
  *out++ = cmd(GE_BASE, (vat >> 8) & 0x0f0000u);
  *out++ = cmd(GE_VADDR, vat & 0xffffffu);
  *out++ = cmd(GE_BASE, (iat >> 8) & 0x0f0000u);
  *out++ = cmd(GE_IADDR, iat & 0xffffffu);
  *out++ = cmd(GE_PRIM, (3u << 16) | indices);
  return out;
}

static u32 is_night(void) { return rf_village_night_shown && rf_village_night_shown(); }

static void emit_bird(void) {
  const u8 *cam = *rf_bird_camera;
  if (!cam || !*rf_bird_list) return;
  build(is_night() ? 150u : 256u);
  const float *V = (const float *)(cam + CAMERA_VIEW);

  update_pose(open);

  static const struct m3 body = {{{REST_Z, 0.0f, REST_X}, {0.0f, 1.0f, 0.0f}, {-REST_X, 0.0f, REST_Z}}};
  const struct m3 hold = tip(pose_now.pitch);
  const struct m3 body_turned = mul(&body, &hold);

  u32 *out = *rf_bird_list;
  *out++ = cmd(GE_OFFSET, 0u);
  *out++ = cmd(GE_VTYPE, 0x00111cu); /* ABGR8888 colour, s16 xyz, u16 indices */
  *out++ = cmd(GE_LIGHTING, 0u);
  *out++ = cmd(GE_TEXTURE, 0u);
  *out++ = cmd(GE_ALPHA_TEST, 0u);
  *out++ = cmd(GE_CULL, 0u);
  *out++ = cmd(GE_SHADE, 1u);
  *out++ = cmd(GE_DEPTH_TEST, 1u);
  *out++ = cmd(GE_DEPTH_FUNC, 5u);
  *out++ = cmd(GE_BLEND, 0u);

  /* The bird, from its feet. */
  const struct bird_pose *mesh = &bird_poses[POSE_PERCHED];
  out = emit_mesh(out, V, &body_turned, SCALE, BIRD_X, BIRD_Y + pose_now.hop, BIRD_Z, (u32)(bird_buf + mesh->first_vert),
                  (u32)(bird_ix + mesh->first_index), mesh->indices);

  /* The arrow over it while a hunter can talk to it, turning and bobbing as the game's does. */
  if (can_talk && !open) {
    const s32 spin = (s32)(frame_tick * 2u);
    const float c = cos_u(spin), s = sin_u(spin);
    const struct m3 turn = {{{c, 0.0f, s}, {0.0f, 1.0f, 0.0f}, {-s, 0.0f, c}}};
    const float bob = 2.5f * sin_u((s32)(frame_tick * 3u));
    out = emit_mesh(out, V, &turn, 32768.0f / ARROW_UNIT, BIRD_X + REST_X * BODY_AHEAD, BIRD_Y + BIRD_HEIGHT + 12.0f + bob, BIRD_Z + REST_Z * BODY_AHEAD,
                    (u32)arrow_buf, (u32)arrow_ix, ARROW_INDICES);
  }

  *out++ = cmd(GE_LIGHTING, 1u);
  *out++ = cmd(GE_TEXTURE, 1u);
  *out++ = cmd(GE_ALPHA_TEST, 1u);
  *rf_bird_list = out;
}

static void draw_bird(struct node *self) {
  (void)self;
  emit_bird();
}

static const void *const bird_vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_bird};
static struct node bird_node = {bird_vtable, 0, 0, 0.0f};

/* --- The talk: the game's own message window --- */

/* How long the game takes to type `text`: 3 a character, 15 on a full stop or a question mark.
 * A colour code counts for nothing; a ~ that starts no code is typed like any character, so
 * a page ending in one ("playing~") costs its own text and reads no past its end. */
static u32 typing_cost(const char *text) {
  u32 n = 0;
  for (const char *c = text; *c; c++) {
    if (*c == '\n') continue;
    if (*c == '~' && c[1] == 'C') {
      c += 3; /* a colour code */
      continue;
    }
    n += (*c == '.' || *c == '?') ? 15u : 3u;
  }
  return n + 12u;
}

static const char *page_text(void) { return talks[talk_no % TALKS][page]; }

static void start_page(void) {
  typed = 0;
  cost = typing_cost(page_text());
}

/* Shows the page: typing it, or whole once it's all there. */
static void show_page(u8 *hud) {
  const u32 done = typed >= cost;
  rf_call8(rf_bird_message, (u32)hud, (u32)page_text(), done ? (u32)-1 : typed, done && page + 1u < PAGES && talks[talk_no % TALKS][page + 1u] ? 2u : 0u, 0, 0, 0, 0);
  if (!done) typed++;
}

static void town(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->game != rf_bird_town) return;
  u8 *hud = (u8 *)m->args[0];
  const u8 *unit = *(u8 *const *)(hud + HUD_HUNTER);
  last_drawn = frames;
  can_talk = 0;
  if (!unit) {
    town_stage = 0u;
    return;
  }
  town_stage = *(const u16 *)(unit + UNIT_AREA);
  hunter[0] = *(const float *)(unit + UNIT_X);
  hunter[1] = *(const float *)(unit + UNIT_Y);
  hunter[2] = *(const float *)(unit + UNIT_Z);
  if (town_stage != AREA_POKKE) return;

  if (open) {
    show_page(hud);
    return;
  }
  if (closing) {
    closing--;
    rf_call8(rf_bird_message, (u32)hud, (u32)talks[0][0], (u32)-1, 3, 0, 0, 0, 0);
    return;
  }
  const float dx = hunter[0] - BIRD_X, dz = hunter[2] - BIRD_Z;
  const float distance = sqrt_f(dx * dx + dz * dz);
  const u8 *pad = *rf_pad;
  const int quiet = pad && (!pad[PAD_LOCK] || pad_locked);
  can_talk = quiet && distance <= TALK_RANGE && absf(hunter[1] - BIRD_Y) < TALK_HEIGHT + 60.0f;
}

static void pad(u8 *ctrl) {
  frames++;
  /* The town stopped drawing (a quest, a load, a door) with the window open: it closes. */
  if (open && frames - last_drawn > 2) open = 0;
  if (!open && frames - last_drawn > 2) can_talk = 0;
  const u16 buttons = (u16) * (u32 *)(ctrl + CTRL_BUTTONS);
  const u16 fresh = buttons & ~held;
  held = buttons;
  if (open) {
    swallow = 1;
    if (fresh & rf_confirm_button()) {
      if (typed < cost) {
        typed = cost; /* the rest of the page at once */
      } else if (page + 1u < PAGES && talks[talk_no % TALKS][page + 1u]) {
        page++;
        start_page();
        rf_play_sound(SOUND_CHOOSE);
      } else {
        open = 0;
        closing = 4;
      }
    } else if (fresh & (rf_back_button() | RF_BUTTON_START)) {
      open = 0;
      closing = 4;
    }
  } else if (can_talk && (fresh & rf_confirm_button())) {
    open = 1;
    swallow = 1;
    page = 0;
    start_page();
    rf_play_sound(SOUND_CHOOSE);
  }
  /* Held until every button is up, so the one that closed it doesn't reach the hunter. */
  if (swallow && !buttons && !open) {
    swallow = 0;
    talk_no++;
  }
  lock_pad(*rf_pad, swallow);
}

static void on_menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->game == rf_bird_town) {
    town(arg);
    return;
  }
  if (m->game != rf_bird_draw) return;
  if (!rf_photo_holds()) frame_tick++; /* still under photo mode */
  u16 stage = town_stage;
  town_stage = 0u;
  /* Photo mode skips the town's HUD: the stage is still the last one drawn before it. */
  if (rf_photo_on && rf_photo_on()) stage = drawn_stage;
  drawn_stage = stage;
  if (stage != AREA_POKKE) return;
  struct node **buckets = *(struct node ***)(m->args[0] + SCENE_BUCKETS + SOLID * 4);
  if (!buckets) return;
  struct node **tail = &buckets[BUCKETS - 1];
  while (*tail) tail = &(*tail)->next;
  bird_node.next = 0;
  *tail = &bird_node;
}

void rf_village_bird_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  town_stage = 0u;
  drawn_stage = 0u;
  built_dim = 0u;
  open = can_talk = swallow = pad_locked = closing = 0;
  held = 0;
  look_pitch = 0.0f;
  rf_on(RF_HOOK_MENU, on_menu);
  rf_on(RF_HOOK_PAD, pad);
}
