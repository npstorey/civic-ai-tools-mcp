// The list of CKAN portals this package carries (portals/ckan-portals.json, written by scripts/ckan-portals.mjs), and the
// search over it. Both work on this machine only: the file is read, and nothing is sent.
//
// THE RULE. The words of a search are compared whole, without case or accents, with the words of each portal's name,
// owner, country and host, after leaving out common words and words for kinds of records; a word such as "New", "San" or
// "West" counts only joined to the word after it. The portals that match the most words are returned: those with a match
// outside the country first, then in the file's order, which puts the portals with the most datasets first.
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
  a about access across administration affairs after against agency all also an analysis analytics and any api archive
  are area areas as association at authority available base before best between board by can catalog catalogs
  catalogue center central centre cities city ckan collection commission committee commonwealth community compare
  council county csv current dashboard dashboards data database databases datacatalog datahub dataplatform dataportal
  dataset datasets datasource dataverse demo department development digital district does download during exchange
  federal file files find for foundation from general get give good gov governance government governments group has
  have how hub i in information initiative institute institution integrated international into inventory is it
  knowledge lab latest link list lists local look management me metropolitan ministry more most municipality my name
  national near need network not number numbers of office official on online open opendata opendataportal or
  organization other our over page partnership people per performance place platform please portal portals prefecture
  program programs project projects province provincial public recent record records regency region regional register
  registration registry repository republic research resource resources search section server service services sharing
  show single site sites smart some source sources standards state states statistical statistics stats storage store
  system systems table tables territory test that the their there these this through to today top total town training
  under university us use versus village vs want was we web website were what when where which who why will with world
  www year years you your

  aberto abertos abierta abierto abiertos acik admin administracao administracion agencia agenzia ajuntament
  amministrazione aperti autoridad autorita ayto ayuntamiento bases belediyesi camara catalogo catalogos ciencia
  ciudad com comune conjuntos dades dadesobertes dado dados dadosabertos daten datenportal dati dato datos
  datosabiertos de dei del dell della der des di digitale dinas diputacion do donnees dos du e edu educacao el estado
  et federale fur gdcatalog geodata gob gobierno gouv gouvernement governo informacion instituto jeux kabupaten
  katalog kementerian kommun kota la le les ministere ministerio ministero ministerstvo municipal municipale
  municipalidad municipio nacion nacional nazionale obertes offene offenen org ouvert ouverte ouvertes ouverts para
  pemerintah plataforma plateforme platforma por portail portala portale pref prefeitura provincia provinsi pubblica
  publica publicas publico publicos rada regionale regione repositorio republica satu satudata secretaria sistema
  stadt tecnologia transparencia und universidad universidade universita universitat universite veri ville von y
  відкритих даних міська міськоі портал рада ради
`);

/** Kinds of records and subjects. A search that names one is about a place's records, not about a portal with that word. */
const RECORDS = words(`
  accident accidents accounting address addresses aging agricultural agriculture aids air airport airports alcohol
  ambulance animal animals archaeological arrest arrests arts assessment assessments asset assets atmospheric
  attendance aviation bicycle bicycles bike bikes bill bills birth births boundaries boundary bridge bridges budget
  budgets building buildings bus buses business businesses calls camera cameras campaign cancer car carbon cars case
  cases cemetery census change charging child childcare children citation citations civil climate coastal code codes
  collision collisions commerce complaint complaints computer conservation construction consumer consumption contract
  contractor contracts control corona corruption court courts covid crash crashes crime crimes criminal culture
  customs cycling dairy dam dams daycare death deaths debt delay delays demographic demographics deposit disability
  disaster disclosure disease diseases dog dogs drinking drought drug drugs early economic economics economy education
  educational elderly election elections electric electricity elevation emergency emission emissions employee
  employees employment energy enforcement environment environmental equity estate ethnicity events eviction evictions
  expenditure expenditures expense exports facilities facility family farm farming ferry finance finances financial
  fire fires fiscal fish fisheries fishing flight flights flood flooding floods food foreclosure forensic forest
  forestry forests freight fuel fuels fund funding garbage gas gender geographic geography geological geology
  geospatial gis graffiti grant grants green greenhouse groundwater harvest health healthcare heat heritage high
  highway highways historic history home homeless homelessness homes homicide hospital hospitals house household
  households houses housing human hurricane hydro image imagery images imports improvement incident incidents income
  indicator indicators industrial industry inequality inflation infrastructure injuries injury innovation inspection
  inspections insurance investigation investigations job jobs judicial justice kindergarten labor labour land landmark
  landmarks language languages law legal legislation librairies libraries library licence licences license licenses
  licensing lighting liquor livestock living lobbying lobbyist low maintenance map maps marine market markets medical
  medicine medicines mental meteorological migration mineral minerals mining mobility money monitoring mortality
  mortgage museum museums natural nature noise nuclear nursing nutrition obesity occupancy ocean oil outage outages
  overdose ownership parcel parcels park parking parks passenger passengers pavement payroll pedestrian pedestrians
  pension permit permits pest petroleum physical planning plant plants police policy pollution pool pools poor
  population potholes poverty power precipitation prevention price prices prison prisons procurement production
  properties property protected protection purchase purchasing quality race radiation rail railway rain rainfall rat
  rats real recreation recycling refugee refugees renewable rent rental rentals rents request requests resilience
  restaurant restaurants revenue rice ridership river rivers road roads rodent rodents route routes rural safety
  salaries salary salmon sanitation satellite scholarship school schools science scooter sea security seed sensor
  sensors sewer shelter shelters shipping shooting shootings sidewalk sidewalks skill skills social society soil solar
  spatial species speed spending sport sports staff station stations stop stops storm stormwater street streets
  student students sugar suicide supply survey surveys sustainability tax taxes taxi taxis teacher teachers technology
  temperature tenders timetable timetables toll tolls tourism tourist tourists trade traffic trail trails train trains
  transit transparency transport transportation trash travel treasurer tree trees trip trips tropical unemployment
  urban utilities utility vacant vaccination vaccinations vaccine vaccines vehicle vehicles violation violations
  violence visitor visitors vote voter voters voting wage wages ward wards warning waste wastewater water weather
  welfare wetlands wheat wildfire wildfires wildlife wind women workforce works youth zoning
`);

/** Words that start a place's name: "New York" is neither "York" nor "New South Wales". */
const JOINED = words('east fort las los new north northern port puerto saint san santa santo sao south st united west');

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

/** The words of a text that a search compares: no common word, kind of record, number, or Latin word of one or two letters;
 *  a word of `JOINED` with the word after it. */
function tellingWords(text: string): Set<string> {
  const out = new Set<string>();
  let start = '';
  for (const word of fold(text)) {
    if (JOINED.has(word)) {
      start += word;
      continue;
    }
    if (start !== '' || (!COMMON.has(word) && !RECORDS.has(word) && !/^(?:\d+|[a-z\d]{1,2})$/.test(word))) out.add(start + word);
    start = '';
  }
  return out;
}

/** An address's host without its last label, which names no place a person writes ("ca", "org"). */
const hostWords = (address: string): string => new URL(address).hostname.split('.').slice(0, -1).join(' ');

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

/** The portals that match the most words of `query`, best first: at most `top`, and how many matched. */
export function searchPortals(list: PortalList, query: string, top: number = PORTAL_TOP): PortalHits {
  const wanted = tellingWords(query);
  if (wanted.size === 0) return { portals: [], total: 0 };
  let most = 1;
  let best: Array<{ readonly portal: Portal; readonly named: number }> = [];
  for (const portal of list.portals) {
    const own = tellingWords(`${portal.name} | ${portal.owner} | ${hostWords(portal.address)}`);
    const country = tellingWords(portal.country);
    const named = [...wanted].filter((w) => own.has(w)).length;
    const matched = [...wanted].filter((w) => own.has(w) || country.has(w)).length;
    if (matched < most) continue;
    if (matched > most) best = [];
    most = matched;
    best.push({ portal, named });
  }
  // The sort is stable: portals with as many matches outside the country stay in the file's order.
  best.sort((a, b) => b.named - a.named);
  return { portals: best.slice(0, top).map((b) => b.portal), total: best.length };
}
