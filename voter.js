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

const sounds = {
  selection: new Audio(new URL("./media/sounds/selection.wav", import.meta.url)),
  button: new Audio(new URL("./media/sounds/button-click.wav", import.meta.url)),
  success: new Audio(new URL("./media/sounds/success.wav", import.meta.url)),
  error: new Audio(new URL("./media/sounds/error.wav", import.meta.url))
};
Object.values(sounds).forEach((sound) => { sound.preload = "auto"; sound.volume = 0.55; });
const soundToggle = document.querySelector("#soundToggle");
const soundToggleLabel = document.querySelector("#soundToggleLabel");
const backgroundSound = document.querySelector("#backgroundSound");
backgroundSound.loop = true;
backgroundSound.preload = "none";
backgroundSound.volume = 0.15;
let backgroundMusicEnabled = false;
let soundLabelTimeout = 0;
function startBackgroundSound() {
  if (!backgroundMusicEnabled || !backgroundSound.paused) return;
  try {
    backgroundSound.preload = "auto";
    const playback = backgroundSound.play();
    if (playback && typeof playback.catch === "function") playback.catch(() => {});
  } catch {}
}
function updateSoundToggle(showLabel = false) {
  soundToggle.setAttribute("aria-pressed", backgroundMusicEnabled ? "true" : "false");
  soundToggle.setAttribute("aria-label", backgroundMusicEnabled ? "Turn background music off" : "Turn background music on");
  soundToggleLabel.textContent = backgroundMusicEnabled ? "Music on" : "Music off";
  soundToggle.dataset.labelVisible = showLabel ? "true" : "false";
  window.clearTimeout(soundLabelTimeout);
  soundLabelTimeout = showLabel ? window.setTimeout(() => {
    soundToggle.dataset.labelVisible = "false";
    soundLabelTimeout = 0;
  }, 3000) : 0;
}
updateSoundToggle();
soundToggle.addEventListener("click", () => {
  backgroundMusicEnabled = !backgroundMusicEnabled;
  if (!backgroundMusicEnabled) {
    backgroundSound.pause();
  } else startBackgroundSound();
  updateSoundToggle(true);
});
function playSound(name) {
  const sound = sounds[name];
  if (!sound) return;
  sound.currentTime = 0;
  const playback = sound.play();
  if (playback && typeof playback.catch === "function") playback.catch(() => {});
}

let CATEGORIES = SAMPLE_CATEGORIES.map((c) => ({
  ...c,
  nominees: c.nominees.map((name) => ({ id: slug(name), name: name, photo: "" }))
}));
let preview = true;
let votingStatus = "preview";
let settingsSnapshot = null;
let selection = Object.create(null);
let selectedIsMakeup = false;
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
if (N > 6) track.classList.add("many-categories");
track.style.setProperty("--n", N);
function updateIdentityCopy() {
  document.querySelector("#identityPrivacy").textContent = selectedIsMakeup
    ? settingsSnapshot && settingsSnapshot.anonymous_voting === false
      ? "This make-up code adds votes for categories not included in your earlier ballot. Your earlier choices remain counted. This ballot is not anonymous, so admins can view these choices with your name."
      : "This make-up code adds votes for categories not included in your earlier ballot. Your earlier choices remain counted, and you may only submit categories listed with your code."
    : preview
      ? "This ballot is a preview. Your choices are not saved, and name search and code verification are available when live voting opens."
      : settingsSnapshot && settingsSnapshot.anonymous_voting === false
      ? "This ballot is configured to store your name with your choices. Your submission is final and only admins can view identified ballots."
      : "Your ballot is final after submission. Your name and one-time code are checked separately from the anonymous ballot.";
  const availability = document.querySelector("#identityAvailability");
  let message = "";
  if (preview) message = "Preview only: identity verification and ballot submission are unavailable until live voting is enabled.";
  else if (votingStatus === "scheduled") message = "Voting has not opened yet.";
  else if (votingStatus === "closed") message = "Voting has closed. New submissions are disabled.";
  else if (votingStatus === "draft") message = "The organizer is preparing the ballot.";
  else if (votingStatus !== "open") message = "The ballot could not be reached. Try again later.";
  availability.textContent = message;
  availability.hidden = !message;
}
updateIdentityCopy();

acc.innerHTML = CATEGORIES.map((category, index) =>
  '<article class="cat" id="cat-' + index + '" data-i="' + index + '">' +
    '<button class="cat-h" type="button" aria-expanded="false" aria-controls="body-' + index + '">' +
      '<span class="n">' + pad(index + 1) + '</span>' +
      '<span class="tw"><span class="t">' + esc(category.title) + '</span></span>' +
      '<span class="s" data-s></span>' +
    '</button>' +
    '<div class="cat-b" id="body-' + index + '" role="group" aria-label="' + esc(category.title) + ' nominees">' +
      '<div class="rail">' + category.nominees.map((nominee, nomineeIndex) =>
        '<button class="card" type="button" data-n="' + esc(nominee.id) + '" style="--i:' + nomineeIndex + '" aria-pressed="false">' +
          (nominee.photo ? '<img class="art ph" data-src="' + esc(nominee.photo) + '" alt="" width="600" height="750" loading="lazy" decoding="async">' : art(nominee.name) +
            '<span class="ini">' + esc(initials(nominee.name)) + '</span>') +
          '<span class="mark" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg></span>' +
          '<span class="meta"><span class="yours">Your choice</span><span class="nm">' + esc(nominee.name) + '</span></span>' +
        '</button>'
      ).join("") + '</div>' +
      (index < N - 1 ? '<p class="next-category"><span>Up next</span><strong>' + esc(CATEGORIES[index + 1].title) + '</strong></p>' : '') +
      '<div class="act">' +
        '<button class="btn secondary" type="button" data-prev aria-label="Previous category">Previous</button>' +
        '<p class="pick" data-pick></p>' +
        '<button class="btn" type="button" data-go></button>' +
      '</div>' +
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
  if (index < 0 || index >= N) return;
  measure();
  const targetTop = trackTop + index * step + step * 0.6;
  scrollTo({ top: targetTop, behavior: behavior });
}
function canChoose() {
  return !submitted && !ballotChanged && (preview || votingStatus === "open");
}
function canSubmit() {
  return Boolean(db && !preview && votingStatus === "open" && !submitted && !ballotChanged);
}
const reviewDrawer = document.querySelector("#reviewDrawer");
const successDialog = document.querySelector("#successDialog");
const continueToAuth = document.querySelector("#continueToAuth");
let reviewClosing = false;
let reviewCloseTimer = 0;
let reviewCloseCallback = null;

function finishReviewClose() {
  if (!reviewDrawer.open || !reviewClosing) return;
  reviewDrawer.close();
  reviewClosing = false;
  clearTimeout(reviewCloseTimer);
  const callback = reviewCloseCallback;
  reviewCloseCallback = null;
  if (callback) callback();
}
function closeReview(callback) {
  if (!reviewDrawer.open) { if (callback) callback(); return; }
  reviewClosing = true;
  reviewCloseCallback = callback || null;
  reviewDrawer.classList.remove("is-visible");
  if (reduce) { finishReviewClose(); return; }
  reviewDrawer.addEventListener("transitionend", function onEnd(event) {
    if (event.target !== reviewDrawer || event.propertyName !== "transform") return;
    reviewDrawer.removeEventListener("transitionend", onEnd);
    finishReviewClose();
  });
  clearTimeout(reviewCloseTimer);
  reviewCloseTimer = setTimeout(finishReviewClose, 420);
}
function openReview() {
  if (reviewDrawer.open) {
    if (reviewClosing) {
      reviewClosing = false;
      reviewCloseCallback = null;
      clearTimeout(reviewCloseTimer);
      reviewDrawer.classList.add("is-visible");
    }
    paint();
    return;
  }
  paint();
  reviewDrawer.showModal();
  const trigger = cats[N - 1]?.querySelector("[data-go]");
  if (trigger) trigger.setAttribute("aria-expanded", "true");
  requestAnimationFrame(() => reviewDrawer.classList.add("is-visible"));
}
let successCloseTimer = 0;
function openSuccess() {
  if (successDialog.open) return;
  successDialog.showModal();
  requestAnimationFrame(() => successDialog.classList.add("is-visible"));
}
function closeSuccess() {
  if (!successDialog.open) return;
  successDialog.classList.remove("is-visible");
  clearTimeout(successCloseTimer);
  if (reduce) { successDialog.close(); return; }
  successCloseTimer = setTimeout(() => {
    if (successDialog.open) successDialog.close();
  }, 380);
}

function selectedBallotMarkup() {
  return CATEGORIES.map((category) => {
    const nominee = category.nominees.find((item) => item.id === selection[category.id]);
    if (!nominee) return "";
    return '<li><span class="award">' + esc(category.title) + '</span><span class="nominee">' + esc(nominee.name) + '</span></li>';
  }).join("");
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
    const previousButton = element.querySelector("[data-prev]");
    previousButton.hidden = index === 0;
    const button = element.querySelector("[data-go]");
    button.textContent = index === N - 1 ? (submitted ? "Ballot submitted" : "Cast Your Votes") : "Next category";
    button.dataset.mode = index === N - 1 ? "review" : "next";
    if (index === N - 1) {
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-controls", "reviewDrawer");
      button.setAttribute("aria-expanded", reviewDrawer.open ? "true" : "false");
      button.disabled = submitted || ballotChanged;
    } else {
      button.removeAttribute("aria-haspopup");
      button.removeAttribute("aria-controls");
      button.removeAttribute("aria-expanded");
      button.disabled = false;
    }
  });

  document.querySelector("#trayCount").textContent = chosen + "/" + N + " selected";
  document.querySelector("#selectedRows").innerHTML = selectedBallotMarkup();
  document.querySelector("#reviewEmpty").hidden = chosen > 0;
  const continueButton = document.querySelector("#continueToAuth");
  continueButton.disabled = chosen === 0 || submitted || ballotChanged || (!preview && !canSubmit());
  continueButton.textContent = submitted ? "Ballot submitted" : "Continue";
  let reviewMessage;
  if (submitted) reviewMessage = "Your ballot has been received and is final.";
  else if (ballotChanged) reviewMessage = "The ballot has changed. Reload this page to continue.";
  else if (!chosen) reviewMessage = "Select at least one nominee. You may skip any other category.";
  else if (preview) reviewMessage = "Preview only: your choices will not be submitted.";
  else reviewMessage = "You may skip any other category. Your ballot is final after submission.";
  document.querySelector("#reviewHint").textContent = reviewMessage;
  const identityEnabled = canSubmit();
  search.disabled = !identityEnabled;
  codeInput.disabled = !identityEnabled;
  document.querySelector("#finalAck").disabled = !identityEnabled;
  document.querySelector("#verifySubmit").disabled = !canSubmit() || submitting;
}

function setActive(index) {
  activeIndex = Math.max(0, Math.min(index, N - 1));
  cats.forEach((element, current) => {
    const active = current === activeIndex;
    element.classList.toggle("on", active);
    element.querySelector(".cat-h").setAttribute("aria-expanded", active ? "true" : "false");
    element.querySelector(".cat-b").inert = !active;
    if(active)element.querySelectorAll("img[data-src]").forEach(img=>{img.src=img.dataset.src;img.removeAttribute("data-src");});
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
    if (selection[category.id] === card.dataset.n) delete selection[category.id];
    else selection[category.id] = card.dataset.n;
    playSound("selection");
    paint();
  }));
  element.querySelector("[data-prev]").addEventListener("click", () => goto(index - 1));
  element.querySelector("[data-go]").addEventListener("click", () => {
    if (index < N - 1) goto(index + 1);
    else openReview();
  });
});
document.querySelector("#closeReview").addEventListener("click", () => closeReview());
document.querySelector("#closeSuccess").addEventListener("click", closeSuccess);
document.querySelector("#successDone").addEventListener("click", closeSuccess);
successDialog.addEventListener("cancel", (event) => { event.preventDefault(); closeSuccess(); });
successDialog.addEventListener("click", (event) => { if (event.target === successDialog) closeSuccess(); });
document.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target.closest("button") : null;
  if (!target || target.disabled || target.matches(".card")) return;
  playSound("button");
}, true);
reviewDrawer.addEventListener("close", () => cats[N - 1]?.querySelector("[data-go]").setAttribute("aria-expanded", "false"));
reviewDrawer.addEventListener("cancel", (event) => { event.preventDefault(); closeReview(); });
reviewDrawer.addEventListener("click", (event) => { if (event.target === reviewDrawer) closeReview(); });
continueToAuth.addEventListener("click", () => {
  if (!Object.keys(selection).length || submitted || ballotChanged || (!preview && !canSubmit())) return;
  closeReview(() => {
    errorBox.textContent = "";
    openVerification();
  });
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
const coverageWarning = document.querySelector("#coverageWarning");
const finalAckCopy = document.querySelector("#finalAckCopy");
function showVerificationError(message) {
  errorBox.textContent = message;
  playSound("error");
}
let verificationClosing = false;
let verificationCloseTimer = 0;

function updateVerificationCopy() {
  const chosen = Object.keys(selection).length;
  const partial = chosen < N;
  coverageWarning.hidden = selectedIsMakeup ? false : !partial;
  coverageWarning.textContent = selectedIsMakeup
    ? "Make-up ballot: choose any or all categories listed with your code. Categories you skip will not be counted, and your first ballot remains counted."
    : partial
      ? `You selected ${chosen} of ${N} categories. If you meant to vote in more, use “Back to review” to add them. You can still submit this partial ballot, but submission is final.`
      : "";
  finalAckCopy.textContent = selectedIsMakeup
    ? "I understand this extra ballot is final, skipped categories are not recorded, and my first ballot remains counted."
    : partial
      ? `I understand I selected ${chosen} of ${N} categories and cannot change this ballot after submitting.`
      : "I understand I cannot edit or submit this ballot again.";
}
function openVerification() {
  updateVerificationCopy();
  document.querySelector("#finalAck").checked = false;
  dialog.classList.remove("is-visible");
  dialog.showModal();
  requestAnimationFrame(() => dialog.classList.add("is-visible"));
}
function finishVerificationClose() {
  if (!dialog.open || !verificationClosing) return;
  dialog.close(dialog.returnValue);
  verificationClosing = false;
  clearTimeout(verificationCloseTimer);
}
function closeVerification(returnValue) {
  if (!dialog.open || submitting) return;
  dialog.returnValue = returnValue || "back";
  verificationClosing = true;
  dialog.classList.remove("is-visible");
  if (reduce) { finishVerificationClose(); return; }
  dialog.addEventListener("transitionend", function onEnd(event) {
    if (event.target !== dialog || event.propertyName !== "transform") return;
    dialog.removeEventListener("transitionend", onEnd);
    finishVerificationClose();
  });
  clearTimeout(verificationCloseTimer);
  verificationCloseTimer = setTimeout(finishVerificationClose, 420);
}

search.addEventListener("input", () => {
  clearTimeout(searchTimer);
  selectedIsMakeup = false;
  updateIdentityCopy();
  updateVerificationCopy();
  document.querySelector("#finalAck").checked = false;
  const q = search.value.trim();
  voterId.value = "";
  codeInput.value = "";
  chosenName.textContent = "No name selected";
  results.replaceChildren();
  const sequence = ++searchSequence;
  if (q.length < 2) return;
  if (!db || preview || votingStatus !== "open") {
    errorBox.textContent = "Name search is available when live voting opens.";
    return;
  }
  searchTimer = setTimeout(async () => {
    let data;
    try {
      const response = await db.functions.invoke("lookup-voters", { body: { query: q } });
      if (sequence !== searchSequence) return;
      if (response.error) throw response.error;
      data = response.data;
    } catch {
      if (sequence !== searchSequence) return;
      showVerificationError("Name search is temporarily unavailable. Please try again.");
      return;
    }
    (data.matches || []).forEach((match) => {
      const option = document.createElement("button");
      option.type = "button";
      option.setAttribute("role", "option");
      option.textContent = match.is_makeup
        ? match.display_name + " · Make-up code (restricted categories)"
        : match.display_name;
      option.addEventListener("click", () => {
        voterId.value = match.voter_id;
        selectedIsMakeup = Boolean(match.is_makeup);
        search.value = match.display_name;
        chosenName.textContent = "Selected · " + match.display_name + (selectedIsMakeup ? " · Make-up code" : "");
        updateIdentityCopy();
        updateVerificationCopy();
        document.querySelector("#finalAck").checked = false;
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
document.querySelector("#cancelVerify").addEventListener("click", () => closeVerification("back"));
dialog.addEventListener("cancel", (event) => { event.preventDefault(); closeVerification("back"); });
dialog.addEventListener("click", (event) => { if (event.target === dialog) closeVerification("back"); });
dialog.addEventListener("close", () => {
  dialog.classList.remove("is-visible");
  verificationClosing = false;
  clearTimeout(verificationCloseTimer);
  if (!submitted) errorBox.textContent = "";
  const closeReason = dialog.returnValue;
  if (closeReason === "back" && !submitted) requestAnimationFrame(openReview);
  else if (closeReason === "submitted") requestAnimationFrame(openSuccess);
  dialog.returnValue = "";
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!canSubmit()) {
    showVerificationError(preview
      ? "Preview only: identity verification and ballot submission are unavailable until live voting is enabled."
      : "Voting is not currently open. Please try again when the ballot is available.");
    return;
  }
  if (!voterId.value) { showVerificationError("Search for your name and select it from the list."); return; }
  if (!codeInput.value.trim()) { showVerificationError("Enter the one-time code you received."); return; }
  if (!document.querySelector("#finalAck").checked) { showVerificationError("Confirm that this ballot is final."); return; }

  const picks = CATEGORIES.filter((category) => selection[category.id]).map((category) => ({
    category_id: category.id,
    nominee_id: selection[category.id]
  }));
  if (!picks.length) { showVerificationError("Choose at least one award before submitting."); return; }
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
    showVerificationError(message || "We couldn't confirm the submission. Try again; the same request is safe to retry.");
    paint();
    return;
  }

  submitted = true;
  requestId = null;
  requestFingerprint = null;
  codeInput.value = "";
  voterId.value = "";
  closeVerification("submitted");
  playSound("success");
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
  paint();
}
if (db && !preview) {
  setInterval(syncBallotState, 30000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) syncBallotState(); });
}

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
