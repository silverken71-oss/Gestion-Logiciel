/**
 * À importer EN PREMIER dans `main.tsx` : la CSP impose Trusted Types, et zod sonde sinon
 * `new Function` (compilation JIT) dès la construction des schémas, ce qui lève une violation.
 */
import { z } from 'zod';

z.config({ jitless: true });
