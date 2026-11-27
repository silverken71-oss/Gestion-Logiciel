import { describe, expect, it } from 'vitest';
import { SW_POLICY_NAME, SW_URL, swScriptUrl } from './register-sw.js';

function fakeTrustedTypes() {
  const created: string[] = [];
  return {
    created,
    api: {
      createPolicy: (name: string, rules: { createScriptURL: (input: string) => string }) => {
        created.push(name);
        return { createScriptURL: (input: string) => ({ trusted: rules.createScriptURL(input) }) };
      },
    },
  };
}

describe('politique Trusted Types du service worker', () => {
  it('crée la politique gs-sw et ne produit que l’URL /sw.js', () => {
    const { api, created } = fakeTrustedTypes();
    expect(swScriptUrl(api)).toEqual({ trusted: SW_URL });
    expect(created).toEqual([SW_POLICY_NAME]);
    expect(SW_POLICY_NAME).toBe('gs-sw');
  });

  it('refuse toute autre URL', () => {
    let rules: { createScriptURL: (input: string) => string } | undefined;
    swScriptUrl({
      createPolicy: (_n, r) => {
        rules = r;
        return { createScriptURL: (i: string) => r.createScriptURL(i) };
      },
    });
    expect(() => rules!.createScriptURL('/evil.js')).toThrow();
    expect(() => rules!.createScriptURL('https://x/sw.js')).toThrow();
    expect(rules!.createScriptURL('/sw.js')).toBe('/sw.js');
  });

  it('retombe sur la chaîne sans Trusted Types', () => {
    expect(swScriptUrl(undefined as never)).toBe(SW_URL);
  });
});
