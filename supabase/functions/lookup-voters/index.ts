import { serviceClient } from "../_shared/client.ts";
import { corsHeaders, getClientIp, isOptions, json, sha256Hex } from "../_shared/http.ts";

Deno.serve(async (req) => {
  if (isOptions(req)) return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  try {
    const body = await req.json();
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 80) : "";
    if (query.length < 2) return json({ matches: [] });

    const db = serviceClient();
    const ipHash = await sha256Hex(getClientIp(req) + "|lookup-voters");
    const { data: allowed, error: rateError } = await db.rpc("allow_rate_limit", {
      p_bucket_key: "lookup:" + ipHash,
      p_limit: 30,
      p_window_seconds: 60,
    });
    if (rateError || allowed !== true) return json({ error: "Please wait a minute before searching again." }, 429);

    const { data, error } = await db.rpc("lookup_voters", { p_query: query });
    if (error) return json({ error: "Name search is temporarily unavailable." }, 503);
    return json({ matches: data ?? [] });
  } catch {
    return json({ error: "Name search is temporarily unavailable." }, 503);
  }
});
