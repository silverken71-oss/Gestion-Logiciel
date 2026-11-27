/**
 * `tsyringe` (injection de dépendances interne de `@peculiar/x509`) exige une API `Reflect`
 * métadonnées au chargement. Le paquet `reflect-metadata` n'étant pas dans la liste fermée des
 * dépendances, ce module en fournit le strict nécessaire (`defineMetadata`, `getMetadata`,
 * `getOwnMetadata`). À importer AVANT `@peculiar/x509`.
 */
type Store = Map<unknown, Map<string | symbol | undefined, unknown>>;

const metadata = new WeakMap<object, Store>();

interface ReflectWithMetadata {
  defineMetadata?: (key: unknown, value: unknown, target: object, prop?: string | symbol) => void;
  getOwnMetadata?: (key: unknown, target: object, prop?: string | symbol) => unknown;
  getMetadata?: (key: unknown, target: object, prop?: string | symbol) => unknown;
}

const R = Reflect as typeof Reflect & ReflectWithMetadata;

if (!R.getMetadata) {
  R.defineMetadata = (key, value, target, prop) => {
    let store = metadata.get(target);
    if (!store)
      metadata.set(target, (store = new Map<unknown, Map<string | symbol | undefined, unknown>>()));
    let byProp = store.get(key);
    if (!byProp) store.set(key, (byProp = new Map<string | symbol | undefined, unknown>()));
    byProp.set(prop, value);
  };
  R.getOwnMetadata = (key, target, prop) => metadata.get(target)?.get(key)?.get(prop);
  R.getMetadata = (key, target, prop) => {
    for (let o: object | null = target; o; o = Object.getPrototypeOf(o) as object | null) {
      const store = metadata.get(o)?.get(key);
      if (store?.has(prop)) return store.get(prop);
    }
    return undefined;
  };
}

export {};
