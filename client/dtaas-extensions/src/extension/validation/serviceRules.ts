import {
  entries,
  isNonEmptyString,
  printable,
  type UntypedExtension,
} from './validationUtils';

/** A provided service is named after its extension, as `<id>.<name>`. */
const foreignServices = (ext: UntypedExtension): string[] =>
  entries(ext.provides)
    .filter(
      ({ item }) => !printable(item.id).startsWith(`${printable(ext.id)}.`),
    )
    .map(
      ({ item, index }) =>
        `provides[${index}] "${printable(item.id)}": id must start with "${printable(ext.id)}."`,
    );

const isServiceIdList = (value: unknown) =>
  Array.isArray(value) && value.every(isNonEmptyString);

const badRequirements = (ext: UntypedExtension): string[] =>
  ext.requires === undefined || isServiceIdList(ext.requires)
    ? []
    : ['requires must be an array of service ids'];

/** What an extension offers to the others and what it needs from them. */
const checkServices = (ext: UntypedExtension): string[] => [
  ...foreignServices(ext),
  ...badRequirements(ext),
];

export default checkServices;
