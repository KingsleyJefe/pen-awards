import { DurableObject } from "cloudflare:workers";

const cors = (request, env) => {
  const origin = request.headers.get("Origin") || "*";
  const allowed = env.LIVE_SITE_ORIGIN || "*";
  return {
    "Access-Control-Allow-Origin": allowed === "*" || allowed === origin ? origin : "null",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
};

const respond = (request, env, data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { ...cors(request, env), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});

const fail = (message, status = 400) => ({ ok: false, message, status });
const jsonBody = async request => {
  try { return await request.json(); } catch { return null; }
};
const randomToken = (bytes = 32) => {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(data, value => value.toString(16).padStart(2, "0")).join("");
};
const hash = async value => {
  const data = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
};
const sameSecret = (left, right) => {
  const a = String(left || "");
  const b = String(right || "");
  let mismatch = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index++) mismatch |= (a.charCodeAt(index) || 0) ^ (b.charCodeAt(index) || 0);
  return mismatch === 0;
};
const cleanName = value => String(value || "").trim().replace(/\s+/g, " ");
const nameKey = value => cleanName(value).normalize("NFKC").toLocaleLowerCase("en");
const bearer = request => (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
const isPin = value => /^\d{6}$/.test(value);
const sendJSON = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = cors(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const origin = request.headers.get("Origin");
    if (env.LIVE_SITE_ORIGIN && env.LIVE_SITE_ORIGIN !== "*" && origin && origin !== env.LIVE_SITE_ORIGIN) {
      return respond(request, env, { ok: false, message: "This site is not allowed to use the live event service." }, 403);
    }

    if (url.pathname === "/api/sessions" && request.method === "POST") {
      const body = await jsonBody(request);
      if (!body || !env.LIVE_HOST_PASSWORD || !sameSecret(body.hostPassword, env.LIVE_HOST_PASSWORD)) {
        return respond(request, env, { ok: false, message: "Host access could not be verified." }, 401);
      }
      const title = cleanName(body.title).slice(0, 100) || "Penultimate Awards Live";
      const categories = Array.isArray(body.categories)
        ? body.categories.map(value => cleanName(value).slice(0, 80)).filter(Boolean).slice(0, 30)
        : [];
      const uniqueCategories = [...new Map(categories.map(name => [nameKey(name), name])).values()];
      if (uniqueCategories.length < 1) return respond(request, env, { ok: false, message: "Add at least one category." }, 400);
      const durationSeconds = Math.round(Math.max(15, Math.min(900, Number(body.durationSeconds) || 60)));
      const allowedIntervals = [5, 10, 15, 30, 60];
      const requestedInterval = Number(body.updateSeconds);
      const updateSeconds = allowedIntervals.includes(requestedInterval) ? requestedInterval : 10;
      const hostToken = randomToken();
      const hostTokenHash = await hash(hostToken);

      for (let attempt = 0; attempt < 12; attempt++) {
        const randomPin = new Uint32Array(1);
        crypto.getRandomValues(randomPin);
        const pin = String(100000 + (randomPin[0] % 900000));
        const roomId = env.LIVE_ROOMS.idFromName(pin);
        const room = env.LIVE_ROOMS.get(roomId);
        const result = await room.initialize({
          pin,
          title,
          categories: uniqueCategories.map((name, index) => ({ id: `category-${index + 1}`, title: name })),
          durationSeconds,
          updateSeconds,
          hostTokenHash
        });
        if (result.created) return respond(request, env, { ok: true, pin, hostToken, title, categories: result.categories }, 201);
      }
      return respond(request, env, { ok: false, message: "Could not create a room PIN. Please try again." }, 503);
    }

    const match = url.pathname.match(/^\/api\/sessions\/(\d{6})(?:\/(.*))?$/);
    if (!match) return respond(request, env, { ok: false, message: "Live event endpoint not found." }, 404);
    const [, pin, action = ""] = match;
    if (!isPin(pin)) return respond(request, env, { ok: false, message: "Enter a valid six-digit event PIN." }, 400);
    const room = env.LIVE_ROOMS.get(env.LIVE_ROOMS.idFromName(pin));

    try {
      if (action === "snapshot" && request.method === "GET") {
        const result = await room.publicSnapshot();
        return respond(request, env, result, result.ok ? 200 : result.status || 404);
      }
      if (action === "host-snapshot" && request.method === "GET") {
        const result = await room.hostSnapshot(bearer(request));
        return respond(request, env, result, result.ok ? 200 : result.status || 401);
      }
      if (action === "join" && request.method === "POST") {
        const body = await jsonBody(request);
        const result = await room.join(body?.nickname, body?.participantToken);
        return respond(request, env, result, result.ok ? 200 : result.status || 400);
      }
      if (action === "nominate" && request.method === "POST") {
        const body = await jsonBody(request);
        const result = await room.nominate(bearer(request), body?.categoryId, body?.name);
        return respond(request, env, result, result.ok ? 200 : result.status || 400);
      }
      if (action === "vote" && request.method === "POST") {
        const body = await jsonBody(request);
        const result = await room.vote(bearer(request), body);
        return respond(request, env, result, result.ok ? 200 : result.status || 400);
      }
      if (action === "participant-state" && request.method === "GET") {
        const result = await room.participantState(bearer(request));
        return respond(request, env, result, result.ok ? 200 : result.status || 401);
      }
      if (action === "host" && request.method === "POST") {
        const body = await jsonBody(request);
        const result = await room.hostAction(bearer(request), body?.action, body || {});
        return respond(request, env, result, result.ok ? 200 : result.status || 400);
      }
      if (action === "stream" && request.method === "GET") {
        return room.fetch(request);
      }
      return respond(request, env, { ok: false, message: "Live event endpoint not found." }, 404);
    } catch (error) {
      console.error("Live event request failed:", error instanceof Error ? error.message : "unknown error");
      return respond(request, env, { ok: false, message: "The live event could not be updated. Please reconnect and try again." }, 500);
    }
  }
};

export class LiveRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS room (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        pin TEXT NOT NULL,
        title TEXT NOT NULL,
        phase TEXT NOT NULL,
        categories_json TEXT NOT NULL,
        active_category_id TEXT,
        voting_seconds INTEGER NOT NULL,
        update_seconds INTEGER NOT NULL,
        voting_ends_at INTEGER,
        published_results_json TEXT NOT NULL DEFAULT '[]',
        results_updated_at INTEGER,
        final_results_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL
      )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS participants (
      id TEXT PRIMARY KEY,
      nickname TEXT NOT NULL,
      nickname_key TEXT NOT NULL UNIQUE,
      token_hash TEXT NOT NULL,
      joined_at INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS nominations (
      id TEXT PRIMARY KEY,
      category_id TEXT NOT NULL,
      name TEXT NOT NULL,
      name_key TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
      support_count INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      UNIQUE (category_id, name_key)
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS nomination_authors (
      category_id TEXT NOT NULL,
      nomination_id TEXT NOT NULL,
      participant_id TEXT NOT NULL,
      PRIMARY KEY (category_id, participant_id),
      UNIQUE (nomination_id, participant_id)
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS votes (
      category_id TEXT NOT NULL,
      nominee_id TEXT NOT NULL,
      participant_id TEXT NOT NULL,
      cast_at INTEGER NOT NULL,
      PRIMARY KEY (category_id, participant_id)
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS completed_categories (
      category_id TEXT PRIMARY KEY,
      completed_at INTEGER NOT NULL
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS nominations_category_status ON nominations(category_id, status)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS votes_category_nominee ON votes(category_id, nominee_id)");
  }

  state() {
    return this.sql.exec("SELECT * FROM room WHERE id = 1").toArray()[0] || null;
  }

  categories(row = this.state()) {
    return row ? JSON.parse(row.categories_json) : [];
  }

  async initialize(config) {
    if (this.state()) return { created: false };
    const now = Date.now();
    const categoryJson = JSON.stringify(config.categories);
    this.sql.exec(
      "INSERT INTO room (id,pin,title,phase,categories_json,voting_seconds,update_seconds,created_at) VALUES (1,?,?, 'lobby',?,?,?,?)",
      config.pin,
      config.title,
      categoryJson,
      config.durationSeconds,
      config.updateSeconds,
      now
    );
    await this.ctx.storage.put("host_token_hash", config.hostTokenHash);
    return { created: true, categories: config.categories };
  }

  async verifyHost(token) {
    if (!token) return false;
    return sameSecret(await hash(token), await this.ctx.storage.get("host_token_hash"));
  }

  participant(token) {
    if (!token) return null;
    return this.sql.exec("SELECT * FROM participants WHERE token_hash = ?", token).toArray()[0] || null;
  }

  async verifyParticipant(token) {
    if (!token) return null;
    return this.participant(await hash(token));
  }

  async join(nicknameInput, existingToken = "") {
    const nickname = cleanName(nicknameInput).slice(0, 32);
    const key = nameKey(nickname);
    if (nickname.length < 2 || nickname.length > 32) return fail("Enter a nickname between 2 and 32 characters.");
    const room = this.state();
    if (!room || room.phase === "finished") return fail("This live room is closed.", 404);
    if (room.phase !== "lobby" && room.phase !== "nominations" && room.phase !== "ready" && room.phase !== "voting" && room.phase !== "results") {
      return fail("Joining is closed for this event.", 409);
    }
    if (existingToken) {
      const existing = await this.verifyParticipant(existingToken);
      if (existing && existing.nickname_key === key) return { ok: true, nickname: existing.nickname, participantToken: existingToken, resumed: true };
      if (existing) return fail("This device is already joined under a different nickname. Re-enter that nickname to resume.", 409);
    }
    if (this.sql.exec("SELECT id FROM participants WHERE nickname_key = ?", key).toArray().length) {
      return fail("That nickname is already in this room. Choose another nickname or reconnect on the device where you joined.", 409);
    }
    const token = randomToken();
    this.sql.exec("INSERT INTO participants (id,nickname,nickname_key,token_hash,joined_at) VALUES (?,?,?,?,?)", crypto.randomUUID(), nickname, key, await hash(token), Date.now());
    this.broadcastPublic();
    return { ok: true, nickname, participantToken: token, resumed: false };
  }

  async nominate(participantToken, categoryId, nameInput) {
    const participant = await this.verifyParticipant(participantToken);
    if (!participant) return fail("Join the event again to continue.", 401);
    const room = this.state();
    if (!room || room.phase !== "nominations") return fail("Nominations are closed.", 409);
    const category = this.categories(room).find(item => item.id === categoryId);
    if (!category) return fail("Choose a valid category.");
    const name = cleanName(nameInput).slice(0, 80);
    const key = nameKey(name);
    if (name.length < 2) return fail("Enter a nominee name with at least 2 characters.");
    if (this.sql.exec("SELECT nomination_id FROM nomination_authors WHERE category_id = ? AND participant_id = ?", categoryId, participant.id).toArray().length) {
      return fail("You have already nominated someone in this category.", 409);
    }
    const existing = this.sql.exec("SELECT * FROM nominations WHERE category_id = ? AND name_key = ?", categoryId, key).toArray()[0];
    let nominationId;
    if (existing) {
      nominationId = existing.id;
      if (existing.status === "rejected") return fail("A host already declined this nomination.", 409);
      this.sql.exec("UPDATE nominations SET support_count = support_count + 1 WHERE id = ?", nominationId);
    } else {
      nominationId = crypto.randomUUID();
      this.sql.exec("INSERT INTO nominations (id,category_id,name,name_key,status,created_at) VALUES (?,?,?,?, 'pending',?)", nominationId, categoryId, name, key, Date.now());
    }
    this.sql.exec("INSERT INTO nomination_authors (category_id,nomination_id,participant_id) VALUES (?,?,?)", categoryId, nominationId, participant.id);
    this.broadcastHost();
    return { ok: true, message: existing ? "Your support was added to that nomination." : "Nomination sent to the host for review." };
  }

  async vote(participantToken, input) {
    const participant = await this.verifyParticipant(participantToken);
    if (!participant) return fail("Join the event again to continue.", 401);
    const room = this.state();
    if (!room) return fail("This live room could not be found.", 404);
    this.closeIfExpired(room);
    const fresh = this.state();
    if (fresh.phase !== "voting") return fail("Voting is not open right now.", 409);

    let selections = Array.isArray(input?.votes) ? input.votes : Array.isArray(input) ? input : [];
    if (!selections.length && input?.nomineeId) selections = [{ categoryId: input.categoryId || "", nomineeId: input.nomineeId }];
    if (!selections.length) return fail("Choose at least one nominee.");
    if (selections.length > this.categories(fresh).length) return fail("Choose no more than one nominee per category.");

    const chosenCategories = new Set();
    const validated = [];
    for (const selection of selections) {
      const nomineeId = String(selection?.nomineeId || "");
      let categoryId = String(selection?.categoryId || "");
      if (!categoryId && nomineeId) {
        categoryId = this.sql.exec("SELECT category_id FROM nominations WHERE id = ? AND status = 'approved'", nomineeId).toArray()[0]?.category_id || "";
      }
      const nominee = this.sql.exec("SELECT id,category_id FROM nominations WHERE id = ? AND category_id = ? AND status = 'approved'", nomineeId, categoryId).toArray()[0];
      if (!nominee) return fail("Choose an approved nominee from the matching category.");
      if (chosenCategories.has(categoryId)) return fail("Choose only one nominee in each category.");
      chosenCategories.add(categoryId);
      if (this.sql.exec("SELECT participant_id FROM votes WHERE category_id = ? AND participant_id = ?", categoryId, participant.id).toArray().length) {
        return fail("A vote in one of those categories has already been recorded.", 409);
      }
      validated.push({ categoryId, nomineeId });
    }

    const castAt = Date.now();
    for (const selection of validated) {
      this.sql.exec("INSERT INTO votes (category_id,nominee_id,participant_id,cast_at) VALUES (?,?,?,?)", selection.categoryId, selection.nomineeId, participant.id, castAt);
    }
    return { ok: true, message: "Votes received.", votedCategoryIds: validated.map(selection => selection.categoryId) };
  }

  async hostAction(token, action, body) {
    if (!await this.verifyHost(token)) return fail("Host access could not be verified.", 401);
    let room = this.state();
    if (!room) return fail("This live room could not be found.", 404);
    this.closeIfExpired(room);
    room = this.state();
    const now = Date.now();

    if (action === "start-nominations") {
      if (room.phase !== "lobby") return fail("Nominations can only start from the event lobby.", 409);
      this.sql.exec("UPDATE room SET phase = 'nominations' WHERE id = 1");
      this.broadcastAll();
      return { ok: true };
    }

    if (action === "approve" || action === "reject") {
      if (room.phase !== "nominations") return fail("The nomination queue is closed.", 409);
      const row = this.sql.exec("SELECT id,status FROM nominations WHERE id = ?", String(body.nominationId || "")).toArray()[0];
      if (!row || row.status !== "pending") return fail("That nomination is no longer waiting for review.", 404);
      this.sql.exec("UPDATE nominations SET status = ? WHERE id = ?", action === "approve" ? "approved" : "rejected", row.id);
      this.broadcastHost();
      this.broadcastPublic();
      return { ok: true };
    }

    if (action === "close-nominations") {
      if (room.phase !== "nominations") return fail("Nominations are already closed.", 409);
      this.sql.exec("UPDATE room SET phase = 'ready' WHERE id = 1");
      this.broadcastAll();
      return { ok: true };
    }

    if (action === "start-voting") {
      if (room.phase !== "ready") return fail("Voting can only be opened once, after nominations close.", 409);
      const nomineeCount = this.sql.exec("SELECT COUNT(*) AS count FROM nominations WHERE status = 'approved'").one().count;
      if (!nomineeCount) return fail("Approve at least one nominee before opening event voting.", 409);
      const endsAt = now + room.voting_seconds * 1000;
      this.sql.exec("UPDATE room SET phase = 'voting', active_category_id = NULL, voting_ends_at = ?, published_results_json = '[]', results_updated_at = ? WHERE id = 1", endsAt, now);
      this.publishResults();
      await this.ctx.storage.setAlarm(Math.min(endsAt, now + room.update_seconds * 1000));
      this.broadcastAll();
      return { ok: true, endsAt };
    }

    if (action === "close-voting") {
      if (room.phase !== "voting") return fail("There is no open event vote to close.", 409);
      this.finishPoll();
      await this.ctx.storage.deleteAlarm();
      this.broadcastAll();
      return { ok: true };
    }

    if (action === "finish") {
      if (room.phase === "voting") this.finishPoll();
      this.sql.exec("UPDATE room SET phase = 'finished', voting_ends_at = NULL, final_results_json = ? WHERE id = 1", JSON.stringify(this.finalResults()));
      await this.ctx.storage.deleteAlarm();
      this.broadcastAll();
      return { ok: true };
    }

    return fail("Unknown host action.");
  }

  closeIfExpired(room) {
    if (room.phase === "voting" && room.voting_ends_at && Date.now() >= room.voting_ends_at) {
      this.finishPoll();
      this.broadcastAll();
    }
  }

  finishPoll() {
    this.publishResults();
    this.sql.exec("UPDATE room SET phase = 'results', voting_ends_at = NULL, final_results_json = ? WHERE id = 1", JSON.stringify(this.finalResults()));
  }

  publishResults() {
    const results = this.finalResults().map(({ winners, ...category }) => category);
    this.sql.exec("UPDATE room SET published_results_json = ?, results_updated_at = ? WHERE id = 1", JSON.stringify(results), Date.now());
  }

  finalResults() {
    const room = this.state();
    if (!room) return [];
    return this.categories(room).map(category => {
      const nominees = this.sql.exec(
        `SELECT n.id,n.name,COUNT(v.participant_id) AS votes
         FROM nominations n
         LEFT JOIN votes v ON v.nominee_id = n.id AND v.category_id = n.category_id
         WHERE n.category_id = ? AND n.status = 'approved'
         GROUP BY n.id,n.name ORDER BY votes DESC,n.name COLLATE NOCASE ASC`,
        category.id
      ).toArray();
      const totalVotes = nominees.reduce((sum, item) => sum + Number(item.votes), 0);
      const list = nominees.map(item => ({
        nomineeId: item.id,
        name: item.name,
        votes: Number(item.votes),
        percentage: totalVotes ? Math.round(Number(item.votes) * 1000 / totalVotes) / 10 : 0
      }));
      const top = Math.max(0, ...list.map(item => item.votes));
      return {
        categoryId: category.id,
        category: category.title,
        totalVotes,
        nominees: list,
        winners: top ? list.filter(item => item.votes === top).map(item => item.name) : []
      };
    });
  }
  publicSnapshot() {
    const room = this.state();
    if (!room) return fail("This live room was not found or has not started.", 404);
    this.closeIfExpired(room);
    const current = this.state();
    const categories = this.categories(current);
    const approved = this.sql.exec("SELECT id,category_id,name,support_count FROM nominations WHERE status = 'approved' ORDER BY created_at,name COLLATE NOCASE").toArray();
    const nomineesByCategory = Object.fromEntries(categories.map(category => [category.id, approved.filter(nominee => nominee.category_id === category.id).map(nominee => ({ id: nominee.id, name: nominee.name, supportCount: nominee.support_count }))]));
    let publishedResults = current.published_results_json ? JSON.parse(current.published_results_json) : [];
    if (!Array.isArray(publishedResults)) {
      const legacyCategory = categories.find(category => category.id === current.active_category_id);
      publishedResults = legacyCategory ? [{ categoryId: legacyCategory.id, category: legacyCategory.title, ...publishedResults }] : [];
    }
    return {
      ok: true,
      pin: current.pin,
      title: current.title,
      phase: current.phase,
      categories,
      nomineesByCategory,
      activeCategoryId: current.active_category_id,
      completedCategoryIds: this.sql.exec("SELECT category_id FROM completed_categories ORDER BY completed_at").toArray().map(row => row.category_id),
      votingEndsAt: current.voting_ends_at,
      votingSeconds: current.voting_seconds,
      updateSeconds: current.update_seconds,
      participantCount: Number(this.sql.exec("SELECT COUNT(*) AS count FROM participants").one().count),
      results: publishedResults,
      finalResults: current.final_results_json ? JSON.parse(current.final_results_json) : [],
      resultsUpdatedAt: current.results_updated_at
    };
  }

  async participantState(token) {
    const participant = await this.verifyParticipant(token);
    if (!participant) return fail("Join the event again to continue.", 401);
    const room = this.state();
    if (!room) return fail("This live room could not be found.", 404);
    this.closeIfExpired(room);
    const votedCategoryIds = this.sql.exec("SELECT category_id FROM votes WHERE participant_id = ?", participant.id).toArray().map(row => row.category_id);
    const nominatedCategoryIds = this.sql.exec("SELECT category_id FROM nomination_authors WHERE participant_id = ?", participant.id).toArray().map(row => row.category_id);
    return { ok: true, votedCategoryIds, nominatedCategoryIds };
  }

  async hostSnapshot(token) {
    if (!await this.verifyHost(token)) return fail("Host access could not be verified.", 401);
    const publicData = this.publicSnapshot();
    if (!publicData.ok) return publicData;
    const pending = this.sql.exec(
      `SELECT id,category_id,name,support_count,created_at FROM nominations WHERE status = 'pending' ORDER BY created_at ASC`
    ).toArray();
    const rejected = this.sql.exec("SELECT COUNT(*) AS count FROM nominations WHERE status = 'rejected'").one().count;
    return { ...publicData, pending, rejectedCount: Number(rejected) };
  }

  async alarm() {
    const room = this.state();
    if (!room || room.phase !== "voting") return;
    const now = Date.now();
    if (room.voting_ends_at && now >= room.voting_ends_at) {
      this.finishPoll();
      this.broadcastAll();
      return;
    }
    this.publishResults();
    this.broadcastAll();
    const current = this.state();
    await this.ctx.storage.setAlarm(Math.min(current.voting_ends_at, now + current.update_seconds * 1000));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (!url.pathname.endsWith("/stream") || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("WebSocket connection required.", { status: 426 });
    }
    const role = "display";
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ role });
    this.sendSnapshot(server, role);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, message) {
    if (message === "ping") socket.send(JSON.stringify({ type: "pong", at: Date.now() }));
  }

  webSocketClose(socket, code, reason) {
    if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) socket.close(code, reason);
    else socket.close();
  }

  sendSnapshot(socket, role) {
    try {
      const data = role === "host" ? this.hostSnapshotForSocket() : this.publicSnapshot();
      socket.send(JSON.stringify({ type: "snapshot", data }));
    } catch {
      socket.send(JSON.stringify({ type: "error", message: "Could not load live event." }));
    }
  }

  hostSnapshotForSocket() {
    const data = this.publicSnapshot();
    if (!data.ok) return data;
    return { ...data, pending: this.sql.exec("SELECT id,category_id,name,support_count,created_at FROM nominations WHERE status = 'pending' ORDER BY created_at ASC").toArray() };
  }

  broadcast(role) {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() || {};
      if (role && attachment.role !== role) continue;
      this.sendSnapshot(socket, "display");
    }
  }

  broadcastPublic() { this.broadcast("display"); }
  broadcastHost() { this.broadcast("host"); }
  broadcastAll() { this.broadcast(); }
}
