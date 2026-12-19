import type { Context, Hono } from "hono";
import { DEVICE_SESSION_TTL_SECONDS, authSessionCookie, createSession, requestOrigin } from "../auth";
import { bearerSessionToken, isSameOriginJsonRequest } from "../deviceSessionAuth";
import { database } from "../database";
import {
  approveDeviceAuthorization,
  beginDeviceAuthorization,
  exchangeDeviceAuthorization,
  inspectDeviceAuthorization,
  normalizeDeviceUserCode,
} from "../deviceAuth";
import { linkDeviceSession } from "../deviceProfiles";
import { listDeviceSessions, renameDeviceSession, revokeDeviceSession } from "../deviceSessions";
import { anonymousFlowRetryAfter } from "../authFlowLimit";
import { log } from "../logger";
import { registerDeviceProfileRoutes } from "./deviceProfileRoutes";

type ApiEnvironment = { Variables: { userId: number; sessionAdmin?: boolean; profileAdmin?: boolean; permissionGroupUuid?: string } };
type Api = Hono<ApiEnvironment>;
type ApiContext = Context<ApiEnvironment>;

interface DeviceAuthRouteAccess {
  canSwitchProfiles: () => boolean;
  currentUserId: (context: ApiContext) => number;
  sessionToken: (context: ApiContext) => string | undefined;
}

export function registerDeviceAuthRoutes(api: Api, access: DeviceAuthRouteAccess): void {
  registerDeviceProfileRoutes(api, access);

  api.post("/auth/device/code", async (c) => {
    c.header("Cache-Control", "no-store");
    if (anonymousFlowRetryAfter(c) > 0) return c.json({ error: "slow_down" }, 429);
    const { device_name, device_kind } = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const authorization = await beginDeviceAuthorization(device_name, device_kind);
    const verificationUri = `${requestOrigin(c)}/tv/pair`;
    return c.json({
      device_code: authorization.deviceCode,
      user_code: authorization.userCode,
      verification_uri: verificationUri,
      verification_uri_complete: `${verificationUri}#code=${encodeURIComponent(authorization.userCode.replace(/-/g, ""))}`,
      expires_in: authorization.expiresIn,
      interval: authorization.interval,
    });
  });

  api.get("/auth/device/verification", async (c) => {
    c.header("Cache-Control", "no-store");
    const uid = access.currentUserId(c);
    if (!uid) return c.json({ error: "unauthenticated" }, 401);
    const userCode = normalizeDeviceUserCode(c.req.query("user_code"));
    const authorization = await inspectDeviceAuthorization(userCode);
    if (!authorization) return c.json({ error: "invalid or expired device code" }, 404);
    const profile = await database.prepare("SELECT name FROM users WHERE id = ?").get<{ name: string }>(uid);
    return c.json({
      user_code: userCode,
      device_name: authorization.deviceName,
      device_kind: authorization.deviceKind,
      approved: authorization.approved,
      profile_name: profile?.name ?? "",
    });
  });

  api.post("/auth/device/authorize", async (c) => {
    c.header("Cache-Control", "no-store");
    const uid = access.currentUserId(c);
    if (!uid) return c.json({ error: "unauthenticated" }, 401);
    const { user_code, device_name } = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const normalized = normalizeDeviceUserCode(user_code);
    if (!normalized) return c.json({ error: "invalid or expired device code" }, 404);
    const approved = await approveDeviceAuthorization(normalized, uid, c.get("permissionGroupUuid"), device_name);
    if (!approved) return c.json({ error: "invalid, expired, or already approved device code" }, 404);
    log.info("auth.device_approved", { profileId: uid });
    return c.json({ ok: true });
  });

  // Settings → Devices: what is signed in to this profile with a code.
  api.get("/auth/devices", async (c) => {
    c.header("Cache-Control", "no-store");
    const uid = access.currentUserId(c);
    if (!uid) return c.json({ error: "unauthenticated" }, 401);
    return c.json({ devices: await listDeviceSessions(uid, access.sessionToken(c)) });
  });

  api.put("/auth/devices/:id", async (c) => {
    const uid = access.currentUserId(c);
    if (!uid) return c.json({ error: "unauthenticated" }, 401);
    const { name } = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    if (!await renameDeviceSession(uid, c.req.param("id"), name)) return c.json({ error: "not found" }, 404);
    return c.json({ ok: true });
  });

  api.delete("/auth/devices/:id", async (c) => {
    const uid = access.currentUserId(c);
    if (!uid) return c.json({ error: "unauthenticated" }, 401);
    if (!await revokeDeviceSession(uid, c.req.param("id"))) return c.json({ error: "not found" }, 404);
    log.info("auth.device_signed_out", { profileId: uid });
    return c.json({ ok: true });
  });

  api.post("/auth/device/token", async (c) => {
    c.header("Cache-Control", "no-store");
    const { device_code, set_cookie, link_session } = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    // Cookie mode is only for the instance's own TV login page. Without this a
    // cross-site form (enctype=text/plain) could plant a session the attacker
    // approved in someone else's browser (login CSRF). Checked before the code
    // is exchanged, so a refused request does not use it up.
    if (set_cookie === true && !isSameOriginJsonRequest(c)) return c.json({ error: "forbidden_origin" }, 403);
    const authorization = await exchangeDeviceAuthorization(device_code);
    if (authorization.kind === "pending") return c.json({ error: "authorization_pending" }, 428);
    if (authorization.kind === "expired") return c.json({ error: "expired_token" }, 400);
    const scope = access.canSwitchProfiles() ? "account" : "profile";
    // Named as it was approved, and kept until it signs out (see DEVICE_SESSION_TTL_SECONDS).
    const accessToken = await createSession(authorization.userId, scope, false, authorization.permissionGroupUuid, { name: authorization.deviceName, kind: authorization.deviceKind });
    // "Add profile" on a TV that is already signed in: the new session joins
    // the one it has (its bearer token, or the cookie the request carries), so
    // the TV can move between the two. Only that session can ask for it.
    // A cookie is linked only from the instance's own page, as cookie mode is.
    const canLink = link_session === true && (Boolean(bearerSessionToken(c.req.header("authorization"))) || isSameOriginJsonRequest(c));
    const linked = canLink && await linkDeviceSession(access.sessionToken(c), accessToken);
    log.info("auth.device_login", { scope, id: authorization.userId, cookie: set_cookie === true, linked });
    // A browser on the instance's own origin (the TV login page) asks for the
    // session as the same HttpOnly cookie a normal sign-in sets, so the token
    // never passes through page JavaScript.
    if (set_cookie === true) {
      c.header("Set-Cookie", authSessionCookie(accessToken, DEVICE_SESSION_TTL_SECONDS));
      return c.json({ token_type: "cookie", expires_in: DEVICE_SESSION_TTL_SECONDS, linked });
    }
    return c.json({ access_token: accessToken, token_type: "Bearer", expires_in: DEVICE_SESSION_TTL_SECONDS, linked });
  });
}
