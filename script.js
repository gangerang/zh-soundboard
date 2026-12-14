const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const { data, ...rest } = props, e = Object.assign(document.createElement(tag), rest);
  Object.assign(e.dataset, data);
  e.append(...kids);
  return e;
};
const load = f => fetch(f + ".json").then(r => r.json());
// Volumes in voices.json go up to 120, but browsers cap playback at 1.0
const MAX_VOLUME = 120;
const DEFAULT_VOLUME = 100;
const MAIN = ["Select", "Move", "Attack", "Create"];
const KINDS = [["Infantry", "Hero Infantry"], ["Vehicle", "Builder"], ["Aircraft"], ["Special"], ["Bonus"]];
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const CAN_SHARE = !!navigator.canShare?.({ files: [new File([""], "sound.wav", { type: "audio/wav" })] });
const pick = a => a[Math.floor(Math.random() * a.length)];
const img = name => el("img", { src: `images/${name}.webp`, alt: "" });
const portrait = u => el("span", { className: "portrait", data: u.tag ? { tag: u.tag } : {} }, img(u.image));

let units, transcripts, current, faction, audio, toastTimer;
let favourites = readFavourites();
let quiz = null;

Promise.all(["units", "voices", "transcripts"].map(load)).then(([list, voices, t]) => {
  transcripts = t;
  const byCode = new Map();
  for (const u of list) byCode.set(u["Unit Code"], {
    code: u["Unit Code"], name: u["Unit Name"], faction: u.Faction, kind: u["Unit Type"],
    image: u.Image || u["Unit Code"], tag: u.Tag, groups: readGroups(voices[u["Unit Code"]] || {}), variants: []
  });
  for (const u of list.filter(u => u["Variant Of"])) {
    const base = byCode.get(u["Variant Of"]);
    const shared = new Set(linesIn(base.groups).map(l => l.file));
    const variant = byCode.get(u["Unit Code"]);
    for (const [name, lines] of variant.groups) {
      const unique = lines.filter(l => !shared.has(l.file));
      if (unique.length) variant.groups.set(name, unique);
      else variant.groups.delete(name);
    }
    variant.ownImage = !!u.Image;
    base.variants.push(variant);
  }
  units = list.filter(u => !u["Variant Of"]).map(u => byCode.get(u["Unit Code"]));

  for (const f of ["USA", "China", "GLA"]) {
    const b = el("button", { title: f, data: { faction: f }, onclick: () => chooseFaction(f) }, img("faction_" + f.toLowerCase()));
    b.setAttribute("aria-label", f);
    $("#factions").append(b);
  }

  const p = new URLSearchParams(location.search);
  const sound = p.get("sound");
  const code = p.get("unit");
  const variant = units.flatMap(u => u.variants).find(v => v.code === code);
  const linkedUnit = units.find(u => u.code === code || u.variants.includes(variant))
    || units.find(u => sound && allLines(u).some(l => l.file === sound));
  const unit = linkedUnit || pick(units.filter(u => u.groups.has("Select")));
  showUnit(unit);
  // Leave the address alone for a random unit, so refreshing picks another
  if (!linkedUnit) history.replaceState(null, "", location.pathname);
  if (variant) $("#variant-" + variant.code).scrollIntoView();
  const matching = lines => lines.filter(l => sound ? l.file === sound : l.actions.includes(p.get("action")));
  const fromVariant = variant ? matching(linesIn(variant.groups)) : [];
  const linked = fromVariant.length ? fromVariant : matching(allLines(unit));
  if (linked.length) play(unit, pick(linked));
  favourites = favourites.filter(f => transcripts[f]);
  updateStars();
  if (p.has("board")) showBoard(p.get("board").split(","));
  if (p.has("quiz")) showQuiz(p.get("quiz"));
  if (p.get("q")) { $("#search").value = p.get("q"); search(); }
}).catch(e => {
  console.error(e);
  $("#content").textContent = "The soundboard didn't load. Refresh the page to try again.";
});

function readGroups(actions) {
  const groups = new Map();
  for (const [action, a] of Object.entries(actions)) {
    const name = groupName(action);
    const lines = groups.get(name) || [];
    for (const file of a.Sounds) {
      const same = lines.find(l => l.file === file);
      if (same) same.actions.push(action);
      else lines.push({ file, actions: [action], volume: +a.Volume || DEFAULT_VOLUME });
    }
    groups.set(name, lines);
  }
  return groups;
}

function groupName(action) {
  if (/^Upgrade/.test(action)) return "Upgrades";
  if (/^Mode/.test(action)) return "Switch mode";
  if (action === "UnDeploy") return "Undeploy";
  const words = action.replace(/([a-z])([A-Z])/g, "$1 $2").split(" ");
  return words.map((w, i) => i && w !== w.toUpperCase() ? w.toLowerCase() : w).join(" ");
}
const linesIn = groups => [...groups.values()].flat();
const allLines = u => [u, ...u.variants].flatMap(x => linesIn(x.groups));
const sortNames = groups => [...MAIN.filter(n => groups.has(n)), ...[...groups.keys()].filter(n => !MAIN.includes(n))];
const spoken = l => !transcripts[l.file].text.startsWith("(");
const label = l => {
  const t = transcripts[l.file].text;
  return spoken(l) ? t : t[1].toUpperCase() + t.slice(2, -1);
};

// During a quiz question the command bar is the answer sheet, so it doesn't open units
function chooseFaction(f) {
  if (!quizRunning()) return showUnit(units.find(u => u.faction === f), true);
  setFaction(f);
  markUnit(quiz.phase === "ask" ? quiz.choice : quiz.questions[quiz.index].u);
}
function chooseUnit(u) {
  if (!quizRunning()) showUnit(u, true);
  else if (quiz.phase === "ask") chooseAnswer(u);
  else toast("Press Next to carry on.");
}

function setFaction(f) {
  if (faction === f) return;
  faction = document.body.dataset.faction = f;
  $("#strip").replaceChildren(...KINDS.map(k => units.filter(x => x.faction === f && k.includes(x.kind)))
    .filter(g => g.length)
    .map(g => el("div", { className: "kind" }, ...g.map(x => {
      const b = el("button", { className: "unit", title: x.name, data: { code: x.code }, onclick: () => chooseUnit(x) }, portrait(x));
      b.setAttribute("aria-label", x.name);
      return b;
    }))));
  $("#strip").scrollLeft = 0;
  document.querySelectorAll(".factions button").forEach(b => b.setAttribute("aria-pressed", b.dataset.faction === f));
}
function markUnit(u) {
  document.querySelectorAll(".unit").forEach(b => b.setAttribute("aria-pressed", b.dataset.code === u?.code));
  const active = $('.unit[aria-pressed="true"]')?.getBoundingClientRect(), strip = $("#strip").getBoundingClientRect();
  if (active && (active.left < strip.left || active.right > strip.right)) $("#strip").scrollLeft += active.left - strip.left - strip.width / 2;
}

function showUnit(u, speak) {
  endQuiz();
  current = u;
  $("#search").value = "";
  setFaction(u.faction);
  markUnit(u);
  renderUnit(u);
  $("#stage").scrollTop = 0;
  history.replaceState(null, "", "?unit=" + u.code);
  const select = u.groups.get("Select");
  if (speak && select) play(u, pick(select));
}

function renderUnit(u) {
  const names = sortNames(u.groups);
  const section = (title, list) => list.length ? [el("section", { className: "section" },
    el("h3", { textContent: title }),
    el("div", { className: "groups" }, ...list.map(n => group(u, n, u.groups.get(n)))))] : [];
  const hasMain = MAIN.some(n => u.groups.has(n));
  $("#content").replaceChildren(
    el("div", { className: "hero" }, portrait(u), el("div", {},
      el("div", { className: "who" }, el("h2", { textContent: u.name }),
        el("button", { className: "copy", id: "copy", textContent: "Copy link", onclick: () => copy("?unit=" + u.code) }),
        el("button", { className: "copy", id: "share", textContent: CAN_SHARE ? "Share sound" : "Save sound", hidden: true }),
        el("button", { className: "copy star-line", id: "star-line", textContent: "☆ Favourite", hidden: true })),
      el("p", { className: "line", id: "line", textContent: hasMain ? "Awaiting orders" : "Never says a word" }))),
    el("div", { className: "random" }, ...names.map(n =>
      el("button", { textContent: n, title: "Play a random line", onclick: () => play(u, pick(u.groups.get(n))) })),
      ...u.variants.map(v => el("button", { className: "variant", textContent: v.name, title: "Play a random line", onclick: () => play(u, pick(linesIn(v.groups))) }))),
    ...section("Main orders", names.filter(n => MAIN.includes(n))),
    ...section("Everything else", names.filter(n => !MAIN.includes(n))),
    ...u.variants.map(v => el("section", { className: "section", id: "variant-" + v.code },
      el("h3", {}, ...(v.ownImage ? [img(v.image)] : []), v.name),
      el("div", { className: "groups" }, ...sortNames(v.groups).map(n => group(u, n, v.groups.get(n)))))));
}

function group(u, name, lines) {
  const wordless = lines.every(l => !spoken(l));
  const counts = {};
  return el("div", { className: "group" },
    el("h4", { textContent: name }),
    el("div", { className: wordless ? "sounds" : "" }, ...lines.map((l, i) => {
      const b = quote(u, l);
      if (wordless) { b.setAttribute("aria-label", `${label(l)} ${i + 1}`); b.firstChild.textContent = i + 1; }
      else if (!spoken(l)) b.firstChild.textContent += " " + (counts[label(l)] = (counts[label(l)] || 0) + 1);
      return wordless ? b : row(l, b);
    })));
}

function quote(u, l) {
  const check = transcripts[l.file].check;
  const b = el("button", {
    className: "quote" + (check ? " check" : ""),
    title: check ? "Transcript not checked yet" : "",
    data: { file: l.file },
    onclick: () => play(u, l),
    oncontextmenu: e => { e.preventDefault(); copy(link(u, l)); }
  }, el("span", { textContent: label(l) }));
  if (IOS) addLongPress(b, u, l);
  return b;
}

// iOS never fires contextmenu, and blocks copying after a long press, so offer a button to tap instead
function addLongPress(b, u, l) {
  let timer, held;
  const cancel = () => clearTimeout(timer);
  b.addEventListener("touchstart", () => {
    held = false;
    timer = setTimeout(() => {
      held = true;
      if (CAN_SHARE) soundFile(u, l).catch(() => {});
      toast(el("div", {},
        el("button", { textContent: "Copy link", onclick: () => copy(link(u, l)) }),
        ...(CAN_SHARE ? [el("button", { textContent: "Share sound", onclick: () => shareSound(u, l) })] : [])), 5000);
    }, 500);
  }, { passive: true });
  b.addEventListener("touchmove", cancel, { passive: true });
  b.addEventListener("touchcancel", cancel);
  b.addEventListener("touchend", e => { cancel(); if (held) e.preventDefault(); });
}

const row = (l, button) => el("div", { className: "row" }, button, star(l));

function star(l) {
  const b = el("button", { className: "star", data: { star: l.file }, onclick: () => toggleFavourite(l.file) });
  b.setAttribute("aria-label", `Favourite: ${label(l)}`);
  paintStar(b);
  return b;
}
function paintStar(b) {
  const on = favourites.includes(b.dataset.star);
  b.setAttribute("aria-pressed", on);
  b.textContent = b.id === "star-line" ? (on ? "★ Favourite" : "☆ Favourite") : on ? "★" : "☆";
}
function updateStars() {
  document.querySelectorAll("[data-star]").forEach(paintStar);
  $("#favourites").textContent = "★ Favourites" + (favourites.length ? ` (${favourites.length})` : "");
}

function readFavourites() {
  try {
    const saved = JSON.parse(localStorage.getItem("favourites"));
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}
function saveFavourites(files) {
  favourites = files;
  try { localStorage.setItem("favourites", JSON.stringify(files)); }
  catch { toast("This browser won't keep your favourites after you close the page."); }
  updateStars();
}
function toggleFavourite(file) {
  const onOwnBoard = $("#board")?.dataset.own;
  saveFavourites(favourites.includes(file) ? favourites.filter(f => f !== file) : [...favourites, file]);
  if (onOwnBoard) showBoard(favourites);
}

// A board is a list of sound files: your own favourites, or someone else's from a link
function showBoard(files) {
  endQuiz();
  const found = [...new Set(files)].map(file => {
    const u = units.find(u => allLines(u).some(l => l.file === file));
    return u && { u, l: allLines(u).find(l => l.file === file) };
  }).filter(Boolean);
  const query = "?board=" + found.map(x => x.l.file).join(",");
  const own = found.every(x => favourites.includes(x.l.file)) && found.length === favourites.length;
  const missing = found.map(x => x.l.file).filter(f => !favourites.includes(f));
  $("#search").value = "";
  history.replaceState(null, "", query);
  const board = el("div", { id: "board" },
    el("h2", { textContent: own ? "Your favourites" : "Shared favourites" }));
  if (own) board.dataset.own = "true";
  if (!found.length) board.append(el("p", { className: "note", textContent: "Nothing here yet. Tap the ☆ next to a line to add it, then share the whole set with one link." }));
  else board.append(
    el("div", { className: "who" },
      el("button", { className: "copy", textContent: "Copy link to this board", onclick: () => copy(query) }),
      ...(missing.length ? [el("button", { className: "copy", textContent: "Add all to my favourites", onclick: () => { saveFavourites([...favourites, ...missing]); showBoard(files); } })] : [])),
    el("div", { className: "tiles" }, ...[...new Set(found.map(x => x.u))].map(u =>
      el("div", { className: "tile" }, portrait(u), el("div", {},
        el("button", { className: "name", textContent: u.name, onclick: () => showUnit(u) }),
        ...found.filter(x => x.u === u).map(({ l }) => row(l, quote(u, l))))))));
  $("#content").replaceChildren(board);
  $("#stage").scrollTop = 0;
}
$("#favourites").addEventListener("click", () => showBoard(favourites));

const link = (u, l) => `?unit=${u.code}&sound=${l.file}`;

function play(u, l) {
  if (audio) audio.pause();
  $(".toast").hidden = true;
  const a = audio = new Audio(`sounds/${l.file}.wav`);
  a.volume = Math.min(l.volume / MAX_VOLUME, 1);
  const mark = on => document.querySelectorAll(".quote").forEach(b => b.classList.toggle("playing", on && b.dataset.file === l.file));
  mark(true);
  a.onended = () => { if (audio === a) mark(false); };
  a.play().catch(e => {
    if (e.name === "AbortError" || audio !== a) return;
    mark(false);
    if (e.name === "NotAllowedError") toast(el("button", { textContent: "Play sound", onclick: () => play(u, l) }), 30000);
    else toast("That sound didn't load.");
  });
  if ($("#line")) {
    $("#line").textContent = label(l);
    $("#copy").onclick = () => copy(link(u, l));
    const s = $("#star-line");
    s.hidden = false;
    s.dataset.star = l.file;
    s.onclick = () => toggleFavourite(l.file);
    paintStar(s);
    $("#share").hidden = false;
    $("#share").onclick = () => shareSound(u, l);
    if (CAN_SHARE) soundFile(u, l).catch(() => {});
  }
}

// The clip is fetched when it plays, because phones only allow sharing straight after a tap
let clip = {};
function soundFile(u, l) {
  if (clip.file !== l.file) {
    const name = `${u.name} - ${label(l)}`.replace(/[^\w '!,-]/g, "").slice(0, 80).trim() + ".wav";
    const ready = fetch(`sounds/${l.file}.wav`).then(r => {
      if (!r.ok) throw new Error("Sound not found");
      return r.blob();
    }).then(b => new File([b], name, { type: "audio/wav" }));
    clip = { file: l.file, ready };
    ready.catch(() => { if (clip.ready === ready) clip = {}; });
  }
  return clip.ready;
}
async function shareSound(u, l) {
  try {
    const file = await soundFile(u, l);
    if (CAN_SHARE) return await navigator.share({ files: [file] });
    const url = URL.createObjectURL(file);
    el("a", { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (e) {
    if (e.name === "AbortError") return;
    if (e.name === "NotAllowedError") toast(el("button", { textContent: "Share sound", onclick: () => shareSound(u, l) }), 10000);
    else toast("Couldn't share that sound");
  }
}

function search() {
  endQuiz();
  const q = $("#search").value.trim().toLowerCase();
  history.replaceState(null, "", q ? "?q=" + encodeURIComponent(q) : "?unit=" + current.code);
  if (!q) return renderUnit(current);
  const plain = s => s.toLowerCase().replace(/[’']/g, "");
  const results = units.map(u => {
    const lines = [...new Map(allLines(u).filter(spoken).map(l => [l.file, l])).values()];
    const matches = x => plain(x.name).includes(plain(q));
    const named = matches(u) || u.variants.some(matches);
    const variantFiles = new Set(u.variants.filter(matches).flatMap(v => linesIn(v.groups)).map(l => l.file));
    const hits = lines.filter(l => variantFiles.has(l.file) || plain(label(l)).includes(plain(q)));
    return { u, named, hits: hits.length ? hits : named ? lines.slice(0, 6) : [] };
  }).filter(r => r.named || r.hits.length).sort((a, b) => b.named - a.named);
  $("#content").replaceChildren(...(results.length ? results.map(({ u, hits }) =>
    el("div", { className: "result" }, portrait(u), el("div", {},
      el("button", { className: "name", textContent: u.name, onclick: () => showUnit(u, true) }),
      el("div", { className: "hits" }, ...hits.map(l => row(l, quote(u, l)))))))
    : [el("p", { className: "note", textContent: `No unit or line matches “${$("#search").value.trim()}”. Try one word from the quote.` })]));
  $("#stage").scrollTop = 0;
}
$("#search").addEventListener("input", search);

function copy(query, message = "") {
  navigator.clipboard.writeText(message + location.origin + location.pathname + query)
    .then(() => toast("Link copied"), () => toast("Couldn't copy the link"));
}
function toast(content, ms = 2500) {
  clearTimeout(toastTimer);
  $(".toast").replaceChildren(content);
  $(".toast").hidden = false;
  toastTimer = setTimeout(() => $(".toast").hidden = true, ms);
}

// --- Quiz: hear a line, pick the unit from the command bar ---

const QUIZ_LENGTH = 10;
const quizRunning = () => quiz && quiz.phase !== "intro" && quiz.phase !== "done";
const wordsOf = text => text.toLowerCase().match(/[a-z0-9']+/g) || [];

// Lines that can be answered fairly: clear speech, said by one unit only, and not naming it
function quizPool() {
  const speakers = new Map();
  for (const u of units) for (const l of allLines(u).filter(spoken))
    for (const key of [l.file, wordsOf(label(l)).join(" ")])
      speakers.set(key, (speakers.get(key) || new Set()).add(u));
  return units.flatMap(u => {
    const names = [u, ...u.variants].flatMap(x => wordsOf(x.name)).filter(w => w.length > 2);
    const seen = new Set();
    return [u, ...u.variants].flatMap(x => linesIn(x.groups).map(l => ({ u, l, as: x.name }))).filter(({ l }) => {
      const words = spoken(l) ? wordsOf(label(l)) : [];
      const fair = words.length > 2 && !transcripts[l.file].check && !seen.has(l.file)
        && speakers.get(l.file).size === 1 && speakers.get(words.join(" ")).size === 1
        && !names.some(n => words.join("").includes(n));
      seen.add(l.file);
      return fair;
    });
  });
}

const newCode = () => Array.from({ length: 5 }, () => pick([..."abcdefghjkmnpqrstuvwxyz23456789"])).join("");

function hash(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ h >>> 16, 2246822507);
  h = Math.imul(h ^ h >>> 13, 3266489909);
  return (h ^ h >>> 16) >>> 0;
}

// The same code always gives the same ten units and lines. Each is ranked on its own,
// so editing one transcript doesn't reshuffle quizzes people have already shared.
function questionsFor(code) {
  const rank = (a, b) => a.rank - b.rank;
  const pool = quizPool().map(q => ({ ...q, rank: hash(code + q.l.file) })).sort(rank);
  return units.map(u => ({ u, rank: hash(code + u.code) })).sort(rank)
    .map(({ u }) => pool.find(q => q.u === u)).filter(Boolean).slice(0, QUIZ_LENGTH);
}

// A challenge is a round's code and the score to beat, such as "k7f3q-7"
function showQuiz(challenge = "") {
  endQuiz();
  const [, shared, beat] = challenge.toLowerCase().match(/^([a-z0-9]{5})(?:-(10|[0-9]))?$/) || [];
  const code = shared || newCode();
  const questions = questionsFor(code);
  quiz = { phase: "intro", code, questions, answers: [], index: 0, choice: null };
  if (audio) audio.pause();
  $(".toast").hidden = true;
  $("#search").value = "";
  history.replaceState(null, "", shared ? "?quiz=" + challenge : "?quiz");
  // Load every portrait now, so switching faction mid-question is instant
  quiz.portraits = units.map(u => img(u.image));
  const best = readBest();
  quizScreen([mainButton("Start quiz", askQuestion)],
    el("h2", { textContent: "Who said it?" }),
    el("p", { textContent: `You'll hear ${questions.length} lines. Pick the unit that said each one from the bar below.` }),
    ...(beat ? [el("p", { className: "quiz-note", textContent: `Score to beat on these lines: ${beat} out of ${questions.length}` })] : []),
    ...(best !== null ? [el("p", { className: "quiz-note", textContent: `Your best: ${best} out of ${QUIZ_LENGTH}` })] : []));
}

// Every screen keeps its buttons in one row above the command bar, with the main one first
function quizScreen(buttons, ...kids) {
  $("#content").replaceChildren(el("div", { id: "quiz" }, ...kids, el("div", { className: "controls" }, ...buttons)));
  $("#stage").scrollTop = 0;
  document.body.classList.add("quiz-open");
  document.body.classList.toggle("quizzing", quizRunning());
  $("#quiz-button").textContent = quizRunning() ? "Leave quiz" : "Quiz";
  if (quiz.phase !== "intro") $("#quiz .go").focus({ preventScroll: true });
}
// The main button changes meaning in place, so ignore the second half of a double click
function mainButton(textContent, action) {
  const shown = Date.now();
  return el("button", { className: "go", textContent, onclick: () => { if (Date.now() - shown > 400) action(); } });
}
const replayButton = (u, l) => el("button", { className: "replay", textContent: "Play it again", onclick: () => play(u, l) });

function endQuiz() {
  if (!quiz) return;
  quiz = null;
  document.body.classList.remove("quizzing", "quiz-open");
  $("#quiz-button").textContent = "Quiz";
}

const score = () => quiz.answers.filter((a, i) => a === quiz.questions[i].u).length;
const progress = () => el("p", { className: "quiz-note", textContent:
  `Question ${quiz.index + 1} of ${quiz.questions.length}, ${score()} right so far` });

function askQuestion() {
  const { u, l } = quiz.questions[quiz.index];
  quiz.phase = "ask";
  quiz.choice = null;
  markUnit(null);
  const lock = mainButton("Lock in", lockIn);
  lock.disabled = true;
  quizScreen([lock, replayButton(u, l)],
    progress(),
    el("h2", { textContent: "Who said it?" }),
    el("div", { id: "answer" }, el("p", { className: "note", textContent: "Pick a unit from the bar below. The emblems switch faction." })));
  play(u, l);
}

function chooseAnswer(u) {
  quiz.choice = u;
  markUnit(u);
  $("#answer").replaceChildren(el("div", { className: "hero" }, portrait(u),
    el("div", { className: "who" }, el("h2", { textContent: u.name }))));
  $("#quiz .go").disabled = false;
}

function lockIn() {
  const { u, l, as } = quiz.questions[quiz.index], choice = quiz.choice;
  quiz.answers.push(choice);
  quiz.phase = "reveal";
  const last = quiz.answers.length === quiz.questions.length;
  const right = choice === u;
  setFaction(u.faction);
  markUnit(u);
  const next = mainButton(last ? "See your score" : "Next", () => {
    if (last) return finishQuiz();
    quiz.index++;
    askQuestion();
  });
  quizScreen([next, replayButton(u, l)],
    progress(),
    el("h2", { className: right ? "right" : "wrong", textContent: right ? "Correct!" : `Not the ${choice.name}` }),
    el("div", { className: "hero" }, portrait(u), el("div", {},
      el("div", { className: "who" }, el("h2", { textContent: as === u.name ? u.name : `${u.name} (${as})` }),
        star(l)),
      el("p", { className: "line", textContent: label(l) }))));
}

function finishQuiz() {
  const { questions, answers } = quiz, right = score(), total = questions.length;
  const query = `?quiz=${quiz.code}-${right}`;
  const best = readBest();
  const newBest = total === QUIZ_LENGTH && (best === null || right > best);
  if (newBest) try { localStorage.setItem("quizBest", right); } catch {}
  if (audio) audio.pause();
  quiz.phase = "done";
  quizScreen([
      mainButton("Play another", () => showQuiz()),
      el("button", { className: "replay", textContent: "Copy challenge link", onclick: () => copy(query, `I got ${right} out of ${total} on the ZH Soundboard quiz. Beat me: `) })],
    el("h2", { textContent: `${right} out of ${total}` }),
    ...(newBest && best !== null ? [el("p", { className: "quiz-note", textContent: "That's your best score yet." })] : []),
    el("div", { className: "tiles" }, ...questions.map(({ u, l }, i) =>
      el("div", { className: "tile" }, portrait(u), el("div", {},
        el("button", { className: "name", textContent: u.name, onclick: () => showUnit(u) }),
        row(l, quote(u, l)),
        el("p", { className: answers[i] === u ? "right" : "wrong", textContent: answers[i] === u ? "You got it" : `You said ${answers[i].name}` }))))));
}

function readBest() {
  try {
    const best = localStorage.getItem("quizBest");
    return best === null ? null : +best;
  } catch { return null; }
}
$("#quiz-button").addEventListener("click", () => quizRunning() ? showUnit(current) : showQuiz());
