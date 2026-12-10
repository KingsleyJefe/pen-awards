import { serviceClient } from "../_shared/client.ts";
import { corsHeaders, getClientIp, isOptions, json, sha256Hex } from "../_shared/http.ts";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (isOptions(req)) return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  try {
    const body = await req.json();
    const voterId = typeof body.voter_id === "string" ? body.voter_id : "";
    const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    const requestId = typeof body.request_id === "string" ? body.request_id : "";
    const picks = body.picks;
    if (!uuidPattern.test(voterId) || !uuidPattern.test(requestId) || !/^[A-HJ-NP-Z2-9]{8,32}$/.test(code)) {
      return json({ error: "Check the selected name and code." }, 400);
    }
    if (!Array.isArray(picks) || picks.length < 1 || picks.length > 30 ||
      picks.some((p) => !p || !uuidPattern.test(String(p.category_id)) || !uuidPattern.test(String(p.nominee_id)))) {
      return json({ error: "Choose at least one valid category before submitting." }, 400);
    }

    const db = serviceClient();
    const ipHash = await sha256Hex(getClientIp(req) + "|submit-ballot");
    const { data: allowed, error: rateError } = await db.rpc("allow_rate_limit", {
      p_bucket_key: "submit:" + ipHash,
      p_limit: 12,
      p_window_seconds: 900,
    });
    if (rateError || allowed !== true) return json({ error: "Too many attempts. Please wait and try again." }, 429);

    const { data, error } = await db.rpc("submit_ballot", {
      p_voter_id: voterId,
      p_code: code,
      p_picks: picks,
      p_request_id: requestId,
    });
    if (error) {
      const msg = error.message ?? "";
      if (msg.includes("not open")) return json({ error: "Voting is not open right now." }, 409);
      if (msg.includes("Make-up code cannot be used")) return json({ error: "This make-up code cannot be used for a category on the earlier ballot. Check the category list sent with the code." }, 400);
      if (msg.includes("Name or code") || msg.includes("already been used")) {
        return json({ error: "The name and code could not be verified, or this code has already been used." }, 401);
      }
      if (msg.includes("Choose at least one")) return json({ error: msg }, 400);
      return json({ error: "Your ballot could not be submitted. No vote was recorded; please try again." }, 400);
    }
    return json(data);
  } catch {
    return json({ error: "Your ballot could not be submitted. Please try again." }, 400);
  }
});
