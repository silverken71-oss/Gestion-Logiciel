/** Concatène des classes CSS en ignorant les valeurs fausses. */
export function cx(...classes: ReadonlyArray<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}
