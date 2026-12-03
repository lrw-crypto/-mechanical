/**
 * 機械科 實習工場場地管理系統 — Google Apps Script 後端
 * 資料存在這份 Google 試算表的 5 個工作表：venues / keys / logs / bookings / teachers
 * 部署方式見 README.md
 */
const TABLES = {
  venues:   ["id","floor","name","active","order"],
  keys:     ["id","name","group","venueIds","status","holder","logId","since"],
  logs:     ["id","type","teacher","keyIds","keyNames","venueIds","purpose","outAt","dueAt","inAt","returnedBy","note"],
  bookings: ["id","teacher","venueId","purpose","start","end","note","status","logId","createdAt"],
  teachers: ["name"]
};

function doGet() {
  return json({ ok: true, data: "場地管理 API 運作中" });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const p = JSON.parse(e.postData.contents);
    const d = loadAll();
    const a = p.action;

    if (a === "load") return json({ ok: true, data: d });

    if (a === "borrow") {
      p.keyIds.forEach(id => {
        const k = d.keys.find(x => x.id === id);
        if (!k) throw new Error("找不到鑰匙 " + id);
        if (k.status === "out") throw new Error(k.name + " 已被 " + k.holder + " 借出");
      });
      d.logs.push(p.log);
      p.keyIds.forEach(id => Object.assign(d.keys.find(x => x.id === id),
        { status: "out", holder: p.log.teacher, logId: p.log.id, since: p.log.outAt }));
      if (p.bookingId) { const b = d.bookings.find(x => x.id === p.bookingId); if (b) { b.status = "picked"; b.logId = p.log.id; } }
      saveTables(d, ["logs", "keys", "bookings"]);
    }
    else if (a === "return") {
      const log = d.logs.find(x => x.id === p.logId);
      if (!log) throw new Error("找不到借用紀錄");
      const ids = p.keyIds || String(log.keyIds).split(",");
      ids.forEach(id => { const k = d.keys.find(x => x.id === id); if (k && k.logId === log.id) Object.assign(k, { status: "in", holder: "", logId: "", since: "" }); });
      if (!d.keys.some(k => k.logId === log.id)) {
        log.inAt = p.at; log.returnedBy = p.by || "";
        const b = d.bookings.find(x => x.logId === log.id); if (b) b.status = "done";
      } else {
        log.note = (log.note ? log.note + "；" : "") + "部分歸還 " + p.at;
      }
      saveTables(d, ["logs", "keys", "bookings"]);
    }
    else if (a === "book") {
      d.bookings.push(p.booking);
      saveTables(d, ["bookings"]);
    }
    else if (a === "cancelBooking") {
      const b = d.bookings.find(x => x.id === p.id); if (b) b.status = "cancel";
      saveTables(d, ["bookings"]);
    }
    else if (a === "admin") {
      const pin = PropertiesService.getScriptProperties().getProperty("ADMIN_PIN") || "0000";
      if (String(p.pin) !== pin) throw new Error("密碼錯誤");
      if (p.table) {
        if (!TABLES[p.table]) throw new Error("未知資料表");
        d[p.table] = p.table === "teachers" ? p.rows.map(n => (typeof n === "string" ? { name: n } : n)) : p.rows;
        saveTables(d, [p.table]);
      }
    }
    else throw new Error("未知動作");

    return json({ ok: true, data: loadAll() });
  } catch (err) {
    return json({ ok: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 試算表讀寫 ---------- */
function sheet(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(TABLES[name]); sh.setFrozenRows(1); }
  return sh;
}
function readTable(name) {
  const sh = sheet(name);
  const v = sh.getDataRange().getDisplayValues();
  const head = v[0];
  return v.slice(1).filter(r => r.join("") !== "").map(r => {
    const o = {}; head.forEach((h, i) => o[h] = r[i]); return o;
  });
}
function writeTable(name, rows) {
  const sh = sheet(name), cols = TABLES[name];
  sh.clearContents();
  const data = [cols].concat(rows.map(o => cols.map(c => o[c] === undefined || o[c] === null ? "" : String(o[c]))));
  sh.getRange(1, 1, data.length, cols.length).setNumberFormat("@").setValues(data);
}
function loadAll() {
  const d = {};
  Object.keys(TABLES).forEach(t => d[t] = readTable(t));
  d.teachers = d.teachers.map(t => t.name);
  return d;
}
function saveTables(d, names) {
  names.forEach(n => writeTable(n, n === "teachers" ? d.teachers.map(x => typeof x === "string" ? { name: x } : x) : d[n]));
}
function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- 第一次使用：在編輯器選 setup 執行一次，建立預設場地與鑰匙 ---------- */
function setup() {
  const V = [["1F","車床工場"],["1F","綜合加工場"],["1F","CNC工場"],["2F","銑磨工場"],["2F","銑床工場"],["2F","機電教室"],
    ["3F","儀器室"],["3F","精測教室"],["3F","製圖教室"],["3F","電繪教室"],
    ["4F","基礎加工場"],["4F","視聽教室"],["4F","作品室"],["4F","硬度試驗室"],["4F","火花試驗室"],["4F","拋光試驗室"]];
  const venues = V.map((x, i) => ({ id: "V" + ("0" + (i + 1)).slice(-2), floor: x[0], name: x[1], active: "TRUE", order: i + 1 }));
  const vid = n => { const v = venues.find(v => v.floor + " " + v.name === n); return v ? v.id : ""; };
  const keys = venues.map(v => ({ id: "K" + v.id.slice(1), name: v.floor + " " + v.name, group: "使用鑰匙", venueIds: v.id, status: "in" }));
  ["1F CNC工場","1F 綜合加工場","1F 車床工場","2F 機電教室","2F 銑床工場","2F 銑磨工場","3F 儀器室","3F 精測教室","3F 製圖教室","3F 電繪教室","4F 作品室","4F 基礎加工場","4F 研磨室","4F 硬度、火花試驗室","4F 視聽教室"]
    .forEach((n, i) => keys.push({ id: "S" + ("0" + (i + 1)).slice(-2), name: n, group: "備用鑰匙-主要場域",
      venueIds: vid(n) || (n === "4F 硬度、火花試驗室" ? vid("4F 硬度試驗室") + "," + vid("4F 火花試驗室") : ""), status: "in" }));
  ["1F 東側樓梯","1F 油庫","1F 空壓室","1F 西側樓梯","1F 西側電器室","1F 辦公室","2F 機電內木門","2F 機電進校","2F 空壓機室","2F 選手室","3F 教師研究室","3F 電源箱","3F 電繪教室(實物測繪櫃)","3F 電繪教室(電腦桌)","3F 電繪選手室","4F 器材室","4F 空壓室","4F 頂樓鑰匙"]
    .forEach((n, i) => keys.push({ id: "T" + ("0" + (i + 1)).slice(-2), name: n, group: "備用鑰匙-次要場域", venueIds: "", status: "in" }));
  writeTable("venues", venues);
  writeTable("keys", keys);
  ["logs", "bookings", "teachers"].forEach(t => sheet(t));
  if (!PropertiesService.getScriptProperties().getProperty("ADMIN_PIN"))
    PropertiesService.getScriptProperties().setProperty("ADMIN_PIN", "0000");
}
