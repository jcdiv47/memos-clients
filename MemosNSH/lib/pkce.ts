// PKCE (RFC 7636) for signing in with an identity provider: a random verifier the app keeps, and its SHA-256
// challenge, which goes in the authorization URL.

import { createHash, randomBytes } from "crypto";

function base64Url(base64: string): string {
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A random string of `bytes` bytes, URL-safe (a PKCE verifier, an OAuth `state`). */
export function randomToken(bytes = 32): string {
  return base64Url(Buffer.from(randomBytes(bytes)).toString("base64"));
}

/** The S256 challenge of `verifier`. */
export function pkceChallenge(verifier: string): string {
  return base64Url(createHash("sha256").update(verifier).digest("base64"));
}
