const MALAYSIA_STATE_TRANSLATION_KEYS: Record<string, string> = {
  "all malaysia": "ui.malaysiaStates.allMalaysia",
  johor: "ui.malaysiaStates.johor",
  kedah: "ui.malaysiaStates.kedah",
  kelantan: "ui.malaysiaStates.kelantan",
  melaka: "ui.malaysiaStates.melaka",
  "negeri sembilan": "ui.malaysiaStates.negeriSembilan",
  pahang: "ui.malaysiaStates.pahang",
  perak: "ui.malaysiaStates.perak",
  perlis: "ui.malaysiaStates.perlis",
  penang: "ui.malaysiaStates.penang",
  sabah: "ui.malaysiaStates.sabah",
  sarawak: "ui.malaysiaStates.sarawak",
  selangor: "ui.malaysiaStates.selangor",
  terengganu: "ui.malaysiaStates.terengganu",
  "kuala lumpur": "ui.malaysiaStates.kualaLumpur",
  putrajaya: "ui.malaysiaStates.putrajaya",
  labuan: "ui.malaysiaStates.labuan",
};

const MALAYSIA_DESTINATION_SLUGS: Record<string, string> = {
  johor: "johor",
  kedah: "kedah",
  kelantan: "kelantan",
  melaka: "melaka",
  "negeri sembilan": "negeriSembilan",
  pahang: "pahang",
  perak: "perak",
  perlis: "perlis",
  penang: "penang",
  sabah: "sabah",
  sarawak: "sarawak",
  selangor: "selangor",
  terengganu: "terengganu",
  "kuala lumpur": "kualaLumpur",
  putrajaya: "putrajaya",
  labuan: "labuan",
};

const MALAYSIA_CITY_TRANSLATION_KEYS: Record<string, string> = {
  "air itam": "ui.malaysiaCities.ayerItam",
  "alor setar": "ui.malaysiaCities.alorSetar",
  "ayer itam": "ui.malaysiaCities.ayerItam",
  "ayer keroh": "ui.malaysiaCities.ayerKeroh",
  bachok: "ui.malaysiaCities.bachok",
  "balik pulau": "ui.malaysiaCities.balikPulau",
  "bandar hilir": "ui.malaysiaCities.bandarHilir",
  "batu ferringhi": "ui.malaysiaCities.batuFerringhi",
  "batu gajah": "ui.malaysiaCities.batuGajah",
  "bayan lepas": "ui.malaysiaCities.bayanLepas",
  brinchang: "ui.malaysiaCities.brinchang",
  "cameron highlands": "ui.malaysiaCities.cameronHighlands",
  cherating: "ui.malaysiaCities.cherating",
  "danga bay": "ui.malaysiaCities.dangaBay",
  desaru: "ui.malaysiaCities.desaru",
  "fraser's hill": "ui.malaysiaCities.frasersHill",
  "genting highlands": "ui.malaysiaCities.gentingHighlands",
  "george town": "ui.malaysiaCities.georgeTown",
  georgetown: "ui.malaysiaCities.georgeTown",
  ipoh: "ui.malaysiaCities.ipoh",
  "johor bahru": "ui.malaysiaCities.johorBahru",
  "kaki bukit": "ui.malaysiaCities.kakiBukit",
  kangar: "ui.malaysiaCities.kangar",
  kilim: "ui.malaysiaCities.kilim",
  klang: "ui.malaysiaCities.klang",
  "klebang & pulau melaka": "ui.malaysiaCities.klebangPulauMelaka",
  "kota bharu": "ui.malaysiaCities.kotaBharu",
  "kota kinabalu": "ui.malaysiaCities.kotaKinabalu",
  "kota tinggi": "ui.malaysiaCities.kotaTinggi",
  kuah: "ui.malaysiaCities.kuah",
  "kuala lumpur": "ui.malaysiaCities.kualaLumpur",
  "kuala pilah": "ui.malaysiaCities.kualaPilah",
  "kuala selangor": "ui.malaysiaCities.kualaSelangor",
  "kuala tahan": "ui.malaysiaCities.kualaTahan",
  "kuala terengganu": "ui.malaysiaCities.kualaTerengganu",
  kuantan: "ui.malaysiaCities.kuantan",
  kuching: "ui.malaysiaCities.kuching",
  "layang-layang": "ui.malaysiaCities.layangLayang",
  legoland: "ui.malaysiaCities.legoland",
  melaka: "ui.malaysiaCities.melaka",
  "melaka river": "ui.malaysiaCities.melakaRiver",
  merang: "ui.malaysiaCities.merang",
  mersing: "ui.malaysiaCities.mersing",
  muar: "ui.malaysiaCities.muar",
  "oriental village": "ui.malaysiaCities.orientalVillage",
  "padang besar": "ui.malaysiaCities.padangBesar",
  "pantai cenang": "ui.malaysiaCities.pantaiCenang",
  "pohon batu": "ui.malaysiaCities.pohonBatu",
  "port dickson": "ui.malaysiaCities.portDickson",
  "pulau wan man": "ui.malaysiaCities.pulauWanMan",
  putrajaya: "ui.malaysiaCities.putrajaya",
  ranau: "ui.malaysiaCities.ranau",
  santubong: "ui.malaysiaCities.santubong",
  "seberang jaya": "ui.malaysiaCities.seberangJaya",
  semenggoh: "ui.malaysiaCities.semenggoh",
  seremban: "ui.malaysiaCities.seremban",
  "shah alam": "ui.malaysiaCities.shahAlam",
  "sungai labu": "ui.malaysiaCities.sungaiLabu",
  "sungai lembing": "ui.malaysiaCities.sungaiLembing",
  taiping: "ui.malaysiaCities.taiping",
  "taman negara": "ui.malaysiaCities.tamanNegara",
  "tanah rata": "ui.malaysiaCities.tanahRata",
  "tanjung aru": "ui.malaysiaCities.tanjungAru",
  "tanjung rhu": "ui.malaysiaCities.tanjungRhu",
  "teluk bahang": "ui.malaysiaCities.telukBahang",
  "tioman island": "ui.malaysiaCities.tiomanIsland",
  tuaran: "ui.malaysiaCities.tuaran",
  tumpat: "ui.malaysiaCities.tumpat",
  victoria: "ui.malaysiaCities.victoria",
};

/** Returns a translation key only for canonical Malaysian state values. */
export function getMalaysiaStateTranslationKey(state: string | null | undefined): string | null {
  if (!state) return null;
  return MALAYSIA_STATE_TRANSLATION_KEYS[state.trim().toLowerCase()] ?? null;
}

/** Resolves a canonical Malaysian state name to its localized label via customer translations. */
export function localizeMalaysiaState(
  state: string | null | undefined,
  t: (key: string) => string,
): string {
  if (!state) return "";
  const key = getMalaysiaStateTranslationKey(state);
  if (!key) return state;
  const translated = t(key);
  return !translated || translated === key ? state : translated;
}

/** Returns a translation key for known Malaysian cities and districts. */
export function getMalaysiaCityTranslationKey(city: string | null | undefined): string | null {
  if (!city) return null;
  return MALAYSIA_CITY_TRANSLATION_KEYS[city.trim().toLowerCase()] ?? null;
}

/** Resolves a known Malaysian city or district name to its localized label via customer translations. */
export function localizeMalaysiaCity(
  city: string | null | undefined,
  t: (key: string) => string,
): string {
  if (!city) return "";
  const key = getMalaysiaCityTranslationKey(city);
  if (!key) return city;
  const translated = t(key);
  return !translated || translated === key ? city : translated;
}

/** Formats localized city/state pairs without repeating identical city/state names. */
export function localizeMalaysiaLocation(
  city: string | null | undefined,
  state: string | null | undefined,
  t: (key: string) => string,
): string {
  const parts = [localizeMalaysiaCity(city, t), localizeMalaysiaState(state, t)].filter(Boolean);
  return [...new Set(parts)].join(", ");
}

/** Returns the i18n destination key prefix for one of the 16 Malaysia destinations, if known. */
export function getMalaysiaDestinationKey(state: string | null | undefined): string | null {
  if (!state) return null;
  const slug = MALAYSIA_DESTINATION_SLUGS[state.trim().toLowerCase()];
  return slug ? `ui.destinations.${slug}` : null;
}

/** Resolves localized destination copy with safe fallbacks to canonical destination strings. */
export function localizeMalaysiaDestination<T extends {
  state: string;
  zone: string;
  attraction: string;
  tagline: string;
  intro: string;
  highlights: readonly [string, string, string];
}>(destination: T, t: (key: string) => string) {
  const resolve = (key: string | null, fallback: string) => {
    if (!key) return fallback;
    const translated = t(key);
    return !translated || translated === key ? fallback : translated;
  };
  const prefix = getMalaysiaDestinationKey(destination.state);
  return {
    state: localizeMalaysiaState(destination.state, t),
    zone: resolve(prefix ? `${prefix}.zone` : null, destination.zone),
    attraction: resolve(prefix ? `${prefix}.attraction` : null, destination.attraction),
    tagline: resolve(prefix ? `${prefix}.tagline` : null, destination.tagline),
    intro: resolve(prefix ? `${prefix}.intro` : null, destination.intro),
    highlights: [
      resolve(prefix ? `${prefix}.highlight1` : null, destination.highlights[0]),
      resolve(prefix ? `${prefix}.highlight2` : null, destination.highlights[1]),
      resolve(prefix ? `${prefix}.highlight3` : null, destination.highlights[2]),
    ] as const,
  };
}
