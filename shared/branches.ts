export const SCPL_BRANCHES = [
  "Aptos",
  "Boulder Creek",
  "Branciforte",
  "Capitola",
  "Downtown",
  "Felton",
  "Garfield Park",
  "La Selva Beach",
  "Live Oak",
  "Scotts Valley",
] as const;

export type BranchName = (typeof SCPL_BRANCHES)[number];

const BRANCH_SET: ReadonlySet<string> = new Set(SCPL_BRANCHES);

export function isBranchName(value: string): value is BranchName {
  return BRANCH_SET.has(value);
}
