// Whether one JSON Schema takes everything that another one offers: its types, its enum values, and the same inside
// lists and objects. Bounds (minimum, maxLength, pattern, format) and defaults are not compared. A schema that states
// its types in a way this module does not read is reported as unreadable, never guessed.

/** One kind of value a schema takes. */
interface Alternative {
  readonly type: string;
  /** The only values it takes, for an `enum` or a `const`. */
  readonly values?: readonly unknown[];
  readonly schema: Readonly<Record<string, unknown>>;
}

/** A schema this module does not read. */
export class UnreadableSchema extends Error {}

const TYPES = ['string', 'number', 'boolean', 'null', 'array', 'object'] as const;
/** Keywords that change what a schema takes and that are not read here. */
const NOT_READ = [
  '$ref', '$dynamicRef', '$recursiveRef', 'allOf', 'not', 'if', 'then', 'else', 'dependentSchemas', 'dependentRequired',
  'dependencies', 'patternProperties', 'propertyNames', 'prefixItems', 'additionalItems', 'contains', 'unevaluatedProperties', 'unevaluatedItems',
];
/** Keywords that may stand beside `anyOf` or `oneOf`: they say nothing of what the schema takes. */
const NOTES = new Set(['description', 'title', 'default', 'examples', 'deprecated', 'readOnly', 'writeOnly', '$comment', '$schema', '$id', '$defs', 'definitions']);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const typeOf = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

/** Refuses a schema whose own keywords include one that is not read. */
export function readable(schema: unknown): asserts schema is Record<string, unknown> {
  if (!isRecord(schema) || NOT_READ.some((k) => Object.hasOwn(schema, k))) throw new UnreadableSchema();
}

function alternatives(schema: unknown): Alternative[] {
  if (schema === true || schema === undefined) return alternatives({});
  if (schema === false) return [];
  readable(schema);
  const branches = schema.anyOf ?? schema.oneOf;
  if (branches !== undefined) {
    const beside = Object.keys(schema).filter((k) => !NOTES.has(k));
    if (beside.length !== 1 || !Array.isArray(branches)) throw new UnreadableSchema();
    return branches.flatMap(alternatives);
  }
  const { type } = schema;
  const types: unknown[] = type === undefined ? [...TYPES] : Array.isArray(type) ? type : [type];
  if (!types.every((t) => t === 'integer' || (TYPES as readonly unknown[]).includes(t))) throw new UnreadableSchema();
  if (schema.enum !== undefined && !Array.isArray(schema.enum)) throw new UnreadableSchema();
  let values = schema.enum as unknown[] | undefined;
  if (Object.hasOwn(schema, 'const')) values = (values ?? [schema.const]).filter((v) => same(v, schema.const));
  return (types as string[]).flatMap((t): Alternative[] => {
    if (values === undefined) return [{ type: t, schema }];
    const own = values.filter((v) => (t === 'integer' ? Number.isInteger(v) : typeOf(v) === t));
    return own.length === 0 ? [] : [{ type: t, values: own, schema }];
  });
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Keywords that say which types and values a schema takes. */
const LIMITS = ['type', 'enum', 'const', 'anyOf', 'oneOf', 'items', 'properties', 'required', 'additionalProperties', ...NOT_READ];
const takesAnything = (schema: unknown): boolean =>
  schema === undefined || schema === true || (isRecord(schema) && !LIMITS.some((k) => Object.hasOwn(schema, k)));

/** Whether `server` takes every value `offered` allows, as far as types and enum values say. */
export function takes(server: unknown, offered: unknown): boolean {
  if (takesAnything(server)) return true;
  const has = alternatives(server);
  return alternatives(offered).every((o) =>
    o.values === undefined
      ? has.some((s) => covers(s, o))
      : o.values.every((v) => has.some((s) => covers(s, { ...o, values: [v] }))),
  );
}

function covers(server: Alternative, offered: Alternative): boolean {
  if (server.type !== offered.type && !(server.type === 'number' && offered.type === 'integer')) return false;
  if (offered.values !== undefined) {
    // A list or an object given as a fixed value is taken only by the same fixed value or by a type with no detail.
    if (server.values !== undefined) return offered.values.every((v) => server.values?.some((w) => same(v, w)));
    return !['array', 'object'].includes(offered.type) || !['items', 'properties', 'required', 'additionalProperties'].some((k) => Object.hasOwn(server.schema, k));
  }
  if (server.values !== undefined) return false;
  if (offered.type === 'array') return takes(server.schema.items, offered.schema.items);
  if (offered.type === 'object') return takesObject(server.schema, offered.schema);
  return true;
}

/** The properties and the required names of an object's schema. */
export function objectParts(schema: Readonly<Record<string, unknown>>): { readonly properties: Readonly<Record<string, unknown>>; readonly required: readonly unknown[] } {
  const { properties = {}, required = [] } = schema;
  if (!isRecord(properties) || !Array.isArray(required)) throw new UnreadableSchema();
  return { properties, required };
}

function takesObject(server: Readonly<Record<string, unknown>>, offered: Readonly<Record<string, unknown>>): boolean {
  const s = objectParts(server);
  const o = objectParts(offered);
  if (!s.required.every((name) => o.required.includes(name))) return false;
  const own = (properties: Readonly<Record<string, unknown>>, name: string, rest: unknown): unknown => (Object.hasOwn(properties, name) ? properties[name] : rest);
  const names = new Set([...Object.keys(s.properties), ...Object.keys(o.properties)]);
  for (const name of names) {
    if (!takes(own(s.properties, name, server.additionalProperties), own(o.properties, name, offered.additionalProperties))) return false;
  }
  return takes(server.additionalProperties, offered.additionalProperties);
}
