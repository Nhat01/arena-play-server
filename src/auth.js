import { createHmac, timingSafeEqual } from "node:crypto";
import { cleanName } from "./room.js";

const fail = (error) => ({ ok: false, error });
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

export function signToken(payload, secret) {
   const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
   const sig = createHmac("sha256", secret).update(body).digest("base64url");
   return `${body}.${sig}`;
}

export function verifyToken(token, secret) {
   if (typeof token !== "string" || token.length > 4096) return null;
   const dot = token.indexOf(".");
   if (dot <= 0) return null;
   const body = token.slice(0, dot);
   const sig = token.slice(dot + 1);
   const expected = createHmac("sha256", secret)
      .update(body)
      .digest("base64url");
   const a = Buffer.from(sig);
   const b = Buffer.from(expected);
   if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
   try {
      const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
      if (
         !data ||
         typeof data !== "object" ||
         typeof data.exp !== "number" ||
         data.exp < Date.now()
      ) {
         return null;
      }
      return data;
   } catch {
      return null;
   }
}

export function normalizePhone(raw) {
   let s = String(raw ?? "").replace(/[\s.\-()]/g, "");
   if (s.startsWith("+84")) s = "0" + s.slice(3);
   return /^\+?\d{8,15}$/.test(s) ? s : null;
}

export function validateQuick(p, nameMax = 24) {
   const name = cleanName(p?.name, nameMax);
   if (!name) return fail("invalid_name");
   const email = String(p?.email ?? "")
      .trim()
      .toLowerCase();
   if (email.length > 254 || !EMAIL_RE.test(email))
      return fail("invalid_email");
   const phone = normalizePhone(p?.phone);
   if (!phone) return fail("invalid_phone");
   return { ok: true, value: { name, email, phone } };
}

/** Tao ham xac thuc Google ID token (JWT). Chi nap `jose` khi bat Google. */
export async function createGoogleVerifier(clientId) {
   const { createRemoteJWKSet, jwtVerify } = await import("jose");
   const jwks = createRemoteJWKSet(
      new URL("https://www.googleapis.com/oauth2/v3/certs"),
   );
   return async (idToken) => {
      if (typeof idToken !== "string" || idToken.length > 4096)
         throw new Error("bad token");
      const { payload } = await jwtVerify(idToken, jwks, {
         issuer: ["https://accounts.google.com", "accounts.google.com"],
         audience: clientId,
      });
      if (!payload.sub) throw new Error("no sub");
      return {
         sub: String(payload.sub),
         email: payload.email ? String(payload.email).toLowerCase() : null,
         emailVerified: payload.email_verified === true,
         name: payload.name ? String(payload.name) : "",
         picture: payload.picture ? String(payload.picture) : null,
      };
   };
}

/**
 * Chuyen thong tin dang nhap thanh `identity` { userId, name, email, phone, provider, avatarUrl }.
 * auth = { type: 'google', idToken } | { type: 'quick', name, email, phone } | { type: 'refresh', refreshToken }
 */
export function createAuth({ store, config, verifyGoogle = null }) {
   const secret = String(
      config.authSecret || config.adminSecret || "dev-secret",
   );
   const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000; // 30 ngay

   return {
      issueRefreshToken(identity) {
         return signToken(
            {
               kind: "refresh",
               userId: identity.userId,
               name: identity.name,
               email: identity.email ?? null,
               phone: identity.phone ?? null,
               provider: identity.provider ?? "quick",
               avatarUrl: identity.avatarUrl ?? null,
               exp: Date.now() + REFRESH_TTL_MS,
            },
            secret,
         );
      },

      async resolve(auth) {
         if (!auth || typeof auth !== "object") return fail("auth_required");

         if (auth.type === "refresh") {
            const data = verifyToken(auth.refreshToken, secret);
            if (!data || data.kind !== "refresh" || !data.userId)
               return fail("invalid_refresh_token");
            let userId = String(data.userId);
            let avatarUrl = data.avatarUrl ?? null;
            if (store.findUserById) {
               const exists = await store.findUserById(userId);
               if (!exists) {
                  if (data.provider === "quick" && data.email && data.phone) {
                     const u = await store.upsertQuickUser({
                        name:
                           cleanName(data.name, config.nameMaxLen) || "Player",
                        email: data.email,
                        phone: data.phone,
                     });
                     userId = u.id;
                     avatarUrl = null;
                  } else {
                     return fail("invalid_refresh_token");
                  }
               } else {
                  avatarUrl = exists.avatarUrl ?? avatarUrl;
               }
            }
            return {
               ok: true,
               identity: {
                  userId,
                  name: cleanName(data.name, config.nameMaxLen) || "Player",
                  email: data.email ?? null,
                  phone: data.phone ?? null,
                  provider: data.provider ?? "quick",
                  avatarUrl,
               },
            };
         }

         if (auth.type === "google") {
            if (!verifyGoogle) return fail("google_disabled");
            let info;
            try {
               info = await verifyGoogle(auth.idToken);
            } catch {
               return fail("invalid_google_token");
            }
            const u = await store.upsertGoogleUser(info);
            const fallback = info.email ? info.email.split("@")[0] : "Player";
            return {
               ok: true,
               identity: {
                  userId: u.id,
                  name:
                     cleanName(info.name, config.nameMaxLen) ||
                     cleanName(fallback, config.nameMaxLen),
                  email: info.email,
                  phone: null,
                  provider: "google",
                  avatarUrl: info.picture ?? u.avatarUrl ?? null,
               },
            };
         }

         if (auth.type === "quick") {
            if (!config.quickLogin) return fail("quick_disabled");
            const v = validateQuick(auth, config.nameMaxLen);
            if (!v.ok) return v;
            const u = await store.upsertQuickUser(v.value);
            return {
               ok: true,
               identity: {
                  userId: u.id,
                  ...v.value,
                  provider: "quick",
                  avatarUrl: null,
               },
            };
         }

         return fail("auth_required");
      },
   };
}

/** Tao bo xac thuc & cap/kiem tra token cho Admin (Google Admin + Secret). */
export function createAdminAuth({
   secret,
   adminEmails = [],
   verifyGoogle = null,
   ttlMs = 30 * 24 * 3600 * 1000,
   now = () => Date.now(),
}) {
   const tokenSecret = String(secret || "dev-secret");
   const allowlist = adminEmails.map((e) => String(e).toLowerCase());

   return {
      async resolveGoogleAdmin(idToken) {
         if (!verifyGoogle || !allowlist.length) return null;
         try {
            const info = await verifyGoogle(idToken);
            if (
               info?.emailVerified &&
               !!info.email &&
               allowlist.includes(info.email.toLowerCase())
            ) {
               return { ...info, provider: "google" };
            }
            return null;
         } catch {
            return null;
         }
      },

      issueAdminToken(info) {
         return signToken(
            {
               kind: "admin",
               provider: info?.provider ?? "secret",
               email: info?.email ?? null,
               name: info?.name ?? null,
               exp: now() + ttlMs,
            },
            tokenSecret,
         );
      },

      verifyAdminToken(token) {
         const data = verifyToken(token, tokenSecret);
         if (!data || data.kind !== "admin") return null;
         if (
            data.provider === "google" &&
            data.email &&
            allowlist.length &&
            !allowlist.includes(String(data.email).toLowerCase())
         ) {
            return null;
         }
         return data;
      },
   };
}
