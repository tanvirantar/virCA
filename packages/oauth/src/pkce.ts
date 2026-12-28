import crypto from 'node:crypto';
export function randomString(length = 64): string { return crypto.randomBytes(Math.ceil(length / 2)).toString('hex').slice(0, length); }
export function generateCodeVerifier(): string { return randomString(64); }
export function generateCodeChallenge(verifier: string): string { return crypto.createHash('sha256').update(verifier).digest('base64url'); }
export function generateState(): string { return randomString(32); }
