import { serviceClient } from "../_shared/client.ts";
import { corsHeaders, isOptions, json } from "../_shared/http.ts";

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

    const body = await req.json();
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 80) : "";
    if (query.length < 2) return json({ matches: [] });

    const { data, error } = await db.rpc("lookup_makeup_voters", {
      p_actor_id: authData.user.id,
      p_query: query,
    });
    if (error) {
      if (error.message?.includes("only be issued while voting is open")) {
        return json({ error: "Make-up codes are available only while voting is open." }, 409);
      }
      console.error("[lookup-makeup-voters] voter lookup failed:", error.message, error.code);
      return json({ error: "Eligible voters could not be searched. Check the Supabase function logs." }, 503);
    }
    return json({ matches: data ?? [] });
  } catch {
    return json({ error: "Eligible voters could not be searched. Please try again." }, 503);
  }
});