// Signed session cookie for the single-user login. Web Crypto only, so it runs in the proxy too.

export const SESSION_COOKIE = "sd_session";
export const SESSION_MAX_AGE_S = 180 * 24 * 3600;

const enc = new TextEncoder();

function b64url(buf: ArrayBuffer) {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The key includes the password, so changing APP_PASSWORD signs out every device. */
async function key() {
  const secret = process.env.SESSION_SECRET;
  const password = process.env.APP_PASSWORD;
  if (!secret || !password) return null;
  return crypto.subtle.importKey("raw", enc.encode(`${secret}\u0000${password}`), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

export async function createSessionToken(now = Date.now()) {
  const k = await key();
  if (!k) throw new Error("SESSION_SECRET or APP_PASSWORD is not set");
  const payload = `v1.${Math.floor(now / 1000) + SESSION_MAX_AGE_S}`;
  const sig = await crypto.subtle.sign("HMAC", k, enc.encode(payload));
  return `${payload}.${b64url(sig)}`;
}

export async function verifySessionToken(token: string | undefined, now = Date.now()) {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp * 1000 < now) return false;
  const k = await key();
  if (!k) return false;
  const expected = b64url(await crypto.subtle.sign("HMAC", k, enc.encode(`${parts[0]}.${parts[1]}`)));
  if (expected.length !== parts[2].length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ parts[2].charCodeAt(i);
  return diff === 0;
}
