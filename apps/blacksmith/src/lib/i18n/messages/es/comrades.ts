import type { Messages } from "../en";

export const comrades: Messages["comrades"] = {
  tab: "Camaradas",
  loadError: "No se pudieron cargar los camaradas Felyne.",
  loading: "Cargando los camaradas…",
  guide: "Guía",
  skillList: "Habilidades de camarada",
  pages: {
    overview: "Camaradas Felyne",
    levels: "Niveles",
    training: "Entrenamiento",
    temperaments: "Temperamentos",
  },
  points: (n) => `${n} pts`,

  overview: [
    "Los camaradas Felyne luchan junto al cazador en las misiones. Un cazador puede tener hasta 13; los tres primeros, el grupo activo, entrenan tras cada misión.",
    "Un camarada aprende habilidades con sus Puntos de camarada, una vez desbloqueadas. Algunas lo están desde el principio, otras se desbloquean con un nivel o un Cariño, y otras al matar o capturar ciertos monstruos en una misión a la que va el camarada. Desaprender una habilidad devuelve la mitad de su coste.",
    "El Cariño crece con el entrenamiento y llega como mucho a 7.000. Con el Cariño al máximo, un camarada gana +20 de ataque y +20 de defensa, y cada camarada activo con el Cariño al máximo mejora el entrenamiento de los tres.",
  ],
  statsTitle: "Ataque y defensa",
  statsNote:
    "La pantalla de estado suma esto al ataque y la defensa del nivel y el entrenamiento del camarada:",
  bonusFondness: "Cariño al máximo",
  bonus: (n) => `+${n}`,
  bonusHunter: (skill) => `${skill} del cazador`,
  attack: "Ataque",
  defense: "Defensa",
  limitsTitle: "Límites",
  limits: [
    "La experiencia llega hasta 10.000, los Puntos de camarada hasta 9.999 y el Cariño hasta 7.000.",
    "El entrenamiento suma hasta 200 de ataque y defensa entre los dos. A partir de ahí, cada punto de uno se le quita al otro.",
  ],

  cost: "Coste:",
  costValue: (n) => `${n} Puntos de camarada`,
  unlocks: "Se desbloquea:",
  unlockStart: "Desde el principio",
  unlockLevel: (level) => `Al nivel ${level}`,
  unlockFondness: (fondness) => `Con ${fondness} de Cariño`,
  unlockGift: "Con un regalo descargable",
  unlockMonster: "Mata o captura uno en una misión a la que vaya el camarada:",
  adds: "Suma:",
  addsValue: (stat, n) => `${stat} +${n}`,

  levelsNote:
    "El ataque, la defensa y la salud de cada nivel, sin entrenamiento ni bonificaciones, y la experiencia total para el siguiente.",
  level: "NV",
  nextXp: "Sig.",
  health: "Salud",
  levelValue: (level) => `NV${level}`,

  trainingNote:
    "Cada camarada activo sigue el entrenamiento elegido en el Tablón de camaradas. Tras cada misión, saca uno de sus resultados.",
  multiplierNote:
    "La experiencia, el Cariño y los puntos del entrenamiento se duplican con un camarada activo con el Cariño al máximo, se multiplican por 2,5 con dos y se triplican con tres.",
  percent: (n) => `${n}%`,
  gain: (stat, n) => `${stat} +${n}`,
  gains: {
    attack: "Ataque",
    defense: "Defensa",
    xp: "Experiencia",
    fondness: "Cariño",
    points: "Puntos",
  },
  cappedTitle: "Con más de 200 de ataque y defensa entrenados:",
  temperamentsNote:
    "El temperamento de un camarada decide cómo prefiere atacar, como muestra su pantalla de estado: con bombas, con su arma, con ambas o nada.",
  temperament: "Temperamento",
  attackPref: "Ataque",
};
