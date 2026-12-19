const $ = selector => document.querySelector(selector);
const apiBase = String(window.LIVE_EVENT_API_BASE || "").replace(/\/$/, "");
const pin = new URLSearchParams(location.search).get("pin") || "";
let socket = null;
let timer = null;
let snapshot = null;
let renderedJoinUrl = "";

const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const setConnection = (online, text) => {
  const element = $("#connection");
  element.dataset.online = String(online);
  element.textContent = text;
};
async function request(path) {
  const response = await fetch(`${apiBase}${path}`, { cache: "no-store" });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error(result.message || "Could not load the live event.");
  return result;
}
function setPhase(phase) {
  const labels = { lobby: "Joining lobby", nominations: "Nominations", ready: "Ready to vote", voting: "Voting live", results: "Results", finished: "Event complete" };
  const badge = $("#phaseBadge");
  badge.dataset.phase = phase || "nominations";
  badge.textContent = labels[phase] || "Live";
}
function categoryCards(data, approvedOnly = true) {
  return data.categories.map(category => {
    const people = data.nomineesByCategory?.[category.id] || [];
    return `<article class="category-card"><h3>${escapeHTML(category.title)}</h3><div class="small-list">${people.length ? people.map(person => `<div>${escapeHTML(person.name)}${person.supportCount > 1 ? ` <span>· ${person.supportCount} mentions</span>` : ""}</div>`).join("") : `<div>${approvedOnly ? "Awaiting approved nominations" : "No nominees"}</div>`}</div></article>`;
  }).join("");
}
function rowsMarkup(result) {
  const nominees = result?.nominees || [];
  if (!nominees.length) return '<p class="hint">No votes have been cast yet.</p>';
  const max = Math.max(1, ...nominees.map(item => Number(item.votes) || 0));
  return nominees.map(item => `<div class="result-row"><strong>${escapeHTML(item.name)}</strong><div class="result-track"><div class="result-fill" style="width:${Math.max(0, Math.min(100, (Number(item.votes) / max) * 100))}%"></div></div><span class="result-count">${Number(item.votes)} · ${Number(item.percentage).toFixed(1)}%</span></div>`).join("");
}
function resultsMarkup(results) {
  return (results || []).map(category => {
    const total = Number(category.totalVotes || 0);
    return `<section class="category-card"><h3>${escapeHTML(category.category)}</h3><div class="results">${rowsMarkup(category)}</div><p class="hint">${total} vote${total === 1 ? "" : "s"}</p></section>`;
  }).join("") || '<p class="hint">No category results are available yet.</p>';
}
function renderJoinInfo(roomPin) {
  const joinUrl = new URL("./index.html", location.href);
  joinUrl.searchParams.set("pin", roomPin);
  if (joinUrl.href === renderedJoinUrl) return;
  renderedJoinUrl = joinUrl.href;
  const link = $("#displayJoinLink");
  link.href = joinUrl.href;
  link.textContent = joinUrl.href;
  const message = $("#displayQrMessage");
  message.textContent = "";
  if (!window.QRCode?.toCanvas) {
    message.textContent = "QR code unavailable. Use the participant link above.";
    return;
  }
  try {
    window.QRCode.toCanvas($("#displayJoinQr"), joinUrl.href, { width: 220, margin: 1, color: { dark: "#10100e", light: "#ffffff" } })
      .catch(() => { message.textContent = "QR code could not be drawn. Use the participant link above."; });
  } catch {
    message.textContent = "QR code could not be drawn. Use the participant link above.";
  }
}
function render(data) {
  snapshot = data;
  renderJoinInfo(data.pin);
  $("#roomPanel").hidden = false;
  $("#eventEyebrow").textContent = data.title;
  const phaseCopy = {
    lobby: ["The room is ready.", "Scan the code or open the link to join before nominations begin."],
    nominations: ["Nominations are open.", "Explore the nominees across every category."],
    ready: ["Nominations are in.", "The host is preparing the event-wide vote."],
    voting: ["Voting is underway.", "Follow the live results as the room casts its votes."],
    results: ["Voting is closed.", "See the event results across every category."],
    finished: ["The winners are decided.", "Final results from every category."]
  };
  const [title, subtitle] = phaseCopy[data.phase] || phaseCopy.lobby;
  $("#eventTitle").textContent = title;
  $("#eventSubtitle").textContent = subtitle;
  $("#roomPin").textContent = data.pin;
  $("#participantCount").textContent = Number(data.participantCount || 0).toLocaleString();
  setPhase(data.phase);
  $("#lobbyView").hidden = data.phase !== "lobby";
  $("#nominationsView").hidden = data.phase !== "nominations";
  $("#waitingView").hidden = data.phase !== "ready";
  $("#votingView").hidden = data.phase !== "voting";
  $("#resultsView").hidden = data.phase !== "results";
  $("#finishedView").hidden = data.phase !== "finished";
  if (data.phase === "nominations") $("#approvedCategories").innerHTML = categoryCards(data, true);
  if (data.phase === "ready") $("#readyCategories").innerHTML = categoryCards(data, false);
  if (data.phase === "voting") {
    $("#resultsCadence").textContent = `Results update every ${data.updateSeconds} seconds`;
    $("#liveResults").innerHTML = resultsMarkup(data.results);
    $("#updatedAt").textContent = data.resultsUpdatedAt ? `Last update: ${new Date(data.resultsUpdatedAt).toLocaleTimeString()}` : "Waiting for the first update…";
  }
  if (data.phase === "results") $("#finalCategoryResults").innerHTML = resultsMarkup(data.results);
  if (data.phase === "finished") {
    $("#winnerCards").innerHTML = (data.finalResults || []).map(category => {
      const winners = category.winners || [];
      return `<article class="category-card"><h3>${escapeHTML(category.category)}</h3><div class="winner">${winners.length ? winners.map(escapeHTML).join("<br>") : "No votes recorded"}</div><div class="small-list">${(category.nominees || []).map(nominee => `<div>${escapeHTML(nominee.name)} · ${Number(nominee.votes)} vote${Number(nominee.votes) === 1 ? "" : "s"}</div>`).join("")}</div></article>`;
    }).join("");
  }
  clearInterval(timer);
  if (data.phase === "voting" && data.votingEndsAt) {
    const tick = () => $("#displayCountdown").textContent = `${Math.max(0, Math.ceil((data.votingEndsAt - Date.now()) / 1000))}s`;
    tick();
    timer = setInterval(tick, 250);
  } else $("#displayCountdown").textContent = "—";
  setConnection(true, "Live display connected");
}
function connect() {
  if (!apiBase || !/^\d{6}$/.test(pin)) return;
  if (socket && socket.readyState < 2) socket.close();
  const url = `${apiBase.replace(/^http/, "ws")}/api/sessions/${pin}/stream`;
  socket = new WebSocket(url);
  socket.onopen = () => setConnection(true, "Live display connected");
  socket.onmessage = event => {
    try {
      const message = JSON.parse(event.data);
      if (message.type === "snapshot" && message.data?.ok) render(message.data);
      else if (message.type === "error") setConnection(false, message.message);
    } catch {}
  };
  socket.onclose = () => {
    setConnection(false, "Reconnecting to live event…");
    setTimeout(connect, 1800);
  };
  socket.onerror = () => socket.close();
}

if (!apiBase) setConnection(false, "Live service is not configured yet");
else if (!/^\d{6}$/.test(pin)) setConnection(false, "Open this display with a six-digit room PIN");
else request(`/api/sessions/${pin}/snapshot`).then(render).then(connect).catch(error => setConnection(false, error.message));
