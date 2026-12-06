import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const settings = window.AWARDS_SUPABASE || {};
const configured = Boolean(settings.url && settings.anonKey);
const db = configured ? createClient(settings.url, settings.anonKey) : null;
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const SAMPLE_CATEGORIES = [
  { id: "dressed", title: "Best Dressed", line: "Walks in, and the room reorganises.", nominees: ["Adaeze O.", "Tobi A.", "Chidi N.", "Zainab M."] },
  { id: "clown", title: "Class Clown", line: "One joke away from a detention.", nominees: ["Emeka U.", "Folake B.", "Seyi L.", "Amara K.", "Obinna C."] },
  { id: "brain", title: "Biggest Brain", line: "Reads the footnotes for fun.", nominees: ["Halima S.", "Temi D.", "Ifeanyi E.", "Adaeze O."] },
  { id: "heart", title: "Heart of the Class", line: "Everyone’s first call on a bad day.", nominees: ["Zainab M.", "Chidi N.", "Folake B.", "Tobi A."] },
  { id: "viral", title: "Most Likely to Go Viral", line: "Already has a following. Pending proof.", nominees: ["Seyi L.", "Amara K.", "Obinna C.", "Temi D."] },
  { id: "ceo", title: "Future CEO", line: "Will reply to this with a calendar link.", nominees: ["Ifeanyi E.", "Halima S.", "Emeka U.", "Tobi A."] }
];

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));
const slug = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const pad = (value) => String(value).padStart(2, "0");
const initials = (name) => String(name).replace(/[^A-Za-z ]/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join("").toUpperCase();
const safePhoto = (value) => {
  if (!value) return "";
  try {
    const url = new URL(value, location.href);
    return url.protocol === "https:" ? url.href : "";
  } catch { return ""; }
};
function art(name) {
  const h = Array.from(name).reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const hue = 22 + (h % 26);
  return '<svg class="art" viewBox="0 0 200 260" preserveAspectRatio="xMidYMid slice" aria-hidden="true" style="background:hsl(' +
    hue + ',24%,11%)"><circle cx="52" cy="66" r="54" fill="hsla(' + hue +
    ',55%,55%,.08)" stroke="rgba(201,164,92,.22)"/><circle cx="154" cy="145" r="72" fill="hsla(' +
    hue + ',55%,55%,.06)" stroke="rgba(201,164,92,.16)"/><path d="M0 220L200 32M-12 254L204 58" stroke="rgba(239,214,153,.08)"/></svg>';
}

let CATEGORIES = SAMPLE_CATEGORIES.map((c) => ({
  ...c,
  nominees: c.nominees.map((name) => ({ id: slug(name), name: name, photo: "" }))
}));
let preview = true;
let votingStatus = "preview";
let settingsSnapshot = null;
let selection = Object.create(null);
let activeIndex = 0;
let submitted = false;
let submitting = false;
let ballotChanged = false;
let requestId = null;
let requestFingerprint = null;
let searchTimer = 0;
let searchSequence = 0;

if (db) {
  try {
    const response = await db.rpc("get_public_ballot");
    if (!response.error && response.data) {
      settingsSnapshot = response.data;
      votingStatus = settingsSnapshot.status || "draft";
      const imported = Array.isArray(settingsSnapshot.categories) ? settingsSnapshot.categories : [];
      if (imported.length) {
        CATEGORIES = imported.map((category) => ({
          id: category.id,
          title: category.title,
          line: category.line || "",
          nominees: (category.nominees || []).map((nominee) => ({
            id: nominee.id,
            name: nominee.name,
            photo: safePhoto(nominee.photo),
            description: nominee.description || ""
          }))
        }));
        preview = false;
      }
    } else {
      votingStatus = "unavailable";
    }
  } catch {
    votingStatus = "unavailable";
  }
}

const N = CATEGORIES.length;
const hero = document.querySelector("#hero");
const track = document.querySelector("#vote");
const stage = document.querySelector("#stage");
const acc = document.querySelector("#acc");
const cats = [];
track.style.setProperty("--n", N);
if (preview) document.querySelector("#sample").hidden = false;

function statusLabel() {
  if (preview) return "Awards preview";
  if (votingStatus === "open") return "Voting is open";
  if (votingStatus === "scheduled") return "Voting is scheduled";
  if (votingStatus === "closed") return "Voting is closed";
  if (votingStatus === "draft") return "Ballot in preparation";
  return "Ballot temporarily unavailable";
}
document.querySelector("#heroStatus").textContent = statusLabel() + " · Class of 2026";
function updateIdentityCopy() {
  document.querySelector("#identityPrivacy").textContent =
    settingsSnapshot && settingsSnapshot.anonymous_voting === false
      ? "This ballot is configured to store your name with your choices. Your submission is final and only admins can view identified ballots."
      : "Your ballot is final after submission. Your name and one-time code are checked separately from the anonymous ballot.";
}
updateIdentityCopy();

acc.innerHTML = CATEGORIES.map((category, index) =>
  '<article class="cat" id="cat-' + index + '" data-i="' + index + '">' +
    '<button class="cat-h" type="button" aria-expanded="false" aria-controls="body-' + index + '">' +
      '<span class="n">' + pad(index + 1) + '</span>' +
      '<span class="tw"><span class="t">' + esc(category.title) + '</span><span class="q">' + esc(category.line) + '</span></span>' +
      '<span class="s" data-s></span>' +
    '</button>' +
    '<div class="cat-b" id="body-' + index + '" role="group" aria-label="' + esc(category.title) + ' nominees">' +
      '<div class="rail">' + category.nominees.map((nominee, nomineeIndex) =>
        '<button class="card" type="button" data-n="' + esc(nominee.id) + '" style="--i:' + nomineeIndex + '" aria-pressed="false">' +
          (nominee.photo ? '<img class="art ph" src="' + esc(nominee.photo) + '" alt="" loading="lazy">' : art(nominee.name) +
            '<span class="ini">' + esc(initials(nominee.name)) + '</span>') +
          '<span class="mark" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg></span>' +
          '<span class="meta"><span class="yours">Your choice</span><span class="nm">' + esc(nominee.name) + '</span></span>' +
        '</button>'
      ).join("") + '</div>' +
      '<div class="act"><p class="pick" data-pick></p><button class="btn" type="button" data-go></button></div>' +
    '</div>' +
  '</article>'
).join("");
cats.push(...acc.querySelectorAll(".cat"));

let trackTop = 0;
let step = 1;
function measure() {
  trackTop = track.getBoundingClientRect().top + scrollY;
  step = Math.max(1, (track.offsetHeight - stage.offsetHeight) / N);
}
function goto(index) {
  const behavior = reduce ? "auto" : "smooth";
  if (index >= N) {
    document.querySelector("#done").scrollIntoView({ behavior: behavior, block: "start" });
    return;
  }
  scrollTo({ top: trackTop + index * step + Math.min(24, step * 0.1), behavior: behavior });
}
function canChoose() {
  return !submitted && !ballotChanged && (preview || votingStatus === "open");
}
function canSubmit() {
  return Boolean(db && !preview && votingStatus === "open" && !submitted && !ballotChanged);
}
function paint() {
  let chosen = 0;
  cats.forEach((element, index) => {
    const category = CATEGORIES[index];
    const pick = selection[category.id];
    if (pick) chosen += 1;
    element.querySelectorAll(".card").forEach((card) => {
      const selected = card.dataset.n === pick;
      card.classList.toggle("sel", selected);
      card.classList.toggle("mine", selected);
      card.setAttribute("aria-pressed", selected ? "true" : "false");
      card.disabled = !canChoose();
    });
    element.querySelector("[data-s]").textContent = pick ? (category.nominees.find((n) => n.id === pick) || {}).name || "" : "";
    element.querySelector("[data-pick]").textContent = pick
      ? "Selected · " + ((category.nominees.find((n) => n.id === pick) || {}).name || "")
      : "Choose one nominee or skip";
    const button = element.querySelector("[data-go]");
    button.textContent = index === N - 1 ? "Review ballot" : (pick ? "Next category" : "Skip category");
  });

  document.querySelector("#tally").textContent = chosen + " / " + N + " selected";
  document.querySelector("#finmsg").textContent = submitted
    ? "Your ballot was received. It is final and cannot be changed."
    : (chosen ? chosen + " of " + N + " categories selected. You may skip the rest." : "No nominees selected yet. Choose at least one; any other category can be skipped.");
  document.querySelector("#rows").innerHTML = CATEGORIES.map((category, index) => {
    const nominee = category.nominees.find((item) => item.id === selection[category.id]);
    return '<li><span class="k">' + pad(index + 1) + '</span><span class="c">' + esc(category.title) +
      '</span><span class="v' + (nominee ? "" : " no") + '">' + (nominee ? esc(nominee.name) : "Skipped") +
      ' <button type="button" data-g="' + index + '">' + (submitted ? "View" : "Edit") + '</button></span></li>';
  }).join("");

  const finalButton = document.querySelector("#finalSubmit");
  finalButton.disabled = !canSubmit() || chosen === 0 || submitting;
  finalButton.textContent = submitted ? "Ballot submitted" : (preview ? "Preview only" : "Submit final ballot");
  let hint;
  if (submitted) hint = "Your final ballot has been received.";
  else if (ballotChanged) hint = "The ballot has changed. Reload this page to continue.";
  else if (preview) hint = "Preview only: no vote is saved. Live voting will be available after the organizer configures Supabase.";
  else if (votingStatus === "scheduled") hint = "Voting has not opened yet.";
  else if (votingStatus === "closed") hint = "Voting has closed. New submissions are disabled.";
  else if (votingStatus === "draft") hint = "The organizer is preparing the ballot.";
  else if (votingStatus !== "open") hint = "The ballot could not be reached. Try again later.";
  else hint = chosen ? "Review every category before submitting. You cannot change this ballot afterward." : "Select at least one nominee. You can skip any category.";
  document.querySelector("#finalHint").textContent = hint;
  document.querySelector("#mode").textContent = preview
    ? "Sample nominees are shown for preview. Nothing is stored in this browser."
    : statusLabel() + (settingsSnapshot && settingsSnapshot.ends_at ? " · Closes " + new Date(settingsSnapshot.ends_at).toLocaleString("en-NG", { timeZone: "Africa/Lagos" }) : "");
}

function setActive(index) {
  activeIndex = Math.max(0, Math.min(index, N - 1));
  cats.forEach((element, current) => {
    const active = current === activeIndex;
    element.classList.toggle("on", active);
    element.querySelector(".cat-h").setAttribute("aria-expanded", active ? "true" : "false");
    element.querySelector(".cat-b").inert = !active;
  });
  paint();
}

cats.forEach((element, index) => {
  const category = CATEGORIES[index];
  element.querySelector(".cat-h").addEventListener("click", () => {
    if (index !== activeIndex) goto(index);
  });
  element.querySelectorAll(".card").forEach((card) => card.addEventListener("click", () => {
    if (!canChoose()) return;
    selection[category.id] = card.dataset.n;
    paint();
  }));
  element.querySelector("[data-go]").addEventListener("click", () => goto(index + 1));
});
document.querySelector("#rows").addEventListener("click", (event) => {
  const button = event.target.closest("[data-g]");
  if (button) goto(Number(button.dataset.g));
});
document.querySelector("#finalSubmit").addEventListener("click", () => {
  if (canSubmit() && Object.keys(selection).length) {
    document.querySelector("#verifySummary").innerHTML = CATEGORIES.map((category) => {
      const nominee = category.nominees.find((item) => item.id === selection[category.id]);
      return "<p><b>" + esc(category.title) + "</b> · " + esc(nominee ? nominee.name : "Skipped") + "</p>";
    }).join("");
    document.querySelector("#verifyDialog").showModal();
  }
});

const dialog = document.querySelector("#verifyDialog");
const form = document.querySelector("#verifyForm");
const search = document.querySelector("#voterSearch");
const results = document.querySelector("#nameResults");
const voterId = document.querySelector("#voterId");
const chosenName = document.querySelector("#chosenName");
const codeInput = document.querySelector("#accessCode");
const errorBox = document.querySelector("#verifyError");
const submitButton = document.querySelector("#verifySubmit");

search.addEventListener("input", () => {
  clearTimeout(searchTimer);
  const q = search.value.trim();
  voterId.value = "";
  chosenName.textContent = "No name selected";
  results.replaceChildren();
  const sequence = ++searchSequence;
  if (q.length < 2 || !db) return;
  searchTimer = setTimeout(async () => {
    let data;
    try {
      const response = await db.functions.invoke("lookup-voters", { body: { query: q } });
      if (sequence !== searchSequence) return;
      if (response.error) throw response.error;
      data = response.data;
    } catch {
      if (sequence !== searchSequence) return;
      errorBox.textContent = "Name search is temporarily unavailable. Please try again.";
      return;
    }
    (data.matches || []).forEach((match) => {
      const option = document.createElement("button");
      option.type = "button";
      option.setAttribute("role", "option");
      option.textContent = match.display_name;
      option.addEventListener("click", () => {
        voterId.value = match.voter_id;
        search.value = match.display_name;
        chosenName.textContent = "Selected · " + match.display_name;
        results.replaceChildren();
        errorBox.textContent = "";
        codeInput.focus();
      });
      results.append(option);
    });
    if (!(data.matches || []).length) {
      const none = document.createElement("p");
      none.className = "chosen-name";
      none.textContent = "No matching eligible name found.";
      results.append(none);
    }
  }, 220);
});
document.querySelector("#cancelVerify").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => {
  if (!submitted) errorBox.textContent = "";
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!canSubmit()) return;
  if (!voterId.value) { errorBox.textContent = "Search for your name and select it from the list."; return; }
  if (!codeInput.value.trim()) { errorBox.textContent = "Enter the one-time code you received."; return; }
  if (!document.querySelector("#finalAck").checked) { errorBox.textContent = "Confirm that this ballot is final."; return; }

  const picks = CATEGORIES.filter((category) => selection[category.id]).map((category) => ({
    category_id: category.id,
    nominee_id: selection[category.id]
  }));
  const fingerprint = voterId.value + "|" + codeInput.value.trim().toUpperCase() + "|" + JSON.stringify(picks);
  if (!requestId || requestFingerprint !== fingerprint) {
    requestId = crypto.randomUUID();
    requestFingerprint = fingerprint;
  }
  submitting = true;
  submitButton.disabled = true;
  submitButton.textContent = "Submitting…";
  errorBox.textContent = "";
  paint();
  let data = null;
  let error = null;
  try {
    const result = await db.functions.invoke("submit-ballot", {
      body: {
        voter_id: voterId.value,
        code: codeInput.value.trim().toUpperCase(),
        request_id: requestId,
        picks: picks
      }
    });
    data = result.data;
    error = result.error;
  } catch (caught) {
    error = caught;
  }
  submitting = false;
  submitButton.disabled = false;
  submitButton.textContent = "Submit once";
  if (error || !data || data.accepted !== true) {
    let message = data && data.error ? data.error : "";
    if (!message && error && error.context && typeof error.context.json === "function") {
      try { message = ((await error.context.json()) || {}).error || ""; } catch {}
    }
    errorBox.textContent = message || "We couldn't confirm the submission. Try again; the same request is safe to retry.";
    paint();
    return;
  }

  submitted = true;
  requestId = null;
  requestFingerprint = null;
  codeInput.value = "";
  voterId.value = "";
  dialog.close();
  toast("Your ballot was submitted.");
  paint();
});

let ticking = false;
function tick() {
  ticking = false;
  const y = scrollY;
  hero.style.setProperty("--p", Math.min(1, y / innerHeight).toFixed(3));
  const progress = y - trackTop;
  const t = Math.max(0, Math.min(N - 0.001, progress / step));
  if (Math.abs(t - (activeIndex + 0.5)) > 0.56) setActive(Math.floor(t));
  document.querySelector("#bar").style.transform =
    "scaleX(" + Math.max(0, Math.min(1, progress / (step * N))).toFixed(4) + ")";
}
addEventListener("scroll", () => {
  if (!ticking) { ticking = true; requestAnimationFrame(tick); }
}, { passive: true });
addEventListener("resize", () => { measure(); tick(); });
addEventListener("load", () => { measure(); tick(); });
document.querySelector("#cue").addEventListener("click", (event) => {
  event.preventDefault();
  scrollTo({ top: trackTop - Math.round(innerHeight * 0.08), behavior: reduce ? "auto" : "smooth" });
});

function toast(message) {
  const element = document.querySelector("#toast");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(toast.timeout);
  toast.timeout = setTimeout(() => element.classList.remove("show"), 2800);
}

async function syncBallotState() {
  if (!db || preview || submitted) return;
  let data;
  try {
    const response = await db.rpc("get_public_ballot");
    if (response.error) throw response.error;
    data = response.data;
  } catch {
    data = null;
  }
  if (!data) {
    votingStatus = "unavailable";
  } else {
    const incomingIds = (data.categories || []).map((category) => category.id).join("|");
    const currentIds = CATEGORIES.map((category) => category.id).join("|");
    if (incomingIds !== currentIds) {
      ballotChanged = true;
      votingStatus = "unavailable";
    } else {
      settingsSnapshot = data;
      votingStatus = data.status || "draft";
      updateIdentityCopy();
    }
  }
  document.querySelector("#heroStatus").textContent = statusLabel() + " · Class of 2026";
  paint();
}
if (db && !preview) {
  setInterval(syncBallotState, 30000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) syncBallotState(); });
}

(function ticker() {
  const one = CATEGORIES.map((category) => "<span>" + esc(category.title) + "</span>").join("");
  document.querySelector("#tt").innerHTML = one + one + one + one;
})();

(function heroVideo() {
  const video = document.querySelector("#heroVideo");
  if (!video) return;
  video.muted = true;
  if (reduce) { video.removeAttribute("autoplay"); video.pause(); return; }
  new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) {
      const play = video.play();
      if (play && play.catch) play.catch(() => {});
    } else video.pause();
  }).observe(hero);
})();

measure();
setActive(0);
paint();
tick();
