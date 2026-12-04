import { createElement, Fragment, type ReactNode } from "react";
import type { Messages } from "../en";

export const items: Messages["items"] = {
  list: {
    filterLabel: "Filtrar todos los objetos por nombre",
    filterPlaceholder: "Filtrar objetos, p. ej. Rathalos",
    loadError: "No se pudieron cargar los objetos.",
    noMatch: "Ningún objeto coincide.",
    // "Todas las categorías" doesn't fit the selector bar at phone width.
    allCategories: "Todos los objetos",
    pages: "Páginas de objetos",
    categoryGroup: "Categoría de objeto",
    previousCategory: "Categoría anterior",
    nextCategory: "Categoría siguiente",
    matchCount: (n: number, count: string) =>
      n === 1 ? `${count} objeto coincide` : `${count} objetos coinciden`,
    categoryOf: (n: number, total: number) => `Categoría ${n} de ${total}`,
    pickItem: "Elige un objeto para ver de qué monstruos y misiones se obtiene.",
  },
  // Abbreviated like the game's own item names, to fit the selector bar.
  categories: {
    books: "Libros",
    consumables: "Consumibles",
    tools: "Herramientas",
    ammo: "Munición y revest.",
    plants: "Plantas",
    ores: "Minerales",
    "armor-spheres": "Esferas armadura",
    fish: "Peces",
    insects: "Insectos",
    "common-materials": "Mat. comunes",
    "monster-materials": "Mat. de monstruos",
    relics: "Reliquias",
    "quest-items": "Objetos de misión",
    "coins-tickets": "Monedas y tiquets",
    jewels: "Joyas",
    treasures: "Tesoros",
    other: "Otros",
  },
  detail: {
    notFound: "No encontrado.",
    category: "Categoría:",
    rarity: "Rareza:",
    carry: "Máx. en bolsa:",
    price: "Precio:",
    owned: "Tienes:",
    tabsLabel: "Dónde conseguirlo y qué se crea con él",
    tabs: {
      monsters: "Monstruos",
      quests: "Misiones",
      gathering: "Recolección",
      map: "Mapa",
      shops: "Tiendas",
      gifts: "Regalos",
      trades: "Trueques",
      combining: "Combinar",
      uses: "Se usa en",
    },
    noSources:
      "Ningún monstruo, recompensa de misión, punto de recolección, tienda, regalo, trueque ni combinación da este objeto.",
    loadError: (partial: boolean) =>
      partial
        ? "No se pudo cargar todo lo que da este objeto."
        : "No se pudo cargar dónde conseguir este objeto.",
    unknownQuest: (id: number) => `Misión ${id}`,
  },
  gathering: {
    kinds: { gather: "Recolección", mine: "Minería", bug: "Bichos", fish: "Pesca" },
    baseCamp: "Campamento base",
    secretArea: "Zona secreta",
    areas: (areas: number[]) =>
      areas.length === 1 ? `zona ${areas[0]}` : `zonas ${areas.join(", ")}`,
    points: (kind: string, places: string) => `${kind}: ${places}`,
    unlimited: "ilimitado",
    gathers: (points: number, count: string, most: number) => {
      const times = `${count} ${most === 1 ? "recogida" : "recogidas"}`;
      return points === 1 ? times : `${points} puntos, ${times} cada uno`;
    },
  },
  farm: {
    title: "Granja Pokke",
    spots: {
      mining: "Minería",
      insects: "Bichos",
      mushrooms: "Setas",
      honey: "Miel",
      fishing: "Pesca",
    },
    perQuest: (spot: string, count: string) => `${spot} · ${count} por misión`,
    points: {
      "Mining Point": "Punto de minería",
      "Insect Thicket": "Matorral de insectos",
      "Mushroom Tree": "Árbol de setas",
      "Prototype Bee Hive": "Colmena prototipo",
      "Production Bee Hive": "Colmena de producción",
      "Modified Bee Hive": "Colmena modificada",
      "Fishing Pier": "Muelle de pesca",
      "Casting Machine": "Máquina de pesca",
    },
    restocks: "La granja se repone tras cada misión.",
    upgradesStack:
      "Cada mejora de Punto de minería y de Matorral de insectos añade un punto propio, así que los anteriores se mantienen.",
  },
  shops: {
    title: "Tiendas",
    names: {
      "Village general store": "Tienda de la aldea",
      Peddler: "Vendedor ambulante",
      "Guild Hall store": "Tienda del Gremio",
      "Point Exchange": "Canje de puntos",
    },
    pokkePoints: "Puntos Pokke",
    fromStart: "Desde el principio",
    fromStage: (stage: number, total: number) => `Desde la fase ${stage} de ${total}`,
    stagesOf: (stages: number[], total: number) =>
      stages.length === 1
        ? `Fase ${stages[0]} de ${total}`
        : `Fases ${stages.slice(0, -1).join(", ")} y ${stages[stages.length - 1]} de ${total}`,
  },
  uses: {
    filterLabel: "Mostrar equipo de un tipo",
    create: "Forjar",
    improve: (from: string) => `Mejorar desde ${from}`,
    upgrade: "Mejorar",
    alt: "Segunda receta",
    armorRank: (rank: string) => `Armadura (${rank})`,
    decorations: "Adornos",
    weapons: "Armas",
    armor: "Armaduras",
    all: "Todo",
    summary: (n: number, recipes: string, total: string) =>
      `En ${recipes} ${n === 1 ? "receta" : "recetas"} · ${total} para todas`,
    showAll: (count: string) => `Ver las ${count}`,
    showFewer: "Ver menos",
    kindCount: (kind: string, count: string) => `${kind} ${count}`,
    groupCount: (group: string, count: string) => `${group} (${count})`,
  },
  gifts: {
    givers: {
      "village-chief": "Jefe de la aldea",
      "guild-manager": "Jefe del Gremio",
      nekoht: "Nekoht",
    },
    questNote:
      "Habla con quien lo da tras completar la misión. Cada regalo se da una sola vez, cuando tengas sitio.",
    comrade: "Tu Camarada Felyne",
    comradeQuests: (n: number) => `${n} misiones`,
    comradeDetail: "Con el otro cazador",
    comradeNote:
      "Da una copia de tu Camarada a otro cazador y consigue su Tarjeta del Gremio cuando la copia haya ido con él a este número de misiones. Habla con tu propio Camarada para recibir los tiquets. Cada cantidad se da una vez por Camarada.",
    mhf2Only:
      "Solo viene de una partida de Monster Hunter Freedom 2: un cazador creado a partir de ella conserva lo que haya en su bolsa y su caja de objetos. Nada en este juego lo da.",
  },
  combining: {
    madeFrom: "Se obtiene combinando",
    usedIn: "Sirve para crear",
    with: (item: ReactNode): ReactNode => createElement(Fragment, null, "con ", item),
    listNumber: (n: number) => `Lista n.º ${n}`,
    alchemy: "Requiere Alquimia o la Guía de alquimia",
    bomber: "100% con Bombardero",
    trapMaster: "100% con Maestro trampero",
    makes: (odds: string) => `Da ${odds}`,
    booksNote: (last: number, bonuses: string) =>
      `Tasas sin los Libros combos 1–${last} (${bonuses} por tenerlos en orden desde el 1) ni la habilidad Combinación.`,
  },
  veggieElder: {
    gives: "El Anciano Vegetal lo da por",
    takes: "Cámbialo al Anciano Vegetal por",
    rareTrade: "Trueque raro",
    listPlace: (ground: string, row: number) => `${ground} n.º ${row}`,
    itemNote:
      "Toma el primer objeto de su lista que lleves, y cada zona de caza tiene su propia lista (el n.º es el puesto en ella). La habilidad de cocina Negociador Felyne hace raros todos los trueques.",
    loadError: "No se pudieron cargar los trueques del Anciano Vegetal.",
    loading: "Cargando trueques…",
    groundGroup: "Zona de caza",
    previousGround: "Zona de caza anterior",
    nextGround: "Zona de caza siguiente",
    groundOf: (n: number, total: number) => `Zona de caza ${n} de ${total}`,
    everyGround: "En todas las zonas",
    onlyHere: "Solo en esta zona",
    listNumber: "N.º en lista:",
    heGives: "Te da:",
    pageNote:
      "Toma el primer objeto de su lista que lleves, así que gana el que esté más arriba. La habilidad de cocina Negociador Felyne hace raros todos los trueques.",
    pickItem:
      "Elige un objeto para ver qué da el Anciano Vegetal por él. Cada zona de caza tiene su propia lista.",
  },
  wishlist: {
    title: "Lista de deseos",
    materials: "Materiales",
    whereToGo: "Adónde ir",
    empty:
      "Tu lista de deseos está vacía. Pulsa la estrella junto al nombre de un arma, pieza de armadura, adorno u objeto para añadirlo, o añade un conjunto entero desde el Creador de conjuntos, y aquí se sumarán sus materiales y dónde conseguirlos. La lista se guarda en este navegador.",
    loadError: "No se pudo cargar el equipo de la lista de deseos.",
    retry: "Reintentar",
    whereToGoNote: "Los monstruos y mapas que dan más de los materiales que aún te faltan.",
    owned: "OBTENIDO",
    remove: "Quitar",
    removeLabel: (name: string) => `Quitar ${name} de la lista de deseos`,
    missingGear: "Ya no está en los datos de esta versión.",
    ownedNote: "Tu cazador ya lo tiene, así que sus materiales no se cuentan.",
    enoughNote: (have: string) =>
      `Tu cazador ya tiene ${have} en la caja de objetos, así que sus materiales no se cuentan.`,
    countLabel: (name: string) => `Cuántos ${name} tener`,
    itemNote: "Se suma a Materiales junto con lo que necesite tu equipo.",
    countValue: (count: string) => `×${count}`,
    oneFewer: "Uno menos",
    oneMore: "Uno más",
    inBox: (have: string, toMake: string) => `${have} en la caja de objetos · ${toMake} por crear`,
    noRecipe: "Ninguna receta lo crea.",
    recipe: "Receta",
    recipes: { create: "Crear", alt: "Receta alt.", improve: "Mejorar" },
    stepRecipes: { create: "(crear)", alt: "(receta alt.)", improve: "(mejorar)" },
    from: "Desde",
    ownedOption: (name: string) => `${name} (obtenido)`,
    wholePath: "Nada (toda la ruta)",
    madeLabel: (name: string) => `Hecho: ${name}`,
    markMade: "Marcar como hecho",
    unmarkMade: "Aún no hecho",
    ownedStepLabel: (name: string) => `Hecho: ${name} (según tu partida)`,
    ownedStep: "Tu partida muestra que ya está hecho",
    fromSaveNote: "Las marcas grises vienen de tu partida cargada.",
    cost: "Precio:",
    youHave: (amount: string) => `(tienes ${amount})`,
    materialsCount: "Materiales:",
    stillToGet: (n: number, missing: string, total: string) =>
      n === 1 ? `falta ${missing} de ${total}` : `faltan ${missing} de ${total}`,
    nothingLeft: "No queda nada por crear ni conseguir.",
    loadSave: "Carga una partida en el Perfil de cazador para contar lo que ya tienes.",
    forGear: (names: string) => `Para ${names}`,
    more: (_n: number, count: string) => `${count} más…`,
    noSource: "Sin fuente conocida.",
    ways: {
      kinds: {
        shop: "Comprar",
        monster: "Cazar",
        gather: "Recoger",
        farm: "Granja",
        quest: "Misión",
        combine: "Combinar",
      },
      shop: "Tienda",
      stageStock: (stage: number) => `En la fase ${stage}`,
      gatherKinds: { gather: "Recolección", mine: "Minería", bug: "Bichos", fish: "Pesca" },
      unlimitedPoints: "puntos ilimitados",
      onlyOnQuests: (n: number, count: string) =>
        n === 1 ? `solo en ${count} misión` : `solo en ${count} misiones`,
      questReward: (stars: string) => `recompensa ${stars}`,
    },
    gatheringIn: (group: string) => `Recolección · ${group}`,
    materialCount: (n: number, count: string) =>
      n === 1 ? `${count} material` : `${count} materiales`,
  },
};
