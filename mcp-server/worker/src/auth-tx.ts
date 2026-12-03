/**
 * The pending authorization ("tx") that rides along while someone signs in.
 *
 * Signing in may leave mcp.favcircles.com and come back (Google goes through
 * the Firebase sign-in page on circles-app-83b67.firebaseapp.com, Facebook
 * through facebook.com), so the original MCP OAuth request — client_id,
 * redirect_uri, state, scope, PKCE challenge + method, resource — travels as a
 * signed, expiring token instead of an editable form field:
 *
 *   - signed HS256 with a key DERIVED from FAVCIRCLES_JWT_SECRET (never the
 *     secret itself, which the backend also verifies app tokens with), with
 *     its own audience and type, so it can never pass as any other token;
 *   - expires after TX_TTL_SECONDS;
 *   - carries a nonce that must match the __Host- cookie set when the consent
 *     page was shown. The social return leg requires that match, so a link
 *     that skips the "X is requesting access" page can't finish a sign-in
 *     in someone else's browser.
 *
 * Stateless on purpose: a KV read right after the Google round trip can miss
 * the write (KV is eventually consistent across locations).
 */

import { SignJWT, jwtVerify } from "jose";
import type { AuthRequest } from "@cloudflare/workers-oauth-provider";

export const TX_TTL_SECONDS = 30 * 60;
export const TX_COOKIE = "__Host-fc_authtx";
const TX_AUDIENCE = "favcircles-mcp-authorize";
const TX_TYPE = "fc-authtx+jwt";
const KEY_LABEL = "favcircles-mcp/authorize-tx/v1";

export interface AuthTx {
  /** The original MCP OAuth authorization request, unchanged. */
  req: AuthRequest;
  /** Browser-binding nonce; equals the TX_COOKIE value of the browser that saw the consent page. */
  nonce: string;
}

export class TxError extends Error {
  constructor(public reason: "missing" | "invalid" | "expired") {
    super(reason);
    this.name = "TxError";
  }
}

async function txKey(secret: string): Promise<Uint8Array> {
  if (!secret) throw new Error("FAVCIRCLES_JWT_SECRET is not set");
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(KEY_LABEL)));
}

export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const NONCE_RE = /^[A-Za-z0-9_-]{43}$/;
export const isNonce = (v: string | null | undefined): v is string => !!v && NONCE_RE.test(v);

export async function signTx(tx: AuthTx, secret: string): Promise<string> {
  return new SignJWT({ req: tx.req as unknown as Record<string, unknown>, n: tx.nonce })
    .setProtectedHeader({ alg: "HS256", typ: TX_TYPE })
    .setAudience(TX_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${TX_TTL_SECONDS}s`)
    .sign(await txKey(secret));
}

export async function verifyTx(token: string, secret: string): Promise<AuthTx> {
  if (!token) throw new TxError("missing");
  try {
    const { payload, protectedHeader } = await jwtVerify(token, await txKey(secret), {
      algorithms: ["HS256"],
      audience: TX_AUDIENCE,
      typ: TX_TYPE,
    });
    void protectedHeader;
    const req = payload.req as AuthRequest | undefined;
    const nonce = payload.n;
    if (!req || typeof req.clientId !== "string" || typeof req.redirectUri !== "string" || !isNonce(nonce as string)) {
      throw new TxError("invalid");
    }
    return { req, nonce: nonce as string };
  } catch (e) {
    if (e instanceof TxError) throw e;
    if ((e as { code?: string })?.code === "ERR_JWT_EXPIRED") throw new TxError("expired");
    throw new TxError("invalid");
  }
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function txCookie(nonce: string): string {
  // Lax: sent on the top-level GET back from Google/Facebook and on our own
  // same-origin POST. __Host-: Secure, Path=/, no Domain — this host only.
  return `${TX_COOKIE}=${nonce}; Path=/; Max-Age=${TX_TTL_SECONDS}; Secure; HttpOnly; SameSite=Lax`;
}

/** Equal-time string compare for the nonce check. */
export function sameNonce(a: string | null, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * One structured log line per sign-in step (Workers observability). Never
 * pass tokens, passwords, codes or email addresses here.
 */
export function logAuth(step: string, fields: Record<string, string | number | boolean | undefined>): void {
  console.log(JSON.stringify({ evt: "mcp_auth", step, ...fields }));
}
