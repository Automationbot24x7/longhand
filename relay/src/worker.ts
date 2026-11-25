// Cloudflare Worker wrapper for the Longhand press office.
import { POSTAGE_UQOR, handlePress, officeAddress } from "./press";

type Env = { OFFICE_MNEMONIC: string; ALLOWED_ORIGINS?: string };

function cors(env: Env, origin: string | null): Record<string, string> {
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = origin && (allowed.length === 0 || allowed.includes(origin) || /^http:\/\/localhost:\d+$/.test(origin));
  return {
    "access-control-allow-origin": ok ? origin! : allowed[0] ?? "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type",
    vary: "Origin",
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const headers = { "content-type": "application/json", ...cors(env, request.headers.get("origin")) };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    try {
      if (url.pathname === "/office" && request.method === "GET") {
        return new Response(JSON.stringify({ office: await officeAddress(env.OFFICE_MNEMONIC), postageUqor: POSTAGE_UQOR.toString() }), { headers });
      }
      if (url.pathname === "/press" && request.method === "POST") {
        const body = await request.json();
        const res = await handlePress(body as any, env.OFFICE_MNEMONIC);
        return new Response(JSON.stringify(res.body), { status: res.status, headers });
      }
      return new Response(JSON.stringify({ ok: false, error: "Not found" }), { status: 404, headers });
    } catch (e) {
      return new Response(JSON.stringify({ ok: false, error: String((e as Error)?.message ?? e) }), { status: 500, headers });
    }
  },
};
