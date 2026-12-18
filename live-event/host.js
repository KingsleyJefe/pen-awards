const $ = selector => document.querySelector(selector);
const apiBase = String(window.LIVE_EVENT_API_BASE || "").replace(/\/$/, "");
const storageKey = "penultimate-live-host-session-v1";
let active = null;
let latest = null;
let refreshTimer = null;
let clockTimer = null;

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
  if (!apiBase) throw new Error("Set the Cloudflare Worker URL in live-event/config.js first.");
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error(result.message || "The live event service could not complete that action.");
  return result;
}

function saveSession() {
  if (active) localStorage.setItem(storageKey, JSON.stringify(active));
}
function showHost() {
  $("#setupPanel").hidden = true;
  $("#hostPanel").hidden = false;
  $("#roomPin").textContent = active.pin;
  $("#durationLabel").textContent = `${active.durationSeconds}s`;
  $("#intervalLabel").textContent = `${active.updateSeconds}s`;
  const joinUrl = new URL("./index.html", location.href);
  joinUrl.searchParams.set("pin", active.pin);
  const displayUrl = new URL("./display.html", location.href);
  displayUrl.searchParams.set("pin", active.pin);
  $("#joinLink").href = joinUrl.href;
  $("#joinLink").textContent = joinUrl.href;
  $("#displayLink").href = displayUrl.href;
  $("#displayLink").textContent = displayUrl.href;
  if (window.QRCode?.toCanvas) window.QRCode.toCanvas($("#joinQr"), joinUrl.href, { width: 152, margin: 1, color: { dark: "#10100e", light: "#ffffff" } }).catch(() => {});
}

function setPhase(phase) {
  const labels = { nominations: "Nominations open", ready: "Ready to vote", voting: "Voting live", results: "Category results", finished: "Event ended" };
  const badge = $("#phaseBadge");
  badge.dataset.phase = phase || "nominations";
  badge.textContent = labels[phase] || "Waiting";
}

function renderQueue(snapshot) {
  const categories = new Map(snapshot.categories.map(category => [category.id, category.title]));
  const queue = snapshot.pending || [];
  $("#queueCount").textContent = `${queue.length} waiting`;
  $("#queueEmpty").hidden = queue.length > 0;
  $("#queue").innerHTML = queue.map(item => `<article class="queue-item"><div><strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(categories.get(item.category_id) || "Category")} · ${Number(item.support_count || 1)} nomination${Number(item.support_count || 1) === 1 ? "" : "s"}</small></div><div class="queue-actions"><button class="btn" type="button" data-approve="${escapeHTML(item.id)}">Approve</button><button class="btn danger" type="button" data-reject="${escapeHTML(item.id)}">Reject</button></div></article>`).join("");
  $("#queue").querySelectorAll("[data-approve]").forEach(button => button.addEventListener("click", () => hostAction("approve", { nominationId: button.dataset.approve })));
  $("#queue").querySelectorAll("[data-reject]").forEach(button => button.addEventListener("click", () => hostAction("reject", { nominationId: button.dataset.reject })));
}

function renderControls(snapshot) {
  const categoryMap = new Map(snapshot.categories.map(category => [category.id, category.title]));
  const completed = new Set(snapshot.completedCategoryIds || []);
  const select = $("#voteCategory");
  const currentValue = select.value;
  select.innerHTML = snapshot.categories.map(category => {
    const categoryDone = completed.has(category.id);
    const nomineeCount = (snapshot.nomineesByCategory[category.id] || []).length;
    return `<option value="${escapeHTML(category.id)}" ${categoryDone ? "disabled" : ""}>${escapeHTML(category.title)} · ${nomineeCount} approved${categoryDone ? " · complete" : ""}</option>`;
  }).join("");
  if ([...select.options].some(option => option.value === currentValue && !option.disabled)) select.value = currentValue;
  else select.value = [...select.options].find(option => !option.disabled)?.value || "";
  const phase = snapshot.phase;
  $("#queuePanel").hidden = phase !== "nominations";
  $("#voteControls").hidden = phase === "nominations" || phase === "finished";
  $("#closeNominations").hidden = phase !== "nominations";
  const queueNeedsReview = (snapshot.pending || []).length > 0;
  $("#closeNominations").disabled = queueNeedsReview;
  $("#startVote").hidden = phase === "voting";
  $("#closeVote").hidden = phase !== "voting";
  $("#finishEvent").hidden = phase === "finished";
  $("#downloadFull").hidden = phase !== "finished";
  $("#downloadWinners").hidden = phase !== "finished";
  $("#startVote").disabled = !select.value || completed.has(select.value) || !(snapshot.nomineesByCategory[select.value] || []).length || phase === "voting";
  const remaining = snapshot.categories.some(category => !completed.has(category.id) && (snapshot.nomineesByCategory[category.id] || []).length > 0);
  if (phase === "voting") {
    const title = categoryMap.get(snapshot.activeCategoryId) || "Current category";
    setMessage("#nominationStatus", "");
    setMessage("#hostMessage", `${title} is open. Results publish every ${snapshot.updateSeconds} seconds; votes are stored as they arrive.`, "success");
  } else if (phase === "results") {
    setMessage("#nominationStatus", "");
    setMessage("#hostMessage", remaining ? "Category vote closed. Start another category or end the event." : "All categories are complete. End the event to publish final results.", "success");
  } else if (phase === "nominations" && queueNeedsReview) {
    setMessage("#nominationStatus", "Approve or reject every pending nomination before closing nominations.");
  } else if (phase === "nominations") {
    setMessage("#nominationStatus", "Nominations are open. Review suggestions, then close nominations to prepare voting.");
  } else {
    setMessage("#nominationStatus", "");
    setMessage("#hostMessage", remaining ? "Choose a category with approved nominees to start its timed vote." : "All categories are complete or have no approved nominees. End the event to publish final results.");
  }
}

function render(snapshot) {
  latest = snapshot;
  $("#participantCount").textContent = Number(snapshot.participantCount || 0).toLocaleString();
  setPhase(snapshot.phase);
  renderQueue(snapshot);
  renderControls(snapshot);
  setConnection(true, "Connected to Cloudflare live event");
  if (snapshot.phase === "voting" && snapshot.votingEndsAt) {
    const updateClock = () => {
      const remaining = Math.max(0, Math.ceil((snapshot.votingEndsAt - Date.now()) / 1000));
      $("#hostCountdown").textContent = `${remaining}s`;
    };
    updateClock();
    clearInterval(clockTimer);
    clockTimer = setInterval(updateClock, 250);
  } else {
    clearInterval(clockTimer);
    $("#hostCountdown").textContent = "";
  }
}

async function refresh() {
  if (!active) return;
  try {
    const snapshot = await request(`/api/sessions/${active.pin}/host-snapshot`, { token: active.hostToken });
    render(snapshot);
  } catch (error) {
    setConnection(false, error.message);
  }
}

function startRefresh() {
  clearInterval(refreshTimer);
  refresh();
  refreshTimer = setInterval(refresh, 2500);
}

async function hostAction(action, values = {}) {
  if (!active) return;
  try {
    await request(`/api/sessions/${active.pin}/host`, { method: "POST", token: active.hostToken, body: { action, ...values } });
    await refresh();
  } catch (error) {
    setMessage("#hostMessage", error.message, "error");
  }
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[\u0000-\u0020]*[=+\-@]/.test(text)) text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
}
function downloadCsv(fileName, rows) {
  const content = "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportLiveResults(winnersOnly) {
  if (!latest?.finalResults?.length) return;
  const rows = [["Category", winnersOnly ? "Winner" : "Nominee", "Votes", "Vote share", "Outcome"]];
  for (const category of latest.finalResults) {
    if (winnersOnly) {
      if (!category.winners.length) rows.push([category.category, "No votes recorded", 0, "0.0%", "No votes"]);
      else for (const winner of category.winners) {
        const nominee = category.nominees.find(item => item.name === winner);
        rows.push([category.category, winner, nominee?.votes || 0, `${(nominee?.percentage || 0).toFixed(1)}%`, category.winners.length > 1 ? "Joint winner" : "Winner"]);
      }
    } else if (!category.nominees.length) {
      rows.push([category.category, "No approved nominees", 0, "0.0%", "No result"]);
    } else {
      for (const nominee of category.nominees) {
        const outcome = !category.totalVotes ? "No votes recorded" : category.winners.includes(nominee.name) ? (category.winners.length > 1 ? "Joint winner" : "Winner") : "Other";
        rows.push([category.category, nominee.name, nominee.votes, `${nominee.percentage.toFixed(1)}%`, outcome]);
      }
    }
  }
  const date = new Date().toISOString().slice(0, 10);
  downloadCsv(`penultimate-live-${winnersOnly ? "winners" : "full-results"}-${date}.csv`, rows);
}

$("#createForm").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button[type=submit]");
  button.disabled = true;
  setMessage("#setupMessage", "Creating the live room…");
  try {
    const response = await request("/api/sessions", {
      method: "POST",
      body: {
        hostPassword: $("#hostPassword").value,
        title: $("#eventTitle").value,
        categories: $("#categories").value.split(/\r?\n/),
        durationSeconds: Number($("#duration").value),
        updateSeconds: Number($("#interval").value)
      }
    });
    active = { pin: response.pin, hostToken: response.hostToken, durationSeconds: Number($("#duration").value), updateSeconds: Number($("#interval").value) };
    saveSession();
    showHost();
    startRefresh();
    setMessage("#setupMessage", "Room created.", "success");
  } catch (error) {
    setMessage("#setupMessage", error.message, "error");
    setConnection(false, "Live service unavailable");
  } finally {
    button.disabled = false;
  }
});

$("#closeNominations").addEventListener("click", () => hostAction("close-nominations"));
$("#startVote").addEventListener("click", () => hostAction("start-voting", { categoryId: $("#voteCategory").value }));
$("#voteCategory").addEventListener("change", () => { if (latest) renderControls(latest); });
$("#closeVote").addEventListener("click", () => hostAction("close-voting"));
$("#finishEvent").addEventListener("click", () => {
  if (confirm("End this live event and show the complete results?")) hostAction("finish");
});
$("#copyPin").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(active.pin); $("#copyPin").textContent = "Copied"; }
  catch { $("#copyPin").textContent = active.pin; }
  setTimeout(() => { $("#copyPin").textContent = "Copy room PIN"; }, 1600);
});
$("#downloadFull").addEventListener("click", () => exportLiveResults(false));
$("#downloadWinners").addEventListener("click", () => exportLiveResults(true));

try {
  const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
  if (saved?.pin && saved?.hostToken) {
    active = saved;
    showHost();
    startRefresh();
  } else setConnection(!!apiBase, apiBase ? "Live service ready" : "Configure live-event/config.js to connect");
} catch {
  setConnection(!!apiBase, apiBase ? "Live service ready" : "Configure live-event/config.js to connect");
}
