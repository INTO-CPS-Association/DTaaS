import { API_VERSION } from './constants';
import { checkIdentity, checkShapes } from './validation/identityRules';
import checkRequiredFields from './validation/fieldRules';
import checkLaziness from './validation/lazinessRules';
import {
  checkDetect,
  checkSubstrates,
  checkUniqueness,
} from './validation/contributionRules';
import checkNavigation, { checkRoutes } from './validation/navigationRules';
import checkServices from './validation/serviceRules';
import {
  printable,
  isObject,
  type UntypedExtension,
} from './validation/validationUtils';

export interface ValidationResult {
  readonly valid: boolean;
  readonly errors: string[];
}

export interface ValidateOptions {
  /**
   * Ids the host already uses, such as the first segments of its own routes.
   * The host owns this list, so the package only checks the shape of an id
   * and defaults to no reserved ids.
   */
  readonly reservedIds?: readonly string[];
  /** The API version the host implements; defaults to `API_VERSION`. */
  readonly hostApiVersion?: string;
}

const runRules = (
  ext: UntypedExtension,
  options: ValidateOptions,
): string[] => [
  ...checkIdentity(
    ext,
    options.reservedIds ?? [],
    options.hostApiVersion ?? API_VERSION,
  ),
  ...checkShapes(ext),
  ...checkRequiredFields(ext),
  ...checkLaziness(ext),
  ...checkUniqueness(ext),
  ...checkNavigation(ext),
  ...checkRoutes(ext),
  ...checkSubstrates(ext),
  ...checkServices(ext),
  ...checkDetect(ext),
];

const resultOf = (errors: string[]): ValidationResult => ({
  valid: errors.length === 0,
  errors,
});

const reasonOf = (error: unknown) =>
  error instanceof Error ? error.message : printable(error);

/**
 * Checks one extension against the contract. Never throws, so the host can
 * disable a broken extension instead of failing to start. Rules that span
 * several extensions (duplicate ids across kits) belong to the host.
 */
const validateExtension = (
  ext: unknown,
  options: ValidateOptions = {},
): ValidationResult => {
  if (!isObject(ext)) return resultOf(['extension must be an object']);
  try {
    return resultOf(runRules(ext, options));
  } catch (error) {
    // Getters and proxies can throw; the host must still get a result.
    return resultOf([`extension could not be read: ${reasonOf(error)}`]);
  }
};

export default validateExtension;
