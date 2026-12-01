// Class strings for the data tables. The markup stays plain <table>/<th>/<td>;
// cell styles are applied from the <table> with descendant variants, e.g.
// `[&_th]:text-warm` styles every <th> inside the table.

/**
 * Compact stat tables on weapon pages: ammo capacities.
 * First header is gold, the rest orange; the last column takes the slack.
 * Smaller on a phone, where three capacity columns don't fit at full size.
 */
export const statTable = [
  "h-min flex-1 border-collapse text-main leading-[1.25] font-medium mobile:text-small",
  "[&_td]:w-min [&_td]:pr-[1rem] [&_td]:text-left [&_td]:font-medium [&_td]:whitespace-nowrap",
  "[&_th]:w-min [&_th]:pr-[1rem] [&_th]:text-left [&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:text-warm",
  "[&_th:first-of-type]:text-gold [&_th:last-of-type]:w-full",
  // The ":" separator column
  "[&_td:nth-of-type(2)]:text-center",
].join(" ");

/**
 * Hunting horn melodies: note icons, effect, duration. The effect column
 * takes the slack and wraps on a phone; the notes and the duration stay on
 * one line. A phone, or a compact screen's narrower detail pane, has no room
 * for the duration column next to four notes, so there the duration goes
 * under the effect (`melodyDuration`, `melodyDurationBelow`) and the effect
 * column ends the row.
 */
export const melodyTable = [
  "h-min w-full border-collapse text-main leading-[1.25] font-medium mobile:text-small compact:text-small",
  "[&_th]:pr-[1rem] [&_th]:pb-[0.4rem] [&_th]:text-left [&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:text-warm [&_th:first-of-type]:text-gold",
  "[&_td]:py-[0.2rem] [&_td]:pr-[1rem] [&_td]:text-left [&_td]:align-middle [&_td:last-of-type]:whitespace-nowrap",
  "[&_th:last-of-type]:pr-0 [&_td:last-of-type]:pr-0 [&_th:nth-of-type(2)]:w-full",
  "mobile:[&_td:nth-of-type(2)]:pr-0 mobile:[&_th:nth-of-type(2)]:pr-0",
  "compact:[&_td:nth-of-type(2)]:pr-0 compact:[&_th:nth-of-type(2)]:pr-0",
].join(" ");

/** A melody's note icon: no gap between notes on a phone, where four would not fit. */
export const melodyNote = "mobile:mr-0 compact:mr-0";

/** The duration column (header and cells): hidden on a phone or a compact screen. */
export const melodyDuration = "mobile:hidden compact:hidden";

/** The duration under the effect, shown only on a phone or a compact screen. */
export const melodyDurationBelow = "hidden text-muted mobile:block compact:block";

/**
 * Monster hitzone table: part names left-aligned, values right-aligned in
 * fixed-width columns with thin separators between them. Normal tracking:
 * nine columns are too tight for the game tracking on a phone. On a phone,
 * and in the narrower detail pane of a compact screen, the table steps down
 * a text size and the part column narrows.
 */
export const hitzoneTable = [
  "h-min w-full table-fixed border-collapse text-small tracking-normal tabular-nums mobile:text-fine compact:text-fine",
  "[&_th]:pr-[0.8rem] [&_th]:pb-[0.4rem] [&_th]:text-right [&_th]:font-normal [&_th]:text-warm",
  // Part names ("Chest-Broken") fit on one line; on a phone or a compact
  // screen the column is narrower and they wrap instead.
  "[&_th:first-of-type]:w-cells-13 [&_th:first-of-type]:text-left [&_th:first-of-type]:text-gold mobile:[&_th:first-of-type]:w-cells-7 compact:[&_th:first-of-type]:w-cells-7",
  "[&_td]:relative [&_td]:py-[0.2rem] [&_td]:pr-[0.8rem] [&_td]:text-right [&_td:first-of-type]:text-left [&_td:first-of-type]:whitespace-nowrap [&_td:first-of-type]:capitalize mobile:[&_td:first-of-type]:whitespace-normal compact:[&_td:first-of-type]:whitespace-normal",
  // Column separators (none after the last column)
  "[&_td:not(:last-of-type)]:after:absolute [&_td:not(:last-of-type)]:after:top-1/2 [&_td:not(:last-of-type)]:after:right-px [&_td:not(:last-of-type)]:after:h-[60%] [&_td:not(:last-of-type)]:after:w-px [&_td:not(:last-of-type)]:after:-translate-y-1/2 [&_td:not(:last-of-type)]:after:bg-unavailable [&_td:not(:last-of-type)]:after:opacity-50",
].join(" ");

/** Hitzone value: the highest in its column is highlighted; zero is dimmed. */
export const hitzoneBest = "text-positive";
export const hitzoneZero = "text-unavailable";

/**
 * Monster attack table: damage, guard, stun and status columns for each
 * group of identical attack records. Numbers right-aligned; the effects
 * column takes the slack and wraps. Scrolls inside its container on phones.
 */
export const attackTable = [
  "h-min w-full border-collapse text-small tracking-normal tabular-nums mobile:text-fine",
  "[&_th]:pr-[1.2rem] [&_th]:pb-[0.4rem] [&_th]:text-right [&_th]:font-normal [&_th]:whitespace-nowrap [&_th]:text-warm",
  "[&_td]:py-[0.2rem] [&_td]:pr-[1.2rem] [&_td]:text-right [&_td]:align-top [&_td]:text-white",
  "[&_th:last-of-type]:pr-0 [&_td:last-of-type]:pr-0",
  "[&_th:last-of-type]:text-left [&_td:last-of-type]:text-left",
  "[&_th:first-of-type]:text-gold",
].join(" ");

/**
 * Monster status tolerances: the status (icon and name) left, its figures
 * right-aligned after it. Normal tracking
 * and a smaller size on a phone or a compact screen, like the hitzones; a
 * phone shows the status's icon without its name, and closer columns.
 */
export const statusTable = [
  "h-min w-full border-collapse text-small tracking-normal tabular-nums mobile:text-fine compact:text-fine",
  "[&_th]:pb-[0.4rem] [&_th]:pl-[1.2rem] [&_th]:text-right [&_th]:font-normal [&_th]:whitespace-nowrap [&_th]:text-warm",
  "[&_th:first-of-type]:pl-0 [&_th:first-of-type]:text-left [&_th:first-of-type]:text-gold",
  "[&_td]:py-[0.2rem] [&_td]:pl-[1.2rem] [&_td]:text-right [&_td]:whitespace-nowrap",
  "mobile:[&_td]:pl-[0.8rem] mobile:[&_th]:pl-[0.8rem]",
  "[&_td:first-of-type]:pl-0 [&_td:first-of-type]:text-left",
].join(" ");

/**
 * The hunter's monster log: the monster (portrait and link) left, its hunts
 * and captures, and its largest and smallest stacked in the last column.
 * A phone, or a compact screen's narrower detail pane, steps down a size and
 * closes the columns' gaps; the rows drop the portraits there.
 */
export const monsterLogTable = [
  "h-min w-full border-collapse text-small leading-[1.25] tabular-nums mobile:text-fine compact:text-fine",
  "[&_thead_th]:pr-[1rem] [&_thead_th]:pb-[0.4rem] [&_thead_th]:text-right [&_thead_th]:align-bottom [&_thead_th]:font-normal [&_thead_th]:whitespace-nowrap [&_thead_th]:text-warm",
  "[&_thead_th:first-of-type]:w-full [&_thead_th:first-of-type]:text-left [&_thead_th:first-of-type]:text-gold",
  "[&_tbody_th]:py-[0.3rem] [&_tbody_th]:pr-[1rem] [&_tbody_th]:text-left [&_tbody_th]:align-middle [&_tbody_th]:font-normal",
  "[&_td]:py-[0.3rem] [&_td]:pr-[1rem] [&_td]:text-right [&_td]:align-middle [&_td]:whitespace-nowrap",
  "[&_thead_th:last-of-type]:pr-0 [&_td:last-of-type]:pr-0",
  "mobile:[&_thead_th]:pr-[0.6rem] mobile:[&_tbody_th]:pr-[0.6rem] mobile:[&_td]:pr-[0.6rem]",
  "compact:[&_thead_th]:pr-[0.8rem] compact:[&_tbody_th]:pr-[0.8rem] compact:[&_td]:pr-[0.8rem]",
].join(" ");

/**
 * The motion value calculator: the move's name (its cells marked
 * `motionName`), taking the slack, then its motion value and damage
 * right-aligned. Names stay on one line except on a phone or a compact
 * screen, or with the inputs under them. A move's
 * input can come before its name (`motionInput`), or with
 * `data-inputs="under"` on the table under it (`underInput`) instead.
 */
export const motionValueTable = [
  "h-min w-full border-collapse text-sub leading-[1.25] tabular-nums mobile:text-small compact:text-small",
  "[&_th]:pb-[0.4rem] [&_th]:pl-[1.6rem] [&_th]:text-right [&_th]:align-bottom [&_th]:font-normal [&_th]:whitespace-nowrap [&_th]:text-warm",
  "[&_th.name]:w-full [&_th.name]:text-left [&_th.name]:text-gold",
  "[&_td]:py-[0.2rem] [&_td]:pl-[1.6rem] [&_td]:text-right [&_td]:whitespace-nowrap [&_td]:text-white",
  "[&_td.name]:text-left [&_td.name]:text-stat",
  "mobile:[&_td.name]:whitespace-normal compact:[&_td.name]:whitespace-normal",
  "[&_td.input]:text-left [&_td.input]:align-middle [&_.under]:hidden",
  // The inputs under the names: their column goes, and the names start at the edge.
  "[&[data-inputs=under]_.input]:hidden [&[data-inputs=under]_.name]:pl-0 [&[data-inputs=under]_.under]:block",
  // There the names may wrap too, at any width.
  "[&[data-inputs=under]_td.name]:whitespace-normal",
  // A combo's hits: their column hugs the motion value's, or, where the
  // table is too wide for it, they go under the name.
  "[&_:is(th,td).combo]:pl-[0.8rem] [&_td.combo]:text-left",
  "[&_.combo-under]:hidden [&[data-combos=under]_.combo]:hidden [&[data-combos=under]_.combo-under]:block",
  // The row's first cell, the name or the input before it, starts at the edge.
  "[&_:is(th,td):first-child]:pl-0",
  // Six columns (total, critical, raw and element) fit a phone with narrower gaps.
  "mobile:[&_td]:pl-[0.6rem] mobile:[&_th]:pl-[0.6rem] compact:[&_td]:pl-[0.8rem] compact:[&_th]:pl-[0.8rem]",
].join(" ");

/** The name column's cells in `motionValueTable`. */
export const motionName = "name";

/** The input column's cells in `motionValueTable`, before the name: left-aligned, the names lined up after it. */
export const motionInput = "input";

/** A combo's hits' column, after the motion value's, in `motionValueTable`; hidden with `data-combos="under"`. */
export const motionCombo = "combo";

/** A combo's hits under its name in `motionValueTable`, shown with `data-combos="under"`. */
export const underCombo = "combo-under";

/** A move's input under its name in `motionValueTable`, shown with `data-inputs="under"`. */
export const underInput = "under";
