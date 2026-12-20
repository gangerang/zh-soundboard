const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const { data, ...rest } = props, e = Object.assign(document.createElement(tag), rest);
  Object.assign(e.dataset, data);
  e.append(...kids);
  return e;
};
const load = f => fetch(`${f}.json?v=${document.documentElement.dataset.files}`).then(r => r.json());
// Volumes in voices.json go up to 120, but browsers cap playback at 1.0
const MAX_VOLUME = 120;
const DEFAULT_VOLUME = 100;
const MAX_AT_ONCE = 12;
const MAIN = ["Select", "Move", "Attack", "Create"];
const KINDS = [["Infantry", "Hero Infantry"], ["Vehicle", "Builder"], ["Aircraft"], ["General"], ["Announcer"], ["Special"], ["Bonus"]];
// The Generals' Challenge opponents, whose lines are grouped by when they say them
const CHALLENGE = ["Introduction", "Taunts", "Victory", "Defeat"];
// Campaign units, extras from the game files and the announcers, who share too many lines, are left out of the quizzes
const NOT_IN_QUIZ = ["Announcer", "Special", "Bonus"];
const FACTIONS = ["USA", "China", "GLA"];
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const CAN_SHARE = !!navigator.canShare?.({ files: [new File([""], "sound.wav", { type: "audio/wav" })] });
const pick = a => a[Math.floor(Math.random() * a.length)];
const img = name => el("img", { src: `images/${name}.webp`, alt: "" });
const portrait = u => el("span", { className: "portrait", data: u.tag ? { tag: u.tag } : {} }, img(u.image));

let units, transcripts, cards, bios, models = {}, current, faction, lastPlayed, toastTimer;
let favourites = readFavourites();
let quiz = null;
const playing = new Set();

Promise.all(["units", "voices", "transcripts", "cards", "generals", "announcer"].map(load).concat(load("models/index").catch(() => ({})))).then(([list, voices, t, c, g, a, m]) => {
  models = m.units || {};
  transcripts = { ...t, ...g.transcripts, ...a.transcripts };
  cards = c;
  bios = g.bios;
  Object.assign(voices, g.voices, a.voices);
  list = [...list.filter(u => u["Unit Type"] !== "Bonus"), ...g.units, ...a.units, ...list.filter(u => u["Unit Type"] === "Bonus")];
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

  for (const f of FACTIONS) {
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
  if (!linkedUnit) history.replaceState(null, "", "/");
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
  if (document.readyState === "complete") loadScene();
  else addEventListener("load", loadScene);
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
const sortNames = groups => [...[...MAIN, ...CHALLENGE].filter(n => groups.has(n)), ...[...groups.keys()].filter(n => !MAIN.includes(n) && !CHALLENGE.includes(n))];
const spoken = l => !transcripts[l.file].text.startsWith("(");
const label = l => {
  const t = transcripts[l.file].text;
  return spoken(l) ? t : t[1].toUpperCase() + t.slice(2, -1);
};

// During a quiz question the command bar is the answer sheet, so it doesn't open units
function chooseFaction(f) {
  if (!quizRunning()) return showUnit(units.find(u => u.faction === f));
  setFaction(f);
  markUnit(quiz.phase === "ask" && quiz.mode === "who" ? quiz.choice : quiz.questions[quiz.index].u);
}
function chooseUnit(u) {
  if (!quizRunning()) showUnit(u, true);
  else if (quiz.phase === "ask" && quiz.mode === "finish") toast("Type the missing word above.");
  else if (quiz.phase === "ask" && quiz.mode === "trivia") toast("Pick one of the answers above.");
  else if (quiz.phase === "ask") chooseAnswer(u);
  else toast("Press Next to carry on.");
}

function setFaction(f) {
  if (faction === f) return;
  faction = document.body.dataset.faction = f;
  $("#strip").replaceChildren(...KINDS.map(k => units.filter(x => x.faction === f && k.includes(x.kind)))
    .filter(g => g.length)
    .map(g => el("div", { className: NOT_IN_QUIZ.includes(g[0].kind) ? "kind extra" : "kind" }, ...g.map(x => {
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
  loadScene();
  history.replaceState(null, "", unitPath(u));
  const select = u.groups.get("Select") || u.groups.get("Introduction");
  if (speak && select) play(u, pick(select));
}

function renderUnit(u) {
  const names = sortNames(u.groups);
  const section = (title, list) => list.length ? [el("section", { className: "section" },
    el("h3", { textContent: title }),
    el("div", { className: "groups" }, ...list.map(n => group(u, n, u.groups.get(n)))))] : [];
  const main = u.kind === "General" ? CHALLENGE : u.kind === "Announcer" ? names : MAIN;
  const hasMain = main.some(n => u.groups.has(n));
  $("#content").replaceChildren(
    el("div", { className: "hero" + (live(u) ? " live" : "") }, el("span", { className: "face" }, portrait(u)), el("div", {},
      el("div", { className: "who" }, el("h2", { textContent: u.name }),
        el("button", { className: "copy", id: "copy", textContent: "Copy link", onclick: () => copy(unitPath(u)) }),
        el("button", { className: "copy", id: "share", textContent: CAN_SHARE ? "Share sound" : "Save sound", hidden: true }),
        el("button", { className: "copy star-line", id: "star-line", textContent: "☆ Favourite", hidden: true })),
      el("p", { className: "line", id: "line", textContent: u.kind === "General" ? "Ready for battle" : u.kind === "Announcer" ? "Standing by" : hasMain ? "Awaiting orders" : "Never says a word" }),
      ...unitCard(u)), ...(models[u.code] ? [sceneLinks(u)] : [])),
    el("div", { className: "random" }, ...names.map(n =>
      el("button", { textContent: n, title: "Play a random line", onclick: () => play(u, pick(u.groups.get(n))) })),
      ...u.variants.map(v => el("button", { className: "variant", textContent: v.name, title: "Play a random line", onclick: () => play(u, pick(linesIn(v.groups))) }))),
    ...section(u.kind === "General" ? "Generals' Challenge" : u.kind === "Announcer" ? "Notifications" : "Main orders", names.filter(n => main.includes(n))),
    ...section(u.kind === "General" ? "During the battle" : "Everything else", names.filter(n => !main.includes(n))),
    ...u.variants.map(v => el("section", { className: "section", id: "variant-" + v.code },
      el("h3", {}, ...(v.ownImage ? [img(v.image)] : []), v.name),
      el("div", { className: "groups" }, ...sortNames(v.groups).map(n => group(u, n, v.groups.get(n)))))));
}

// --- The live unit at the top of its page ---

// viewer.html runs in a frame behind the unit's name. Until it's ready, and for units without a model, the picture shows.
let scene, sceneReady, acting, driveLabel, hide3d = readStored("hide3d") ?? !!navigator.connection?.saveData;
const live = u => !!models[u.code] && !hide3d;

function sceneLinks(u) {
  const links = el("div", { className: "scene-links" });
  if (live(u)) links.append(el("button", { id: "drive-it", textContent: driveLabel || "Drive it", hidden: !driveLabel, onclick: () => scene.startDriving() }));
  links.append(
    el("a", { className: "copy", textContent: "Open in 3D", href: `3d/${u.code}/` }),
    el("button", { className: "copy", textContent: live(u) ? "Hide 3D" : "Show in 3D", onclick: () => { hide3d = !hide3d; store("hide3d", hide3d); renderUnit(u); loadScene(); } }));
  return links;
}
function loadScene() {
  if (document.readyState !== "complete" || !current || !live(current)) return;
  const box = $("#scene");
  if (!box.firstChild) {
    box.append(el("iframe", { src: `viewer.html?embed&unit=${current.code}`, title: "The unit in 3D" }));
    // Rest while it's out of sight
    new IntersectionObserver(([e]) => { box.dataset.seen = e.isIntersecting; scene?.run(e.isIntersecting); }).observe(box);
  } else if (sceneReady && scene.current.code !== current.code) {
    box.classList.add("waiting");
    scene.show(scene.units.find(u => u.code === current.code)).catch(console.error);
  }
}
addEventListener("scene", ({ detail: { ready, shown, drive, driving } }) => {
  const box = $("#scene");
  if (ready) {
    scene = box.firstChild.contentWindow.viewer;
    sceneReady = true;
    scene.run(box.dataset.seen !== "false");
    loadScene();
  }
  if (shown) {
    driveLabel = drive;
    if (shown !== current.code) return;
    box.classList.remove("waiting");
    const b = $("#drive-it");
    if (b) { b.hidden = !drive; b.textContent = drive; }
  }
  if (driving !== undefined) {
    document.body.classList.toggle("expanded", driving);
    if (driving) { stopSounds(); box.firstChild.contentWindow.focus(); }
    else focus();
  }
  if (sceneReady && acting?.u === current && scene.current.code === current.code && !box.classList.contains("waiting")) {
    if (performance.now() - acting.at < 2500) scene.actOut(acting.actions);
    acting = null;
  }
});
// The unit does what it's saying
function actOut(u, l) {
  if (u !== current || !$("#content > .hero.live")) return;
  if (sceneReady && scene.current.code === u.code && !$("#scene").classList.contains("waiting")) scene.actOut(l.actions);
  else acting = { u, actions: l.actions, at: performance.now() };
}

// Facts from the game's own unit files
const range = c => Math.max(0, ...(c.weapons || []).map(w => w.range));
const targets = c => {
  const w = c.weapons || [], air = w.some(x => x.air), ground = w.some(x => x.ground);
  return air && ground ? "Ground and air" : air ? "Air only" : ground ? "Ground only" : "";
};
const seconds = n => `${n} second${n === 1 ? "" : "s"}`;
function cardFacts(c) {
  return [
    ["Cost", c.cost && "$" + c.cost.toLocaleString("en")],
    ["Build time", c.time && seconds(c.time)],
    ["Health", c.health],
    ["Speed", c.speed],
    ["Range", range(c) || null],
    ["Attacks", targets(c)],
    ["Built at", c.builtAt?.join(" or ")]
  ].filter(([, v]) => v);
}
function unitCard(u) {
  if (bios[u.code]) return bioCard(bios[u.code]);
  const c = cards[u.code];
  if (!c) return [];
  return [el("dl", { className: "card" }, ...cardFacts(c).map(([k, v]) => el("div", {}, el("dt", { textContent: k }), el("dd", { textContent: v })))),
    ...(c.lines ? [el("p", { className: "vs" }, ...c.lines.map(t => el("span", { textContent: t })))] : [])];
}

function bioCard(b) {
  const facts = [["Rank", b.rank], ["Branch", b.branch], ["Speciality", b.strategy], ["Age", b.age], ["Born", b.birthplace]]
    .filter(([, v]) => v && !/^(Unknown|Not Applicable|\.)$/.test(v));
  return [el("dl", { className: "card" }, ...facts.map(([k, v]) => el("div", {}, el("dt", { textContent: k }), el("dd", { textContent: v }))))];
}

function group(u, name, lines) {
  const wordless = lines.every(l => !spoken(l));
  const counts = {};
  return el("div", { className: "group" + (lines.length > 8 && !wordless ? " long" : "") },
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

function readStored(key) {
  try { return JSON.parse(localStorage.getItem(key)); }
  catch { return null; }
}
function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}
function readFavourites() {
  const saved = readStored("favourites");
  return Array.isArray(saved) ? saved : [];
}
function saveFavourites(files) {
  favourites = files;
  if (!store("favourites", files)) toast("This browser won't keep your favourites after you close the page.");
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
  const query = "board/?b=" + found.map(x => x.l.file).join(",");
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

// Units, quizzes and boards have small pages of their own, so a shared link shows the right preview card
const unitPath = u => `u/${u.code}/`;
const quizPath = (mode, challenge) => `quiz/${mode === "who" && /^\d{4}-/.test(challenge) ? "daily" : mode}/?c=${challenge}`;
const link = (u, l) => `${unitPath(u)}?sound=${l.file}`;


function stopSounds() {
  for (const a of playing) a.pause();
  playing.clear();
  markPlaying();
}
function markPlaying() {
  const files = new Set([...playing].map(a => a.file));
  document.querySelectorAll(".quote").forEach(b => b.classList.toggle("playing", files.has(b.dataset.file)));
}

// part plays only the start of the clip: 0.4 is the first 40%
function play(u, l, part = 1) {
  if (quiz) stopSounds();
  if (playing.size >= MAX_AT_ONCE) { const [oldest] = playing; oldest.pause(); playing.delete(oldest); }
  $(".toast").hidden = true;
  lastPlayed = { u, l };
  const a = new Audio(`sounds/${l.file}.wav`);
  a.file = l.file;
  a.volume = Math.min(l.volume / MAX_VOLUME, 1);
  playing.add(a);
  markPlaying();
  actOut(u, l);
  const done = () => { playing.delete(a); markPlaying(); };
  a.onended = done;
  if (part < 1) a.onplaying = () => setTimeout(() => { a.pause(); done(); }, (a.duration || 1) * part * 1000);
  a.play().catch(e => {
    if (e.name === "AbortError" || !playing.has(a)) return;
    done();
    if (e.name === "NotAllowedError") toast(el("button", { textContent: "Play sound", onclick: () => play(u, l, part) }), 30000);
    else toast("That sound didn't load.");
  });
  const face = $(".hero .portrait img");
  if (face && u.kind === "General" && current === u) {
    const mood = l.actions.includes("Victory") ? "_win" : l.actions.includes("Defeat") ? "_lose" : "";
    face.src = `images/${u.image}${mood}.webp`;
  }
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
  history.replaceState(null, "", q ? "?q=" + encodeURIComponent(q) : unitPath(current));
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
  navigator.clipboard.writeText(message + location.origin + "/" + query)
    .then(() => toast("Link copied"), () => toast("Couldn't copy the link"));
}
function toast(content, ms = 2500) {
  clearTimeout(toastTimer);
  $(".toast").replaceChildren(content);
  $(".toast").hidden = false;
  toastTimer = setTimeout(() => $(".toast").hidden = true, ms);
}

// --- Keyboard ---

const barOrder = f => KINDS.flatMap(k => units.filter(u => u.faction === f && k.includes(u.kind)));

function stepUnit(by) {
  if (!quiz) {
    const all = FACTIONS.flatMap(barOrder);
    return showUnit(all[(all.indexOf(current) + by + all.length) % all.length], true);
  }
  if (quiz.phase !== "ask" || quiz.mode !== "who") return;
  const list = barOrder(faction).filter(inQuiz), at = list.indexOf(quiz.choice);
  chooseAnswer(list[at < 0 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length]);
  $("#quiz .go").focus({ preventScroll: true });
}

function pressNumber(n) {
  if (quizRunning() && quiz.mode === "trivia") return quiz.phase === "ask" && document.querySelectorAll("#quiz .answers button")[n - 1]?.click();
  if (quizRunning()) return quiz.mode === "who" && quiz.phase === "ask" && FACTIONS[n - 1] && chooseFaction(FACTIONS[n - 1]);
  const orders = document.querySelectorAll(".random button");
  (orders.length ? orders : document.querySelectorAll("#content .quote"))[n - 1]?.click();
}

document.addEventListener("keydown", e => {
  if (!current || e.ctrlKey || e.metaKey || e.altKey || document.body.classList.contains("expanded")) return;
  if (e.target.matches("input:not([type=checkbox])")) {
    if (e.key === "Escape" && e.target.id === "search") { e.target.value = ""; search(); e.target.blur(); }
    return;
  }
  if (e.key === "/" && !quizRunning()) $("#search").select();
  else if (e.key === "ArrowLeft") stepUnit(-1);
  else if (e.key === "ArrowRight") stepUnit(1);
  else if (/^[0-9]$/.test(e.key)) { if (!e.repeat) pressNumber(+e.key || 10); }
  else if (e.key.toLowerCase() === "r" && !e.repeat) {
    if (quizRunning()) $("#quiz .replay").click();
    else if (lastPlayed) play(lastPlayed.u, lastPlayed.l);
  }
  else return;
  e.preventDefault();
});

// --- Quiz: name the unit that said a line, or finish the line ---

const QUIZ_LENGTH = 10;
const quizRunning = () => quiz && quiz.phase !== "intro" && quiz.phase !== "done";
const wordsOf = text => text.toLowerCase().match(/[a-z0-9']+/g) || [];

const inQuiz = u => !NOT_IN_QUIZ.includes(u.kind);

// Lines that can be answered fairly: clear speech, said by one unit only, and not naming it
function quizPool() {
  const speakers = new Map();
  for (const u of units) for (const l of allLines(u).filter(spoken))
    for (const key of [l.file, wordsOf(label(l)).join(" ")])
      speakers.set(key, (speakers.get(key) || new Set()).add(u));
  return units.flatMap(u => {
    const names = [u, ...u.variants].flatMap(x => wordsOf(x.name)).filter(w => w.length > 2 && !["general", "prince"].includes(w));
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

// Lines long enough to guess the last word of
function finishPool() {
  return units.flatMap(u => {
    const seen = new Set();
    return [u, ...u.variants].flatMap(x => linesIn(x.groups).map(l => ({ u, l, as: x.name }))).flatMap(q => {
      if (!spoken(q.l) || transcripts[q.l.file].check || seen.has(q.l.file)) return [];
      seen.add(q.l.file);
      const [, start, word, end] = label(q.l).match(/^(.*\s)([A-Za-z]{3,})([^A-Za-z]*)$/) || [];
      return word && start.trim().split(/\s+/).length > 2 ? [{ ...q, start, word, end }] : [];
    });
  });
}

// The same code always gives the same ten units and lines. Each is ranked on its own,
// so editing one transcript doesn't reshuffle quizzes people have already shared.
function questionsFor(code, mode = "who") {
  const rank = (a, b) => a.rank - b.rank;
  const seed = mode === "who" ? code : mode + code;
  const pool = (mode === "who" ? quizPool() : finishPool()).map(q => ({ ...q, rank: hash(seed + q.l.file) })).sort(rank);
  return units.filter(inQuiz).map(u => ({ u, rank: hash(seed + u.code) })).sort(rank)
    .map(({ u }) => pool.find(q => q.u === u)).filter(Boolean).slice(0, QUIZ_LENGTH);
}

function today() {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-");
}
const isDate = code => code.includes("-");
const dateName = code => new Date(code + "T12:00").toLocaleDateString(undefined, { day: "numeric", month: "long" });
const quizName = () => quiz.mode === "finish" ? "finish the quote quiz" : quiz.mode === "trivia" ? "unit trivia quiz" : isDate(quiz.code) ? `quiz for ${dateName(quiz.code)}` : "quiz";
const bestKey = mode => ({ finish: "quizBestFinish", trivia: "quizBestTrivia" })[mode] || "quizBest";
const TITLE = { who: "Who said it?", finish: "Finish the quote", trivia: "Unit trivia" };

function setUpQuiz(mode, code) {
  endQuiz();
  quiz = { phase: "intro", mode, code, questions: mode === "trivia" ? triviaFor(code) : questionsFor(code, mode), answers: [], index: 0, choice: null, hints: 0 };
  // Load every portrait now, so switching faction mid-question is instant
  quiz.portraits = units.map(u => img(u.image));
  stopSounds();
  $(".toast").hidden = true;
  $("#search").value = "";
}
function startQuiz(mode, code = newCode()) {
  setUpQuiz(mode, code);
  history.replaceState(null, "", isDate(code) ? quizPath(mode, code) : "quiz/");
  askQuestion();
}

// A challenge is a round's code and the score to beat, such as "k7f3q-7". Daily quizzes use
// the date as the code, and "finish-" at the front means finish the quote.
function showQuiz(challenge = "") {
  if (challenge === "daily") challenge = today();
  const [, prefix, code, beat] = challenge.toLowerCase().match(/^(finish-|trivia-)?(\d{4}-\d\d-\d\d|[a-z0-9]{5})(?:-(10|[0-9]))?$/) || [];
  if (!code) return showQuizMenu();
  const mode = prefix ? prefix.slice(0, -1) : "who";
  setUpQuiz(mode, code);
  history.replaceState(null, "", quizPath(mode, beat ? `${code}-${beat}` : code));
  quizScreen([mainButton("Start quiz", askQuestion), menuButton()],
    el("h2", { textContent: TITLE[mode] }),
    el("p", { textContent: {
      finish: "You'll see 10 lines with the last word missing, and hear how each one starts. Type the missing word.",
      trivia: "10 questions about the units: what they cost, how tough they are and where they're built.",
      who: "You'll hear 10 lines. Pick the unit that said each one from the bar below." }[mode] }),
    ...(isDate(code) ? [el("p", { className: "quiz-note", textContent: `The quiz for ${dateName(code)}` })] : []),
    ...(beat ? [el("p", { className: "quiz-note", textContent: `Score to beat on these lines: ${beat} out of ${QUIZ_LENGTH}` })] : []));
}

function showQuizMenu() {
  endQuiz();
  quiz = { phase: "intro" };
  stopSounds();
  $("#search").value = "";
  history.replaceState(null, "", "quiz/");
  const daily = readStored("quizDaily"), best = mode => {
    const n = readStored(bestKey(mode));
    return n === null ? "" : ` Your best is ${n} out of ${QUIZ_LENGTH}.`;
  };
  quizScreen([
      mainButton("Today's quiz", () => startQuiz("who", today())),
      el("button", { className: "replay", textContent: "Random quiz", onclick: () => startQuiz("who") }),
      el("button", { className: "replay", textContent: "Finish the quote", onclick: () => startQuiz("finish") }),
      el("button", { className: "replay", textContent: "Unit trivia", onclick: () => startQuiz("trivia") })],
    el("h2", { textContent: "Quiz" }),
    el("dl", { className: "modes" },
      el("dt", { textContent: "Today's quiz" }),
      el("dd", { textContent: "Hear 10 lines and pick the unit that said each one. Everyone gets the same lines today."
        + (daily?.date === today() ? ` You got ${daily.score} out of ${QUIZ_LENGTH}.` : "") }),
      el("dt", { textContent: "Random quiz" }),
      el("dd", { textContent: "The same, with 10 new lines every time." + best("who") }),
      el("dt", { textContent: "Finish the quote" }),
      el("dd", { textContent: "Hear how a line starts, then type its last word." + best("finish") }),
      el("dt", { textContent: "Unit trivia" }),
      el("dd", { textContent: "Answer questions about costs, health, speed and more, using the numbers from the game." + best("trivia") })));
}

// Every screen keeps its buttons in one row above the command bar, with the main one first
function quizScreen(buttons, ...kids) {
  $("#content").replaceChildren(el("div", { id: "quiz" }, ...kids, el("div", { className: "controls" }, ...buttons)));
  $("#stage").scrollTop = 0;
  document.body.classList.add("quiz-open");
  document.body.classList.toggle("quizzing", quizRunning());
  $("#quiz-button").textContent = quizRunning() ? "Leave quiz" : "Quiz";
  if (quiz.phase !== "intro") $("#quiz .go")?.focus({ preventScroll: true });
}
// The main button changes meaning in place, so ignore the second half of a double click
function mainButton(textContent, action) {
  const shown = Date.now();
  return el("button", { className: "go", textContent, onclick: () => { if (Date.now() - shown > 400) action(); } });
}
const replayButton = (u, l) => el("button", { className: "replay", textContent: "Play it again", onclick: () => play(u, l) });
const menuButton = () => el("button", { className: "replay", textContent: "All quizzes", onclick: showQuizMenu });
// A hint answers in its own button, so nothing on the page moves
function hintButton(textContent, hint) {
  const b = el("button", { className: "replay", textContent, onclick: () => {
    quiz.hints++;
    b.textContent = hint();
    b.disabled = true;
  } });
  return b;
}

function endQuiz() {
  if (!quiz) return;
  quiz = null;
  document.body.classList.remove("quizzing", "quiz-open");
  $("#quiz-button").textContent = "Quiz";
}

const score = () => quiz.answers.filter(a => a.right).length;
const hintsUsed = () => quiz.hints ? ` with ${quiz.hints} hint${quiz.hints > 1 ? "s" : ""}` : "";
const progress = () => el("p", { className: "quiz-note", textContent:
  `Question ${quiz.index + 1} of ${quiz.questions.length}, ${score()} right so far` });

function askQuestion() {
  const question = quiz.questions[quiz.index];
  quiz.phase = "ask";
  quiz.choice = null;
  if (quiz.mode === "finish") return askWord(question);
  if (quiz.mode === "trivia") return askTrivia(question);
  const { u, l } = question;
  markUnit(null);
  const lock = mainButton("Lock in", () => reveal(quiz.choice === u, quiz.choice.name));
  lock.disabled = true;
  quizScreen([lock, replayButton(u, l), hintButton("Faction hint", () => { chooseFaction(u.faction); return `${u.faction} unit`; })],
    progress(),
    el("h2", { textContent: "Who said it?" }),
    el("div", { id: "answer" },
      el("p", { className: "note", textContent: "Pick a unit from the bar below. The emblems switch faction." }),
      el("p", { className: "note keys", textContent: "Keyboard: 1 to 3 pick a faction, ← and → pick a unit, Enter locks in and R plays it again." })));
  play(u, l);
}

function chooseAnswer(u) {
  quiz.choice = u;
  markUnit(u);
  $("#answer").replaceChildren(el("div", { className: "hero" }, portrait(u),
    el("div", { className: "who" }, el("h2", { textContent: u.name }))));
  $("#quiz .go").disabled = false;
}

const START = 0.4;
function askWord({ u, l, start, word, end }) {
  setFaction(u.faction);
  markUnit(u);
  const input = el("input", { id: "word", type: "text", autocomplete: "off", spellcheck: false, placeholder: "Missing word", enterKeyHint: "done" });
  input.setAttribute("aria-label", "Missing word");
  input.setAttribute("autocapitalize", "none");
  input.setAttribute("autocorrect", "off");
  const lock = mainButton("Skip", () => reveal(sameWord(input.value, word), input.value.trim()));
  input.oninput = () => lock.textContent = input.value.trim() ? "Lock in" : "Skip";
  input.onkeydown = e => { if (e.key === "Enter" && input.value.trim()) { e.preventDefault(); lock.click(); } };
  const gap = el("span");
  gap.style.width = word.length * 0.45 + "em";
  gap.setAttribute("role", "img");
  gap.setAttribute("aria-label", "blank");
  quizScreen([lock,
      el("button", { className: "replay", textContent: "Hear the start", onclick: () => play(u, l, START) }),
      hintButton("First letter", () => `Starts with ${word[0].toUpperCase()}`)],
    progress(),
    el("p", { textContent: `${u.name}. The missing word has ${word.length} letters.` }),
    el("p", { className: "blank" }, start, gap, end),
    input);
  // Keep the phone keyboard open when a hint is tapped
  document.querySelectorAll(".controls .replay").forEach(b => b.onmousedown = e => e.preventDefault());
  play(u, l, START);
  input.focus({ preventScroll: true });
}

// Forgive one wrong, missing or extra letter in longer words
function sameWord(a, b) {
  const clean = s => s.toLowerCase().replace(/[^a-z]/g, "");
  a = clean(a); b = clean(b);
  if (a === b) return true;
  if (b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (a[i] === b[i]) i++;
  const rest = (s, skip) => s.slice(i + skip);
  return rest(a, 1) === rest(b, 1) || rest(a, 1) === rest(b, 0) || rest(a, 0) === rest(b, 1);
}

function reveal(right, said) {
  const { u, l, as, word } = quiz.questions[quiz.index];
  quiz.answers.push({ right, said });
  quiz.phase = "reveal";
  const last = quiz.answers.length === quiz.questions.length;
  setFaction(u.faction);
  markUnit(u);
  const next = mainButton(last ? "See your score" : "Next", () => {
    if (last) return finishQuiz();
    quiz.index++;
    askQuestion();
  });
  quizScreen([next, replayButton(u, l)],
    progress(),
    el("h2", { className: right ? "right" : "wrong", textContent: right ? "Correct!" : quiz.mode === "finish" ? `It was “${word}”` : `Not the ${said}` }),
    el("div", { className: "hero" }, portrait(u), el("div", {},
      el("div", { className: "who" }, el("h2", { textContent: as === u.name ? u.name : `${u.name} (${as})` }),
        star(l)),
      el("p", { className: "line", textContent: label(l) }))));
  if (quiz.mode === "finish") play(u, l);
}

function finishQuiz() {
  const { mode, code, questions, answers } = quiz, right = score(), total = questions.length;
  const query = quizPath(mode, `${code}-${right}`);
  const message = `I got ${right} out of ${total}${hintsUsed()} on the ZH Soundboard ${quizName()}. Beat me: `;
  const best = readStored(bestKey(mode)), newBest = best === null || right > best;
  if (newBest) store(bestKey(mode), right);
  // Only the first go at today's quiz counts, since after that you know the answers
  if (mode === "who" && code === today() && readStored("quizDaily")?.date !== code) store("quizDaily", { date: code, score: right });
  stopSounds();
  quiz.phase = "done";
  quizScreen([
      mainButton("Play another", () => startQuiz(mode)),
      el("button", { className: "replay", textContent: "Copy challenge link", onclick: () => copy(query, message) }),
      menuButton()],
    el("h2", { textContent: `${right} out of ${total}` }),
    ...(quiz.hints ? [el("p", { className: "quiz-note", textContent: `You used ${quiz.hints} hint${quiz.hints > 1 ? "s" : ""}.` })] : []),
    ...(newBest && best !== null ? [el("p", { className: "quiz-note", textContent: "That's your best score yet." })] : []),
    el("div", { className: "tiles" }, ...questions.map(({ u, l }, i) =>
      el("div", { className: "tile" }, portrait(u), el("div", {},
        el("button", { className: "name", textContent: u.name, onclick: () => showUnit(u) }),
        l ? row(l, quote(u, l)) : el("p", { textContent: questions[i].prompt }),
        el("p", { className: answers[i].right ? "right" : "wrong", textContent: answers[i].right ? "You got it" : answers[i].said ? `You said ${answers[i].said}` : "Skipped" }))))));
}

// --- Unit trivia: questions built from the game's unit files ---

// A seeded random number generator, so a trivia code always gives the same questions
function seeded(text) {
  let a = hash(text);
  return () => {
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const money = n => "$" + n.toLocaleString("en");

const TRIVIA = [
  // Two units, pick the one with more of something
  ...[["cost", "Which costs more?", money],
      ["health", "Which has more health?", n => `${n} health`],
      ["speed", "Which is faster?", n => `speed ${n}`],
      ["time", "Which takes longer to build?", seconds]].map(([key, prompt, show]) => (r, pool) => {
    const [a, b] = takeUnits(r, pool.filter(u => cards[u.code][key]), 2, (x, y) => cards[x.code][key] !== cards[y.code][key]);
    if (!b) return null;
    const win = cards[a.code][key] > cards[b.code][key] ? a : b;
    return { prompt, u: win, options: [a, b].map(u => ({ u, right: u === win })),
      fact: [a, b].map(u => `${u.name}: ${show(cards[u.code][key])}`).join(". ") + "." };
  }),
  // What does it cost?
  (r, pool) => {
    const [u] = takeUnits(r, pool.filter(u => cards[u.code].cost), 1);
    const cost = cards[u.code].cost, prices = [...new Set(pool.map(x => cards[x.code].cost).filter(c => c && c !== cost))];
    const wrong = shuffle(r, prices).slice(0, 3);
    return { prompt: `How much does the ${u.name} cost?`, u, show: u,
      options: shuffle(r, [cost, ...wrong]).map(c => ({ label: money(c), right: c === cost })), fact: `The ${u.name} costs ${money(cost)}.` };
  },
  // Where is it built?
  (r, pool) => {
    const [u] = takeUnits(r, pool.filter(u => cards[u.code].builtAt?.length === 1), 1);
    const at = cards[u.code].builtAt[0];
    const places = [...new Set(pool.filter(x => x.faction === u.faction).flatMap(x => cards[x.code].builtAt || []))].filter(p => p !== at);
    if (places.length < 2) return null;
    return { prompt: `Where is the ${u.name} built?`, u, show: u,
      options: shuffle(r, [at, ...shuffle(r, places).slice(0, 3)]).map(p => ({ label: p, right: p === at })), fact: `The ${u.name} comes from the ${at}.` };
  },
  // Which one can shoot down aircraft?
  (r, pool) => {
    const armed = pool.filter(u => cards[u.code].weapons?.length && !["Aircraft"].includes(u.kind));
    const [yes] = takeUnits(r, armed.filter(u => cards[u.code].weapons.some(w => w.air)), 1);
    const no = takeUnits(r, armed.filter(u => !cards[u.code].weapons.some(w => w.air)), 2);
    if (!yes || no.length < 2) return null;
    return { prompt: "Which of these can attack aircraft?", u: yes,
      options: shuffle(r, [yes, ...no]).map(u => ({ u, right: u === yes })), fact: `Of these, only the ${yes.name} can fire at aircraft.` };
  },
  // Name the unit from its description
  (r, pool) => {
    const text = u => cards[u.code].lines?.join(" ");
    const counts = new Map();
    for (const u of pool) if (text(u)) counts.set(text(u), (counts.get(text(u)) || 0) + 1);
    const [u] = takeUnits(r, pool.filter(u => text(u) && counts.get(text(u)) === 1), 1);
    const others = takeUnits(r, pool.filter(x => x.faction === u.faction && x !== u && text(x) !== text(u)), 3);
    return { prompt: "Which unit is this?", quote: cards[u.code].lines, u,
      options: shuffle(r, [u, ...others]).map(x => ({ u: x, right: x === u })), fact: `That's how the game describes the ${u.name}.` };
  },
  // Which general is which?
  (r) => {
    const gens = units.filter(u => bios[u.code]?.strategy && !/unknown/i.test(bios[u.code].strategy));
    const [u] = takeUnits(r, gens, 1);
    const others = takeUnits(r, gens.filter(x => x !== u), 3);
    return { prompt: `Which general's speciality is ${bios[u.code].strategy.toLowerCase()}?`, u,
      options: shuffle(r, [u, ...others]).map(x => ({ u: x, right: x === u })), fact: `${u.name}: ${bios[u.code].strategy}.` };
  }
];

function shuffle(r, list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// Pick n different units, each passing ok() against the ones already picked
function takeUnits(r, pool, n, ok = () => true) {
  const picked = [];
  for (const u of shuffle(r, pool)) {
    if (picked.length === n) break;
    if (!picked.includes(u) && picked.every(p => ok(p, u))) picked.push(u);
  }
  return picked;
}

function triviaFor(code) {
  const r = seeded("trivia" + code);
  const pool = units.filter(u => inQuiz(u) && cards[u.code]);
  const questions = [], kinds = shuffle(r, TRIVIA.map((_, i) => i));
  for (let i = 0; questions.length < QUIZ_LENGTH && i < 100; i++) {
    const q = TRIVIA[kinds[i % kinds.length]](r, pool);
    if (q && !questions.some(x => x.prompt === q.prompt && x.u === q.u)) questions.push(q);
  }
  return questions;
}

function askTrivia(q) {
  setFaction(q.u.faction);
  markUnit(null);
  quizScreen([el("button", { className: "replay", textContent: "Skip", onclick: () => revealTrivia(null) })],
    progress(),
    el("h2", { textContent: q.prompt }),
    ...(q.show ? [el("div", { className: "hero" }, portrait(q.show), el("div", {}))] : []),
    ...(q.quote ? [el("p", { className: "vs big" }, ...q.quote.map(t => el("span", { textContent: t })))] : []),
    el("div", { className: "answers" }, ...q.options.map((o, i) => el("button", {
      className: o.u ? "answer unit-answer" : "answer", onclick: () => revealTrivia(o), data: { key: i + 1 }
    }, ...(o.u ? [portrait(o.u)] : []), el("span", { textContent: o.label || o.u.name })))));
}

function revealTrivia(choice) {
  const q = quiz.questions[quiz.index], right = !!choice?.right;
  quiz.answers.push({ right, said: choice ? choice.label || choice.u.name : "" });
  quiz.phase = "reveal";
  markUnit(q.u);
  const last = quiz.answers.length === quiz.questions.length;
  const answer = q.options.find(o => o.right);
  quizScreen([mainButton(last ? "See your score" : "Next", () => {
      if (last) return finishQuiz();
      quiz.index++;
      askQuestion();
    }), el("button", { className: "replay", textContent: `Open ${q.u.name}`, onclick: () => showUnit(q.u, true) })],
    progress(),
    el("h2", { className: right ? "right" : "wrong", textContent: right ? "Correct!" : `It was ${answer.label || answer.u.name}` }),
    el("p", { className: "line", textContent: q.fact }),
    el("div", { className: "answers" }, ...q.options.map(o => el("div", {
      className: "answer" + (o.right ? " is-right" : o === choice ? " is-wrong" : "") + (o.u ? " unit-answer" : "")
    }, ...(o.u ? [portrait(o.u)] : []), el("span", { textContent: o.label || o.u.name })))));
}

$("#quiz-button").addEventListener("click", () => quizRunning() ? showUnit(current) : showQuizMenu());

// A phone's keyboard covers the bottom of the page, so fit the quiz above it while typing
window.visualViewport?.addEventListener("resize", () => {
  const typing = document.activeElement?.id === "word" && visualViewport.height < innerHeight - 120;
  document.body.classList.toggle("typing", typing);
  document.body.style.height = typing ? visualViewport.height + "px" : "";
  if (typing) scrollTo(0, 0);
});
