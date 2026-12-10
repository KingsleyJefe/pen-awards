import { serviceClient } from "../_shared/client.ts";
import { corsHeaders, isOptions, json, sha256Hex } from "../_shared/http.ts";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

    const body = await req.json();
    if (!Array.isArray(body.voters) || body.voters.length < 1 || body.voters.length > 100) {
      return json({ error: "Create make-up codes for between 1 and 100 voters." }, 400);
    }

    const { data: ballot, error: ballotError } = await db.rpc("get_public_ballot");
    if (ballotError || !Array.isArray(ballot?.categories) || ballot.categories.length < 1) {
      return json({ error: "The live ballot categories could not be loaded." }, 503);
    }
    const categoryNames = new Map<string, string>(
      ballot.categories.map((category: { id: string; title: string }) => [category.id, category.title]),
    );

    const parentIds = new Set<string>();
    const generated = [];
    for (const row of body.voters) {
      const parentVoterId = typeof row.parent_voter_id === "string" ? row.parent_voter_id : "";
      const displayName = typeof row.display_name === "string" ? row.display_name.trim() : "";
      const excludedCategoryIds = row.excluded_category_ids;
      if (!uuidPattern.test(parentVoterId) || !displayName || displayName.length > 160 ||
        !Array.isArray(excludedCategoryIds) || excludedCategoryIds.length < 1 ||
        excludedCategoryIds.some((id: unknown) => typeof id !== "string" || !categoryNames.has(id))) {
        return json({ error: "Choose an eligible voter and the category or categories already submitted." }, 400);
      }
      if (parentIds.has(parentVoterId)) {
        return json({ error: "Each voter can receive only one make-up code." }, 400);
      }
      parentIds.add(parentVoterId);
      const excluded = new Set<string>(excludedCategoryIds);
      if (excluded.size !== excludedCategoryIds.length) {
        return json({ error: "Select each earlier category only once." }, 400);
      }
      const eligibleCategories = ballot.categories
        .filter((category: { id: string }) => !excluded.has(category.id))
        .map((category: { title: string }) => category.title);
      if (!eligibleCategories.length) {
        return json({ error: "This voter has no remaining categories to vote in." }, 400);
      }

      const code = makeCode();
      generated.push({
        id: crypto.randomUUID(),
        parent_voter_id: parentVoterId,
        display_name: displayName,
        code_hash: await sha256Hex(code),
        excluded_category_ids: excludedCategoryIds,
        code,
        eligible_categories: eligibleCategories,
      });
    }

    const { error: insertError } = await db.rpc("create_makeup_voter_codes", {
      p_actor_id: authData.user.id,
      p_voters: generated.map(({ id, parent_voter_id, display_name, code_hash, excluded_category_ids }) => ({
        id,
        parent_voter_id,
        display_name,
        code_hash,
        excluded_category_ids,
      })),
    });
    if (insertError) {
      console.error("[generate-makeup-voter-codes] code creation failed:", insertError.message, insertError.code);
      const knownReasons = [
        "Admin access required",
        "Make-up codes can only be issued while voting is open",
        "Create make-up codes for between 1 and 100 voters",
        "Make-up voter entry is incomplete",
        "Choose valid categories already submitted",
        "A category was selected more than once",
        "Select a voter who has already submitted a ballot",
        "Selected voter details do not match",
        "A make-up ballot has already been submitted for this voter",
        "A selected category is not on the current ballot",
        "This voter has no remaining categories to vote in",
      ];
      const reason = knownReasons.find((message) => insertError.message?.includes(message));
      return json({ error: reason ?? "Codes could not be saved. Check the Supabase function logs." }, 400);
    }

    // Plaintext codes are returned once; only their SHA-256 digests are stored.
    return json({
      created: generated.length,
      codes: generated.map(({ display_name, code, eligible_categories }) => ({
        name: display_name,
        code,
        eligible_categories,
      })),
    });
  } catch (error) {
    console.error("[generate-makeup-voter-codes] unexpected failure:", error instanceof Error ? error.message : String(error));
    return json({ error: "Codes could not be created. Please try again." }, 400);
  }
});