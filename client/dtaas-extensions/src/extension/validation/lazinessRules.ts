import { isLazyComponent, isLazyLoader } from '../lazy';
import {
  entries,
  entryLabel,
  type ListSpec,
  listSpec,
  type UntypedExtension,
  visualisationOf,
} from './validationUtils';

/** Lists whose entries must load their code lazily, and how to tell. */
interface LazinessRule {
  readonly lists: readonly string[];
  readonly property: string;
  readonly isLazy: (value: unknown) => boolean;
  readonly problem: string;
}

const LAZINESS_RULES: readonly LazinessRule[] = [
  {
    lists: ['routes', 'digitalTwinTabs', 'assetPreviews'],
    property: 'element',
    isLazy: isLazyComponent,
    problem: 'element must be a React.lazy component',
  },
  {
    lists: [
      'visualisation.converters',
      'visualisation.fieldKernels',
      'visualisation.substrates',
    ],
    property: 'load',
    isLazy: isLazyLoader,
    problem: 'load must be a zero-argument function returning import()',
  },
];

const checkEntries = (
  ext: UntypedExtension,
  spec: ListSpec,
  rule: LazinessRule,
): string[] =>
  entries(spec.pick(ext))
    .filter((entry) => !rule.isLazy(entry.item[rule.property]))
    .map((entry) => `${entryLabel(spec, entry)}: ${rule.problem}`);

const checkRule = (ext: UntypedExtension, rule: LazinessRule): string[] =>
  rule.lists.flatMap((label) => checkEntries(ext, listSpec(label), rule));

const checkInspectorPanel = (ext: UntypedExtension): string[] => {
  const panel = visualisationOf(ext)?.inspectorPanel;
  return panel === undefined || isLazyComponent(panel)
    ? []
    : ['visualisation.inspectorPanel must be a React.lazy component'];
};

/** Heavy code stays out of the host's entry chunk (goal 4). */
const checkLaziness = (ext: UntypedExtension): string[] => [
  ...LAZINESS_RULES.flatMap((rule) => checkRule(ext, rule)),
  ...checkInspectorPanel(ext),
];

export default checkLaziness;
