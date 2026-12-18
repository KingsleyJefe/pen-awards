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
let selectedNomineeId = "";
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
  const nominees = snapshot.nomineesByCategory?.[snapshot.activeCategoryId] || [];
  if (selectedNomineeId && !nominees.some(nominee => nominee.id === selectedNomineeId)) selectedNomineeId = "";
  const alreadyVoted = localActions.voted.includes(snapshot.activeCategoryId);
  $("#activeCategory").textContent = snapshot.categories.find(category => category.id === snapshot.activeCategoryId)?.title || "Live vote";
  $("#voteChoices").innerHTML = nominees.map(nominee => `<button type="button" class="nominee-tile" data-choice="${escapeHTML(nominee.id)}" aria-pressed="${selectedNomineeId === nominee.id}"><strong>${escapeHTML(nominee.name)}</strong><span>${selectedNomineeId === nominee.id ? "Selected" : "Tap to choose"}</span></button>`).join("");
  $("#voteChoices").querySelectorAll("[data-choice]").forEach(button => button.addEventListener("click", () => {
    if (alreadyVoted) return;
    selectedNomineeId = button.dataset.choice;
    renderChoices();
    $("#castLiveVote").disabled = false;
    $("#castLiveVote").textContent = "Cast my vote";
  }));
  $("#castLiveVote").disabled = alreadyVoted || !selectedNomineeId;
  $("#castLiveVote").textContent = alreadyVoted ? "Vote recorded" : "Choose a nominee";
  if (alreadyVoted) setMessage("#voteMessage", "Your vote for this category is recorded.", "success");
}
function render(nextSnapshot) {
  const previousCategoryId = snapshot?.activeCategoryId;
  snapshot = nextSnapshot;
  if (previousCategoryId && previousCategoryId !== snapshot.activeCategoryId) {
    selectedNomineeId = "";
    setMessage("#voteMessage", "");
  }
  $("#joinPanel").hidden = true;
  $("#eventPanel").hidden = false;
  $("#eventTitle").textContent = snapshot.title;
  $("#greeting").textContent = `Welcome, ${nickname}`;
  const labels = { nominations: "Nominations open", ready: "Get ready", voting: "Voting live", results: "Round closed", finished: "Event ended" };
  const badge = $("#phaseBadge");
  badge.dataset.phase = snapshot.phase;
  badge.textContent = labels[snapshot.phase] || "Live";
  $("#nominationPane").hidden = snapshot.phase !== "nominations";
  $("#waitingPane").hidden = snapshot.phase !== "ready";
  $("#votingPane").hidden = snapshot.phase !== "voting";
  $("#resultsPane").hidden = snapshot.phase !== "results";
  $("#finishedPane").hidden = snapshot.phase !== "finished";
  populateCategories();
  if (snapshot.phase === "ready") $("#waitingMessage").textContent = "Nominations are closed. Watch the main screen; the host will start each category vote.";
  if (snapshot.phase === "results") {
    $("#resultsCategory").textContent = snapshot.categories.find(category => category.id === snapshot.activeCategoryId)?.title || "Category results";
    $("#waitingMessage").textContent = "The host is preparing the next category.";
  }
  if (snapshot.phase === "voting") renderChoices();
  setConnection(true, "Connected to the live room");
  clearInterval(countdownTimer);
  if (snapshot.phase === "voting" && snapshot.votingEndsAt) {
    const update = () => $("#secondsRemaining").textContent = Math.max(0, Math.ceil((snapshot.votingEndsAt - Date.now()) / 1000));
    update();
    countdownTimer = setInterval(update, 250);
  }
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
    saveLocal();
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
  if (!selectedNomineeId || !snapshot?.activeCategoryId) return;
  const votedCategoryId = snapshot.activeCategoryId;
  const nomineeId = selectedNomineeId;
  $("#castLiveVote").disabled = true;
  setMessage("#voteMessage", "Recording your vote…");
  try {
    await request(`/api/sessions/${pin}/vote`, { method: "POST", token: participantToken, body: { nomineeId } });
    if (!localActions.voted.includes(votedCategoryId)) localActions.voted.push(votedCategoryId);
    saveLocal();
    setMessage("#voteMessage", "Your vote is in. Watch the main screen for the next update.", "success");
    renderChoices();
  } catch (error) {
    setMessage("#voteMessage", error.message, "error");
    $("#castLiveVote").disabled = false;
  }
});

if (!apiBase) setConnection(false, "Live service is not configured yet");
