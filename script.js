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
const pick = a => a[Math.floor(Math.random() * a.length)];
const img = name => el("img", { src: `images/${name}.webp`, alt: "" });
const portrait = u => el("span", { className: "portrait", data: u.tag ? { tag: u.tag } : {} }, img(u.image));

let units, transcripts, current, faction, audio, toastTimer;
let favourites = readFavourites();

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
    const b = el("button", { title: f, data: { faction: f }, onclick: () => showUnit(units.find(u => u.faction === f), true) }, img("faction_" + f.toLowerCase()));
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

function showUnit(u, speak) {
  current = u;
  $("#search").value = "";
  if (faction !== u.faction) {
    faction = document.body.dataset.faction = u.faction;
    $("#strip").replaceChildren(...KINDS.map(k => units.filter(x => x.faction === faction && k.includes(x.kind)))
      .filter(g => g.length)
      .map(g => el("div", { className: "kind" }, ...g.map(x => {
        const b = el("button", { className: "unit", title: x.name, data: { code: x.code }, onclick: () => showUnit(x, true) }, portrait(x));
        b.setAttribute("aria-label", x.name);
        return b;
      }))));
    $("#strip").scrollLeft = 0;
  }
  document.querySelectorAll(".factions button").forEach(b => b.setAttribute("aria-pressed", b.dataset.faction === faction));
  document.querySelectorAll(".unit").forEach(b => b.setAttribute("aria-pressed", b.dataset.code === u.code));
  const active = $('.unit[aria-pressed="true"]').getBoundingClientRect(), strip = $("#strip").getBoundingClientRect();
  if (active.left < strip.left || active.right > strip.right) $("#strip").scrollLeft += active.left - strip.left - strip.width / 2;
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
        el("button", { className: "copy", id: "copy", textContent: "Copy link to this unit", onclick: () => copy("?unit=" + u.code) }),
        el("button", { className: "copy star-line", id: "star-line", hidden: true })),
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
  if (IOS) addLongPress(b, () => copy(link(u, l)));
  return b;
}

// iOS never fires contextmenu, and blocks copying after a long press, so offer a button to tap instead
function addLongPress(b, action) {
  let timer, held;
  const cancel = () => clearTimeout(timer);
  b.addEventListener("touchstart", () => {
    held = false;
    timer = setTimeout(() => {
      held = true;
      toast(el("button", { textContent: "Copy link to this line", onclick: action }), 5000);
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
  b.textContent = b.id === "star-line" ? (on ? "★ In favourites" : "☆ Add to favourites") : on ? "★" : "☆";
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
    $("#copy").textContent = "Copy link to this line";
    $("#copy").onclick = () => copy(link(u, l));
    const s = $("#star-line");
    s.hidden = false;
    s.dataset.star = l.file;
    s.onclick = () => toggleFavourite(l.file);
    paintStar(s);
  }
}

function search() {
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

function copy(query) {
  navigator.clipboard.writeText(location.origin + location.pathname + query)
    .then(() => toast("Link copied"), () => toast("Couldn't copy the link"));
}
function toast(content, ms = 2500) {
  clearTimeout(toastTimer);
  $(".toast").replaceChildren(content);
  $(".toast").hidden = false;
  toastTimer = setTimeout(() => $(".toast").hidden = true, ms);
}
