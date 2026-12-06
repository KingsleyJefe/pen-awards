import { serviceClient } from "../_shared/client.ts";
import { corsHeaders, isOptions, json, sha256Hex } from "../_shared/http.ts";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function makeCode(length = 12): string {
  const random = new Uint8Array(length);
  crypto.getRandomValues(random);
  let code = "";
  for (const byte of random) code += alphabet[byte % alphabet.length];
  return code;
}

Deno.serve(async (req) => {
  if (isOptions(req)) return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  try {
    const authorization = req.headers.get("authorization") ?? "";
    const token = authorization.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Admin sign-in is required." }, 401);

    const db = serviceClient();
    const { data: authData, error: authError } = await db.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "Admin sign-in is required." }, 401);
    const { data: admin } = await db.from("admin_users")
      .select("user_id")
      .eq("user_id", authData.user.id)
      .maybeSingle();
    if (!admin) return json({ error: "Admin access is required." }, 403);

    const { count: ballotCount } = await db.from("ballot_submissions").select("id", { count: "exact", head: true });
    if ((ballotCount ?? 0) > 0) return json({ error: "A ballot has already been submitted. The voter list is locked." }, 409);

    const body = await req.json();
    if (!Array.isArray(body.voters) || body.voters.length < 1 || body.voters.length > 1000) {
      return json({ error: "Upload between 1 and 1,000 voter names at a time." }, 400);
    }

    const generated = [];
    for (const row of body.voters) {
      const name = typeof row.name === "string" ? row.name.trim().replace(/\s+/g, " ") : "";
      const label = typeof row.label === "string" ? row.label.trim().replace(/\s+/g, " ") : "";
      const displayName = label ? name + " (" + label + ")" : name;
      if (!name || displayName.length > 160) return json({ error: "Each voter needs a name; labels must be under 160 characters." }, 400);
      const code = makeCode();
      const digest = await sha256Hex(code);
      generated.push({
        id: crypto.randomUUID(),
        display_name: displayName,
        code_hash: digest,
        code,
      });
    }

    const { error: insertError } = await db.rpc("replace_eligible_voters", {
      p_actor_id: authData.user.id,
      p_voters: generated.map(({ id, display_name, code_hash }) => ({ id, display_name, code_hash })),
    });
    if (insertError) {
      console.error("[generate-voter-codes] roster replacement failed:", insertError.message, insertError.code);
      const knownReasons = [
        "Admin access required",
        "Voter list must contain between 1 and 1,000 entries",
        "Voter codes cannot be replaced after voting begins",
        "Voter entry is incomplete",
      ];
      const reason = knownReasons.find((message) => insertError.message?.includes(message));
      return json({
        error: reason ?? "Supabase could not save the voter list. Check the generate-voter-codes function logs.",
      }, 400);
    }

    // Plaintext codes are returned once. Only their SHA-256 digests are stored.
    return json({
      created: generated.length,
      codes: generated.map(({ display_name, code }) => ({ name: display_name, code })),
    });
  } catch (error) {
    console.error("[generate-voter-codes] unexpected failure:", error instanceof Error ? error.message : String(error));
    return json({ error: "Codes could not be created. Please try again." }, 400);
  }
});
