// What each flag looks like, for Flag Grid's categories and the Learn page.
// Pure, like quiz.js: the API checks a grid with the same data.
//
// Each country's code to [colours, marks]:
//
//   colours  the colours of Expert's pie (js/colors.js), named, so a flag's
//            colours in a grid are the colours the game shows elsewhere.
//            Detail under 1% of the flag (a coat of arms' fine work) is
//            not a colour of the flag. Named by hue, with the few shades
//            that reads wrongly (teal, apricot, tan) fixed by hand, and
//            the colour of a clear symbol the pie misses added by hand:
//            Argentina's sun, Brazil's stars and motto, Tajikistan's
//            crown and stars, Venezuela's and Samoa's stars.
//   marks    hand checked against main-site/flags/, one word each:
//
//     star       a star of any kind (five points or more, outlined or not)
//     crescent   a crescent moon
//     sun        a sun, with or without a face
//     cross      a cross or saltire as the flag's own design (the United
//                Kingdom's included); not a Union Jack in a canton, nor
//                one only inside a coat of arms
//     hstripes   two or more horizontal bands or stripes
//     vstripes   two or more vertical bands
//     tricolour  three parallel bands in three different colours, with or
//                without something on them; not when a triangle cuts in
//     triangle   a triangle or chevron (Nepal's whole flag counts); not
//                the triangles a diagonal stripe or saltire leaves
//     diagonal   a diagonal band, or the field split corner to corner
//     circle     a plain disc
//     emblem     a coat of arms, seal or picture: an eagle, a leaf, a map,
//                a building, a weapon, writing in a design
//
// A change here changes which flags fit a grid, so seeds and replay links
// from before it may build different grids, and games in progress stop
// verifying. Deploy it when that is acceptable, as with countries.js.

export const TRAITS = {
  AD: ["red blue yellow", "vstripes tricolour emblem"], // Andorra
  AE: ["red white green black", "hstripes"], // United Arab Emirates
  AF: ["red white green black", "vstripes tricolour emblem"], // Afghanistan
  AG: ["red white blue yellow black", "sun triangle"], // Antigua and Barbuda
  AL: ["red black", "emblem"], // Albania
  AM: ["red blue orange", "hstripes tricolour"], // Armenia
  AO: ["red yellow black", "hstripes emblem"], // Angola
  AR: ["white blue yellow", "hstripes sun"], // Argentina
  AT: ["red white", "hstripes"], // Austria
  AU: ["red white blue", "star"], // Australia
  AZ: ["red white blue green", "hstripes tricolour crescent star"], // Azerbaijan
  BA: ["white blue yellow", "star triangle"], // Bosnia and Herzegovina
  BB: ["blue yellow black", "vstripes emblem"], // Barbados
  BD: ["red green", "circle"], // Bangladesh
  BE: ["red yellow black", "vstripes tricolour"], // Belgium
  BF: ["red green yellow", "hstripes star"], // Burkina Faso
  BG: ["red white green", "hstripes tricolour"], // Bulgaria
  BH: ["red white", ""], // Bahrain
  BI: ["red white green", "cross star circle"], // Burundi
  BJ: ["red green yellow", "hstripes"], // Benin
  BN: ["red white yellow black", "diagonal emblem"], // Brunei
  BO: ["red green yellow", "hstripes tricolour emblem"], // Bolivia
  BR: ["white blue green yellow", "star circle"], // Brazil
  BS: ["blue yellow black", "hstripes triangle"], // Bahamas
  BT: ["white yellow orange", "diagonal emblem"], // Bhutan
  BW: ["white blue black", "hstripes"], // Botswana
  BY: ["red white green", "hstripes"], // Belarus
  BZ: ["red white blue green", "hstripes circle emblem"], // Belize
  CA: ["red white", "vstripes emblem"], // Canada
  CD: ["red blue yellow", "diagonal star"], // DR Congo
  CF: ["red white blue green yellow", "hstripes vstripes star"], // Central African Republic
  CG: ["red green yellow", "diagonal"], // Congo
  CH: ["red white", "cross"], // Switzerland
  CI: ["white green orange", "vstripes tricolour"], // Ivory Coast
  CL: ["red white blue", "hstripes star"], // Chile
  CM: ["red green yellow", "vstripes tricolour star"], // Cameroon
  CN: ["red yellow", "star"], // China
  CO: ["red blue yellow", "hstripes tricolour"], // Colombia
  CR: ["red white blue", "hstripes emblem"], // Costa Rica
  CU: ["red white blue", "hstripes triangle star"], // Cuba
  CV: ["red white blue yellow", "hstripes star"], // Cape Verde
  CY: ["white green orange", "emblem"], // Cyprus
  CZ: ["red white blue", "triangle"], // Czechia
  DE: ["red yellow black", "hstripes tricolour"], // Germany
  DJ: ["red white blue green", "hstripes triangle star"], // Djibouti
  DK: ["red white", "cross"], // Denmark
  DM: ["red white green yellow black", "cross star circle emblem"], // Dominica
  DO: ["red white blue", "cross emblem"], // Dominican Republic
  DZ: ["red white green", "vstripes crescent star"], // Algeria
  EC: ["red blue yellow", "hstripes tricolour emblem"], // Ecuador
  EE: ["white blue black", "hstripes tricolour"], // Estonia
  EG: ["red white yellow black", "hstripes tricolour emblem"], // Egypt
  ER: ["red blue green yellow", "triangle emblem"], // Eritrea
  ES: ["red yellow", "hstripes emblem"], // Spain
  ET: ["red blue green yellow", "hstripes tricolour star circle"], // Ethiopia
  FI: ["white blue", "cross"], // Finland
  FJ: ["red white blue", "emblem"], // Fiji
  FM: ["white blue", "star"], // Micronesia
  FR: ["red white blue", "vstripes tricolour"], // France
  GA: ["blue green yellow", "hstripes tricolour"], // Gabon
  GB: ["red white blue", "cross"], // United Kingdom
  GD: ["red green yellow", "diagonal star circle emblem"], // Grenada
  GE: ["red white", "cross"], // Georgia
  GH: ["red green yellow black", "hstripes tricolour star"], // Ghana
  GM: ["red white blue green", "hstripes"], // Gambia
  GN: ["red green yellow", "vstripes tricolour"], // Guinea
  GQ: ["red white blue green", "hstripes triangle emblem"], // Equatorial Guinea
  GR: ["white blue", "hstripes cross"], // Greece
  GT: ["white blue", "vstripes emblem"], // Guatemala
  GW: ["red green yellow black", "hstripes star"], // Guinea-Bissau
  GY: ["red white green yellow black", "triangle"], // Guyana
  HN: ["white blue", "hstripes star"], // Honduras
  HR: ["red white blue", "hstripes tricolour emblem"], // Croatia
  HT: ["red white blue green", "hstripes emblem"], // Haiti
  HU: ["red white green", "hstripes tricolour"], // Hungary
  ID: ["red white", "hstripes"], // Indonesia
  IE: ["white green orange", "vstripes tricolour"], // Ireland
  IL: ["white blue", "hstripes star"], // Israel
  IN: ["white blue green orange", "hstripes tricolour emblem"], // India
  IQ: ["red white green black", "hstripes tricolour"], // Iraq
  IR: ["red white green", "hstripes tricolour emblem"], // Iran
  IS: ["red white blue", "cross"], // Iceland
  IT: ["red white green", "vstripes tricolour"], // Italy
  JM: ["green yellow black", "cross diagonal"], // Jamaica
  JO: ["red white green black", "hstripes triangle star"], // Jordan
  JP: ["red white", "circle"], // Japan
  KE: ["red white green black", "hstripes emblem"], // Kenya
  KG: ["red yellow", "sun"], // Kyrgyzstan
  KH: ["red white blue", "hstripes emblem"], // Cambodia
  KI: ["red white blue yellow", "hstripes sun emblem"], // Kiribati
  KM: ["red white blue green yellow", "hstripes triangle crescent star"], // Comoros
  KN: ["red white green yellow black", "diagonal star"], // Saint Kitts and Nevis
  KP: ["red white blue", "hstripes star circle"], // North Korea
  KR: ["red white blue black", "circle"], // South Korea
  KW: ["red white green black", "hstripes"], // Kuwait
  KZ: ["blue yellow", "sun emblem"], // Kazakhstan
  LA: ["red white blue", "hstripes circle"], // Laos
  LB: ["red white green", "hstripes emblem"], // Lebanon
  LC: ["white blue yellow black", "triangle"], // Saint Lucia
  LI: ["red blue yellow", "hstripes emblem"], // Liechtenstein
  LK: ["red green yellow orange", "vstripes emblem"], // Sri Lanka
  LR: ["red white blue", "hstripes star"], // Liberia
  LS: ["white blue green black", "hstripes emblem"], // Lesotho
  LT: ["red green yellow", "hstripes tricolour"], // Lithuania
  LU: ["red white blue", "hstripes tricolour"], // Luxembourg
  LV: ["red white", "hstripes"], // Latvia
  LY: ["red white green black", "hstripes crescent star"], // Libya
  MA: ["red green", "star"], // Morocco
  MC: ["red white", "hstripes"], // Monaco
  MD: ["red blue yellow black", "vstripes tricolour emblem"], // Moldova
  ME: ["red yellow", "emblem"], // Montenegro
  MG: ["red white green", "hstripes vstripes"], // Madagascar
  MH: ["white blue orange", "diagonal star"], // Marshall Islands
  MK: ["red yellow", "sun"], // North Macedonia
  ML: ["red green yellow", "vstripes tricolour"], // Mali
  MM: ["red white green yellow", "hstripes tricolour star"], // Myanmar
  MN: ["red blue yellow", "vstripes emblem"], // Mongolia
  MR: ["red green yellow", "hstripes crescent star"], // Mauritania
  MT: ["red white", "vstripes cross"], // Malta
  MU: ["red blue green yellow", "hstripes"], // Mauritius
  MV: ["red white green", "crescent"], // Maldives
  MW: ["red green black", "hstripes tricolour sun"], // Malawi
  MX: ["red white green", "vstripes tricolour emblem"], // Mexico
  MY: ["red white blue yellow", "hstripes crescent star"], // Malaysia
  MZ: ["red white green yellow black", "hstripes triangle star emblem"], // Mozambique
  NA: ["red white blue green yellow", "diagonal sun"], // Namibia
  NE: ["white green orange", "hstripes tricolour circle"], // Niger
  NG: ["white green", "vstripes"], // Nigeria
  NI: ["white blue", "hstripes emblem"], // Nicaragua
  NL: ["red white blue", "hstripes tricolour"], // Netherlands
  NO: ["red white blue", "cross"], // Norway
  NP: ["red white blue", "triangle crescent sun"], // Nepal
  NR: ["white blue yellow", "hstripes star"], // Nauru
  NZ: ["red white blue", "star"], // New Zealand
  OM: ["red white green", "hstripes vstripes emblem"], // Oman
  PA: ["red white blue", "star"], // Panama
  PE: ["red white", "vstripes"], // Peru
  PG: ["red white yellow black", "diagonal star emblem"], // Papua New Guinea
  PH: ["red white blue yellow", "hstripes triangle star sun"], // Philippines
  PK: ["white green", "vstripes crescent star"], // Pakistan
  PL: ["red white", "hstripes"], // Poland
  PT: ["red white green yellow", "vstripes emblem"], // Portugal
  PW: ["blue yellow", "circle"], // Palau
  PY: ["red white blue", "hstripes tricolour emblem"], // Paraguay
  QA: ["red white", ""], // Qatar
  RO: ["red blue yellow", "vstripes tricolour"], // Romania
  RS: ["red white blue", "hstripes tricolour emblem"], // Serbia
  RU: ["red white blue", "hstripes tricolour"], // Russia
  RW: ["blue green yellow", "hstripes sun"], // Rwanda
  SA: ["white green", "emblem"], // Saudi Arabia
  SB: ["white blue green yellow", "diagonal star"], // Solomon Islands
  SC: ["red white blue green yellow", "diagonal"], // Seychelles
  SD: ["red white green black", "hstripes triangle"], // Sudan
  SE: ["blue yellow", "cross"], // Sweden
  SG: ["red white", "hstripes crescent star"], // Singapore
  SI: ["red white blue", "hstripes tricolour emblem"], // Slovenia
  SK: ["red white blue", "hstripes tricolour emblem"], // Slovakia
  SL: ["white blue green", "hstripes tricolour"], // Sierra Leone
  SM: ["white blue green", "hstripes emblem"], // San Marino
  SN: ["red green yellow", "vstripes tricolour star"], // Senegal
  SO: ["white blue", "star"], // Somalia
  SR: ["red white green yellow", "hstripes star"], // Suriname
  SS: ["red white blue green yellow black", "hstripes triangle star"], // South Sudan
  ST: ["red green yellow black", "hstripes triangle star"], // São Tomé and Príncipe
  SV: ["white blue", "hstripes emblem"], // El Salvador
  SY: ["red white green black", "hstripes tricolour star"], // Syria
  SZ: ["red white blue yellow black", "hstripes emblem"], // Eswatini
  TD: ["red blue yellow", "vstripes tricolour"], // Chad
  TG: ["red white green yellow", "hstripes star"], // Togo
  TH: ["red white blue", "hstripes"], // Thailand
  TJ: ["red white green yellow", "hstripes tricolour emblem"], // Tajikistan
  TL: ["red white yellow black", "triangle star"], // Timor-Leste
  TM: ["red white green yellow", "crescent star emblem"], // Turkmenistan
  TN: ["red white", "circle crescent star"], // Tunisia
  TO: ["red white", "cross"], // Tonga
  TR: ["red white", "crescent star"], // Türkiye
  TT: ["red white black", "diagonal"], // Trinidad and Tobago
  TV: ["red white blue yellow", "star"], // Tuvalu
  TZ: ["blue green yellow black", "diagonal"], // Tanzania
  UA: ["blue yellow", "hstripes"], // Ukraine
  UG: ["red white yellow black", "hstripes circle emblem"], // Uganda
  US: ["red white blue", "hstripes star"], // United States
  UY: ["white blue yellow", "hstripes sun"], // Uruguay
  UZ: ["red white blue green", "hstripes crescent star"], // Uzbekistan
  VA: ["white yellow", "vstripes emblem"], // Vatican City
  VC: ["blue green yellow", "vstripes tricolour"], // Saint Vincent and the Grenadines
  VE: ["red white blue yellow", "hstripes tricolour star"], // Venezuela
  VN: ["red yellow", "star"], // Vietnam
  VU: ["red green yellow black", "hstripes triangle emblem"], // Vanuatu
  WS: ["red white blue", "star"], // Samoa
  YE: ["red white black", "hstripes tricolour"], // Yemen
  ZA: ["red white blue green yellow black", "triangle"], // South Africa
  ZM: ["red green black orange", "vstripes emblem"], // Zambia
  ZW: ["red white green yellow black", "hstripes triangle star emblem"], // Zimbabwe
};

// Countries with no coastline (the Caspian counts as a lake).
export const LANDLOCKED = new Set(
  "AD AF AM AT AZ BF BI BO BT BW BY CF CH CZ ET HU KG KZ LA LI LS LU MD MK ML MN MW NE NP PY RS RW SK SM SS SZ TD TJ TM UG UZ VA ZM ZW".split(" ")
);

export const COLOURS = ["red", "white", "blue", "green", "yellow", "black", "orange"];
export const MARKS = ["star", "crescent", "sun", "cross", "hstripes", "vstripes", "tricolour", "triangle", "diagonal", "circle", "emblem"];

export const coloursOf = (code) => TRAITS[code][0].split(" ");
export const marksOf = (code) => (TRAITS[code][1] ? TRAITS[code][1].split(" ") : []);
