import { createElement, Fragment, type ReactNode } from "react";
import type { Messages } from "../en";

const s = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const setBuilder: Messages["setBuilder"] = {
  hunterTypes: {
    Blademaster: "Espadachín",
    Gunner: "Artillero",
  },
  sexes: {
    Male: "Hombre",
    Female: "Mujer",
  },

  form: {
    title: "Habilidades",
    clear: "Borrar",
    // Short: the chip has to fit a phone's card on one line.
    addFirst: "+ Añadir habilidades",
    addMore: "+ Habilidad",
    skillsTitle: (n: number) => (n > 0 ? `Habilidades (${n})` : "Habilidades"),
    options: "Opciones",
    optionsLabel: "Opciones: cazador, ranuras del arma, orden, misiones",
    hunter: "Cazador",
    hunterSummary: (hunterType: string, sex: string) => `${hunterType}, ${sex.toLowerCase()}`,
    weaponClass: "Tipo de arma",
    sex: "Sexo",
    weaponSlots: "Ranuras del arma",
    slotCount: (n: number) => (n === 0 ? "Sin ranuras" : n === 1 ? "1 ranura" : `${n} ranuras`),
    sortBy: "Ordenar por",
    sortNote: "En caso de empate, va primero la defensa más alta.",
    sorts: {
      defence: "Defensa",
      fire: "Fuego",
      water: "Agua",
      thunder: "Trueno",
      ice: "Hielo",
      dragon: "Dragón",
      slots: "Ranuras libres",
    },
    summary: {
      weapon: "Arma",
      badSkills: "habilidades negativas permitidas",
      upTo: (progress: string) => `hasta ${progress}`,
      armorUpTo: (rank: string) => `armadura hasta ${rank}`,
      ownedArmorPreferred: "armadura obtenida preferida",
      ownedArmorOnly: "solo armadura obtenida",
    },
    allowBadSkills: "Permitir habilidades negativas",
    allowBadSkillsNote:
      "Conservar conjuntos que también activan una habilidad negativa, como Defensa -20.",
    armorUpTo: (rank: string) => `Armadura hasta ${rank}`,
    armorUpToNote:
      "Del enlace de búsqueda que abriste: solo armadura de este rango o inferior. Desactívalo para usar armadura de cualquier rango.",
    villageProgress: "Misiones de la aldea",
    guildProgress: "Misiones del gremio",
    allQuests: "Todas",
    progressNote:
      "Las últimas misiones que puedes aceptar en cada tablón. Se dejan fuera las armaduras y adornos que aún no puedes crear con las misiones de ninguno de los dos.",
    ownedArmor: "Armadura obtenida",
    ownedArmorNote:
      "Buscar toda la armadura, poner primero los conjuntos con armadura de la caja de equipo de tu cazador, o usar solo esa armadura.",
    ownedModes: {
      off: "Cualquiera",
      prefer: "Preferir obtenida",
      only: "Solo obtenida",
    },
    locked: {
      title: "Siempre usadas",
      note: "Todos los conjuntos las usan, sea cual sea el progreso de misiones, si el cazador puede llevarlas.",
      remove: (name: string) => `Quitar ${name} de las piezas que siempre se usan`,
      clear: "Borrar",
      clearLabel: "Quitar todas las piezas que siempre se usan",
      cantWear: "Las piezas tachadas no le sirven a este cazador, así que la búsqueda no las usa.",
      any: "Cualquiera",
      add: "+ Usar siempre una pieza",
      slotsNote:
        "Elige una parte para escoger la pieza que usan todos los conjuntos, si el cazador puede llevarla.",
      pick: (slot: string, name: string | null) =>
        `${slot}: ${name ?? "cualquier pieza"}. Elegir la pieza que usan todos los conjuntos`,
    },
    excluded: {
      title: "Nunca usadas",
      note: "La búsqueda nunca las usa.",
      remove: (name: string) => `Quitar ${name} de las piezas que nunca se usan`,
      clear: "Borrar",
      clearLabel: "Quitar todas las piezas que nunca se usan",
    },
    search: "Buscar",
    cancel: "Cancelar",
  },

  searchBar: {
    searching: (found: ReactNode) => createElement(Fragment, null, "Buscando… ", found),
    update: "Actualizar resultados",
    search: (n: number) => `Buscar ${n} ${s(n, "habilidad", "habilidades")}`,
  },

  tabs: {
    results: "Resultados",
    editor: "Editor",
    sets: "Mis conjuntos",
  },

  results: {
    loadError: "No se pudieron cargar los datos de armadura.",
    loading: "Cargando armaduras…",
    searching: (found: string) => (found ? `Buscando… ${found}` : "Buscando…"),
    intro:
      "Añade las habilidades que quieras y busca: todos los conjuntos de armadura con adornos que las activan. Los mejores conjuntos aparecen primero: por defensa o por el orden que elijas.",
    addSkills: "Añadir habilidades",
    noSets: (
      progress: boolean,
      locked: boolean,
      excluded: boolean,
      ownedOnly: boolean,
      armorRank: boolean,
    ) => {
      const tips = [
        "menos habilidades",
        "más ranuras de arma",
        "permitir habilidades negativas",
        ...(locked ? ["liberar piezas que siempre se usan"] : []),
        ...(excluded ? ["quitar piezas excluidas"] : []),
        ...(ownedOnly ? ["usar armadura que no tienes"] : []),
        ...(progress ? ["buscar en misiones posteriores"] : []),
        ...(armorRank ? ["usar armadura de cualquier rango"] : []),
      ];
      const last = tips.pop();
      return `Ningún conjunto activa todas estas habilidades. Prueba con ${tips.join(", ")} o ${last}.`;
    },
    timedOut: "La búsqueda se detuvo antes de terminar: puede haber conjuntos mejores.",
    editThis: "Editar este conjunto",
    status: "Estado",
    errors: {
      notLoaded: "Los datos de armadura aún no se han cargado.",
      crashed: "La búsqueda se detuvo de forma inesperada.",
      failed: (detail: string) => `La búsqueda falló: ${detail}`,
    },
  },

  editor: {
    origins: {
      new: "Conjunto nuevo",
      result: "Resultado de búsqueda",
      link: "Conjunto compartido",
    },
    save: "Guardar",
    saveAsNew: "Guardar como nuevo",
    share: "Compartir",
    new: "Nuevo",
    rename: "Renombrar",
    renameLabel: (name: string) => `Renombrar ${name}`,
    nameLabel: "Nombre del conjunto",
    setName: (n: number) => `Conjunto ${n}`,
    copyName: (name: string) => `${name} (copia)`,
    saved: (name: string) => `Guardado: ${name}.`,
    savedAs: (name: string) => `Guardado como ${name}.`,
    saveFailedTitle: "No se pudo guardar",
    saveFailed:
      "El almacenamiento del navegador está lleno o bloqueado. Los conjuntos se conservan hasta que salgas de la página.",
    linkCopied: "Enlace copiado",
    linkCopiedNote: "Pégalo donde quieras para compartir este conjunto.",
    copyLink: "Copia este enlace",
    deleted: (name: string) => `Eliminado: ${name}.`,
    undo: "Deshacer",
  },

  open: {
    newerVersion: (format: number) =>
      `Este enlace es de una versión más reciente o desconocida del creador de conjuntos (formato ${format}).`,
    malformed: "El código de conjunto de este enlace está dañado o incompleto.",
    unknownIds:
      "Ninguna de las armaduras ni de los adornos de este enlace existe en esta versión del sitio.",
    dropped: (list: string, count: number) =>
      count === 1
        ? `Se ha omitido ${list}: no existe en esta versión del sitio.`
        : `Se han omitido ${list}: no existen en esta versión del sitio.`,
    droppedPiece: (slot: string, id: number) =>
      `una pieza de ${slot.toLowerCase()} desconocida (ID ${id})`,
    droppedWeapon: (id: number) => `un arma desconocida (ID ${id})`,
    droppedDecoration: (item: number, unknownSlot: boolean) =>
      `un adorno desconocido (objeto ${item})${unknownSlot ? " en una ranura desconocida" : ""}`,
    idsUnavailable:
      "No se pudieron cargar los ID de equipo para abrir este enlace. Inténtalo de nuevo con conexión.",
  },

  setView: {
    weapon: "Arma",
    addJewel: "+ Adorno",
    chooseWeapon: "Arma: ninguna. Elegir un arma",
    addJewelLabel: (bin: string) => `Añadir un adorno a las ranuras de ${bin.toLowerCase()}`,
    remove: (name: string) => `Quitar ${name}`,
    weaponSlots: "Ranuras del arma",
    fewerWeaponSlots: "Menos ranuras del arma",
    moreWeaponSlots: "Más ranuras del arma",
    sets: "Conjuntos",
    previousSet: "Conjunto anterior",
    nextSet: "Conjunto siguiente",
    // Short, so the set bar fits a phone beside the edit icon and "60/60".
    setNumber: (n: number) => `Conj. ${n}`,
    variantNumber: (set: number, variant: number) => `Conj. ${set}, variante ${variant}`,
    pieceLabel: (slot: string, name: string) => `${slot}: ${name}. Cambiar`,
    emptyLabel: (slot: string) => `${slot}: vacío. Elegir una pieza`,
    choose: "- Elegir -",
    owned: "Obtenida",
    torsoUp: "Torso +",
    activeSkills: "[Habilidades activas]",
    noSkills: "Ninguna",
    allPoints: "Todos los puntos de habilidad",
    alternatives: (n: number) =>
      n === 1
        ? "Otra pieza da los mismos puntos en tus habilidades"
        : `Otras ${n} piezas dan los mismos puntos en tus habilidades`,
    alternativesNote:
      "Sus otras habilidades son distintas, así que un cambio puede añadir o quitar una habilidad.",
  },

  result: {
    def: "DEF",
    defValue: (defence: string) => `DEF ${defence}`,
    resistances: "Resistencias",
    free: "Libres",
    weaponRow: "Arma: sugerir armas para este conjunto.",
    pieceLabel: (slot: string, name: string, locked: boolean) =>
      `${slot}: ${name}${locked ? ", siempre usada" : ""}. Opciones`,
    swaps: "Alternativas",
    alwaysUsed: "Siempre usada",
    defense: "Defensa",
    slots: "Ranuras",
    skills: "Habilidades",
    jewels: "Adornos",
    swapsTitle: "Alternativas que mantienen tus habilidades",
    openPage: (name: string) => `Abrir la página de ${name}`,
    addToWishlist: "Añadir conjunto a la lista",
    onWishlist: "En tu lista de deseos",
    addToWishlistShort: "Añadir a la lista",
    setCounts: (pieces: number, jewels: number) =>
      [
        pieces === 1 ? "1 pieza" : `${pieces} piezas`,
        jewels > 0 && (jewels === 1 ? "1 adorno" : `${jewels} adornos`),
      ]
        .filter(Boolean)
        .join(", "),
    setAdded: "Has añadido el conjunto a tu lista de deseos.",
    setAddedWithJewels: "Has añadido el conjunto a tu lista de deseos, con sus adornos.",
    // Short: both buttons share one line on a phone.
    alwaysUse: "Usar siempre",
    alwaysUseLabel: (name: string) => `Usar siempre ${name}: fijarla en todos los conjuntos`,
    unlock: "Liberar",
    unlockLabel: (name: string) => `Dejar de usar siempre ${name}`,
    neverUse: "Nunca usar",
    neverUseLabel: (name: string) => `No usar nunca ${name}: excluirla de la búsqueda`,
    slotsUsed: (used: number, total: number) =>
      total === 0 ? "Sin ranuras" : `${used} de ${total} ranuras usadas`,
    otherPiece: (slot: string) => `Otras piezas: ${slot}`,
    otherPieceNote: "Elige una para usarla en todos los conjuntos: la búsqueda se repite con ella.",
    variants: (n: number) => `${n} ${s(n, "variante", "variantes")}`,
    variantsNote: "El mismo conjunto con una pieza cambiada. Elige uno para verlo.",
    variantRow: (slot: string, name: string) => `${slot}: ${name}`,
    bonusTitle: "También podría activar",
    bonusNote:
      "De una en una, con adornos en sus ranuras libres. Toca una para buscar también con ella.",
    bonusChecking: "Comprobando sus ranuras libres…",
    bonusNone: "Sus ranuras no dan para otra habilidad.",
    bonusFailed: "No se pudieron comprobar sus ranuras libres.",
    bonusAdd: (skill: string) => `Añadir ${skill} a tus habilidades y buscar de nuevo`,
    bonusMore: (n: number) => `+${n} más`,
    bonusFewer: "Ver menos",
  },

  weapons: {
    note: (slots: number, progress: string | null) =>
      `Los más fuertes primero${slots > 0 ? `, con ${slots === 1 ? "una ranura" : `${slots} ranuras`} o más para los adornos` : ""}${progress ? `, hasta tu progreso de misiones (${progress})` : ""}.`,
    loading: "Cargando armas…",
    none: "Ninguna encaja. Prueba con otro tipo de arma o con menos ranuras.",
    attack: (attack: string) => `ATQ ${attack}`,
    search: "Buscar entre todas las armas de este tipo",
    searchPlaceholder: "Buscar armas",
    remove: "Quitar arma",
    matches: (n: number) => (n === 1 ? "1 arma coincide." : `${n} armas coinciden.`),
    noMatch: "Ninguna arma de este tipo coincide.",
    fewerSlots: (n: number) => (n === 1 ? "Solo 1 ranura" : `Solo ${n} ranuras`),
    needs: (tier: string) => `Requiere ${tier}`,
    noRoute: "Sin forma conocida de fabricarla",
  },

  status: {
    defense: "Defensa",
    mitigation: "Red. daño",
    percent: (n: string) => `${n}%`,
    fireRes: "Res. Fuego",
    waterRes: "Res. Agua",
    thunderRes: "Res. Trueno",
    iceRes: "Res. Hielo",
    dragonRes: "Res. Dragón",
    freeSlots: "Ran. libres",
  },

  warnings: {
    weaponSlots: (max: number, n: number) => `Un arma tiene como máximo ${max} ranuras, no ${n}.`,
    wrongSlot: (piece: string, is: string, slot: string) =>
      `${piece} es armadura de ${is.toLowerCase()}, no de ${slot.toLowerCase()}.`,
    hunterType: (piece: string, hunterType: string) =>
      `${piece} es armadura de ${hunterType.toLowerCase()}.`,
    sex: (piece: string, sex: "Male" | "Female") =>
      `${piece} es solo para ${sex === "Male" ? "cazadores" : "cazadoras"}.`,
    weaponType: (weapon: string, hunterType: string) =>
      `${weapon} es un arma de ${hunterType.toLowerCase()}.`,
    torsoUp: (piece: string) =>
      `${piece} tiene Torso +, que copia las habilidades de la pieza de torso, y no hay ninguna.`,
    emptySlot: (bin: string) =>
      `Hay adornos en la parte de ${bin.toLowerCase()}, que está vacía. No cuentan.`,
    tooManyDecorations: (piece: string | null, used: number, has: number) =>
      `Los adornos de ${piece ?? "el arma"} necesitan ${used} ${s(used, "ranura", "ranuras")}, pero tiene ${has}.`,
  },

  pickers: {
    pieceTitle: (slot: string) => `Armadura de ${slot.toLowerCase()}`,
    decorationTitle: (bin: string, free: number) =>
      `Adorno de ${bin.toLowerCase()} (${free} ${s(free, "ranura libre", "ranuras libres")})`,
    searchArmor: "Buscar armadura por nombre o habilidad",
    searchDecorations: "Buscar adornos por nombre o habilidad",
    searchPlaceholder: "Buscar nombre o habilidad",
    rank: "Rango",
    allRanks: "Todos",
    sortBy: "Ordenar por",
    sorts: {
      skills: "Tus habilidades",
      defence: "Defensa",
      name: "Nombre",
    },
    pieceCount: (hunter: string, sex: string, limited: boolean, n: number, max: number | null) =>
      `${hunter}, ${sex.toLowerCase()}${limited ? ", hasta tu progreso de misiones" : ""}: ${n} ${s(n, "pieza", "piezas")}${max ? ` (se muestran las ${max} primeras; busca para acotar)` : ""}.`,
    decorationCount: (n: number, limited: boolean) =>
      `${n === 1 ? "Cabe 1 adorno" : `Caben ${n} adornos`}${limited ? ", hasta tu progreso de misiones" : ""}.`,
  },

  mySets: {
    empty:
      "Aún no hay conjuntos guardados. Abre un conjunto en el editor (desde un resultado de búsqueda o desde cero) y pulsa Guardar. Los conjuntos se guardan en este navegador.",
    nameLabel: "Nombre del conjunto",
    ok: "Aceptar",
    inEditor: "En el editor",
    open: "Abrir",
    rename: "Renombrar",
    duplicate: "Duplicar",
    delete: "Eliminar",
    renameLabel: (name: string) => `Renombrar ${name}`,
    duplicateLabel: (name: string) => `Duplicar ${name}`,
    deleteLabel: (name: string) => `Eliminar ${name}`,
    cantOpen: "No se puede abrir en esta versión.",
    summary: (hunterType: string, defense: string) => `${hunterType}, Defensa ${defense}`,
  },

  /** Los conjuntos de la partida, en la pestaña Mis conjuntos y en solo lectura. */
  saveSets: {
    /** La etiqueta de un conjunto de la partida en Mis conjuntos. */
    badge: "Partida",
    readOnly: "Solo lectura",
    /** El botón del detalle de solo lectura en Mis conjuntos. */
    view: "Ver",
    stale:
      "Esta partida se leyó antes de que el creador de conjuntos guardara los conjuntos de equipo.",
    reload: "Volver a cargar la partida",
    loadingWeapon: "Cargando el arma…",
    unknown: (list: string) =>
      `Parte del equipo no existe en esta versión del sitio, así que no se cuenta: ${list}.`,
    unknownWeapon: (id: number) => `arma (ID ${id})`,
    unknownPiece: (slot: string, id: number) => `${slot} (ID ${id})`,
    unknownDecoration: (itemId: number) => `adorno (objeto ${itemId})`,
  },

  reach: {
    open: "Habilidades a tu alcance",
    note: (chosen: boolean) =>
      chosen
        ? "Habilidades que puedes añadir a las tuyas, o niveles a los que subir las tuyas: al menos un conjunto sigue activándolas todas, con tus opciones. Elige una y la lista se comprueba de nuevo."
        : "Todas las habilidades que al menos un conjunto puede activar, con tus opciones. Elige una y la lista comprueba qué más cabe con ella.",
    checking: (checked: number, total: number) =>
      total ? `Comprobando habilidades… ${checked}/${total}` : "Comprobando habilidades…",
    noBase: "Ningún conjunto activa las habilidades que elegiste, así que no se puede añadir nada.",
    unsureBase: "Comprobar tus habilidades tardó demasiado. Prueba con menos.",
    nothingMore: "No cabe nada más: ningún conjunto activa otra habilidad junto a las tuyas.",
    unsure:
      "Algunas comprobaciones tardaron demasiado: puede que también quepa un nivel más alto de alguna habilidad.",
    failed: "No se pudieron comprobar las habilidades.",
  },

  skillPicker: {
    remove: (name: string) => `Quitar ${name}`,
    filter: "Filtrar habilidades",
    filterPlaceholder: "Filtrar, p. ej. ataque, evasión",
    nothingChosen: "Aún no has elegido ninguna.",
    chosen: (list: ReactNode) => createElement(Fragment, null, "Elegidas: ", list),
    noMatch: (query: string) => `Ninguna habilidad coincide con «${query}».`,
    points: (n: number) => `${n} pts`,
  },
};
