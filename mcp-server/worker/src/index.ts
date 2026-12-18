/**
 * FavCircles remote MCP server — Cloudflare Worker (Phases 3–4 of MCP_HANDOFF.md).
 *
 * Transport: Streamable HTTP at /mcp (agents SDK createMcpHandler; the
 * deprecated HTTP+SSE transport is intentionally not served).
 *
 * Two ways to authenticate at /mcp, checked in order:
 *   1. Pre-issued FavCircles JWT (aud = MCP_AUDIENCE) — validated here with
 *      jose, forwarded to the backend which re-verifies and scopes (Phase 2/3
 *      model; used by dev tooling and the smoke tests).
 *   2. OAuth 2.1 + PKCE (Phase 4) — workers-oauth-provider acts as the
 *      authorization server (/authorize, /token, /register with DCR and exact
 *      redirect_uri validation). The /authorize UI bridges FavCircles login.
 *      Provider-issued tokens resolve to props {userId, email}; each API call
 *      then mints a short-lived backend JWT for that user.
 *
 * RFC 9728: /.well-known/oauth-protected-resource advertises this resource and
 * its authorization server; 401s carry a WWW-Authenticate pointer to it.
 * HTTPS-only: plaintext requests are 301-redirected.
 */

import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp";
import { SignJWT } from "jose";
import { AuthError, AuthInfo, DEFAULT_AUDIENCE, verifyBearer } from "./auth";
import { authDefaultHandler } from "./oauth-ui";
import { buildServer } from "./tools";
import { buildPublicServer } from "./public-info";

interface Env {
  FAVCIRCLES_JWT_SECRET: string; // wrangler secret
  MCP_AUDIENCE?: string;
  FAVCIRCLES_API?: string;
  OAUTH_KV: KVNamespace;
}

/** Scopes advertised to clients (ChatGPT requests scopes_supported by default). */
const SCOPES_SUPPORTED = ["favcircles:read", "favcircles:write"];

/**
 * The one canonical resource every OAuth token is bound to (RFC 8707). It must
 * equal what existing grants carry: on 2026-12-03 every stored grant (Claude,
 * ChatGPT, and the rest) was bound to exactly this, so the 0.8 -> 1.x upgrade
 * signs no one out. Never change it without re-reading the library's
 * docs/migration-1.x.md "Match the resource your existing grants carry".
 */
const CANONICAL_RESOURCE = "https://mcp.favcircles.com/mcp";

function resourceMetadata(origin: string, resource: string): Response {
  return Response.json(
    {
      resource,
      authorization_servers: [origin],
      scopes_supported: SCOPES_SUPPORTED,
      bearer_methods_supported: ["header"],
      resource_name: "FavCircles MCP Server",
    },
    { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "max-age=3600" } }
  );
}

/** The OAuth-token path: props {userId, email} -> short-lived backend JWT -> tools. */
const oauthApiHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const props = (ctx as any).props as { userId?: string; email?: string; authAt?: number; scope?: string[] } | undefined;
    if (!props?.userId) {
      return Response.json({ error: "invalid_token", error_description: "Grant has no user." }, { status: 401 });
    }
    // Mint a short-lived backend token for this user — the backend re-verifies
    // and scopes every query to it. The OAuth access token itself never
    // reaches the backend. `src` marks it as a connector token (it can't be
    // refreshed into an app session) and `gat` is when the person approved the
    // connection, so a password change ends it (backend services/sessionToken).
    const backendToken = await new SignJWT({ uid: props.userId, email: props.email, src: "mcp", ...(props.authAt ? { gat: props.authAt } : {}) })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("15m")
      .sign(new TextEncoder().encode(env.FAVCIRCLES_JWT_SECRET));

    // A connection granted only favcircles:read may not change anything.
    // Connections from before scopes were recorded keep what they had.
    const scope = Array.isArray(props.scope) ? props.scope : [];
    const readOnly = scope.includes("favcircles:read") && !scope.includes("favcircles:write");
    const auth: AuthInfo = { userId: props.userId, email: props.email, token: backendToken, readOnly };
    const handler = createMcpHandler(buildServer(auth, env.FAVCIRCLES_API), { route: "/mcp" });
    return handler(request, env, ctx);
  },
};

const oauthProvider = new OAuthProvider({
  apiRoute: "/mcp",
  apiHandler: oauthApiHandler as any,
  defaultHandler: authDefaultHandler as any,
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/token",
  clientRegistrationEndpoint: "/register",
  scopesSupported: SCOPES_SUPPORTED,
  // CIMD (client_id as an HTTPS metadata URL) — ChatGPT's preferred
  // registration method; DCR at /register remains available for Claude.
  clientIdMetadataDocumentEnabled: true,
  // 1.x: one canonical resource (replaces 0.x's resourceMatchOriginOnly).
  // Also what makes ChatGPT's private_key_jwt client authentication work:
  // 0.8 accepted that method in a CIMD document but then demanded a
  // client_secret at /token ("missing client_secret"), so ChatGPT could
  // never finish connecting (2026-12-03).
  resourceMetadata: {
    resource: CANONICAL_RESOURCE,
    bearer_methods_supported: ["header"],
    resource_name: "FavCircles MCP Server",
  },
});

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // HTTPS-only (Phase 4): never serve plaintext — redirect and let HSTS pin it.
    // (Skipped for localhost so `wrangler dev` stays testable over http.)
    // Note: workerd's URL.hostname can include the port — strip it before comparing.
    const host = url.hostname.split(":")[0];
    const isLocalDev = host === "localhost" || host === "127.0.0.1" || host === "::1";
    if (url.protocol === "http:" && !isLocalDev) {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }

    // RFC 9728, both discovery forms. Both name the canonical /mcp resource:
    // tokens are bound to it exactly, so a client told "the origin" here would
    // ask for tokens the provider refuses.
    if (url.pathname === "/.well-known/oauth-protected-resource") {
      return resourceMetadata(url.origin, `${url.origin}/mcp`);
    }
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp") {
      return resourceMetadata(url.origin, `${url.origin}/mcp`);
    }

    // OpenAI plugin directory domain verification: the portal gives a token
    // and reads it back from here as plain text (nothing else in the body).
    //   npx wrangler secret put OPENAI_APPS_CHALLENGE
    if (url.pathname === "/.well-known/openai-apps-challenge") {
      const token = (env as any).OPENAI_APPS_CHALLENGE as string | undefined;
      if (!token) return new Response("Not found", { status: 404 });
      return new Response(token, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }

    if (url.pathname === "/" || url.pathname === "/health") {
      return Response.json({ ok: true, service: "favcircles-mcp", transport: "streamable-http", endpoint: "/mcp", publicEndpoint: "/public/mcp" });
    }

    // No-login server (Wes, 2026-11-22): only about_favcircles, getting_started,
    // widgets_overview and for_store_owners. Separate from /mcp on purpose —
    // /mcp must keep answering 401 without a token so ChatGPT and Claude start
    // their connect flow (the same four tools are on /mcp too).
    if (url.pathname === "/public/mcp") {
      const handler = createMcpHandler(buildPublicServer(), { route: "/public/mcp", corsOptions: { origin: "*" } } as any);
      return handler(request, env, ctx);
    }

    // Fast path: pre-issued FavCircles JWT with the right audience.
    if (url.pathname === "/mcp") {
      const header = request.headers.get("authorization");
      if (header) {
        try {
          const auth = await verifyBearer(header, env.FAVCIRCLES_JWT_SECRET, env.MCP_AUDIENCE || DEFAULT_AUDIENCE);
          const handler = createMcpHandler(buildServer(auth, env.FAVCIRCLES_API), { route: "/mcp" });
          return handler(request, env, ctx);
        } catch (e) {
          // Not a FavCircles JWT (or invalid) — fall through to the OAuth
          // provider, which validates its own tokens and emits the 401.
          if (!(e instanceof AuthError)) throw e;
        }
      }
    }

    // Everything else: OAuth provider (authorize/token/register + AS metadata
    // + /mcp with provider-issued tokens). Its 401s must point clients at the
    // protected-resource metadata (RFC 9728 §5.1).
    const res = await oauthProvider.fetch(request, env as any, ctx);
    if (res.status === 401 && !res.headers.has("WWW-Authenticate")) {
      const withHeader = new Response(res.body, res);
      withHeader.headers.set(
        "WWW-Authenticate",
        `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource/mcp"`
      );
      return withHeader;
    }
    return res;
  },
};
