// Not "server-only"-guarded: scripts/seed-sandbox.ts imports this module
// through plain tsx (no bundler), and that package hard-throws outside a
// bundler context. Safe without the guard because nothing under app/**
// with "use client" imports lib/photon/* (verified by grep) — the actual
// protection against secrets in a client bundle is that fact, not this flag.
import { ClientError, GraphQLClient } from "graphql-request";

/**
 * Low-level Photon Health API client: OAuth2 client-credentials token
 * exchange (with in-memory caching) plus a thin GraphQL request wrapper.
 *
 * Everything in this file was verified against Photon's *sandbox* (Neutron)
 * environment via a live token exchange + GraphQL introspection query run
 * against both `api.neutron.health/graphql` and
 * `clinical-api.neutron.health/graphql` while building this client — not
 * just transcribed from docs. Endpoint URLs and the client-credentials grant
 * shape match the docs; the confirmed token scope for our M2M client came
 * back as:
 *
 *   read:patient write:patient read:prescription read:order write:order
 *   write:invite read:invite read:organization
 *
 * Note there is no `write:prescription` in that list — this is the live
 * confirmation of the docs' "M2M tokens can't create prescriptions" gotcha,
 * not just a doc claim. See createPrescription() in ./api.ts.
 */

export type PhotonEnvironment = "sandbox" | "production";

/**
 * Which of Photon's two GraphQL domains to call. Per the docs (and
 * confirmed via introspection while building this client), functionality is
 * split: patient/prescription/order CRUD lives on the `api` domain, while
 * `prescriptionScreen` (drug/allergen interaction screening) and a few
 * clinical-only queries live on the `clinical` domain. Both domains also
 * expose overlapping operations (e.g. both have `createPatient`, though with
 * different argument shapes) — prefer `api` unless a specific operation is
 * only confirmed on `clinical`.
 */
export type PhotonDomain = "api" | "clinical";

interface PhotonEnvironmentConfig {
  tokenEndpoint: string;
  /** `audience` value required by the client-credentials token request. */
  audience: string;
  graphqlEndpoints: Record<PhotonDomain, string>;
}

const ENV_CONFIG: Record<PhotonEnvironment, PhotonEnvironmentConfig> = {
  sandbox: {
    tokenEndpoint: "https://auth.neutron.health/oauth/token",
    audience: "https://api.neutron.health",
    graphqlEndpoints: {
      api: "https://api.neutron.health/graphql",
      clinical: "https://clinical-api.neutron.health/graphql",
    },
  },
  production: {
    tokenEndpoint: "https://auth.photon.health/oauth/token",
    audience: "https://api.photon.health",
    graphqlEndpoints: {
      api: "https://api.photon.health/graphql",
      clinical: "https://clinical-api.photon.health/graphql",
    },
  },
};

/** Defaults to "sandbox" (Neutron) — set PHOTON_ENV=production to switch. */
export function resolvePhotonEnvironment(): PhotonEnvironment {
  return process.env.PHOTON_ENV?.trim().toLowerCase() === "production" ? "production" : "sandbox";
}

function getEnvConfig(): PhotonEnvironmentConfig {
  return ENV_CONFIG[resolvePhotonEnvironment()];
}

/** Raised when required env vars (credentials) are missing. Distinct from
 *  auth failures so misconfiguration is never confused with a live 401. */
export class PhotonConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotonConfigError";
  }
}

/** Raised when the OAuth2 client-credentials token exchange itself fails
 *  (network error, non-2xx, or a malformed token response). */
export class PhotonAuthError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PhotonAuthError";
  }
}

/** Raised when a GraphQL call returns `errors[]`. Wraps the underlying
 *  graphql-request ClientError so callers get typed access to the GraphQL
 *  error list instead of a generic thrown Error. */
export class PhotonGraphQLError extends Error {
  readonly domain: PhotonDomain;
  readonly graphQLErrors: ReadonlyArray<{ message: string; extensions?: Record<string, unknown> }>;
  /**
   * Whatever `data` Photon returned alongside `errors`, if any. GraphQL's
   * null-propagation rules mean a single bad field deep in a response (e.g.
   * a non-null field that a resolver returned null for — confirmed to
   * happen live against the sandbox `medications` catalog; see
   * searchMedications() in ./api.ts) nulls out just the nearest nullable
   * ancestor, not necessarily the whole response. graphql-request throws on
   * any non-empty `errors[]` regardless, which discards a response that may
   * still be mostly usable — this field lets a caller opt into recovering
   * it instead of just losing the request entirely. Untyped (`unknown`)
   * because its shape is whatever the specific query's response shape is.
   */
  readonly rawData: unknown;
  /** The underlying HTTP status graphql-request saw (error.response.status),
   *  surfaced so the debug trace UI can show a real status code next to each
   *  API call, not just a pass/fail icon. */
  readonly statusCode?: number;

  constructor(
    message: string,
    domain: PhotonDomain,
    graphQLErrors: ReadonlyArray<{ message: string; extensions?: Record<string, unknown> }>,
    options?: { cause?: unknown; rawData?: unknown; statusCode?: number }
  ) {
    super(message, options);
    this.name = "PhotonGraphQLError";
    this.domain = domain;
    this.graphQLErrors = graphQLErrors;
    this.rawData = options?.rawData;
    this.statusCode = options?.statusCode;
  }

  /**
   * Best-effort heuristic for "this failed because the token lacks a scope
   * / permission", vs. a real bug (bad query, bad variables, server error).
   * Photon's exact error shape for scope failures isn't documented, so this
   * checks both a conventional `extensions.code` and the message text.
   * TODO: tighten this once we've seen a real permission-denied error shape
   * from Photon (the sandbox M2M client used to build this had read/write
   * scopes for patients and orders, so we never observed one first-hand —
   * only confirmed, via the token response, that write:prescription is
   * absent from the granted scopes).
   */
  get isPermissionDenied(): boolean {
    return this.graphQLErrors.some((error) => {
      const code = typeof error.extensions?.code === "string" ? error.extensions.code.toUpperCase() : "";
      if (code === "FORBIDDEN" || code === "UNAUTHENTICATED" || code === "UNAUTHORIZED") return true;
      return /forbidden|unauthorized|unauthenticated|permission|scope/i.test(error.message);
    });
  }
}

interface CachedToken {
  accessToken: string;
  expiresAt: number;
  scope: string;
}

/**
 * In-memory token cache, module-scoped. Tokens last ~24h per the docs
 * (confirmed live: expires_in came back as 86400), so a simple in-memory
 * cache with a refresh buffer is enough for a single warm server process.
 * TODO: this does not survive a cold start / new serverless instance and is
 * not shared across instances — fine for this MVP's traffic, but a
 * multi-instance production deployment should move this to a shared cache
 * (e.g. Redis) to avoid every cold instance re-authenticating.
 */
let cachedToken: CachedToken | null = null;
let inFlightTokenRequest: Promise<CachedToken> | null = null;

/** Refresh this long before expiry so a slow request never races expiry. */
const TOKEN_REFRESH_BUFFER_MS = 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function fetchNewToken(): Promise<CachedToken> {
  const clientId = process.env.PHOTON_CLIENT_ID;
  const clientSecret = process.env.PHOTON_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new PhotonConfigError(
      "Missing PHOTON_CLIENT_ID / PHOTON_CLIENT_SECRET. Set them in .env.local (see PHOTON_ORG_ID alongside them)."
    );
  }

  const { tokenEndpoint, audience } = getEnvConfig();

  let response: Response;
  try {
    response = await fetch(tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        audience,
        grant_type: "client_credentials",
      }),
      // Token requests must never be cached by Next.js's fetch cache.
      cache: "no-store",
    });
  } catch (cause) {
    throw new PhotonAuthError(`Could not reach the Photon token endpoint (${tokenEndpoint}).`, { cause });
  }

  const rawBody = await response.text();
  let parsed: unknown = {};
  try {
    parsed = rawBody ? JSON.parse(rawBody) : {};
  } catch (cause) {
    throw new PhotonAuthError(
      `Photon token endpoint returned a non-JSON response (status ${response.status}).`,
      { cause }
    );
  }

  if (!response.ok) {
    // Never include client_id/client_secret here — only surface what Photon
    // sent back (an OAuth-style error/error_description, if present).
    const description =
      isRecord(parsed) && typeof parsed.error_description === "string"
        ? parsed.error_description
        : isRecord(parsed) && typeof parsed.error === "string"
          ? parsed.error
          : rawBody.slice(0, 300);
    throw new PhotonAuthError(`Photon token exchange failed (HTTP ${response.status}): ${description}`);
  }

  if (!isRecord(parsed) || typeof parsed.access_token !== "string" || typeof parsed.expires_in !== "number") {
    throw new PhotonAuthError(
      "Photon token endpoint responded 200 but the body was missing access_token/expires_in."
    );
  }

  return {
    accessToken: parsed.access_token,
    expiresAt: Date.now() + parsed.expires_in * 1000,
    scope: typeof parsed.scope === "string" ? parsed.scope : "",
  };
}

/** Returns a cached, still-valid bearer token, refreshing (once, even under
 *  concurrent callers) when missing or near expiry. */
export async function getAccessToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt - TOKEN_REFRESH_BUFFER_MS > now) {
    return cachedToken.accessToken;
  }

  if (!inFlightTokenRequest) {
    inFlightTokenRequest = fetchNewToken()
      .then((token) => {
        cachedToken = token;
        return token;
      })
      .finally(() => {
        inFlightTokenRequest = null;
      });
  }

  const token = await inFlightTokenRequest;
  return token.accessToken;
}

/** The scope string granted to the current cached token, if any — useful
 *  for a diagnostics endpoint / the seed script to print what the M2M
 *  client can actually do without ever printing the credential itself. */
export function getCachedTokenScope(): string | null {
  return cachedToken?.scope ?? null;
}

/** Test/ops escape hatch: force the next getAccessToken() call to re-authenticate. */
export function clearTokenCache(): void {
  cachedToken = null;
}

const graphqlClients = new Map<PhotonDomain, GraphQLClient>();

function getGraphQLClient(domain: PhotonDomain): GraphQLClient {
  let client = graphqlClients.get(domain);
  if (!client) {
    client = new GraphQLClient(getEnvConfig().graphqlEndpoints[domain]);
    graphqlClients.set(domain, client);
  }
  return client;
}

/**
 * CONFIRMED LIVE while building the final assembly pass on this app (a
 * direct token-exchange + GraphQL smoke test against both domains, outside
 * this app's own request path, to isolate the failure): the `api` domain
 * accepts a standard `Authorization: Bearer <token>` header, but the
 * `clinical` domain rejects that outright (`EMPTY_AUTHORIZATION_HEADER`,
 * naming a completely different header, `x-photon-auth-token`, plus a
 * required `x-photon-auth-token-type` companion header). This function
 * corrects that transport mismatch.
 *
 * What is NOT confirmed: the exact value `x-photon-auth-token-type` needs.
 * `"client"` here is this app's best-effort guess (the semantically obvious
 * choice for an M2M app token); several other plausible values were tried
 * live and every one came back `INVALID_AUTHORIZATION_HEADER` regardless of
 * the type string. That's also consistent with a simpler explanation worth
 * flagging instead of quietly assuming a header-format bug is the whole
 * story: this M2M client's granted OAuth scopes (read:patient write:patient
 * read:prescription read:order write:order write:invite read:invite
 * read:organization, see the token scope surfaced in fetchNewToken() and
 * getCachedTokenScope() below) may simply not include clinical/screening
 * access at all, the same shape of gap already confirmed for
 * write:prescription (see PhotonPermissionDeniedError in ./api.ts). Either
 * way, callers already fail closed on this: lib/agent/triage.ts treats an
 * interaction-screen failure as "inconclusive," which routes to clinician
 * review rather than silently skipping the check, so this is a
 * transport-correctness fix, not a claim that clinical-domain calls now
 * work end-to-end with this M2M client.
 */
function buildAuthHeaders(domain: PhotonDomain, accessToken: string): HeadersInit {
  if (domain === "clinical") {
    return { "x-photon-auth-token": accessToken, "x-photon-auth-token-type": "client" };
  }
  return { Authorization: `Bearer ${accessToken}` };
}

/**
 * Thin GraphQL request wrapper: attaches a fresh, domain-appropriate auth
 * header (see buildAuthHeaders above) and normalizes failures into the
 * typed errors above so calling code in lib/photon/api.ts never has to
 * sniff generic Error messages.
 */
export async function photonRequest<TResult, TVariables extends Record<string, unknown> = Record<string, unknown>>(
  domain: PhotonDomain,
  query: string,
  variables?: TVariables
): Promise<TResult> {
  const accessToken = await getAccessToken();
  const client = getGraphQLClient(domain);

  try {
    return await client.request<TResult>(query, (variables ?? {}) as TVariables, buildAuthHeaders(domain, accessToken));
  } catch (error) {
    if (error instanceof ClientError) {
      const graphQLErrors = error.response.errors ?? [];
      const message = graphQLErrors.length
        ? graphQLErrors.map((e) => e.message).join("; ")
        : `HTTP ${error.response.status}`;
      throw new PhotonGraphQLError(`Photon GraphQL request failed: ${message}`, domain, graphQLErrors, {
        cause: error,
        rawData: error.response.data,
        statusCode: error.response.status,
      });
    }
    throw error;
  }
}
