import { API_MAJOR } from '../constants';
import { isApiRange, satisfiesApiRange } from '../apiRange';
import {
  hasValidId,
  ID_PATTERN,
  isNonEmptyString,
  isObject,
  LIST_SPECS,
  type ListSpec,
  type UntypedExtension,
  visualisationOf,
} from './validationUtils';

const checkId = (
  ext: UntypedExtension,
  reservedIds: readonly string[],
): string[] => {
  if (!hasValidId(ext)) {
    return [`id must be a string matching ${ID_PATTERN.source}`];
  }
  return reservedIds.includes(ext.id)
    ? [`id "${ext.id}" is reserved by the host`]
    : [];
};

const hostApiProblem = (apiRange: string, hostApiVersion: string): string[] =>
  satisfiesApiRange(hostApiVersion, apiRange)
    ? []
    : [
        `apiRange "${apiRange}" does not include this host's API ${hostApiVersion}`,
      ];

/** The declared API range, which the host's API version must satisfy. */
const checkApiRange = (
  ext: UntypedExtension,
  hostApiVersion: string,
): string[] => {
  if (ext.apiRange === undefined) return [];
  return isApiRange(ext.apiRange)
    ? hostApiProblem(ext.apiRange, hostApiVersion)
    : ['apiRange must be a version range such as "^0.2"'];
};

/** id, name, version, sdk major and API range. */
export const checkIdentity = (
  ext: UntypedExtension,
  reservedIds: readonly string[],
  hostApiVersion: string,
): string[] => [
  ...checkId(ext, reservedIds),
  ...['name', 'version']
    .filter((key) => !isNonEmptyString(ext[key]))
    .map((key) => `${key} must be a non-empty string`),
  ...(ext.sdk === API_MAJOR ? [] : [`sdk must be ${API_MAJOR}`]),
  ...checkApiRange(ext, hostApiVersion),
];

const nonObjectItems = (label: string, items: unknown[]): string[] =>
  items.flatMap((item, i) =>
    isObject(item) ? [] : [`${label}[${i}] must be an object`],
  );

const visualisationShape = (ext: UntypedExtension): string[] =>
  ext.visualisation === undefined || visualisationOf(ext)
    ? []
    : ['visualisation must be an object'];

const listShape = (ext: UntypedExtension, spec: ListSpec): string[] => {
  const value = spec.pick(ext);
  if (Array.isArray(value)) return nonObjectItems(spec.label, value);
  return value === undefined ? [] : [`${spec.label} must be an array`];
};

/** Contribution containers and their items have the right JavaScript type. */
export const checkShapes = (ext: UntypedExtension): string[] => [
  ...visualisationShape(ext),
  ...LIST_SPECS.flatMap((spec) => listShape(ext, spec)),
];
