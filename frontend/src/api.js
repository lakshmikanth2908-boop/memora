let token = sessionStorage.getItem("memora_token") || "";
const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

export const auth = {
  has: () => !!token,
  set: (t) => { token = t; sessionStorage.setItem("memora_token", t); },
  clear: () => { token = ""; sessionStorage.removeItem("memora_token"); },
};

async function req(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  let r;
  const retry = path === "/api/auth/login" || opts.method === "POST";
  for (let attempt = 0; attempt < (retry ? 6 : 1); attempt++) {
    try {
      r = await fetch(`${API_BASE}${path}`, { ...opts, headers });
    } catch (e) {
      if (!retry || attempt === 5) throw e;
      await new Promise((resolve) => setTimeout(resolve, 2500 * (attempt + 1)));
      continue;
    }
    if (!retry || ![502, 503, 504].includes(r.status) || attempt === 5) break;
    await new Promise((resolve) => setTimeout(resolve, 2500 * (attempt + 1)));
  }
  if (!r.ok) {
    let detail = r.statusText;
    try { const j = await r.json(); if (typeof j.detail === "string") detail = j.detail; } catch {}
    const e = new Error(detail);
    e.status = r.status;
    throw e;
  }
  return r.json();
}

export const api = {
  url: (path) => `${API_BASE}${path}`,
  get: (p) => req(p),
  del: (p) => req(p, { method: "DELETE" }),
  post: (p, body) => req(p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  form: (p, fd) => req(p, { method: "POST", body: fd }),
};
