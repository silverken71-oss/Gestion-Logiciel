/**
 * Types Web Crypto globaux attendus par les déclarations de `@peculiar/x509` (le projet n'inclut
 * pas la bibliothèque DOM) : alias vers ceux de Node.
 */
import type { webcrypto } from 'node:crypto';

declare global {
  type CryptoKey = webcrypto.CryptoKey;
  type CryptoKeyPair = webcrypto.CryptoKeyPair;
  type Crypto = webcrypto.Crypto;
  type Algorithm = webcrypto.Algorithm;
  type EcdsaParams = webcrypto.EcdsaParams;
  type BufferSource = webcrypto.BufferSource;
  type KeyUsage = webcrypto.KeyUsage;
  type JsonWebKey = webcrypto.JsonWebKey;
}
