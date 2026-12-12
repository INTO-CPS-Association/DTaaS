/**
 * An extension, or one of its entries, before validation: plain data whose
 * fields have no known type yet, because kits may be plain JavaScript.
 */
export type UntypedExtension = Record<string, unknown>;

/** Valid extension id format: starts with lowercase, lowercase/digits/hyphens. */
export const ID_PATTERN = /^[a-z][a-z0-9-]*$/;

export const isObject = (value: unknown): value is UntypedExtension =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** An object item of a contribution list, with its index in that list. */
export interface Entry {
  readonly item: UntypedExtension;
  readonly index: number;
}

export const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value !== '';

/** Whether the extension's id is a string in the `ID_PATTERN` format. */
export const hasValidId = (
  ext: UntypedExtension,
): ext is UntypedExtension & { id: string } =>
  typeof ext.id === 'string' && ID_PATTERN.test(ext.id);

const entryOf = (item: unknown, index: number): Entry[] =>
  isObject(item) ? [{ item, index }] : [];

/** The object items of a list; non-objects are reported by `checkShapes`. */
export const entries = (value: unknown): Entry[] =>
  Array.isArray(value)
    ? value.flatMap((item, index) => entryOf(item, index))
    : [];

export const visualisationOf = (
  ext: UntypedExtension,
): UntypedExtension | undefined =>
  isObject(ext.visualisation) ? ext.visualisation : undefined;

type TypeName =
  | 'string'
  | 'number'
  | 'boolean'
  | 'bigint'
  | 'symbol'
  | 'undefined'
  | 'function'
  | 'object';

const PRINTERS: Readonly<Record<TypeName, (value: unknown) => string>> = {
  string: String,
  number: String,
  boolean: String,
  bigint: String,
  symbol: (value) => (value as symbol).description ?? 'symbol',
  undefined: () => '',
  function: () => '[function]',
  object: (value) => (value === null ? '' : '[object]'),
};

/**
 * Printable form of an identifier for an error message. Only primitives are
 * printed. An object or a function prints as a fixed word, because its own
 * `toString` may throw or print `[object Object]`.
 */
export const printable = (value: unknown): string =>
  PRINTERS[typeof value](value);

export type FieldKind = 'string' | 'function' | 'array';

/** A contribution list, the property that identifies its entries, and its required fields. */
export interface ListSpec {
  readonly label: string;
  readonly key: string;
  readonly fields: Readonly<Record<string, FieldKind>>;
  pick(ext: UntypedExtension): unknown;
}

const topLevel = (
  name: string,
  key: string,
  fields: ListSpec['fields'],
): ListSpec => ({ label: name, key, fields, pick: (ext) => ext[name] });

const nested = (
  name: string,
  key: string,
  fields: ListSpec['fields'],
): ListSpec => ({
  label: `visualisation.${name}`,
  key,
  fields,
  pick: (ext) => visualisationOf(ext)?.[name],
});

export const LIST_SPECS: readonly ListSpec[] = [
  topLevel('routes', 'path', { path: 'string' }),
  topLevel('navigation', 'path', { label: 'string', path: 'string' }),
  topLevel('digitalTwinTabs', 'id', {
    id: 'string',
    label: 'string',
    applies: 'function',
  }),
  topLevel('assetPreviews', 'id', { id: 'string' }),
  topLevel('provides', 'id', { id: 'string', create: 'function' }),
  nested('anchorKinds', 'kind', {
    kind: 'string',
    substrates: 'array',
    resolve: 'function',
  }),
  nested('converters', 'id', { id: 'string', from: 'array', to: 'string' }),
  nested('presets', 'id', { id: 'string', substrate: 'string' }),
  nested('scopes', 'id', { id: 'string', label: 'string', group: 'function' }),
  nested('fieldKernels', 'id', { id: 'string' }),
  nested('substrates', 'id', { id: 'string', supports: 'array' }),
];

export const listSpec = (label: string): ListSpec =>
  LIST_SPECS.find((spec) => spec.label === label) as ListSpec;

/** E.g. `routes[1] "detail"`. */
export const entryLabel = (spec: ListSpec, { item, index }: Entry) =>
  `${spec.label}[${index}] "${printable(item[spec.key])}"`;
