// mammoth reads the first target of a relationship type that exists, so two different parts
// that both exist make the part it reads depend on their order alone.
export const hasRivalTargets = (targets: string[], exists: (path: string) => boolean): boolean =>
  new Set(targets.filter(exists)).size > 1;
