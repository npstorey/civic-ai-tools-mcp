// The list of CKAN portals this package carries (portals/ckan-portals.json, written by scripts/ckan-portals.mjs), and the
// search over it. Both work on this machine only: the file is read, and nothing is sent.
//
// THE RULE. A search compares whole words, without case or accents, with the words of each portal's name, owner, country
// and host; it leaves out common words and words for kinds of records, and a word that starts a place's name, such as
// "New" or "San", counts only joined to the word after it. The portals that match the most words are returned: first those
// that match the word the fewest portals hold, then those that match outside their country, then those that match in their
// name, then in the file's order, which puts the portals with the most datasets first. When a search names only a
// country, the national government's own portal comes first, and a portal whose host stands in the search comes before all.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { oneLine } from './inventory.js';
import { SETTINGS } from './words.js';

/** The list this package carries, beside `dist/`. */
export const PORTALS_PATH: string = fileURLToPath(new URL('../portals/ckan-portals.json', import.meta.url));

/** The sidecar as the package names it, for the refusal's words. */
const SIDECAR_NAME = 'portals/ckan-portals.json.sha256';

/** A carried list that cannot be read, is not a list of portals, or is not the one its sidecar states. Its message is the
 *  whole line that the refusal to start prints. */
export class PortalListError extends Error {
  override readonly name = 'PortalListError';
}

/** How many portals a search returns at most. */
export const PORTAL_TOP = 5;

/** One portal, as the file states it. The name and the owner are other people's text. */
export interface Portal {
  readonly name: string;
  readonly address: string;
  readonly country: string;
  readonly level: string;
  readonly owner: string;
}

export interface PortalList {
  /** The date of the list, YYYY-MM-DD. */
  readonly date: string;
  readonly portals: readonly Portal[];
}

/** What a search found: the first portals, and how many matched. */
export interface PortalHits {
  readonly portals: readonly Portal[];
  readonly total: number;
}

const words = (text: string): ReadonlySet<string> => new Set(text.split(/\s+/).filter((w) => w !== ''));

/** Words that name no place, owner or portal, in the languages the list uses most. They are written as `fold` leaves them. */
const COMMON = words(`
  a about academy access according accountability across action administration advanced affairs after against agency
  agenda all alliance also alternative an analysis analytics analyze and anti any api apparatus archive are area areas
  artificial as association at authority available back base based basic before best beta between big board borough
  bureau by campus can capabilities capital catalog catalogs catalogue center central centre chain challenge cities
  city civic ckan clearing cloud collaborative collection college commission committee commons commonwealth
  communication communications community companies company compare competitiveness computing connected consortium
  content core corporation cost costs council county creative cross csv current das dash dashboard dashboards data
  database databases datacatalog datahub dataplatform dataportal dataset datasets datasource dataverse demo department
  depot designated designing detection dev development die digital directly directory discover discovery district docs
  document documentation documents does download during earth effective efficiency electronic embed enabling
  enterprise equitable evaluating evaluation evaluations excellence exchange execution experimental experimentation
  explicitly explorer extra extracted face faculty federal federated field fields file files filing filings find fine
  for foreign formation formerly forum foundation from future futures general generating geo get give global good gov
  governance government governments greater group guide hall has have higher hit honorable how however http https hub
  i ideas imperative in incorporated inform information informing initiative initiatives innovations insights
  institute institution integrated integration intelligence interact intergovernmental intermunicipal international
  into inventory is islands it joint knowledge lab laboratory labs large latest led life light link list lists live
  local location locations long look main manage managed management mass material me mean mechanism media meta
  metropolitan ministry model modeling monitor more most move municipality must my name national navigation near need
  network networks next not number numbers observation observing of office official old on one online open opendata
  opendataportal operated operator opportunities or organization organizations orientation other our output over
  oversight page parallel participatory particle partnership people per performance permanent pilot place platform
  please point popular portal portals prefectural prefecture preview primary program programs progress project
  projects promotion protect provenance provided province provincial provision public publications purpose reach
  recent record records regards regency region regional register registration registry related reliability reliant
  remote repository republic requires res research resource resources result results royal sandbox scale schemes
  scientific search secretariat secretary section sector self series server service services set sets sharing show
  single site sites small smart solutions some source sources speaking special spot staging standards state stated
  states statistical statistics stats statutory storage store strategies strategy sub suite support sustain
  sustainable system systems table tables team technical techniques technologies telecommunications term territories
  territory test text that the their there these this through time times to today top total town tracker traditional
  training transformation transformative transforming trust twin under understanding unite universities university us
  use user users using versus via view views village visit vs want was we web website were what when where which who
  why wide will win wins with workshop world www year years you your zone zones

  aberto abertos abierta abierto abiertos acik admin administracao administracion agencia agenzia ajuntament
  amministrazione aperti autoridad autorita ayto ayuntamiento bases bel belediyesi camara catalogo catalogos ciencia
  ciudad com comune conjuntos dades dadesobertes dado dados dadosabertos dan daten datenportal dati dato datos
  datosabiertos de dei del dell della der des di digitale dinas diputacion do donnees dos du e edu educacao el estado
  et familia federale fur gdcatalog geodata gob gobierno gouv gouvernement governo informacion instituto jeux
  kabupaten katalog kementerian kommun kota la le les medio ministere ministerio ministero ministerstvo municipal
  municipale municipalidad municipio nacion nacional nazionale obertes offene offenen org ouvert ouverte ouvertes
  ouverts para pemerintah plataforma plateforme platforma por portail portala portale pour pref prefeitura provincia
  provinsi pubblica publica publicas publico publicos rada regionale regione repositorio republica satu satudata
  secretaria sistema stadt tecnologia transparencia und universidad universidade universita universitat universite
  veri ville von y відкритих даних міська міськоі портал рада ради
`);

/** Kinds of records and subjects. A search that names one is about a place's records, not about a portal with that word. */
const RECORDS = words(`
  academies accident accidents accounting accreditation adaptation address addresses aging agricultural agriculture
  aids air airport airports alcohol ambulance animal animals aquatic archaeological arrest arrests arts assembly
  assessment assessments asset assets atmospheric attendance audit auditing auditor aviation basin beach beaches
  behavioral bicycle bicycles bike bikes bill bills biochemistry biological birth births boundaries boundary bridge
  bridges budget budgets building buildings bus buses business businesses calls camera cameras campaign cancer car
  carbon care cars case cases cemetery census censuses change charging chemical child childcare children citation
  citations civil climate coastal code codes collector collision collisions commerce commodities commodity competition
  complaint complaints computer conservation constitutional construction consumer consumption contract contractor
  contracts control controller corona corruption court courts covid crafts crash crashes crime crimes criminal
  cultural culture customs cycling dairy dam dams daycare death deaths debt delay delays demographic demographics
  deposit disability disaster disclosure disease diseases distribution diversity dog dogs drinking drought drug drugs
  early ecological ecology economic economics economy ecosystem ecosystems education educational elderly election
  elections electric electricity electronics elevation emergency emission emissions employee employees employment
  energy enforcement engineering entrepreneurship environment environmental equity estate ethnicity events eviction
  evictions exam exams expenditure expenditures expense exports facilities facility family farm farming ferry finance
  finances financial fire fires fiscal fish fisheries fishing flight flights flood flooding floods food football
  foreclosure forensic forest forestry forests freight fuel fuels fund funding garbage gas gender geographic geography
  geological geology geophysics geospatial gis graffiti grant grants green greenhouse groundwater harvest hazard
  hazards health healthcare heat heritage high highway highways historic history home homeless homelessness homes
  homicide hospital hospitals house household households houses housing human hurricane hydro image imagery images
  imports improvement incident incidents income indicator indicators industrial industries industry inequality
  inflation infrastructure injuries injury innovation inspection inspections instrumentation insurance intellectual
  investigation investigations job jobs journalism judicial judiciary justice kids kindergarten labor labour land
  landmark landmarks lands language languages law legal legislation legislative librairies libraries library licence
  licences license licenses licensing lighting liquor livestock living lobbying lobbyist loss low maintenance map maps
  marine market markets mathematics mayor medical medicine medicines mental meteorological migration mine mineral
  minerals mines mining mobility money monitoring mortality mortgage museum museums natural nature neurology noise
  nuclear nursing nutrition obesity occupancy ocean oil ombudsman outage outages overdose ownership parcel parcels
  park parking parks parliament passenger passengers pavement payroll pedestrian pedestrians pension permit permits
  personnel pest petroleum physical physics planning plant plants police policy pollution pool pools poor population
  potholes poverty power precipitation prevention price prices prison prisons procurement production properties
  property protected protection purchase purchasing quality race radiation rail railway rain rainfall rat rats real
  recreation recycling reform refugee refugees renewable rent rental rentals rents representatives request requests
  resilience restaurant restaurants revenue rice ridership risk risks river rivers road roads rodent rodents route
  routes rural safety salaries salary salmon sanitation satellite scholarship school schools science sciences scooter
  sea security seed senate sensor sensors settlement settlements sewer shelter shelters shipping shooting shootings
  sidewalk sidewalks skill skills social society soil solar space spaces spatial species speed spending sport sports
  staff station stations stop stops storm stormwater street streets student students sugar suicide supply survey
  surveys sustainability tax taxes taxi taxis teacher teachers teaching technology temperature tenders timetable
  timetables toll tolls tourism tourist tourists toxicity trade traffic trail trails train trains transactions transit
  transparency transport transportation trash travel treasurer treasury tree trees trip trips tropical unemployment
  urban urbanization utilities utility vacant vaccination vaccinations vaccine vaccines vehicle vehicles violation
  violations violence visitor visitors vital vocational vote voter voters voting wage wages ward wards warning waste
  wastewater water watershed watersheds waterworks weather welfare wetlands wheat wildfire wildfires wildlife wind
  women workforce works youth zoning
`);

/** Directions that start a place's name. */
const DIRECTIONS = words('east north northern south west');
/** Words that start a place's name: "New York" is neither "York" nor "New South Wales". */
const JOINED = new Set([...DIRECTIONS, ...words('fort las los new port puerto saint san santa santo sao st united')]);

/** Labels of a host that stand for a government, and labels that stand for a catalog of data. */
const GOVERNMENT = words('gob gouv gov govdata govt go gub gv');
const CATALOG = words('catalog catalogue dados dadosabertos data dati datos datosabiertos gdcatalog open opendata www');
/** Words after which a country's name is a city's: "Mexico City", "Ciudad de México". */
const CITY = words('cidade city ciudad');

/** Countries' short names. They count only in capitals: "show us" names no country. */
const SHORT_NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bU\.?S(?:\.?A)?\b/g, 'United States'],
  [/\bU\.?K\b/g, 'United Kingdom'],
  [/\bN\.?Z\b/g, 'New Zealand'],
];

/** Letters that no accent rule takes apart. */
const LETTERS: Readonly<Record<string, string>> = { æ: 'ae', œ: 'oe', ß: 'ss', ø: 'o', đ: 'd', ð: 'd', ł: 'l', ı: 'i', þ: 'th' };

/** A text's words in lower case, without accents. */
function fold(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[æœßøđðłıþ]/g, (c) => LETTERS[c] ?? c)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');
}

/** Whether a word is compared: not a common word, a kind of record, a number, or a Latin word of one or two letters. */
const tells = (word: string): boolean => !COMMON.has(word) && !RECORDS.has(word) && !/^(?:\d+|[a-z\d]{1,2})$/.test(word);

/** The words of a text that a search compares, each as its parts: one word, or the words of `JOINED` before it and it. */
function tellingParts(text: string): string[][] {
  const out: string[][] = [];
  let start: string[] = [];
  for (const word of fold(text)) {
    if (JOINED.has(word)) {
      start.push(word);
      continue;
    }
    if (start.length > 0 || tells(word)) out.push([...start, word]);
    start = [];
  }
  return out;
}

const tellingWords = (text: string): Set<string> => new Set(tellingParts(text).map((parts) => parts.join('')));

const hostOf = (address: string): string => new URL(address).hostname.replace(/^www\./, '');

/** An address's host without its last label, which names no place a person writes ("ca", "org"). */
const hostWords = (address: string): string => new URL(address).hostname.split('.').slice(0, -1).join(' ');

/** One portal's words, as a search compares them. */
interface Row {
  readonly portal: Portal;
  readonly host: string;
  readonly name: ReadonlySet<string>;
  /** The words of its name, its owner and its host. */
  readonly own: ReadonlySet<string>;
  readonly country: ReadonlySet<string>;
  /** A national government's own portal, such as datos.gob.es: its level is federal, and its host holds a label for a
   *  government, labels for a catalog of data and the last label, and no other. */
  readonly national: boolean;
}

interface Index {
  readonly rows: readonly Row[];
  /** For each word, how many portals have it. */
  readonly held: ReadonlyMap<string, number>;
}

function indexOf(portals: readonly Portal[]): Index {
  const held = new Map<string, number>();
  const rows = portals.map((portal): Row => {
    const host = hostWords(portal.address);
    const name = tellingWords(portal.name);
    const own = new Set([...name, ...tellingWords(portal.owner), ...tellingWords(host)]);
    const country = tellingWords(portal.country);
    for (const word of new Set([...own, ...country])) held.set(word, (held.get(word) ?? 0) + 1);
    const labels = host.split(' ');
    const national =
      portal.level === 'federal' && labels.some((l) => GOVERNMENT.has(l)) && labels.every((l) => GOVERNMENT.has(l) || CATALOG.has(l));
    return { portal, host: hostOf(portal.address), name, own, country, national };
  });
  return { rows, held };
}

/** Each list's words, made at its first search and kept as long as the list is. */
const indexes = new WeakMap<readonly Portal[], Index>();

function indexed(portals: readonly Portal[]): Index {
  let index = indexes.get(portals);
  if (index === undefined) indexes.set(portals, (index = indexOf(portals)));
  return index;
}

/** The words of a query. A direction no portal's words join to the place after it is left out: "East Boston" is Boston. */
function queryWords(query: string, held: ReadonlyMap<string, number>): Set<string> {
  const out = new Set<string>();
  for (const parts of tellingParts(SHORT_NAMES.reduce((text, [short, name]) => text.replace(short, ` ${name} `), query))) {
    while (parts.length > 1 && DIRECTIONS.has(parts[0] ?? '') && !held.has(parts.join(''))) parts.shift();
    const word = parts.join('');
    if (parts.length > 1 || tells(word)) out.add(word);
  }
  return out;
}

const hostsIn = (query: string): ReadonlySet<string> =>
  new Set([...query.toLowerCase().matchAll(/[a-z\d-]+(?:\.[a-z\d-]+)+/g)].map(([host]) => host.replace(/^www\./, '')));

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const isPortal = (value: unknown): value is Portal =>
  isRecord(value) && ['name', 'address', 'country', 'level', 'owner'].every((field) => typeof value[field] === 'string');

/** A date written YYYY-MM-DD that the calendar has. */
const isDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
};

/** An http or https address that a URL parser reads, with no query, fragment, user name or bracket. */
const isAddress = (value: string): boolean => /^https?:\/\/[A-Za-z0-9._~:/%-]+$/.test(value) && URL.canParse(value);

function parsePortals(text: string): PortalList {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value) || typeof value.date !== 'string' || !Array.isArray(value.portals) || !value.portals.every(isPortal)) {
    throw new Error('not a list of CKAN portals: expected a date and portals');
  }
  if (!isDate(value.date)) throw new Error('its date is not a date written YYYY-MM-DD');
  const wrong = value.portals.findIndex((portal) => !isAddress(portal.address));
  if (wrong !== -1) throw new Error(`the address of portal ${wrong + 1} is not a plain http or https address`);
  return { date: value.date, portals: value.portals };
}

/** An error's message on one line: a parser's quotes the text it stopped at. */
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ');

/** Checks the list's bytes against the sidecar beside it, which states their sha256. */
function checkPortalSidecar(bytes: Uint8Array, sidecar: string): void {
  let stated: string;
  try {
    stated = readFileSync(sidecar, 'utf8').trim();
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : 'unknown error';
    throw new PortalListError(SETTINGS.portalSidecarUnreadable(SIDECAR_NAME, code));
  }
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (stated !== hash) throw new PortalListError(SETTINGS.portalSidecarMismatch(SIDECAR_NAME, hash, oneLine(stated)));
}

/** Reads the list and checks it once, against its sidecar, its date and each address, so that a search never meets a bad
 *  one; throws a `PortalListError` with the refusal's one line. */
export function loadPortals(path: string = PORTALS_PATH): PortalList {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (err) {
    throw new PortalListError(SETTINGS.portalsFailed(messageOf(err)));
  }
  checkPortalSidecar(bytes, `${path}.sha256`);
  try {
    return parsePortals(bytes.toString('utf8'));
  } catch (err) {
    throw new PortalListError(SETTINGS.portalsFailed(messageOf(err)));
  }
}

/** A portal a search found, and what it is ordered by. */
interface Hit {
  readonly portal: Portal;
  /** The query holds its host. */
  readonly addressed: boolean;
  /** Of the query's words it matches, how many portals hold the one held by the fewest. */
  readonly rarest: number;
  /** The query names its country and no more, and it is the national government's own portal. */
  readonly national: boolean;
  /** How many of the words it matches outside its country, and how many in its name. */
  readonly outside: number;
  readonly named: number;
}

const byRank = (a: Hit, b: Hit): number =>
  Number(b.addressed) - Number(a.addressed) ||
  a.rarest - b.rarest ||
  Number(b.national) - Number(a.national) ||
  b.outside - a.outside ||
  b.named - a.named;

/** The portals that match the most words of `query`, best first: at most `top`, and how many matched. */
export function searchPortals(list: PortalList, query: string, top: number = PORTAL_TOP): PortalHits {
  const { rows, held } = indexed(list.portals);
  const wanted = [...queryWords(query, held)];
  const hosts = hostsIn(query);
  const city = fold(query).some((word) => CITY.has(word));
  let most = 1;
  let addressed: Hit[] = [];
  let best: Hit[] = [];
  for (const row of rows) {
    const matched = wanted.filter((w) => row.own.has(w) || row.country.has(w));
    const hit: Hit = {
      portal: row.portal,
      addressed: hosts.has(row.host),
      rarest: Math.min(rows.length, ...matched.map((w) => held.get(w) ?? 0)),
      national: row.national && !city && matched.every((w) => row.country.has(w)),
      outside: matched.filter((w) => row.own.has(w)).length,
      named: matched.filter((w) => row.name.has(w) && !row.country.has(w)).length,
    };
    if (hit.addressed) {
      addressed.push(hit);
      continue;
    }
    if (matched.length < most) continue;
    if (matched.length > most) best = [];
    most = matched.length;
    best.push(hit);
  }
  // The sort is stable: portals that rank the same stay in the file's order.
  const found = [...addressed, ...best].sort(byRank);
  return { portals: found.slice(0, top).map((hit) => hit.portal), total: found.length };
}
