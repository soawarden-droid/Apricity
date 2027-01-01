"use strict";
/* Apricity v8 — Writing is a real notebook: clean paper, tiny editor,
   full-screen pages. One day = one spread.
   Days save on this phone (IndexedDB). Angi drafts arrive from Zain's private
   Apricity database through PIN-gated functions; the embedded phone key can
   only call those functions — it cannot read any table (proven, see road/).
   Money/Life are still honest doors. */
const VERSION = "v8";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- Kabul dates ---------- */
function kabulToday() {
  // en-CA gives YYYY-MM-DD; timeZone pins it to Kabul, never the phone's zone.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kabul", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}
function addDays(dateStr, n) {
  const d = new Date(dateStr + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function weekdayOf(dateStr) { // 0 Sun .. 6 Sat, from the calendar date itself
  return new Date(dateStr + "T12:00:00Z").getUTCDay();
}
function prettyDate(dateStr) {
  return new Date(dateStr + "T12:00:00Z").toLocaleDateString("en-GB",
    { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
}
function weekdayName(dateStr) {
  return new Date(dateStr + "T12:00:00Z").toLocaleDateString("en-GB",
    { timeZone: "UTC", weekday: "long" });
}

/* ---------- IndexedDB ---------- */
let db = null;
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("mydays", 2);
    req.onupgradeneeded = () => {
      const d = req.result;
      const names = d.objectStoreNames;
      if (!names.contains("days")) d.createObjectStore("days", { keyPath: "date" });
      if (!names.contains("habits")) d.createObjectStore("habits", { keyPath: "id" });
      if (!names.contains("writings")) d.createObjectStore("writings", { keyPath: "id" });
      if (!names.contains("meta")) d.createObjectStore("meta", { keyPath: "key" });
      if (!names.contains("pictures")) d.createObjectStore("pictures", { keyPath: "id" });
    };
    req.onsuccess = () => { db = req.result; resolve(); };
    req.onerror = () => reject(req.error);
  });
}
function tx(store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    t.oncomplete = () => resolve(req.result);
  });
}
const dbGet = (s, k) => tx(s, "readonly", (o) => o.get(k));
const dbAll = (s) => tx(s, "readonly", (o) => o.getAll());
const dbPut = (s, v) => tx(s, "readwrite", (o) => o.put(v));
const dbDel = (s, k) => tx(s, "readwrite", (o) => o.delete(k));

const STARTER_HABITS = [
  { id: "sleep", name: "Sleep", days: null },
  { id: "water", name: "Water", days: null },
  { id: "boxing", name: "Boxing", days: [0, 2, 4] }, // Sun Tue Thu
  { id: "reading", name: "Reading", days: null },
  { id: "finished", name: "One finished step", days: null },
  { id: "moneycheck", name: "Money check", days: null },
  { id: "mood", name: "Mood", days: null },
];

async function seedIfNeeded() {
  const seeded = await dbGet("meta", "seeded");
  if (seeded) return;
  for (let i = 0; i < STARTER_HABITS.length; i++) {
    const h = STARTER_HABITS[i];
    await dbPut("habits", { ...h, archived: false, sort: i });
  }
  await dbPut("writings", {
    id: "sample-1", date: kabulToday(), status: "draft", sample: true,
    title: "Sample — your first day page",
    body: "This is a sample, so you can see how Writing looks. Delete it any time.\n\n" +
      "Tell Angi in chat what happened today — words, voice, or a picture. " +
      "Angi writes it for you and it arrives here as a Draft by itself. You edit any word, then tap Keep. Pictures you send Angi arrive in that day too — and you can add many pictures yourself in Today or Writing.\n\n" +
      "You can also write yourself with ＋ New.",
    image: null, caption: "", createdAt: Date.now(), editedAt: Date.now(),
  });
  await dbPut("meta", { key: "seeded", at: Date.now() });
}

/* ---------- State ---------- */
let habits = [];
let currentTab = "today";
let viewDate = kabulToday();       // Today tab date (today or yesterday)
let day = null;                    // current daily entry
let editorId = null;               // writing being edited (null = new unsaved)
let editorImage = null;            // legacy first-picture mirror
let editorReturn = "writing";      // where editor back goes: writing | day
let saveTimer = null;
let calMonth = kabulToday().slice(0, 7); // Beautiful Days month shown
let selectedDate = kabulToday();   // day page date

function emptyDay(date) {
  return { date, mainStep: "", sleepHours: "", energy: 0, water: 0,
    mood: 0, finishedStep: "", note: "", thankful: "",
    tomorrowStep: "", habitsDone: {} };
}
function markSaved() {
  const el = $("saveState");
  el.textContent = "Saved on this phone ✓";
  el.classList.add("saved");
  clearTimeout(markSaved._t);
  markSaved._t = setTimeout(() => {
    el.textContent = "On this phone only";
    el.classList.remove("saved");
  }, 2600);
}
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add("hidden"), 2400);
}
async function saveDay() {
  if (!day) return;
  await dbPut("days", day);
  markSaved();
}
function saveDaySoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDay, 350);
}

/* ---------- Today ---------- */
function scheduledHabits(dateStr) {
  const wd = weekdayOf(dateStr);
  return habits.filter((h) => !h.archived && (!h.days || h.days.includes(wd)));
}
function buildScale(elId, key) {
  const el = $(elId);
  el.innerHTML = "";
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = i;
    b.dataset.value = i;
    b.onclick = () => {
      day[key] = day[key] === i ? 0 : i;
      paintScale(elId, day[key]);
      saveDaySoon();
    };
    el.appendChild(b);
  }
}
function paintScale(elId, value) {
  [...$(elId).children].forEach((b) =>
    b.classList.toggle("on", Number(b.dataset.value) === value));
}
function paintRing() {
  const list = scheduledHabits(viewDate);
  const done = list.filter((h) => day.habitsDone[h.id]).length;
  $("ringText").textContent = done + "/" + list.length;
  const C = 169.6;
  $("ringFg").style.strokeDashoffset = list.length
    ? String(C * (1 - done / list.length)) : String(C);
}
function paintHabits() {
  const list = scheduledHabits(viewDate);
  const wrap = $("habitList");
  wrap.innerHTML = "";
  for (const h of list) {
    const done = !!day.habitsDone[h.id];
    const b = document.createElement("button");
    b.type = "button";
    b.className = "habit" + (done ? " done" : "");
    b.dataset.habitId = h.id;
    b.innerHTML = `<span class="box">${done ? "✓" : ""}</span>
      <span class="hName">${esc(h.name)}</span>
      ${h.days ? '<span class="hWhen">Sun · Tue · Thu</span>' : ""}`;
    b.onclick = () => {
      day.habitsDone[h.id] = !day.habitsDone[h.id];
      paintHabits(); paintRing(); saveDaySoon();
    };
    wrap.appendChild(b);
  }
  const boxing = habits.find((h) => h.id === "boxing" && !h.archived);
  const wd = weekdayOf(viewDate);
  $("habitNote").textContent = boxing && boxing.days && !boxing.days.includes(wd)
    ? "Boxing rests today — it returns Sunday, Tuesday, Thursday."
    : "";
}
async function loadDay(dateStr) {
  viewDate = dateStr;
  day = (await dbGet("days", dateStr)) || emptyDay(dateStr);
  $("dayWeekday").textContent = weekdayName(dateStr);
  $("dayDate").textContent = prettyDate(dateStr) + " · Kabul";
  const isToday = dateStr === kabulToday();
  $("segToday").classList.toggle("on", isToday);
  $("segYesterday").classList.toggle("on", !isToday);
  $("mainStep").value = day.mainStep || "";
  $("sleepHours").value = day.sleepHours ?? "";
  $("waterCount").textContent = day.water || 0;
  $("finishedStep").value = day.finishedStep || "";
  $("dayNote").value = day.note || "";
  $("thankful").value = day.thankful || "";
  $("tomorrowStep").value = day.tomorrowStep || "";
  paintScale("energyScale", day.energy || 0);
  paintScale("moodScale", day.mood || 0);
  paintHabits(); paintRing();
  paintGallery($("todayGallery"), dateStr, true);
}
function bindToday() {
  buildScale("energyScale", "energy");
  buildScale("moodScale", "mood");
  const text = (id, key) => $(id).addEventListener("input", (e) => {
    day[key] = e.target.value; saveDaySoon();
  });
  text("mainStep", "mainStep");
  text("finishedStep", "finishedStep");
  text("dayNote", "note");
  text("thankful", "thankful");
  text("tomorrowStep", "tomorrowStep");
  $("sleepHours").addEventListener("input", (e) => {
    day.sleepHours = e.target.value; saveDaySoon();
  });
  $("waterPlus").onclick = () => {
    day.water = Math.min(30, (day.water || 0) + 1);
    $("waterCount").textContent = day.water; saveDaySoon();
  };
  $("waterMinus").onclick = () => {
    day.water = Math.max(0, (day.water || 0) - 1);
    $("waterCount").textContent = day.water; saveDaySoon();
  };
  $("segToday").onclick = () => loadDay(kabulToday());
  $("segYesterday").onclick = () => loadDay(addDays(kabulToday(), -1));
  $("manageHabitsBtn").onclick = openHabitsSheet;
  $("todayAddPicBtn").onclick = () => $("todayPicInput").click();
  $("todayPicInput").addEventListener("change", async (e) => {
    const files = [...(e.target.files || [])]; e.target.value = "";
    if (files.length) await addPictureFiles(files, viewDate, () => paintGallery($("todayGallery"), viewDate, true));
  });
}

/* ---------- Habits sheet ---------- */
function openSheet(id) {
  $("sheetBackdrop").classList.remove("hidden");
  $(id).classList.remove("hidden");
  history.pushState({ sheet: id }, "");
}
function closeSheets() {
  $("sheetBackdrop").classList.add("hidden");
  document.querySelectorAll(".sheet").forEach((s) => s.classList.add("hidden"));
}
function anySheetOpen() {
  return [...document.querySelectorAll(".sheet")].some((s) => !s.classList.contains("hidden"));
}
async function refreshHabits() {
  habits = (await dbAll("habits")).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99));
}
function openHabitsSheet() {
  paintHabitEditor();
  openSheet("habitsSheet");
}
function paintHabitEditor() {
  const wrap = $("habitEditList");
  wrap.innerHTML = "";
  for (const h of habits) {
    const row = document.createElement("div");
    row.className = "habitEditRow" + (h.archived ? " archived" : "");
    row.innerHTML = `
      <input type="text" value="${esc(h.name)}" aria-label="Habit name">
      <span class="when">${h.days ? "Sun Tue Thu" : "Every day"}</span>
      <button type="button" class="softBtn">${h.archived ? "Restore" : "Archive"}</button>`;
    const input = row.querySelector("input");
    input.addEventListener("change", async () => {
      h.name = input.value.trim() || h.name;
      input.value = h.name;
      await dbPut("habits", h); paintHabits(); paintRing(); markSaved();
    });
    row.querySelector("button").onclick = async () => {
      h.archived = !h.archived;
      await dbPut("habits", h);
      paintHabitEditor(); paintHabits(); paintRing(); markSaved();
    };
    wrap.appendChild(row);
  }
}
function bindHabitsSheet() {
  $("addHabitBtn").onclick = async () => {
    const name = $("newHabitName").value.trim();
    if (!name) { toast("Write the habit name first"); return; }
    const h = { id: "h" + Date.now(), name, days: null, archived: false,
      sort: habits.length };
    await dbPut("habits", h);
    $("newHabitName").value = "";
    await refreshHabits();
    paintHabitEditor(); paintHabits(); paintRing(); markSaved();
    toast("Habit added");
  };
  $("habitsDoneBtn").onclick = () => history.back();
}

/* ---------- Pictures: many per day (v6) ----------
   A picture belongs to a DATE, so Today, Writing and Beautiful Days
   all show the same gallery. Stored compressed in IndexedDB.
   First picture = calendar thumbnail / cover. Reorder changes cover. */
const PIC_MAX_PER_DAY = 40;
async function picturesForDate(date) {
  return (await dbAll("pictures")).filter((x) => x.date === date)
    .sort((a, b) => (a.sort - b.sort) || (a.createdAt - b.createdAt));
}
async function migrateLegacyPictures() {
  // Old single image-of-day (writings.image) joins the gallery. The old
  // field is kept untouched, and migrated ids are remembered so a picture
  // Zain deletes never resurrects.
  const meta = await dbGet("meta", "migratedPicWritings");
  const done = new Set(meta ? meta.value : []);
  let changed = false;
  for (const w of await dbAll("writings")) {
    if (w.image && !done.has(w.id)) {
      const existing = await picturesForDate(w.date);
      if (existing.some((x) => x.src === w.image)) { done.add(w.id); changed = true; continue; }
      await dbPut("pictures", {
        id: "legacy-" + w.id, date: w.date, src: w.image,
        caption: w.caption || "", sort: existing.length ? Math.min(...existing.map((x) => x.sort)) - 1 : 0,
        source: "zain", serverId: null, createdAt: w.createdAt || Date.now(),
      });
      done.add(w.id); changed = true;
    }
  }
  if (changed) await dbPut("meta", { key: "migratedPicWritings", value: [...done] });
  // Zain order: no "Muse" words visible in Apricity. Rewrite our sample only.
  const sample = await dbGet("writings", "sample-1");
  if (sample && sample.sample && /Muse/.test(sample.body || "")) {
    sample.body = sample.body.replace(/Muse/g, "Angi");
    await dbPut("writings", sample);
  }
}
function compressPicture(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const MAX = 1600;
      const scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("bad picture")); };
    img.src = url;
  });
}
async function addPictureFiles(files, date, after) {
  const existing = await picturesForDate(date);
  let sort = existing.length ? Math.max(...existing.map((x) => x.sort)) + 1 : 0;
  let added = 0, failed = 0;
  for (const file of files) {
    if (existing.length + added >= PIC_MAX_PER_DAY) { toast("This day is full — " + PIC_MAX_PER_DAY + " pictures"); break; }
    try {
      const src = await compressPicture(file);
      await dbPut("pictures", {
        id: "p" + Date.now() + "-" + added + "-" + Math.random().toString(36).slice(2, 7),
        date, src, caption: "", sort: sort++, source: "zain", serverId: null,
        createdAt: Date.now(),
      });
      added++;
    } catch (e) { failed++; }
  }
  if (added) { markSaved(); toast(added === 1 ? "Picture added ✓" : added + " pictures added ✓"); }
  if (failed) toast(failed + " picture(s) could not open");
  if (after) await after();
  return added;
}
async function paintGallery(el, date, withAdd) {
  if (!el) return;
  const pics = await picturesForDate(date);
  el.innerHTML = "";
  if (!pics.length && !withAdd) {
    el.innerHTML = '<p class="galleryEmpty">No pictures this day yet.</p>';
    return;
  }
  pics.forEach((pic, i) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "gTile"; b.dataset.picId = pic.id;
    b.setAttribute("aria-label", "Picture " + (i + 1) + " of " + pics.length);
    b.innerHTML = `<img src="${pic.src}" alt="">` +
      (pic.caption ? `<span class="gCap">${esc(pic.caption)}</span>` : "");
    b.onclick = () => openViewer(date, i);
    el.appendChild(b);
  });
  if (withAdd) {
    const add = document.createElement("button");
    add.type = "button"; add.className = "gAdd";
    add.innerHTML = "<b>＋</b>Add pictures";
    add.onclick = () => {
      const input = el.id === "editorGallery" ? $("imageInput") : $("todayPicInput");
      input.click();
    };
    el.appendChild(add);
  }
}
async function refreshGalleries() {
  if (!$("view-today").classList.contains("hidden"))
    await paintGallery($("todayGallery"), viewDate, true);
  if (!$("view-editor").classList.contains("hidden"))
    await paintGallery($("editorGallery"), $("wDate").value || kabulToday(), true);
  if (!$("view-day").classList.contains("hidden")) await paintDayPage();
  if (currentTab === "calendar") paintCalendar();
  if (currentTab === "writing" && !nbDirty) paintNotebook();
}
/* Full view: swipe / arrows, caption, move (cover = first), delete. */
let viewer = { date: null, pics: [], index: 0, touchX: null };
async function openViewer(date, index) {
  viewer = { date, pics: await picturesForDate(date), index, touchX: null };
  if (!viewer.pics.length) return;
  $("picViewer").classList.remove("hidden");
  history.pushState({ viewer: true }, "");
  paintViewer();
}
function closeViewer() { $("picViewer").classList.add("hidden"); }
function viewerOpen() { return !$("picViewer").classList.contains("hidden"); }
function paintViewer() {
  const pic = viewer.pics[viewer.index];
  if (!pic) { closeViewer(); return; }
  $("viewerImg").src = pic.src;
  $("viewerCount").textContent = (viewer.index + 1) + " / " + viewer.pics.length +
    (viewer.index === 0 ? " · cover" : "");
  $("viewerCaption").value = pic.caption || "";
  $("viewerPrev").disabled = viewer.index === 0;
  $("viewerNext").disabled = viewer.index >= viewer.pics.length - 1;
  $("viewerMoveL").disabled = viewer.index === 0;
  $("viewerMoveR").disabled = viewer.index >= viewer.pics.length - 1;
}
async function viewerStep(n) {
  viewer.index = Math.max(0, Math.min(viewer.pics.length - 1, viewer.index + n));
  paintViewer();
}
async function viewerMove(n) {
  const a = viewer.pics[viewer.index], b = viewer.pics[viewer.index + n];
  if (!a || !b) return;
  const t = a.sort; a.sort = b.sort; b.sort = t;
  await dbPut("pictures", a); await dbPut("pictures", b);
  viewer.pics = await picturesForDate(viewer.date);
  viewer.index += n;
  paintViewer(); markSaved();
  if (viewer.index === 0) toast("This is now the cover picture");
}
function bindViewer() {
  $("viewerClose").onclick = () => history.back();
  $("viewerPrev").onclick = () => viewerStep(-1);
  $("viewerNext").onclick = () => viewerStep(1);
  $("viewerMoveL").onclick = () => viewerMove(-1);
  $("viewerMoveR").onclick = () => viewerMove(1);
  let capTimer = null;
  $("viewerCaption").addEventListener("input", (e) => {
    const pic = viewer.pics[viewer.index];
    if (!pic) return;
    pic.caption = e.target.value;
    clearTimeout(capTimer);
    capTimer = setTimeout(async () => { await dbPut("pictures", pic); markSaved(); }, 350);
  });
  $("viewerDelete").onclick = () => {
    const pic = viewer.pics[viewer.index];
    if (!pic) return;
    askConfirm("Delete this picture?",
      "It will be removed from this day. This cannot be undone.",
      async () => {
        await dbDel("pictures", pic.id);
        if (pic.serverId) roadDeletePicture(pic.serverId);
        viewer.pics = await picturesForDate(viewer.date);
        viewer.index = Math.max(0, Math.min(viewer.index, viewer.pics.length - 1));
        markSaved(); toast("Picture deleted");
        history.back(); // close confirm sheet
        if (!viewer.pics.length) setTimeout(() => history.back(), 60); // close viewer
        else paintViewer();
        refreshGalleries();
      });
  };
  const stage = document.querySelector(".viewerStage");
  stage.addEventListener("touchstart", (e) => { viewer.touchX = e.touches[0].clientX; }, { passive: true });
  stage.addEventListener("touchend", (e) => {
    if (viewer.touchX === null) return;
    const dx = e.changedTouches[0].clientX - viewer.touchX;
    viewer.touchX = null;
    if (Math.abs(dx) > 48) viewerStep(dx < 0 ? 1 : -1);
  }, { passive: true });
}

/* ---------- Writing — the notebook (v8) ----------
   One day = one spread. Writing page faces picture page; on a phone
   they are a facing pair you turn between, wide screens show both.
   365 days are pages, never an endless scroll: turn, or jump.
   Data is read from the same IndexedDB stores — nothing migrates,
   nothing is deleted, kept writing is never overwritten by a draft. */
let nbDate = kabulToday();
let nbSide = "write";          // write | pics (phone facing pair)
let nbCover = true;            // book opens on its cover, once per session
let nbDivider = null;          // "YYYY-MM" month divider page, or null
let nbWritingId = null;        // writing open on the page (null = blank/new)
let nbDirty = false;
let nbTurnAnim = "";
let nbEditing = false;         // clean paper by default; ✎ opens the editor
let nbFull = false;            // full-screen page (app-level + Fullscreen API)
const MONTHS = ["January","February","March","April","May","June","July",
  "August","September","October","November","December"];
function dayOfYear(dateStr) {
  const y = Number(dateStr.slice(0, 4));
  const start = Date.UTC(y, 0, 1);
  const d = new Date(dateStr + "T12:00:00Z").getTime();
  return Math.floor((d - start) / 864e5) + 1;
}
function daysInYear(dateStr) {
  const y = Number(dateStr.slice(0, 4));
  return (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 366 : 365;
}
async function writingsForDate(date) {
  return (await dbAll("writings")).filter((w) => w.date === date)
    .sort((a, b) => (a.createdAt - b.createdAt));
}
function pickPrimary(list) {
  if (!list.length) return null;
  const real = list.filter((w) => !w.sample);
  const pool = real.length ? real : list;
  // Newest draft first (Angi's fresh words), else newest kept.
  const drafts = pool.filter((w) => w.status !== "kept");
  return (drafts.length ? drafts : pool)[(drafts.length ? drafts : pool).length - 1];
}
async function paintNotebook() {
  document.body.classList.toggle("nbWide", currentTab === "writing");
  const wrap = $("notebook");
  const today = kabulToday();
  if (nbCover) {
    $("nbNav").classList.add("hidden");
    wrap.innerHTML = `<div class="book"><div class="coverPage">
      <div class="coverSun">🌻</div>
      <div class="coverName">Apricity</div>
      <div class="coverYear">${esc(nbDate.slice(0, 4))}</div>
      <p class="coverSub">One day, one page.<br>Your year, in your words.</p>
      <button id="nbOpenBtn" type="button" class="coverOpen">Open the notebook</button>
    </div></div>`;
    $("nbOpenBtn").onclick = () => { nbCover = false; nbDate = today; nbSide = "write"; paintNotebook(); };
    return;
  }
  $("nbNav").classList.remove("hidden");
  if (nbDivider) {
    const [y, m] = nbDivider.split("-").map(Number);
    wrap.innerHTML = `<div class="book ${nbTurnAnim}"><div class="paper dividerPage">
      <div class="dividerSun">🌻</div>
      <div class="dividerMonth">${MONTHS[m - 1]}</div>
      <div class="dividerYear">${y}</div>
    </div></div>`;
    $("nbPageInfo").textContent = MONTHS[m - 1] + " " + y;
    nbTurnAnim = "";
    return;
  }
  const list = await writingsForDate(nbDate);
  let w = nbWritingId ? list.find((x) => x.id === nbWritingId) : null;
  if (!w && !nbDirty) { w = pickPrimary(list); nbWritingId = w ? w.id : null; }
  const pics = await picturesForDate(nbDate);
  const doy = dayOfYear(nbDate), diy = daysInYear(nbDate);
  const kind = nbDate === today ? "Today" : nbDate > today ? "Plan" : "";
  const status = w ? (w.sample ? "Sample" : w.status === "kept" ? "Kept ✓" : "Draft") : "Blank page";
  const chipList = list.some((x) => !x.sample) ? list.filter((x) => !x.sample) : list;
  const chips = chipList.length > 1
    ? `<div class="nbPillRow">${chipList.map((x) =>
        `<button type="button" class="nbChip ${x.id === nbWritingId ? "on" : ""}" data-nb-w="${esc(x.id)}">${
          x.sample ? "Sample" : x.status === "kept" ? "Kept ✓" : "Draft"} · ${esc((x.title || "Untitled").slice(0, 18))}</button>`).join("")}</div>`
    : "";
  const picHtml = pics.length
    ? `<div class="nbPicGrid">${pics.map((pic, i) =>
        `<figure class="nbPolaroid" data-nb-pic="${i}"><img src="${pic.src}" alt="">
         <figcaption>${esc(pic.caption || "")}</figcaption></figure>`).join("")}</div>`
    : `<p class="nbNoPics">No pictures on this page yet.<br>Memories of the day live here.</p>`;
  // One beautiful date header — a title that only repeats the date hides.
  const titleText = w ? (w.title || "") : "";
  const norm = (x) => x.trim().toLowerCase().replace(/\s+/g, " ");
  const dupTitle = !!titleText && [weekdayName(nbDate) + ", " + prettyDate(nbDate),
    prettyDate(nbDate), weekdayName(nbDate) + " " + prettyDate(nbDate)]
    .some((d) => norm(d) === norm(titleText));
  const ro = nbEditing ? "" : "readonly";
  wrap.innerHTML = `
  <div class="nbSideTabs">
    <button id="nbTabWrite" type="button" class="${nbSide === "write" ? "on" : ""}">✎ Writing</button>
    <button id="nbTabPics" type="button" class="${nbSide === "pics" ? "on" : ""}">Pictures${pics.length ? " · " + pics.length : ""}</button>
  </div>
  <div class="book ${nbTurnAnim}"><div class="spread ${nbSide === "pics" ? "showPics" : ""}">
    <div class="paper writePage">
      <button type="button" class="nbCorner" data-nb-full aria-label="Full screen">⛶</button>
      <div class="nbDate">${esc(weekdayName(nbDate))}, ${esc(prettyDate(nbDate))}</div>
      <div class="nbDayOf">Day ${doy} of ${diy}${kind ? " · " + kind : ""} · ${status}</div>
      ${chips}
      <textarea id="nbTitle" class="nbTitle ${dupTitle && !nbEditing ? "nbTitleDup" : ""}" rows="1" ${ro} placeholder="Name this day…">${esc(titleText)}</textarea>
      <textarea id="nbBody" class="nbBody" ${ro} placeholder="${nbDate > today ? "The plan for this day…" : "What happened this day…"}">${esc(w ? (w.body || "") : "")}</textarea>
      ${nbEditing ? `<div class="nbToolbar" role="toolbar" aria-label="Editor">
        ${w ? '<button id="nbDelete" type="button" class="nbTool danger">Delete</button>' : ""}
        <button id="nbSaveDraft" type="button" class="nbTool">Save Draft</button>
        <button id="nbKeep" type="button" class="nbTool keep">Keep ✓</button>
        <button id="nbDone" type="button" class="nbTool">Done</button>
      </div>` : '<button id="nbEdit" type="button" class="nbEditPill">✎ Edit</button>'}
      <div class="nbPageNum">${doy * 2 - 1}</div>
    </div>
    <div class="paper picsPage">
      <button type="button" class="nbCorner" data-nb-full aria-label="Full screen">⛶</button>
      <div class="nbDate">${esc(prettyDate(nbDate))}</div>
      <div class="nbDayOf">Pictures · ${pics.length}</div>
      ${picHtml}
      <button id="nbAddPics" type="button" class="nbEditPill">＋ Pictures</button>
      <div class="nbPageNum">${doy * 2}</div>
    </div>
  </div></div>`;
  nbTurnAnim = "";
  $("nbPageInfo").innerHTML =
    esc(weekdayName(nbDate)) + " · " + esc(prettyDate(nbDate)) +
    "<br>Day " + doy + " of " + diy + " · page " + (nbSide === "pics" ? doy * 2 : doy * 2 - 1);
  const markDirty = () => { nbDirty = true; };
  $("nbTitle").addEventListener("input", markDirty);
  $("nbBody").addEventListener("input", markDirty);
  $("nbTabWrite").onclick = () => { nbSide = "write"; paintNotebook(); };
  $("nbTabPics").onclick = async () => { await nbAutosave(); nbEditing = false; nbSide = "pics"; paintNotebook(); };
  wrap.querySelectorAll("[data-nb-full]").forEach((b) => { b.onclick = () => toggleNbFull(); });
  const editBtn = $("nbEdit");
  if (editBtn) editBtn.onclick = () => {
    nbEditing = true; paintNotebook().then(() => { const b = $("nbBody"); if (b) b.focus(); });
  };
  const doneBtn = $("nbDone");
  if (doneBtn) doneBtn.onclick = async () => { await nbAutosave(); nbEditing = false; paintNotebook(); };
  const saveBtn = $("nbSaveDraft"), keepBtn = $("nbKeep");
  if (saveBtn) saveBtn.onclick = async () => { if (await nbSave("draft")) nbEditing = false; paintNotebook(); };
  if (keepBtn) keepBtn.onclick = async () => { if (await nbSave("kept")) nbEditing = false; paintNotebook(); };
  // Tap the paper outside the words/toolbar: editor quietly disappears.
  const writePage = wrap.querySelector(".writePage");
  if (writePage) writePage.addEventListener("click", async (e) => {
    if (!nbEditing) return;
    if (e.target.closest("textarea,button,.nbToolbar,.nbChip")) return;
    await nbAutosave(); nbEditing = false; paintNotebook();
  });
  const del = $("nbDelete");
  if (del) del.onclick = () => {
    const id = nbWritingId;
    askConfirm("Delete this writing?",
      "It will be removed from this phone. This cannot be undone.",
      async () => {
        const gone = await dbGet("writings", id);
        await dbDel("writings", id);
        if (gone && gone.serverId && gone.status !== "kept")
          roadAck(gone.serverId, "discarded", "", "");
        nbWritingId = null; nbDirty = false; nbEditing = false;
        markSaved(); toast("Deleted");
        history.back(); // close confirm sheet
        paintNotebook();
      });
  };
  $("nbAddPics").onclick = () => $("nbPicInput").click();
  wrap.querySelectorAll("[data-nb-w]").forEach((b) => {
    b.onclick = async () => { await nbAutosave(); nbEditing = false; nbWritingId = b.dataset.nbW; nbDirty = false; paintNotebook(); };
  });
  wrap.querySelectorAll("[data-nb-pic]").forEach((f) => {
    f.onclick = () => openViewer(nbDate, Number(f.dataset.nbPic));
  });
}
/* Old name kept: road arrival + tabs repaint the notebook. */
async function paintWritingList() { if (nbDirty) return; return paintNotebook(); }
async function nbSave(status) {
  const titleEl = $("nbTitle"), bodyEl = $("nbBody");
  if (!titleEl || !bodyEl) return null;
  const now = Date.now();
  const existing = nbWritingId ? await dbGet("writings", nbWritingId) : null;
  const w = {
    id: nbWritingId || "w" + now,
    date: nbDate,
    title: titleEl.value.trim(),
    body: bodyEl.value,
    caption: existing ? (existing.caption || "") : "",
    image: existing ? (existing.image || null) : null,
    status: status || (existing ? existing.status : "draft"),
    source: existing ? (existing.source || "zain") : "zain",
    serverId: existing ? (existing.serverId || null) : null,
    importedHash: existing ? (existing.importedHash || null) : null,
    sample: existing ? !!existing.sample : false,
    createdAt: existing ? existing.createdAt : now,
    editedAt: now,
  };
  const dayPics = await picturesForDate(nbDate);
  if (dayPics.length) { w.image = dayPics[0].src; w.caption = dayPics[0].caption || ""; }
  if (!w.title && !w.body.trim() && !w.image) { toast("Write something first"); return null; }
  await dbPut("writings", w);
  nbWritingId = w.id; nbDirty = false;
  if (w.status === "kept" && w.serverId) roadAck(w.serverId, "kept", w.title, w.body);
  markSaved();
  toast(w.status === "kept" ? "Kept ✓" : "Draft saved");
  return w;
}
async function nbAutosave() {
  // Turning a page never loses words: unsaved edits save in place,
  // keeping their Draft/Kept state. Blank pages stay blank.
  if (!nbDirty || nbCover || nbDivider) return;
  const t = $("nbTitle"), b = $("nbBody");
  if (!t || (!t.value.trim() && !b.value.trim())) { nbDirty = false; return; }
  await nbSave(null);
}
function setNbFull(on) {
  nbFull = on;
  document.body.classList.toggle("nbFull", on);
  $("nbFullExit").classList.toggle("hidden", !on);
}
async function toggleNbFull() {
  if (nbFull) { history.back(); return; } // popstate exits, one road
  setNbFull(true);
  history.pushState({ nbFull: true }, "");
  try { await $("view-writing").requestFullscreen(); }
  catch (e) { /* app-level full-bleed already on — honest fallback */ }
}
async function exitNbFull() {
  setNbFull(false);
  if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch (e) {} }
}
async function nbTurn(dir) {
  await nbAutosave(); nbEditing = false;
  nbTurnAnim = dir > 0 ? "turnNext" : "turnPrev";
  if (nbCover) { if (dir > 0) { nbCover = false; nbDate = kabulToday(); nbSide = "write"; } paintNotebook(); return; }
  if (nbDivider) {
    const [y, m] = nbDivider.split("-").map(Number);
    nbDivider = null;
    nbDate = dir > 0 ? nbDividerDate(y, m, 1) : addDays(nbDividerDate(y, m, 1), -1);
    nbSide = dir > 0 ? "write" : "pics";
    nbWritingId = null; paintNotebook(); return;
  }
  if (dir > 0 && nbSide === "write") { nbSide = "pics"; paintNotebook(); return; }
  if (dir < 0 && nbSide === "pics") { nbSide = "write"; paintNotebook(); return; }
  const next = addDays(nbDate, dir);
  if (next.slice(0, 7) !== nbDate.slice(0, 7)) {
    // Crossing a month: its divider page comes first, like a real book.
    nbDivider = dir > 0 ? next.slice(0, 7) : nbDate.slice(0, 7);
    if (dir < 0) nbDate = next;
    nbWritingId = null; paintNotebook(); return;
  }
  nbDate = next; nbSide = dir > 0 ? "write" : "pics"; nbWritingId = null;
  paintNotebook();
}
function nbDividerDate(y, m, d) {
  return y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
}
async function nbJump(date, side = "write") {
  await nbAutosave(); nbEditing = false;
  nbCover = false; nbDivider = null;
  nbDate = date; nbSide = side; nbWritingId = null; nbDirty = false;
  nbTurnAnim = "turnNext";
  paintNotebook();
}
async function paintJump() {
  const y = nbDate.slice(0, 4);
  $("jumpDate").value = nbDate;
  $("jumpMonths").innerHTML = MONTHS.map((name, i) => {
    const ym = y + "-" + String(i + 1).padStart(2, "0");
    return `<button type="button" data-jump-month="${ym}" class="${ym === nbDate.slice(0, 7) ? "on" : ""}">${name.slice(0, 3)}</button>`;
  }).join("");
  $("jumpMonths").querySelectorAll("[data-jump-month]").forEach((b) => {
    b.onclick = async () => {
      await nbAutosave();
      nbCover = false; nbDivider = b.dataset.jumpMonth; nbWritingId = null;
      closeSheets(); paintNotebook();
    };
  });
  await paintJumpList("");
}
async function paintJumpList(q) {
  const needle = (q || "").trim().toLowerCase();
  const picByDate = new Map();
  for (const pic of (await dbAll("pictures")).sort((a, b) => a.sort - b.sort))
    if (!picByDate.has(pic.date)) picByDate.set(pic.date, pic.src);
  const all = (await dbAll("writings"))
    .sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt))
    .filter((w) => !needle ||
      (w.title + " " + w.body + " " + w.date + " " + prettyDate(w.date)).toLowerCase().includes(needle));
  $("jumpList").innerHTML = all.length ? all.map((w) => `
    <button type="button" class="jumpItem" data-jump-date="${esc(w.date)}" data-jump-id="${esc(w.id)}">
      ${picByDate.get(w.date) || w.image ? `<img src="${picByDate.get(w.date) || w.image}" alt="">` : ""}
      <span class="jMeta"><span class="jTitle">${esc(w.title || "Untitled day")}</span>
      <span class="jDate" style="display:block">${esc(weekdayName(w.date))} · ${esc(prettyDate(w.date))} · ${
        w.sample ? "Sample" : w.status === "kept" ? "Kept ✓" : "Draft"}</span></span>
    </button>`).join("")
    : '<p class="note">No days match.</p>';
  $("jumpList").querySelectorAll("[data-jump-date]").forEach((b) => {
    b.onclick = async () => {
      await nbJump(b.dataset.jumpDate);
      nbWritingId = b.dataset.jumpId; nbDirty = false;
      closeSheets(); paintNotebook();
    };
  });
}
function bindNotebook() {
  $("nbFullExit").onclick = () => history.back();
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement && nbFull) {
      // Native full screen ended (Esc / system): leave app mode too.
      setNbFull(false);
    }
  });
  document.addEventListener("keydown", async (e) => {
    if (e.key !== "Escape") return;
    if (nbEditing && currentTab === "writing") {
      await nbAutosave(); nbEditing = false; paintNotebook();
    } else if (nbFull) history.back();
  });
  $("nbPrev").onclick = () => nbTurn(-1);
  $("nbNext").onclick = () => nbTurn(1);
  $("nbTodayBtn").onclick = () => nbJump(kabulToday());
  $("nbJumpBtn").onclick = async () => { await paintJump(); openSheet("jumpSheet"); };
  $("jumpCloseBtn").onclick = () => history.back();
  $("jumpTodayBtn").onclick = async () => { closeSheets(); nbJump(kabulToday()); };
  $("jumpGoBtn").onclick = async () => {
    const d = $("jumpDate").value;
    if (d) { closeSheets(); nbJump(d); }
  };
  $("jumpSearch").addEventListener("input", (e) => paintJumpList(e.target.value));
  $("nbPicInput").addEventListener("change", async (e) => {
    const files = [...(e.target.files || [])]; e.target.value = "";
    if (files.length) {
      await nbAutosave(); // words first: adding pictures never wipes the page
      await addPictureFiles(files, nbDate, () => paintNotebook());
    }
  });
  // Swipe turns the page — never while typing or on a picture.
  let touchX = null, touchY = null;
  const book = $("notebook");
  book.addEventListener("touchstart", (e) => {
    const t = e.target;
    if (t.closest("textarea,input,button,figure")) { touchX = null; return; }
    touchX = e.touches[0].clientX; touchY = e.touches[0].clientY;
  }, { passive: true });
  book.addEventListener("touchend", (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    const dy = e.changedTouches[0].clientY - touchY;
    touchX = null;
    if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.6) nbTurn(dx < 0 ? 1 : -1);
  }, { passive: true });
}
function showView(name) {
  for (const v of ["today", "writing", "editor", "money", "calendar", "day", "life"]) {
    $("view-" + v).classList.toggle("hidden", v !== name);
  }
  window.scrollTo(0, 0);
}
function setTab(tab, push = true) {
  if (currentTab === "writing" && tab !== "writing") {
    nbAutosave(); nbEditing = false; if (nbFull) exitNbFull();
  }
  currentTab = tab;
  document.body.classList.toggle("nbWide", tab === "writing");
  document.querySelectorAll(".tab").forEach((t) =>
    t.classList.toggle("on", t.dataset.tab === tab));
  showView(tab);
  if (tab === "writing") { paintWritingList(); roadCheck(); }
  if (tab === "calendar") paintCalendar();
  if (push) history.pushState({ tab }, "");
}
async function openEditor(id, presetDate = null, returnTo = "writing") {
  let w = null;
  if (id) w = await dbGet("writings", id);
  editorId = w ? w.id : null;
  editorImage = w ? (w.image || null) : null;
  editorReturn = returnTo;
  $("editorBack").textContent = returnTo === "day" ? "← This day" : "← Writing";
  $("wTitle").value = w ? (w.title || "") : "";
  $("wDate").value = w ? w.date : (presetDate || kabulToday());
  $("wBody").value = w ? (w.body || "") : "";
  await paintGallery($("editorGallery"), $("wDate").value || kabulToday(), true);
  paintEditorStatus(w ? w.status : "draft", w && w.sample);
  showView("editor");
  history.pushState({ editor: editorId || "new" }, "");
}
function paintEditorStatus(status, sample) {
  const el = $("editorStatus");
  el.textContent = sample ? "Sample" : status === "kept" ? "Kept ✓" : "Draft";
  el.className = "pill " + (sample ? "sample" : status === "kept" ? "kept" : "draft");
}
async function saveWriting(status) {
  const now = Date.now();
  const existing = editorId ? await dbGet("writings", editorId) : null;
  const w = {
    id: editorId || "w" + now,
    date: $("wDate").value || kabulToday(),
    title: $("wTitle").value.trim(),
    body: $("wBody").value,
    caption: "",
    image: null,
    status,
    source: existing ? (existing.source || "zain") : "zain",
    serverId: existing ? (existing.serverId || null) : null,
    importedHash: existing ? (existing.importedHash || null) : null,
    sample: existing ? !!existing.sample : false,
    createdAt: existing ? existing.createdAt : now,
    editedAt: now,
  };
  const dayPics = await picturesForDate(w.date);
  if (dayPics.length) { w.image = dayPics[0].src; w.caption = dayPics[0].caption || ""; }
  else if (existing && existing.image) { w.image = existing.image; w.caption = existing.caption || ""; }
  if (!w.title && !w.body.trim() && !w.image) {
    toast("Write something first");
    return null;
  }
  await dbPut("writings", w);
  editorId = w.id;
  if (status === "kept" && w.serverId) roadAck(w.serverId, "kept", w.title, w.body);
  paintEditorStatus(w.status, w.sample);
  markSaved();
  toast(status === "kept" ? "Kept ✓" : "Draft saved");
  return w;
}
let confirmAction = null;
function askConfirm(title, body, action) {
  $("confirmTitle").textContent = title;
  $("confirmBody").textContent = body;
  confirmAction = action;
  openSheet("confirmSheet");
}
function bindWriting() {
  bindNotebook();
  $("newWritingBtn").onclick = async () => {
    await nbAutosave();
    nbCover = false; nbDivider = null; nbSide = "write";
    nbWritingId = null; nbDirty = true; nbEditing = true; // blank new page, editor open
    await paintNotebook();
    const t = $("nbTitle"); if (t) t.focus();
  };
  $("editorBack").onclick = () => history.back();
  $("saveDraftBtn").onclick = () => saveWriting("draft");
  $("keepWritingBtn").onclick = async () => {
    const w = await saveWriting("kept");
    if (w) setTimeout(() => history.back(), 450);
  };
  $("deleteWritingBtn").onclick = () => {
    if (!editorId) { history.back(); return; }
    askConfirm("Delete this writing?",
      "It will be removed from this phone. This cannot be undone.",
      async () => {
        const gone = await dbGet("writings", editorId);
        await dbDel("writings", editorId);
        if (gone && gone.serverId && gone.status !== "kept")
          roadAck(gone.serverId, "discarded", "", "");
        editorId = null;
        markSaved();
        toast("Deleted");
        history.back(); // close confirm sheet
        setTimeout(() => history.back(), 60); // leave editor
      });
  };
  $("pickImageBtn").onclick = () => $("imageInput").click();
  $("imageInput").addEventListener("change", async (e) => {
    const files = [...(e.target.files || [])]; e.target.value = "";
    if (!files.length) return;
    const date = $("wDate").value || kabulToday();
    await addPictureFiles(files, date, () => paintGallery($("editorGallery"), date, true));
  });
  $("wDate").addEventListener("change", () =>
    paintGallery($("editorGallery"), $("wDate").value || kabulToday(), true));
  $("confirmCancel").onclick = () => history.back();
  $("confirmYes").onclick = async () => {
    const fn = confirmAction;
    confirmAction = null;
    if (fn) await fn();
  };
}

/* ---------- Crop: drag + zoom, aspect choices, preview before save.
   (Not draggable corners — named honestly in the Stage 1 report.) ---------- */
const crop = { img: null, url: null, aspect: 1, zoom: 1, ox: 0, oy: 0, drag: null };
function cropSize() {
  const W = 800;
  const ratio = crop.aspect === "original"
    ? crop.img.naturalWidth / crop.img.naturalHeight : crop.aspect;
  return { W, H: Math.round(Math.min(1000, Math.max(300, W / ratio))) };
}
function drawCrop() {
  const canvas = $("cropCanvas");
  const { W, H } = cropSize();
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  const iw = crop.img.naturalWidth, ih = crop.img.naturalHeight;
  const base = Math.max(W / iw, H / ih);
  const scale = base * crop.zoom;
  const dw = iw * scale, dh = ih * scale;
  crop.ox = Math.min(0, Math.max(W - dw, crop.ox));
  crop.oy = Math.min(0, Math.max(H - dh, crop.oy));
  ctx.fillStyle = "#111"; ctx.fillRect(0, 0, W, H);
  ctx.drawImage(crop.img, crop.ox, crop.oy, dw, dh);
}
function centerCrop() {
  const { W, H } = cropSize();
  const iw = crop.img.naturalWidth, ih = crop.img.naturalHeight;
  const scale = Math.max(W / iw, H / ih) * crop.zoom;
  crop.ox = (W - iw * scale) / 2;
  crop.oy = (H - ih * scale) / 2;
}
function openCrop(img, url) {
  crop.img = img; crop.url = url; crop.aspect = 1; crop.zoom = 1;
  $("cropZoom").value = 1;
  document.querySelectorAll("#cropAspects button").forEach((b) =>
    b.classList.toggle("on", b.dataset.aspect === "1"));
  centerCrop();
  openSheet("cropSheet");
  drawCrop();
}
function bindCrop() {
  document.querySelectorAll("#cropAspects button").forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll("#cropAspects button").forEach((x) =>
        x.classList.toggle("on", x === b));
      crop.aspect = b.dataset.aspect === "original" ? "original" : Number(b.dataset.aspect);
      centerCrop(); drawCrop();
    };
  });
  $("cropZoom").addEventListener("input", (e) => {
    const old = crop.zoom;
    crop.zoom = Number(e.target.value);
    const { W, H } = cropSize();
    crop.ox = W / 2 - (W / 2 - crop.ox) * (crop.zoom / old);
    crop.oy = H / 2 - (H / 2 - crop.oy) * (crop.zoom / old);
    drawCrop();
  });
  const canvas = $("cropCanvas");
  canvas.addEventListener("pointerdown", (e) => {
    crop.drag = { x: e.clientX, y: e.clientY, ox: crop.ox, oy: crop.oy };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!crop.drag) return;
    const k = canvas.width / canvas.getBoundingClientRect().width;
    crop.ox = crop.drag.ox + (e.clientX - crop.drag.x) * k;
    crop.oy = crop.drag.oy + (e.clientY - crop.drag.y) * k;
    drawCrop();
  });
  const end = () => { crop.drag = null; };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  $("cropCancel").onclick = () => history.back();
  $("cropApply").onclick = () => {
    editorImage = canvas.toDataURL("image/jpeg", 0.85);
    if (crop.url) URL.revokeObjectURL(crop.url);
    toast("Picture ready — Save or Keep");
    history.back();
  };
}

/* ---------- Beautiful Days (Calendar) + Day page ---------- */
function monthLabel(ym) {
  return new Date(ym + "-15T12:00:00Z").toLocaleDateString("en-GB",
    { timeZone: "UTC", month: "long", year: "numeric" });
}
function shiftMonth(ym, n) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 15));
  return d.toISOString().slice(0, 7);
}
function moodColor(mood) {
  return ["", "#8a94a6", "#b0a08a", "#c9b458", "#d99a16", "#c98a0a"][mood] || "";
}
async function paintCalendar() {
  $("calMonthLabel").textContent = monthLabel(calMonth);
  const [days, writings] = await Promise.all([dbAll("days"), dbAll("writings")]);
  const dayMap = new Map(days.map((d) => [d.date, d]));
  const imgMap = new Map(), writeSet = new Set(), picCount = new Map();
  for (const pic of (await dbAll("pictures")).sort((a, b) => a.sort - b.sort)) {
    picCount.set(pic.date, (picCount.get(pic.date) || 0) + 1);
    if (!imgMap.has(pic.date)) imgMap.set(pic.date, pic.src);
  }
  for (const w of writings) {
    writeSet.add(w.date);
    if (w.image && !imgMap.has(w.date)) imgMap.set(w.date, w.image);
  }
  const [y, m] = calMonth.split("-").map(Number);
  const first = calMonth + "-01";
  const offset = (weekdayOf(first) + 6) % 7; // Monday first
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const today = kabulToday();
  const grid = $("calGrid");
  grid.innerHTML = "";
  for (let i = 0; i < offset; i++) {
    const blank = document.createElement("span");
    blank.className = "calBlank";
    grid.appendChild(blank);
  }
  for (let n = 1; n <= count; n++) {
    const date = calMonth + "-" + String(n).padStart(2, "0");
    const rec = dayMap.get(date);
    const img = imgMap.get(date);
    const sched = scheduledHabits(date);
    const done = rec ? sched.filter((h) => rec.habitsDone && rec.habitsDone[h.id]).length : 0;
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "calDay" +
      (date === today ? " today" : "") +
      (date > today ? " future" : "") +
      (img ? " hasImage" : "") +
      (rec || writeSet.has(date) || picCount.has(date) ? " recorded" : "");
    cell.dataset.date = date;
    cell.setAttribute("aria-label", weekdayName(date) + " " + prettyDate(date));
    const bar = rec && sched.length && date <= today
      ? `<span class="calBar"><span style="width:${Math.round(100 * done / sched.length)}%"></span></span>` : "";
    const dot = rec && rec.mood
      ? `<span class="calMood" style="background:${moodColor(rec.mood)}"></span>` : "";
    const pen = !img && writeSet.has(date) ? '<span class="calPen">✎</span>' : "";
    const plan = date > today && rec && rec.mainStep ? '<span class="calPlan"></span>' : "";
    const count = picCount.get(date) || 0;
    cell.innerHTML =
      (img ? `<img class="calImg" src="${img}" alt="">` : "") +
      `<span class="calNum">${n}</span>${pen}${plan}` +
      (count > 1 ? `<span class="calCount">${count}</span>` : "") +
      `<span class="calFoot">${dot}${bar}</span>`;
    cell.onclick = () => openDayPage(date);
    grid.appendChild(cell);
  }
}
function dayHasAnything(rec, writings) {
  if (writings.length) return true;
  if (!rec) return false;
  return !!(rec.mainStep || rec.finishedStep || rec.note || rec.thankful ||
    rec.tomorrowStep || rec.sleepHours || rec.mood || rec.energy || rec.water ||
    Object.values(rec.habitsDone || {}).some(Boolean));
}
function infoRow(label, value) {
  return value
    ? `<div class="infoRow"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>` : "";
}
async function openDayPage(date) {
  selectedDate = date;
  calMonth = date.slice(0, 7);
  currentTab = "calendar";
  document.querySelectorAll(".tab").forEach((t) =>
    t.classList.toggle("on", t.dataset.tab === "calendar"));
  await paintDayPage();
  showView("day");
  history.pushState({ day: date }, "");
}
async function paintDayPage() {
  const date = selectedDate;
  const today = kabulToday();
  const kind = date === today ? "Today" : date < today ? "Memory" : "Plan";
  const kindEl = $("dayKind");
  kindEl.textContent = kind;
  kindEl.className = "pill " + (kind === "Today" ? "kept" : kind === "Plan" ? "draft" : "sample");
  const rec = await dbGet("days", date);
  const writings = (await dbAll("writings"))
    .filter((w) => w.date === date)
    .sort((a, b) => a.createdAt - b.createdAt);
  const hero = writings.find((w) => w.image);
  const dayPics = await picturesForDate(date);
  const sched = scheduledHabits(date);
  const resting = habits.filter((h) => !h.archived && h.days && !h.days.includes(weekdayOf(date)));
  const doneCount = rec ? sched.filter((h) => rec.habitsDone && rec.habitsDone[h.id]).length : 0;
  const anything = dayHasAnything(rec, writings) || dayPics.length > 0;

  let html = `<div class="dayPageHead">
      <div class="dayWeekday">${esc(weekdayName(date))}</div>
      <div class="dayDate">${esc(prettyDate(date))} · Kabul</div>
    </div>`;

  if (dayPics.length) {
    html += `<section class="dayCard dayGalleryCard"><h2>Pictures · ${dayPics.length}</h2>
      <div id="dayGallery" class="gallery"></div></section>`;
  } else if (hero) {
    html += `<figure class="dayHero"><img src="${hero.image}" alt="">
      ${hero.caption ? `<figcaption>${esc(hero.caption)}</figcaption>` : ""}</figure>`;
  }

  if (!anything && date < today) {
    html += `<div class="door dayEmpty">
      <p class="dayEmptyTitle">Nothing written this day</p>
      <p class="note">This page is empty — honestly empty. You can still write the memory now.</p>
      <div class="btnRow">
        <button type="button" class="primaryBtn grow" data-act="addWriting">Add writing</button>
        <button type="button" class="softBtn grow" data-act="editDay">Edit this day</button>
      </div></div>`;
  } else if (!anything && date > today) {
    html += `<div class="door dayEmpty">
      <p class="dayEmptyTitle">A quiet day, not yet lived</p>
      <p class="note">Write the plan — one main step. Habits open when the day comes; future days cannot be marked done.</p>
      <div class="btnRow">
        <button type="button" class="primaryBtn grow" data-act="editDay">Write the plan</button>
        <button type="button" class="softBtn grow" data-act="addWriting">Add writing</button>
      </div></div>`;
  }

  for (const w of writings) {
    const pill = w.sample ? '<span class="pill sample">Sample</span>'
      : w.status === "kept" ? '<span class="pill kept">Kept</span>'
      : '<span class="pill draft">Draft</span>';
    html += `<article class="dayCard">
      <div class="dayCardHead"><h2>${esc(w.title || "Untitled day")}</h2>${pill}</div>
      ${w.image && w !== hero && !dayPics.length ? `<img class="dayCardImg" src="${w.image}" alt="">` : ""}
      ${w.caption && w !== hero && !dayPics.length ? `<p class="note">${esc(w.caption)}</p>` : ""}
      <p class="dayBody">${esc(w.body || "")}</p>
      <button type="button" class="softBtn" data-act="editWriting" data-id="${esc(w.id)}">Edit writing</button>
    </article>`;
  }

  if (rec && (rec.mainStep || rec.finishedStep || rec.note || rec.thankful || rec.tomorrowStep)) {
    html += `<section class="dayCard"><h2>The day</h2>
      ${infoRow("One main step", rec.mainStep)}
      ${infoRow("One finished step", rec.finishedStep)}
      ${rec.note ? `<div class="infoBlock"><span>What happened</span><p>${esc(rec.note)}</p></div>` : ""}
      ${infoRow("Thankful", rec.thankful)}
      ${infoRow("Tomorrow's step", rec.tomorrowStep)}
    </section>`;
  }

  if (rec && (rec.sleepHours || rec.mood || rec.energy || rec.water)) {
    html += `<section class="dayCard"><h2>Body &amp; mood</h2>
      ${infoRow("Sleep", rec.sleepHours ? rec.sleepHours + " hours" : "")}
      ${infoRow("Mood", rec.mood ? rec.mood + " / 5" : "")}
      ${infoRow("Energy", rec.energy ? rec.energy + " / 5" : "")}
      ${infoRow("Water", rec.water ? rec.water + " glasses" : "")}
    </section>`;
  }

  html += `<section class="dayCard"><h2>Habits${date <= today ? ` · ${doneCount}/${sched.length}` : ""}</h2>`;
  if (date > today) {
    html += `<p class="note">Scheduled: ${esc(sched.map((h) => h.name).join(" · ") || "none")}. They open on the day — a future day cannot be marked done.</p>`;
  } else {
    for (const h of sched) {
      const done = !!(rec && rec.habitsDone && rec.habitsDone[h.id]);
      html += `<div class="dayHabit ${done ? "done" : ""}">
        <span class="box">${done ? "✓" : ""}</span><span>${esc(h.name)}</span>
        <span class="dayHabitState">${done ? "done" : "not marked"}</span></div>`;
    }
  }
  for (const h of resting) {
    html += `<div class="dayHabit resting"><span class="box"></span>
      <span>${esc(h.name)}</span><span class="dayHabitState">resting</span></div>`;
  }
  html += `</section>`;

  html += `<section class="dayCard"><h2>Money</h2>
    <p class="note">Money comes in Stage 3 — then this day will show money in and out here. No fake numbers until then.</p>
  </section>`;

  html += `<div class="btnRow dayActions">
    ${date === today ? '<button type="button" class="primaryBtn grow" data-act="openToday">Open Today</button>' : ""}
    <button type="button" class="softBtn grow" data-act="editDay">${date > today ? "Edit plan" : "Edit this day"}</button>
    <button type="button" class="softBtn grow" data-act="addWriting">＋ Writing</button>
  </div>`;

  $("dayPageBody").innerHTML = html;
  if (dayPics.length) paintGallery($("dayGallery"), date, true).then(() => {
    const add = $("dayGallery").querySelector(".gAdd");
    if (add) add.onclick = () => openEditor(null, date, "day");
  });
  $("dayEditBox").classList.add("hidden");
  $("dayEditBox").innerHTML = "";
  $("dayPageBody").querySelectorAll("[data-act]").forEach((b) => {
    b.onclick = () => {
      const act = b.dataset.act;
      if (act === "addWriting") openEditor(null, date, "day");
      else if (act === "editWriting") openEditor(b.dataset.id, null, "day");
      else if (act === "editDay") openDayEditor(rec);
      else if (act === "openToday") { loadDay(kabulToday()); setTab("today"); }
    };
  });
}
function openDayEditor(rec) {
  const date = selectedDate;
  const future = date > kabulToday();
  const d = rec || emptyDay(date);
  const sched = scheduledHabits(date);
  const box = $("dayEditBox");
  box.innerHTML = `<section class="dayCard dayEditor">
    <h2>${future ? "Plan for " : "Edit "}${esc(prettyDate(date))}</h2>
    <label class="field"><span>One main step</span>
      <input id="deMain" type="text" value="${esc(d.mainStep || "")}" autocomplete="off"></label>
    ${future ? "" : `
    <div class="row2">
      <label class="field"><span>Sleep (hours)</span>
        <input id="deSleep" type="number" inputmode="decimal" min="0" max="24" step="0.5" value="${esc(d.sleepHours ?? "")}"></label>
      <label class="field"><span>Water (glasses)</span>
        <input id="deWater" type="number" inputmode="numeric" min="0" max="30" value="${esc(d.water || 0)}"></label>
    </div>
    <div class="row2">
      <label class="field"><span>Mood 1–5</span>
        <input id="deMood" type="number" inputmode="numeric" min="0" max="5" value="${esc(d.mood || 0)}"></label>
      <label class="field"><span>Energy 1–5</span>
        <input id="deEnergy" type="number" inputmode="numeric" min="0" max="5" value="${esc(d.energy || 0)}"></label>
    </div>
    <div class="field"><span>Habits done</span><div id="deHabits">
      ${sched.map((h) => `<button type="button" class="habit ${d.habitsDone && d.habitsDone[h.id] ? "done" : ""}" data-habit="${esc(h.id)}">
        <span class="box">${d.habitsDone && d.habitsDone[h.id] ? "✓" : ""}</span>
        <span class="hName">${esc(h.name)}</span></button>`).join("")}
    </div></div>
    <label class="field"><span>One finished step</span>
      <input id="deFinished" type="text" value="${esc(d.finishedStep || "")}" autocomplete="off"></label>`}
    <label class="field"><span>${future ? "Plan note" : "What happened"}</span>
      <textarea id="deNote" rows="3">${esc(d.note || "")}</textarea></label>
    ${future ? "" : `<label class="field"><span>One thankful line</span>
      <input id="deThankful" type="text" value="${esc(d.thankful || "")}" autocomplete="off"></label>`}
    <label class="field"><span>Tomorrow's one step</span>
      <input id="deTomorrow" type="text" value="${esc(d.tomorrowStep || "")}" autocomplete="off"></label>
    <div class="btnRow">
      <button type="button" class="softBtn grow" id="deCancel">Cancel</button>
      <button type="button" class="primaryBtn grow" id="deSave">Save this day</button>
    </div>
  </section>`;
  box.classList.remove("hidden");
  box.scrollIntoView({ behavior: "smooth", block: "start" });
  const doneSet = { ...(d.habitsDone || {}) };
  box.querySelectorAll("[data-habit]").forEach((b) => {
    b.onclick = () => {
      const id = b.dataset.habit;
      doneSet[id] = !doneSet[id];
      b.classList.toggle("done", !!doneSet[id]);
      b.querySelector(".box").textContent = doneSet[id] ? "✓" : "";
    };
  });
  $("deCancel").onclick = () => { box.classList.add("hidden"); box.innerHTML = ""; };
  $("deSave").onclick = async () => {
    const clamp5 = (v) => Math.max(0, Math.min(5, Number(v) || 0));
    const next = { ...emptyDay(date), ...d, date,
      mainStep: $("deMain").value.trim(),
      note: $("deNote").value,
      tomorrowStep: $("deTomorrow").value.trim(),
      habitsDone: future ? (d.habitsDone || {}) : doneSet };
    if (!future) {
      next.sleepHours = $("deSleep").value;
      next.water = Math.max(0, Math.min(30, Number($("deWater").value) || 0));
      next.mood = clamp5($("deMood").value);
      next.energy = clamp5($("deEnergy").value);
      next.finishedStep = $("deFinished").value.trim();
      next.thankful = $("deThankful").value.trim();
    }
    await dbPut("days", next);
    if (viewDate === date) await loadDay(date); // keep Today tab in sync
    markSaved();
    toast("Day saved ✓");
    await paintDayPage();
  };
}
function bindCalendar() {
  $("calPrev").onclick = () => { calMonth = shiftMonth(calMonth, -1); paintCalendar(); };
  $("calNext").onclick = () => { calMonth = shiftMonth(calMonth, 1); paintCalendar(); };
  $("calTodayBtn").onclick = () => { calMonth = kabulToday().slice(0, 7); paintCalendar(); };
  $("dayBack").onclick = () => history.back();
}


/* ---------- Writing road (v5) ----------
   Private DB functions only. Phone key below is a restricted database role:
   it can execute apricity_* functions and nothing else — no table reads.
   Drafts open only with Zain's PIN (setup once) -> token kept on this phone. */
const ROAD = {
  host: "ep-sweet-wildflower-bgjfofsk.c-9.eu-central-1.aws.neon.tech",
  uri: "postgresql://apricity_phone:ZR18lR2tpsXag0GMa1AN1CIwfanhzJrgRr7kxwey@ep-sweet-wildflower-bgjfofsk.c-9.eu-central-1.aws.neon.tech/neondb?sslmode=require",
};
async function roadRpc(fn, params) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch("https://" + ROAD.host + "/sql", {
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "text/plain", "Neon-Connection-String": ROAD.uri }, // text/plain: Neon CORS preflight allows its header, not content-type
      body: JSON.stringify({
        query: "select " + fn + "(" + params.map((_, i) => "$" + (i + 1)).join(",") + ") as r",
        params,
      }),
    });
    if (!r.ok) throw new Error("road " + r.status);
    const d = await r.json();
    return d.rows[0].r;
  } finally { clearTimeout(to); }
}
const roadHash = (t) => { let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return String(h); };
let roadBusy = false;
async function roadToken() {
  const m = await dbGet("meta", "roadToken");
  return m ? m.value : null;
}
async function roadAck(serverId, action, title, body) {
  try {
    const tok = await roadToken();
    if (tok) await roadRpc("apricity_ack", [tok, serverId, action, title || "", body || ""]);
  } catch (e) { /* offline: local Keep still counts; next fetch reconciles */ }
}
async function roadMerge(drafts) {
  let added = 0;
  for (const d of drafts) {
    const localId = "srv-" + d.id;
    const local = await dbGet("writings", localId);
    const hash = roadHash((d.title || "") + "\n" + (d.body || ""));
    if (!local) {
      if (d.status === "kept") continue; // kept on another phone; not re-added here
      await dbPut("writings", {
        id: localId, serverId: d.id, source: "muse", date: d.date,
        title: d.title || "", body: d.body || "", caption: "", image: null,
        status: "draft", sample: false, importedHash: hash,
        createdAt: (d.updatedAt || 0) * 1000 || Date.now(), editedAt: Date.now(),
      });
      added++;
    } else if (local.status !== "kept" && local.importedHash !== hash) {
      const untouched = roadHash((local.title || "") + "\n" + (local.body || "")) === local.importedHash;
      if (untouched) {
        // Muse corrected its own draft before Zain touched it: update in place.
        await dbPut("writings", { ...local, title: d.title || "", body: d.body || "",
          date: d.date, importedHash: hash, editedAt: Date.now() });
      } else {
        // Zain edited his copy: never overwrite. New Muse words sit beside it.
        const besideId = localId + "-v" + (d.updatedAt || Date.now());
        if (!(await dbGet("writings", besideId))) {
          await dbPut("writings", {
            id: besideId, serverId: d.id, source: "muse", date: d.date,
            title: d.title || "", body: d.body || "", caption: "", image: null,
            status: "draft", sample: false, importedHash: hash,
            createdAt: Date.now(), editedAt: Date.now(),
          });
          added++;
        }
      }
    }
  }
  return added;
}
function roadCard(html) {
  const c = $("roadCard");
  if (!html) { c.classList.add("hidden"); c.innerHTML = ""; return; }
  c.innerHTML = html;
  c.classList.remove("hidden");
}
async function roadPaintCard() {
  const tok = await roadToken();
  if (tok) { roadCard(""); return; } // connected: clean page, nothing extra
  let setupDone = null;
  try { setupDone = (await roadRpc("apricity_ping", [])).setupDone; } catch (e) { /* offline */ }
  if (setupDone === null) {
    roadCard('<h3>🌻 Writing road</h3><p class="note">No internet right now. ' +
      'Open Apricity again when internet is back to connect.</p>');
    return;
  }
  if (!setupDone) {
    roadCard('<h3>🌻 Connect your drafts</h3>' +
      '<p class="note">One time only. Enter the setup code Angi gave you, and choose your 6-digit PIN. ' +
      'After this, Angi drafts arrive here by themselves — no copy-paste.</p>' +
      '<label class="field"><span>Setup code</span>' +
      '<input id="roadCode" type="text" autocomplete="off" autocapitalize="characters" placeholder="XXXX-XXXX-XXXX"></label>' +
      '<label class="field"><span>Your 6-digit PIN</span>' +
      '<input id="roadPin" type="password" inputmode="numeric" maxlength="6" placeholder="••••••"></label>' +
      '<button id="roadSetupBtn" type="button" class="primaryBtn">Connect</button>' +
      '<p id="roadMsg" class="note"></p>');
    $("roadSetupBtn").onclick = async () => {
      const code = $("roadCode").value.trim().toUpperCase();
      const pin = $("roadPin").value.trim();
      $("roadMsg").textContent = "Connecting…";
      try {
        const r = await roadRpc("apricity_setup", [code, pin]);
        if (r.ok) {
          await dbPut("meta", { key: "roadToken", value: r.token });
          toast("Writing road connected 🌻");
          await roadCheck(true);
        } else {
          $("roadMsg").textContent = r.error === "wrong-code" ? "That setup code is not right. Check it and try again."
            : r.error === "pin-must-be-6-digits" ? "PIN must be exactly 6 numbers."
            : r.error === "locked" ? "Too many tries. Wait " + Math.ceil((r.retrySecs || 60) / 60) + " minute(s), then try again."
            : "Could not connect (" + r.error + ").";
        }
      } catch (e) { $("roadMsg").textContent = "No internet. Try again when internet is back."; }
    };
  } else {
    roadCard('<h3>🌻 Angi drafts</h3>' +
      '<p class="note">Enter your PIN once on this phone. Drafts then arrive here by themselves.</p>' +
      '<label class="field"><span>Your 6-digit PIN</span>' +
      '<input id="roadPin" type="password" inputmode="numeric" maxlength="6" placeholder="••••••"></label>' +
      '<button id="roadLoginBtn" type="button" class="primaryBtn">Open drafts</button>' +
      '<p id="roadMsg" class="note"></p>');
    $("roadLoginBtn").onclick = async () => {
      $("roadMsg").textContent = "Opening…";
      try {
        const r = await roadRpc("apricity_login", [$("roadPin").value.trim()]);
        if (r.ok) {
          await dbPut("meta", { key: "roadToken", value: r.token });
          toast("Writing road connected 🌻");
          await roadCheck(true);
        } else {
          $("roadMsg").textContent = r.error === "wrong-pin" ? "That PIN is not right."
            : r.error === "locked" ? "Too many tries. Wait " + Math.ceil((r.retrySecs || 60) / 60) + " minute(s)."
            : "Could not open (" + r.error + ").";
        }
      } catch (e) { $("roadMsg").textContent = "No internet. Try again when internet is back."; }
    };
  }
}
async function roadDeletePicture(serverId) {
  try {
    const tok = await roadToken();
    if (tok) await roadRpc("apricity_delete_picture", [tok, serverId]);
  } catch (e) { /* local delete already done; server copy stays private */ }
}
async function roadFetchPictures(tok) {
  // Pictures Muse attached to a day arrive here, PIN-gated, never public.
  let added = 0;
  for (let round = 0; round < 4; round++) {
    const meta = await dbGet("meta", "roadPicLast");
    const since = meta ? meta.value : 0;
    const r = await roadRpc("apricity_fetch_pictures", [tok, since]);
    if (!r.ok) return added;
    const pics = r.pictures || [];
    if (!pics.length) break;
    let last = since;
    for (const pic of pics) {
      last = Math.max(last, pic.id);
      const localId = "srvpic-" + pic.id;
      if (await dbGet("pictures", localId)) continue;
      const existing = await picturesForDate(pic.date);
      await dbPut("pictures", {
        id: localId, serverId: pic.id, date: pic.date,
        src: "data:" + (pic.mime || "image/jpeg") + ";base64," + pic.data,
        caption: pic.caption || "",
        sort: existing.length ? Math.max(...existing.map((x) => x.sort)) + 1 : 0,
        source: "muse", createdAt: Date.now(),
      });
      added++;
    }
    await dbPut("meta", { key: "roadPicLast", value: last });
    if (pics.length < 6) break;
  }
  return added;
}
async function roadCheck(force) {
  if (roadBusy) return;
  roadBusy = true;
  try {
    await roadPaintCard();
    const tok = await roadToken();
    if (!tok) return;
    const r = await roadRpc("apricity_fetch", [tok]);
    if (!r.ok) { // token revoked/expired: ask PIN again, local data untouched
      await dbDel("meta", "roadToken");
      await roadPaintCard();
      return;
    }
    const added = await roadMerge(r.drafts || []);
    let picsAdded = 0;
    try { picsAdded = await roadFetchPictures(tok); } catch (e) { /* next check retries */ }
    if (added > 0) {
      toast(added === 1 ? "New Draft from Angi 🌻" : added + " new Drafts from Angi 🌻");
      if (currentTab === "writing") paintWritingList();
    }
    if (picsAdded > 0) {
      toast(picsAdded === 1 ? "New picture from Angi 🌻" : picsAdded + " new pictures from Angi 🌻");
      refreshGalleries();
      if (currentTab === "writing") paintWritingList();
    }
  } catch (e) { /* offline: drafts already on phone stay; next open/online retries */ }
  finally { roadBusy = false; }
}
function bindRoad() {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") roadCheck();
  });
  window.addEventListener("online", () => roadCheck());
}

/* ---------- Install + automatic updates ----------
   Install: real beforeinstallprompt only; iOS gets an honest
   Add-to-Home-Screen hint (no fake button). Hides when installed.
   Updates: check on open / return / internet back; a ready new
   version reloads itself once when nothing is being typed,
   otherwise a pill waits for Zain's tap. Data is in IndexedDB
   and survives every update. */
let deferredInstallPrompt = null;
let swReg = null;
function isInstalledApp() {
  return window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
}
function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
function showInstallBanner() {
  if (isInstalledApp()) return;
  if (sessionStorage.getItem("apricity-install-dismissed")) return;
  $("installBanner").classList.remove("hidden");
}
function hideInstallBanner() { $("installBanner").classList.add("hidden"); }
function bindInstall() {
  if (isInstalledApp()) { hideInstallBanner(); return; }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $("installBtn").classList.remove("hidden");
    $("installHint").textContent = "On your home screen, like a real app.";
    showInstallBanner();
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    hideInstallBanner();
    toast("Apricity installed ✓");
  });
  $("installBtn").onclick = async () => {
    if (!deferredInstallPrompt) return; // never a fake button
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice.catch(() => null);
    deferredInstallPrompt = null;
    if (choice && choice.outcome === "accepted") hideInstallBanner();
    else $("installBtn").classList.add("hidden");
  };
  $("installDismiss").onclick = () => {
    sessionStorage.setItem("apricity-install-dismissed", "1");
    hideInstallBanner();
  };
  if (isIos()) {
    // iOS has no install prompt API: honest hint, no button.
    $("installBtn").classList.add("hidden");
    $("installHint").textContent =
      "Tap Share, then “Add to Home Screen” — Apricity becomes an app.";
    showInstallBanner();
  }
}
function updateIsSafeToReload() {
  const ae = document.activeElement;
  const typing = ae && ["INPUT", "TEXTAREA", "SELECT"].includes(ae.tagName);
  const editorOpen = !$("view-editor").classList.contains("hidden");
  return !typing && !editorOpen && !anySheetOpen() && !nbEditing;
}
function showUpdatePill() { $("updatePill").classList.remove("hidden"); }
function reloadForUpdate() {
  const last = Number(sessionStorage.getItem("apricity-update-reload") || 0);
  if (Date.now() - last < 15000) return; // loop guard
  sessionStorage.setItem("apricity-update-reload", String(Date.now()));
  location.reload();
}
function onUpdateReady() {
  if (updateIsSafeToReload()) reloadForUpdate();
  else showUpdatePill();
}
async function checkForUpdate() {
  if (!swReg) return false;
  try {
    await swReg.update();
    if (swReg.waiting && navigator.serviceWorker.controller) {
      swReg.waiting.postMessage({ type: "SKIP_WAITING" });
      return true;
    }
  } catch (e) { /* offline: next open/online checks again */ }
  return false;
}
async function setupServiceWorker() {
  $("updatePill").onclick = () => reloadForUpdate();
  if (!("serviceWorker" in navigator)) return;
  if (!(location.protocol === "https:" || location.hostname === "localhost" ||
        location.hostname === "127.0.0.1")) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController) onUpdateReady(); // first install is not an update
  });
  try {
    swReg = await navigator.serviceWorker.register("sw.js");
  } catch (e) { return; }
  swReg.addEventListener("updatefound", () => {
    const worker = swReg.installing;
    if (!worker) return;
    worker.addEventListener("statechange", () => {
      if (worker.state === "installed" && navigator.serviceWorker.controller) {
        worker.postMessage({ type: "SKIP_WAITING" });
      }
    });
  });
  checkForUpdate(); // on open
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkForUpdate();
  });
  window.addEventListener("online", () => checkForUpdate());
}

/* ---------- Menu, export, update ---------- */
function bindMenu() {
  $("menuBtn").onclick = () => openSheet("menuSheet");
  $("menuCloseBtn").onclick = () => history.back();
  $("exportBtn").onclick = async () => {
    const data = {
      app: "Apricity", version: VERSION, exportedAt: new Date().toISOString(),
      days: await dbAll("days"), habits: await dbAll("habits"),
      writings: await dbAll("writings"), pictures: await dbAll("pictures"),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "my-days-backup-" + kabulToday() + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast("Backup downloaded");
  };
  $("updateBtn").onclick = async () => {
    toast("Checking for newest version…");
    const found = await checkForUpdate();
    if (!found) setTimeout(() => location.reload(), 500);
    // if found, the new SW takes over and controllerchange reloads once
  };
}

/* ---------- Navigation + back behaviour ---------- */
function bindNav() {
  document.querySelectorAll(".tab").forEach((t) => {
    t.onclick = () => {
      const onDayPage = !$("view-day").classList.contains("hidden");
      const onEditor = !$("view-editor").classList.contains("hidden");
      if (t.dataset.tab !== currentTab || onDayPage || onEditor) setTab(t.dataset.tab);
    };
  });
  $("sheetBackdrop").onclick = () => history.back();
  window.addEventListener("popstate", async () => {
    if (anySheetOpen()) { closeSheets(); return; }
    if (viewerOpen()) { closeViewer(); refreshGalleries(); return; }
    if (nbFull) { exitNbFull(); return; }
    if (!$("view-editor").classList.contains("hidden")) {
      if (editorReturn === "day") {
        await paintDayPage();
        showView("day");
      } else {
        setTab("writing", false);
      }
      return;
    }
    if (!$("view-day").classList.contains("hidden")) {
      setTab("calendar", false); // back to month view, same month
      return;
    }
    // At a tab root, back does nothing harmful (browser may leave the app).
  });
}

/* ---------- Boot ---------- */
(async function boot() {
  try {
    await openDb();
    await seedIfNeeded();
    await migrateLegacyPictures();
    await refreshHabits();
    bindToday(); bindHabitsSheet(); bindWriting(); bindCrop(); bindCalendar(); bindViewer();
    bindInstall(); bindMenu(); bindNav(); bindRoad();
    await loadDay(kabulToday());
    history.replaceState({ tab: "today" }, "");
    setupServiceWorker();
    roadCheck();
  } catch (err) {
    $("saveState").textContent = "Saving could not start on this browser";
    console.error(err);
  }
})();
