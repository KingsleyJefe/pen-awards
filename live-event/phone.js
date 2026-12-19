const $ = selector => document.querySelector(selector);
const apiBase = String(window.LIVE_EVENT_API_BASE || "").replace(/\/$/, "");
const params = new URLSearchParams(location.search);
const pinInput = $("#pin");
const suppliedPin = params.get("pin") || "";
if (/^\d{6}$/.test(suppliedPin)) pinInput.value = suppliedPin;
let pin = "";
let nickname = "";
let participantToken = "";
let snapshot = null;
let selectedNominees = {};
let socket = null;
let reconnectTimer = null;
let countdownTimer = null;
let localActions = { nominated: [], voted: [] };

const keyFor = roomPin => `penultimate-live-player-${roomPin}-v1`;
const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const setMessage = (selector, text, kind = "") => {
  const element = $(selector);
  element.textContent = text || "";
  element.className = "message" + (kind ? ` ${kind}` : "");
};
const setConnection = (online, text) => {
  const element = $("#connection");
  element.dataset.online = String(online);
  element.textContent = text;
};
async function request(path, { method = "GET", token = "", body } = {}) {
  if (!apiBase) throw new Error("The live event service is not configured for this site yet.");
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error(result.message || "Could not connect to the live event.");
  return result;
}
function saveLocal() {
  localStorage.setItem(keyFor(pin), JSON.stringify({ nickname, participantToken, localActions }));
}
function populateCategories() {
  if (!snapshot) return;
  const select = $("#nominationCategory");
  const current = select.value;
  select.innerHTML = snapshot.categories.map(category => {
    const used = localActions.nominated.includes(category.id);
    return `<option value="${escapeHTML(category.id)}" ${used ? "disabled" : ""}>${escapeHTML(category.title)}${used ? " · nominated" : ""}</option>`;
  }).join("");
  if ([...select.options].some(option => option.value === current && !option.disabled)) select.value = current;
}
function renderChoices() {
  if (!snapshot) return;
  const voteCategories = snapshot.categories.filter(category => (snapshot.nomineesByCategory?.[category.id] || []).length > 0);
  $("#voteChoices").innerHTML = voteCategories.map(category => {
    const nominees = snapshot.nomineesByCategory[category.id] || [];
    const alreadyVoted = localActions.voted.includes(category.id);
    if (alreadyVoted) delete selectedNominees[category.id];
    if (selectedNominees[category.id] && !nominees.some(nominee => nominee.id === selectedNominees[category.id])) delete selectedNominees[category.id];
    const nomineeButtons = nominees.map(nominee => {
      const selected = selectedNominees[category.id] === nominee.id;
      return `<button type="button" class="nominee-tile" data-category="${escapeHTML(category.id)}" data-choice="${escapeHTML(nominee.id)}" aria-pressed="${selected}" ${alreadyVoted ? "disabled" : ""}><strong>${escapeHTML(nominee.name)}</strong><span>${alreadyVoted ? "Vote recorded" : selected ? "Selected" : "Tap to choose"}</span></button>`;
    }).join("");
    return `<section class="category-card live-vote-category"><h3>${escapeHTML(category.title)}${alreadyVoted ? " · recorded" : ""}</h3><div class="nominee-grid">${nomineeButtons}</div></section>`;
  }).join("") || '<p class="hint">There are no approved nominees to vote for yet.</p>';
  $("#voteChoices").querySelectorAll("[data-choice]").forEach(button => button.addEventListener("click", () => {
    const categoryId = button.dataset.category;
    if (localActions.voted.includes(categoryId)) return;
    selectedNominees[categoryId] = button.dataset.choice;
    renderChoices();
  }));
  const count = Object.keys(selectedNominees).filter(categoryId => !localActions.voted.includes(categoryId)).length;
  $("#castLiveVote").disabled = count === 0;
  $("#castLiveVote").textContent = count ? `Cast ${count} ${count === 1 ? "vote" : "votes"}` : "Choose at least one nominee";
}
function render(nextSnapshot) {
  const leavingVoting = snapshot?.phase === "voting" && nextSnapshot.phase !== "voting";
  const enteringVoting = snapshot?.phase !== "voting" && nextSnapshot.phase === "voting";
  snapshot = nextSnapshot;
  if (leavingVoting || enteringVoting) {
    selectedNominees = {};
    setMessage("#voteMessage", "");
  }
  $("#joinPanel").hidden = true;
  $("#eventPanel").hidden = false;
  $("#eventTitle").textContent = snapshot.title;
  $("#greeting").textContent = `Welcome, ${nickname}`;
  const labels = { lobby: "Joining lobby", nominations: "Nominations open", ready: "Get ready", voting: "Voting live", results: "Voting closed", finished: "Event ended" };
  const badge = $("#phaseBadge");
  badge.dataset.phase = snapshot.phase;
  badge.textContent = labels[snapshot.phase] || "Live";
  $("#lobbyPane").hidden = snapshot.phase !== "lobby";
  $("#nominationPane").hidden = snapshot.phase !== "nominations";
  $("#waitingPane").hidden = snapshot.phase !== "ready";
  $("#votingPane").hidden = snapshot.phase !== "voting";
  $("#resultsPane").hidden = snapshot.phase !== "results";
  $("#finishedPane").hidden = snapshot.phase !== "finished";
  populateCategories();
  if (snapshot.phase === "lobby") $("#lobbyMessage").textContent = "You have joined. The host will start nominations when the room is ready.";
  if (snapshot.phase === "ready") $("#waitingMessage").textContent = "Nominations are closed. The host will open voting across all categories.";
  if (snapshot.phase === "voting") renderChoices();
  setConnection(true, "Connected to the live room");
  clearInterval(countdownTimer);
  if (snapshot.phase === "voting" && snapshot.votingEndsAt) {
    const update = () => $("#secondsRemaining").textContent = Math.max(0, Math.ceil((snapshot.votingEndsAt - Date.now()) / 1000));
    update();
    countdownTimer = setInterval(update, 250);
  }
}
async function refreshParticipantState() {
  const state = await request(`/api/sessions/${pin}/participant-state`, { token: participantToken });
  localActions = {
    nominated: [...new Set(state.nominatedCategoryIds || [])],
    voted: [...new Set(state.votedCategoryIds || [])]
  };
  saveLocal();
}
function connectStream() {
  clearTimeout(reconnectTimer);
  if (!pin || !apiBase) return;
  if (socket && socket.readyState < 2) socket.close();
  const streamUrl = `${apiBase.replace(/^http/, "ws")}/api/sessions/${pin}/stream`;
  socket = new WebSocket(streamUrl);
  socket.onopen = () => setConnection(true, "Connected to the live room");
  socket.onmessage = event => {
    try {
      const message = JSON.parse(event.data);
      if (message.type === "snapshot" && message.data?.ok) render(message.data);
    } catch {}
  };
  socket.onclose = () => {
    setConnection(false, "Reconnecting to the live room…");
    reconnectTimer = setTimeout(connectStream, 1800);
  };
  socket.onerror = () => socket.close();
}

$("#joinForm").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button[type=submit]");
  button.disabled = true;
  setMessage("#joinMessage", "Joining…");
  pin = pinInput.value.trim();
  nickname = $("#nickname").value.trim();
  try {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(keyFor(pin)) || "null"); } catch {}
    const joined = await request(`/api/sessions/${pin}/join`, {
      method: "POST",
      body: { nickname, participantToken: saved?.participantToken || "" }
    });
    nickname = joined.nickname;
    participantToken = joined.participantToken;
    localActions = saved?.localActions || { nominated: [], voted: [] };
    await refreshParticipantState();
    const room = await request(`/api/sessions/${pin}/snapshot`);
    render(room);
    connectStream();
  } catch (error) {
    setMessage("#joinMessage", error.message, "error");
    setConnection(false, "Not connected");
  } finally {
    button.disabled = false;
  }
});

$("#nominationForm").addEventListener("submit", async event => {
  event.preventDefault();
  const categoryId = $("#nominationCategory").value;
  const button = event.currentTarget.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const result = await request(`/api/sessions/${pin}/nominate`, { method: "POST", token: participantToken, body: { categoryId, name: $("#nomineeName").value } });
    localActions.nominated.push(categoryId);
    saveLocal();
    $("#nomineeName").value = "";
    populateCategories();
    setMessage("#nominationMessage", result.message, "success");
  } catch (error) {
    setMessage("#nominationMessage", error.message, "error");
  } finally {
    button.disabled = false;
  }
});

$("#castLiveVote").addEventListener("click", async () => {
  const votes = Object.entries(selectedNominees)
    .filter(([categoryId]) => !localActions.voted.includes(categoryId))
    .map(([categoryId, nomineeId]) => ({ categoryId, nomineeId }));
  if (!votes.length) return;
  $("#castLiveVote").disabled = true;
  setMessage("#voteMessage", "Recording your votes…");
  try {
    const result = await request(`/api/sessions/${pin}/vote`, { method: "POST", token: participantToken, body: { votes } });
    localActions.voted = [...new Set([...localActions.voted, ...(result.votedCategoryIds || votes.map(vote => vote.categoryId))])];
    for (const vote of votes) delete selectedNominees[vote.categoryId];
    saveLocal();
    renderChoices();
    setMessage("#voteMessage", `Your votes in ${votes.length} ${votes.length === 1 ? "category were" : "categories were"} recorded. You can still vote in other categories before time runs out.`, "success");
  } catch (error) {
    setMessage("#voteMessage", error.message, "error");
    try {
      await refreshParticipantState();
      renderChoices();
    } catch {}
    $("#castLiveVote").disabled = Object.keys(selectedNominees).length === 0;
  }
});

if (!apiBase) setConnection(false, "Live service is not configured yet");
