/**
 * 機械科 實習工場場地管理系統 — Google 試算表後端
 *
 * 資料就是這份試算表的 7 個工作表（中文欄位，可直接在試算表裡編輯）：
 *   教師名單 / 班級 / 場地 / 鑰匙 / 借還紀錄 / 預約 / 說明
 * 第一次使用：在 Apps Script 編輯器選 setup → 執行。
 * 部署方式見 README.md
 */

// 工作表名稱、欄位（程式欄位 → 試算表中文標題）
const TABLES = {
  teachers: { sheet: "教師名單", cols: { name: "姓名", dept: "科別", shift: "日夜間", active: "啟用" } },
  classes:  { sheet: "班級",     cols: { name: "班級" } },
  venues:   { sheet: "場地",     cols: { id: "代碼", floor: "樓層", name: "名稱", active: "啟用", order: "排序", photo: "照片網址" } },
  keys:     { sheet: "鑰匙",     cols: { id: "代碼", name: "名稱", group: "類別", venueIds: "對應場地代碼", status: "狀態", holder: "借用教師", logId: "紀錄代碼", since: "借出時間" } },
  schedule: { sheet: "課表",     cols: { venue: "場地", weekday: "星期", shift: "日夜間", from: "起節", to: "迄節", className: "班級", course: "課程", teacher: "教師", id: "代碼" } },
  logs:     { sheet: "借還紀錄", cols: { id: "代碼", outAt: "借出時間", type: "類型", teacher: "教師", receiver: "領取人", className: "班級", keyNames: "鑰匙", purpose: "事由", dueAt: "預計歸還", inAt: "歸還時間", returnedBy: "歸還人", note: "備註", keyIds: "鑰匙代碼", venueIds: "場地代碼", bookingId: "預約代碼" } },
  bookings: { sheet: "預約",     cols: { id: "代碼", start: "開始", end: "結束", venueId: "場地代碼", teacher: "教師", purpose: "事由", note: "備註", status: "狀態", logId: "紀錄代碼", createdAt: "建立時間" } }
};
// 試算表上顯示中文、程式內部用代碼
const DISPLAY = {
  type:   { use: "課表使用", borrow: "非課表借用" },
  status: { in: "在辦公室", out: "借出中", booked: "預約", picked: "已領鑰匙", done: "已結束", cancel: "已取消" }
};

// 節次時間（與網頁 index.html 的 PERIODS 相同）
const PERIODS = {
  "日間": [["08:10","09:00"],["09:10","10:00"],["10:10","11:00"],["11:10","12:00"],["13:10","14:00"],["14:10","15:00"],["15:10","16:00"],["16:10","17:00"]],
  "夜間": [["18:00","18:45"],["18:50","19:35"],["19:40","20:25"],["20:30","21:15"],["21:20","22:05"]]
};
const WD = ["日","一","二","三","四","五","六"];

// 預約時段檢查：課表、其他預約、借出中鑰匙（時間字串格式 YYYY-MM-DDTHH:MM，可直接比大小）
function bookingConflicts(d, b) {
  const hit = [];
  const ov = (a1, b1, a2, b2) => a1 < b2 && a2 < b1;
  const venue = d.venues.find(v => v.id === b.venueId) || {};
  const vname = (venue.floor || "") + " " + (venue.name || "");
  // 逐日檢查課表
  let day = b.start.slice(0, 10);
  while (day <= b.end.slice(0, 10)) {
    const wd = new Date(day + "T12:00:00").getDay();
    d.schedule.forEach(sc => {
      if (String(sc.venue).trim() !== vname && sc.venue !== b.venueId) return;
      if (WD.indexOf(String(sc.weekday).replace("星期", "").trim()) !== wd) return;
      const P = PERIODS[sc.shift || "日間"] || PERIODS["日間"];
      const f = P[(+sc.from || 1) - 1], t = P[(+sc.to || +sc.from || 1) - 1];
      if (f && t && ov(day + "T" + f[0], day + "T" + t[1], b.start, b.end)) hit.push("上課 " + sc.className + " " + f[0] + "–" + t[1]);
    });
    const nd = new Date(day + "T12:00:00"); nd.setDate(nd.getDate() + 1);
    day = Utilities.formatDate(nd, Session.getScriptTimeZone(), "yyyy-MM-dd");
  }
  d.bookings.forEach(x => {
    if (x.venueId === b.venueId && (x.status === "booked" || x.status === "picked") && ov(x.start, x.end, b.start, b.end))
      hit.push("預約 " + x.teacher + " " + x.start.slice(11) + "–" + x.end.slice(11));
  });
  d.logs.forEach(l => {
    if (!l.inAt && String(l.venueIds).split(",").indexOf(b.venueId) >= 0 && ov(l.outAt, l.dueAt || "9999", b.start, b.end))
      hit.push("借用中 " + l.teacher);
  });
  return hit;
}

/* ---------- 網頁入口 ---------- */
// 1) GitHub Pages 用 fetch 呼叫（API_URL 模式）
function doPost(e) {
  if (!e || !e.postData) throw new Error("doPost 是給網站呼叫的，不能在編輯器直接執行。第一次使用請在上方函式選單改選「setup」再按執行。");
  return json(handleObj(JSON.parse(e.postData.contents)));
}
// 2) 直接由 Apps Script 提供網頁（限校內 Google 帳號時用）：專案中新增 HTML 檔「index」貼上 index.html
function doGet() {
  try {
    return HtmlService.createHtmlOutputFromFile("index")
      .setTitle("機械科｜實習工場場地管理系統")
      .addMetaTag("viewport", "width=device-width, initial-scale=1")
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  } catch (err) {
    return json({ ok: true, data: "場地管理 API 運作中" });
  }
}
// 給網頁內 google.script.run 呼叫
function handle(body) { return JSON.stringify(handleObj(JSON.parse(body))); }

function handleObj(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const a = p.action;
    const P = PropertiesService.getScriptProperties();
    const code = String(p.code || "");
    const role = code && code === P.getProperty("TEACHER_CODE") ? "teacher"
               : code && code === P.getProperty("STUDENT_CODE") ? "student" : "";
    if (a !== "admin" && !role) throw new Error("通行碼錯誤");
    if (a === "auth") return { ok: true, data: { role: role } };
    if (role === "student" && (a === "book" || a === "cancelBooking")) throw new Error("學生通行碼不能預約");

    const d = loadAll();
    if (a === "load") return { ok: true, data: d };

    if (a === "borrow") {
      p.keyIds.forEach(id => {
        const k = d.keys.find(x => x.id === id);
        if (!k) throw new Error("找不到鑰匙 " + id);
        if (role === "student" && (p.log.type !== "use" || k.group !== "使用鑰匙")) throw new Error("學生只能借課表使用的使用鑰匙");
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
      const c = bookingConflicts(d, p.booking);
      if (c.length) throw new Error("此時段已被占用：" + c.join("、"));
      d.bookings.push(p.booking); saveTables(d, ["bookings"]);
    }
    else if (a === "cancelBooking") {
      const b = d.bookings.find(x => x.id === p.id); if (b) b.status = "cancel";
      saveTables(d, ["bookings"]);
    }
    else if (a === "uploadPhoto" || a === "setPhoto") {
      const pin = P.getProperty("ADMIN_PIN") || "0000";
      if (String(p.pin) !== pin) throw new Error("密碼錯誤");
      const v = d.venues.find(x => x.id === p.venueId);
      if (!v) throw new Error("找不到場地");
      if (a === "uploadPhoto") {
        const b64 = String(p.data).replace(/^data:image\/\w+;base64,/, "");
        const blob = Utilities.newBlob(Utilities.base64Decode(b64), "image/jpeg", p.name || (v.name + ".jpg"));
        v.photo = savePhoto(blob);
      } else {
        v.photo = p.url || "";
      }
      saveTables(d, ["venues"]);
    }
    else if (a === "admin") {
      const pin = PropertiesService.getScriptProperties().getProperty("ADMIN_PIN") || "0000";
      if (String(p.pin) !== pin) throw new Error("密碼錯誤");
      if (p.table) {
        if (!TABLES[p.table]) throw new Error("未知資料表");
        d[p.table] = p.rows;
        saveTables(d, [p.table]);
      }
      if (p.setCodes) {
        const t = p.setCodes.teacher || P.getProperty("TEACHER_CODE");
        const s = p.setCodes.student || P.getProperty("STUDENT_CODE");
        if (t === s) throw new Error("兩個通行碼不能相同");
        P.setProperty("TEACHER_CODE", t); P.setProperty("STUDENT_CODE", s);
      }
    }
    else throw new Error("未知動作");
    return { ok: true, data: loadAll() };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 試算表讀寫 ---------- */
function sheet(t) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const def = TABLES[t];
  let sh = ss.getSheetByName(def.sheet);
  if (!sh) {
    sh = ss.insertSheet(def.sheet);
    const head = Object.values(def.cols);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight("bold").setBackground("#123a7a").setFontColor("#ffffff");
    sh.setFrozenRows(1);
  }
  return sh;
}
function toInternal(field, v) {
  const m = DISPLAY[field]; if (!m) return v;
  for (const k in m) if (m[k] === v) return k;
  return v;
}
function toDisplay(field, v) { const m = DISPLAY[field]; return m && m[v] ? m[v] : v; }

function readTable(t) {
  const def = TABLES[t], sh = sheet(t);
  const rg = sh.getDataRange();
  const v = rg.getDisplayValues(), raw = rg.getValues();
  const head = v[0];
  const idx = {};
  Object.keys(def.cols).forEach(f => idx[f] = head.indexOf(def.cols[f]));
  return v.slice(1).map((r, i) => ({ r: r, x: raw[i + 1] })).filter(o => o.r.join("") !== "").map(({ r, x }) => {
    const o = {};
    Object.keys(def.cols).forEach(f => { if (idx[f] >= 0) o[f] = toInternal(f, r[idx[f]]); });
    // 「啟用」用原始值判斷：勾選框 true，或文字 TRUE／是／V 都算啟用；空白也算啟用
    if ("active" in def.cols) {
      const a = idx.active >= 0 ? x[idx.active] : "";
      o.active = a === true || a === "" || /^(TRUE|是|V|Y|1)$/i.test(String(a).trim());
    }
    return o;
  });
}
function writeTable(t, rows) {
  const def = TABLES[t], sh = sheet(t), fields = Object.keys(def.cols);
  const head = Object.values(def.cols);
  sh.getRange(1, 1, 1, head.length).setValues([head]);   // 欄位有新增時自動補上標題
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, Math.max(sh.getLastColumn(), fields.length)).clearContent();
  if (!rows.length) return;
  const data = rows.map(o => fields.map(f => {
    let x = (typeof o === "string" && f === "name") ? o : o[f];
    if (f === "active") return x === false || String(x).toUpperCase() === "FALSE" ? false : true;
    return x === undefined || x === null ? "" : String(toDisplay(f, x));
  }));
  const ai = fields.indexOf("active");
  // 文字格式只套在非「啟用」欄，啟用欄寫入真正的 true/false 再加勾選框
  fields.forEach((f, i) => { if (i !== ai) sh.getRange(2, i + 1, data.length, 1).setNumberFormat("@"); });
  if (ai >= 0) sh.getRange(2, ai + 1, data.length, 1).setNumberFormat("General");
  sh.getRange(2, 1, data.length, fields.length).setValues(data);
  if (ai >= 0) sh.getRange(2, ai + 1, data.length, 1).insertCheckboxes();
}
function loadAll() {
  const d = {};
  Object.keys(TABLES).forEach(t => d[t] = readTable(t));
  d.classes = d.classes.map(c => c.name);
  return d;
}
function saveTables(d, names) {
  names.forEach(n => writeTable(n, n === "classes" ? d.classes.map(c => (typeof c === "string" ? { name: c } : c)) : d[n]));
}
function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- 第一次使用：執行 setup 建立所有工作表與預設資料（與 Notion 相同） ---------- */
function setup() { setupCore(false); }

/* ---------- 修復：只補空白的工作表（教師名單、班級、場地、鑰匙、課表），不動借還紀錄與預約 ---------- */
function repairData() { setupCore(true); }

function setupCore(onlyEmpty) {
  const done = [];
  const put = (t, rows) => {
    if (onlyEmpty && readTable(t).length) { done.push(TABLES[t].sheet + "：已有資料，略過"); return; }
    writeTable(t, rows); done.push(TABLES[t].sheet + "：已寫入 " + rows.length + " 筆");
  };
  const T = [["魏聰賢","機械科","日間"],["張見賓","機械科","日間"],["黃俊仁","機械科","日間"],["倪永寬","機械科","日間"],["陳孟漢","機械科","日間"],
    ["藍文祥","機械科","日間"],["王俊傑","機械科","日間"],["江各明","機械科","日間"],["陳永正","機械科","日間"],["徐芷緣","機械科","日間"],
    ["陳敬文","機械科","日間"],["陳世斌","機械科","夜間"],["彭賢義","機械科","夜間"],["楊辰文","機械科","夜間"],["花翊豪","配管科","日間"],
    ["柯岳利","機械科","日間"],["吳坤霖","機械科","日間"],["曾玟淵","機械科","夜間"],["倪祥維","配管科","日間"],["張祐菘","機械科","日間"]];
  const C = ["機一1","機一2","機二1","機二2","機三1","機三2","配管科","機械科(進修部)","教職員","無人機足球社團"];
  const V = [["1F","車床工場"],["1F","綜合加工場"],["1F","CNC工場"],["2F","銑磨工場"],["2F","銑床工場"],["2F","機電教室"],
    ["3F","儀器室"],["3F","精測教室"],["3F","製圖教室"],["3F","電繪教室"],
    ["4F","基礎加工場"],["4F","視聽教室"],["4F","作品室"],["4F","硬度試驗室"],["4F","火花試驗室"],["4F","拋光試驗室"]];
  const venues = V.map((x, i) => ({ id: "V" + ("0" + (i + 1)).slice(-2), floor: x[0], name: x[1], active: true, order: i + 1, photo: "" }));
  const vid = n => { const v = venues.find(v => v.floor + " " + v.name === n); return v ? v.id : ""; };
  const keys = venues.map(v => ({ id: "K" + v.id.slice(1), name: v.floor + " " + v.name, group: "使用鑰匙", venueIds: v.id, status: "in" }));
  ["1F CNC工場","1F 綜合加工場","1F 車床工場","2F 機電教室","2F 銑床工場","2F 銑磨工場","3F 儀器室","3F 精測教室","3F 製圖教室","3F 電繪教室","4F 作品室","4F 基礎加工場","4F 研磨室","4F 硬度、火花試驗室","4F 視聽教室"]
    .forEach((n, i) => keys.push({ id: "S" + ("0" + (i + 1)).slice(-2), name: n, group: "備用鑰匙-主要場域",
      venueIds: vid(n) || (n === "4F 硬度、火花試驗室" ? vid("4F 硬度試驗室") + "," + vid("4F 火花試驗室") : ""), status: "in" }));
  ["1F 東側樓梯","1F 油庫","1F 空壓室","1F 西側樓梯","1F 西側電器室","1F 辦公室","2F 機電內木門","2F 機電進校","2F 空壓機室","2F 選手室","3F 教師研究室","3F 電源箱","3F 電繪教室(實物測繪櫃)","3F 電繪教室(電腦桌)","3F 電繪選手室","4F 器材室","4F 空壓室","4F 頂樓鑰匙"]
    .forEach((n, i) => keys.push({ id: "T" + ("0" + (i + 1)).slice(-2), name: n, group: "備用鑰匙-次要場域", venueIds: "", status: "in" }));

  put("teachers", T.map(t => ({ name: t[0], dept: t[1], shift: t[2], active: true })));
  put("classes", C.map(c => ({ name: c })));
  put("venues", venues);
  put("keys", keys);
  sheet("logs"); sheet("bookings");
  if (!onlyEmpty || !readTable("schedule").length) { importSchedule(); done.push("課表：已匯入"); } else done.push("課表：已有資料，略過");

  // 說明頁
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let h = ss.getSheetByName("說明") || ss.insertSheet("說明", 0);
  h.clear();
  h.getRange(1, 1, 10, 1).setValues([
    ["機械科 實習工場場地管理系統｜資料後台"],
    ["・教師名單、班級、場地、鑰匙：可直接在這裡新增／修改，網站重新整理即生效。"],
    ["・「啟用」取消勾選 = 不出現在網站選單，但保留歷史紀錄（不要整列刪除）。"],
    ["・代碼欄位請勿修改；新增場地或鑰匙時代碼請自取不重複的值（如 V17、T19）。"],
    ["・鑰匙的「對應場地代碼」填場地代碼，多個用逗號，例如 V14,V15。"],
    ["・課表：每週固定上課。場地填「1F 車床工場」這種全名，星期填 一～五，起節／迄節填數字，日夜間填 日間 或 夜間。"],
    ["・借還紀錄、預約：由網站自動寫入，建議只看不改；可用「資料 → 建立篩選器」或樞紐分析表統計。"],
    ["・鑰匙「狀態」若需手動修正：改成「在辦公室」並清空借用教師、紀錄代碼、借出時間。"],
    ["・管理密碼 ADMIN_PIN、教師通行碼 TEACHER_CODE、學生通行碼 STUDENT_CODE：擴充功能 → Apps Script → 專案設定 → 指令碼屬性（也可在網站管理頁修改通行碼）。"],
    ["・檔案 → 版本記錄 可還原任何時間點的資料。"]
  ]);
  h.getRange(1, 1).setFontSize(14).setFontWeight("bold");
  h.setColumnWidth(1, 720);
  const s1 = ss.getSheetByName("工作表1") || ss.getSheetByName("Sheet1");
  if (s1 && ss.getSheets().length > 1 && s1.getLastRow() === 0) ss.deleteSheet(s1);

  const P = PropertiesService.getScriptProperties();
  if (!P.getProperty("ADMIN_PIN")) P.setProperty("ADMIN_PIN", "0000");
  if (!P.getProperty("TEACHER_CODE")) P.setProperty("TEACHER_CODE", "mech1234");
  if (!P.getProperty("STUDENT_CODE")) P.setProperty("STUDENT_CODE", "stu1234");
  Logger.log(done.join("\n"));
}

/* ---------- 匯入 114-2 工場課表（每堂 3 節）：已執行過 setup 的試算表，選 importSchedule 執行一次即可 ---------- */
function importSchedule() {
  const rows = [{"id":"C01","venue":"1F 綜合加工場","weekday":"二","shift":"日間","from":1,"to":3,"className":"機三2","course":"精密機械加工實習","teacher":"陳孟漢"},{"id":"C02","venue":"1F 綜合加工場","weekday":"三","shift":"日間","from":1,"to":3,"className":"機二選修","course":"機械高階實習","teacher":"陳孟漢"},{"id":"C03","venue":"1F 綜合加工場","weekday":"四","shift":"日間","from":1,"to":3,"className":"機一1","course":"機械進階實習","teacher":"陳敬文"},{"id":"C04","venue":"1F 綜合加工場","weekday":"一","shift":"日間","from":5,"to":7,"className":"配一1","course":"機械加工實習(銑)","teacher":"陳世斌"},{"id":"C05","venue":"1F 綜合加工場","weekday":"三","shift":"夜間","from":1,"to":3,"className":"機三甲","course":"精密機械實習","teacher":"陳世斌"},{"id":"C06","venue":"4F 基礎加工場","weekday":"一","shift":"日間","from":5,"to":7,"className":"機二2","course":"銑床與磨床實習","teacher":"陳孟漢"},{"id":"C07","venue":"4F 基礎加工場","weekday":"一","shift":"夜間","from":3,"to":5,"className":"機一甲","course":"機械基礎實習","teacher":"彭賢義"},{"id":"C08","venue":"3F 製圖教室","weekday":"一","shift":"日間","from":1,"to":3,"className":"機一2","course":"製圖實習","teacher":"張見賓、陳敬文"},{"id":"C09","venue":"3F 製圖教室","weekday":"四","shift":"日間","from":1,"to":3,"className":"機三1","course":"精密機械加工實習","teacher":"魏聰賢"},{"id":"C10","venue":"3F 製圖教室","weekday":"一","shift":"日間","from":5,"to":7,"className":"機一1","course":"製圖實習","teacher":"陳永正、徐芷緣"},{"id":"C11","venue":"3F 製圖教室","weekday":"四","shift":"夜間","from":3,"to":5,"className":"機一甲","course":"製圖實習","teacher":"彭賢義"},{"id":"C12","venue":"3F 電繪教室","weekday":"一","shift":"日間","from":1,"to":3,"className":"機二1","course":"電腦繪圖實習","teacher":"陳永正、徐芷緣"},{"id":"C13","venue":"3F 電繪教室","weekday":"二","shift":"日間","from":1,"to":3,"className":"機三1","course":"專題實作","teacher":"王俊傑"},{"id":"C14","venue":"3F 電繪教室","weekday":"三","shift":"日間","from":1,"to":3,"className":"機二","course":"機械設計進階實習","teacher":"王俊傑、陳永正"},{"id":"C15","venue":"3F 電繪教室","weekday":"四","shift":"日間","from":1,"to":3,"className":"機三2","course":"專題實作","teacher":"黃俊仁"},{"id":"C16","venue":"3F 電繪教室","weekday":"五","shift":"日間","from":1,"to":3,"className":"機二2","course":"電腦繪圖實習","teacher":"王俊傑、陳敬文"},{"id":"C17","venue":"3F 電繪教室","weekday":"一","shift":"日間","from":4,"to":4,"className":"機二1","course":"資訊科技","teacher":"江各明"},{"id":"C18","venue":"3F 電繪教室","weekday":"三","shift":"日間","from":4,"to":4,"className":"","course":"數位設計與創課","teacher":"陳永正"},{"id":"C19","venue":"3F 電繪教室","weekday":"五","shift":"日間","from":4,"to":4,"className":"機二2","course":"資訊科技","teacher":"江各明"},{"id":"C20","venue":"3F 電繪教室","weekday":"三","shift":"日間","from":5,"to":7,"className":"研究社","course":"套裝軟體研究社","teacher":"陳永正"},{"id":"C21","venue":"3F 電繪教室","weekday":"二","shift":"夜間","from":1,"to":3,"className":"機三甲","course":"電腦輔助設計實習","teacher":"陳世斌"},{"id":"C22","venue":"3F 電繪教室","weekday":"三","shift":"夜間","from":1,"to":3,"className":"機二甲","course":"電腦輔助製圖實習","teacher":"楊辰文"},{"id":"C23","venue":"2F 銑床工場","weekday":"一","shift":"日間","from":1,"to":3,"className":"機二2","course":"銑床與磨床實習","teacher":"陳孟漢"},{"id":"C24","venue":"2F 銑床工場","weekday":"二","shift":"日間","from":1,"to":3,"className":"機一1","course":"機械進階實習","teacher":"楊辰文"},{"id":"C25","venue":"2F 銑床工場","weekday":"三","shift":"日間","from":1,"to":3,"className":"機二選修","course":"機械高階實習","teacher":"陳孟漢"},{"id":"C26","venue":"2F 銑床工場","weekday":"四","shift":"日間","from":1,"to":3,"className":"機三1","course":"精密機械加工實習","teacher":"魏聰賢"},{"id":"C27","venue":"2F 銑床工場","weekday":"五","shift":"日間","from":2,"to":4,"className":"機二1","course":"銑床與磨床實習","teacher":"魏聰賢"},{"id":"C28","venue":"2F 銑磨工場","weekday":"一","shift":"日間","from":1,"to":3,"className":"機二2","course":"銑床與磨床實習","teacher":"陳孟漢"},{"id":"C29","venue":"2F 銑磨工場","weekday":"二","shift":"日間","from":1,"to":3,"className":"機三2","course":"精密機械加工實習","teacher":"陳孟漢"},{"id":"C30","venue":"2F 銑磨工場","weekday":"四","shift":"日間","from":1,"to":3,"className":"機三1","course":"精密機械加工實習","teacher":"魏聰賢"},{"id":"C31","venue":"2F 銑磨工場","weekday":"五","shift":"日間","from":2,"to":4,"className":"機二1","course":"銑床與磨床實習","teacher":"魏聰賢"},{"id":"C32","venue":"2F 機電教室","weekday":"二","shift":"日間","from":1,"to":3,"className":"機三2","course":"機電整合實習","teacher":"陳永正"},{"id":"C33","venue":"2F 機電教室","weekday":"四","shift":"日間","from":1,"to":3,"className":"機三1","course":"機電整合實習","teacher":"江各明"},{"id":"C34","venue":"2F 機電教室","weekday":"三","shift":"日間","from":3,"to":4,"className":"","course":"淺談機械加工與量測","teacher":"張見賓"},{"id":"C35","venue":"1F CNC工場","weekday":"一","shift":"日間","from":1,"to":3,"className":"機二2","course":"數值控制機械進階實習","teacher":"黃俊仁"},{"id":"C36","venue":"1F CNC工場","weekday":"二","shift":"日間","from":1,"to":3,"className":"機三1","course":"電腦輔助製造機械進階實習","teacher":"陳敬文"},{"id":"C37","venue":"1F CNC工場","weekday":"四","shift":"日間","from":1,"to":3,"className":"機三2","course":"電腦輔助製造機械進階實習","teacher":"藍文祥"},{"id":"C38","venue":"1F CNC工場","weekday":"五","shift":"日間","from":2,"to":4,"className":"機二1","course":"數值控制機械進階實習","teacher":"黃俊仁"},{"id":"C39","venue":"1F CNC工場","weekday":"一","shift":"夜間","from":1,"to":3,"className":"機二甲","course":"數值控制機械實習","teacher":"曾玟淵"},{"id":"C40","venue":"1F CNC工場","weekday":"四","shift":"夜間","from":1,"to":3,"className":"機三甲","course":"電腦輔助製造實習","teacher":"曾玟淵"},{"id":"C41","venue":"1F 車床工場","weekday":"二","shift":"日間","from":1,"to":3,"className":"機一2","course":"車床實習","teacher":"倪永寬"},{"id":"C42","venue":"1F 車床工場","weekday":"三","shift":"日間","from":1,"to":3,"className":"機二選修","course":"機械高階實習","teacher":"徐芷緣"},{"id":"C43","venue":"1F 車床工場","weekday":"四","shift":"日間","from":1,"to":3,"className":"機一1","course":"車床實習","teacher":"徐芷緣"},{"id":"C44","venue":"1F 車床工場","weekday":"一","shift":"日間","from":5,"to":7,"className":"配一1","course":"機械加工實習(車)","teacher":"花翊豪"},{"id":"C45","venue":"1F 車床工場","weekday":"五","shift":"日間","from":5,"to":7,"className":"旭光國中","course":"國中技藝學程","teacher":"倪永寬"},{"id":"C46","venue":"1F 車床工場","weekday":"二","shift":"夜間","from":3,"to":5,"className":"機一甲","course":"車床實習","teacher":"彭賢義"},{"id":"C47","venue":"4F 視聽教室","weekday":"二","shift":"日間","from":1,"to":3,"className":"機三1","course":"專題實作","teacher":"王俊傑"},{"id":"C48","venue":"4F 視聽教室","weekday":"四","shift":"日間","from":1,"to":3,"className":"機三2","course":"專題實作","teacher":"黃俊仁"},{"id":"C49","venue":"3F 精測教室","weekday":"三","shift":"日間","from":1,"to":3,"className":"機三2","course":"多元選修","teacher":"藍文祥"},{"id":"C50","venue":"3F 精測教室","weekday":"三","shift":"日間","from":5,"to":7,"className":"","course":"創意美學社","teacher":"業師"}];
  writeTable("schedule", rows);
}

/* ---------- 場地照片：存到雲端硬碟「場地管理系統-場地照片」資料夾，設為知道連結者可檢視 ---------- */
function photoFolder() {
  const P = PropertiesService.getScriptProperties();
  const id = P.getProperty("PHOTO_FOLDER");
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder("場地管理系統-場地照片");
  P.setProperty("PHOTO_FOLDER", f.getId());
  return f;
}
function savePhoto(blob) {
  const file = photoFolder().createFile(blob);
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    throw new Error("照片已存到雲端硬碟，但學校設定不允許「知道連結的任何人」檢視，網站無法顯示。請改用「貼網址」或請資訊組開放。");
  }
  return "https://lh3.googleusercontent.com/d/" + file.getId() + "=w1600";
}

/* ---------- 把 Notion 上的 16 張工場照片複製到雲端硬碟（選 importNotionPhotos 執行一次） ---------- */
function importNotionPhotos() {
  const M = {
  "4F 拋光試驗室": "https://screeching-riddle-970.notion.site/image/attachment%3A911fe2ed-7d9a-4c7d-bdb6-21353e2eda60%3AIMG_7291.jpeg?table=block&id=2b0b305d-365b-8018-8d10-d23f058f1e82&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "4F 硬度試驗室": "https://screeching-riddle-970.notion.site/image/attachment%3A39ea8619-6cfc-4036-9271-90a65175a3a8%3A4F_%E7%A1%AC%E5%BA%A6%E8%A9%A6%E9%A9%97%E5%AE%A4.jpg?table=block&id=2aab305d-365b-80c6-80bf-e55dc602b2bc&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "4F 火花試驗室": "https://screeching-riddle-970.notion.site/image/attachment%3Adb7f2bd3-10f2-4068-909d-e83e4ee66f9d%3A4F_%E7%81%AB%E8%8A%B1%E8%A9%A6%E9%A9%97%E5%AE%A4.jpg?table=block&id=2aab305d-365b-807d-aac2-ef38a483c2c5&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "4F 基礎加工場": "https://screeching-riddle-970.notion.site/image/attachment%3Ad8cc7996-443a-4b0d-bf6e-8e580556afa5%3A4F_%E5%9F%BA%E7%A4%8E%E5%8A%A0%E5%B7%A5%E5%A0%B4-%E5%89%8D.jpg?table=block&id=2aab305d-365b-807f-bf03-d8e7f367a9c8&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "4F 作品室": "https://screeching-riddle-970.notion.site/image/attachment%3Afc66d677-08dc-4669-9111-4ef1f7967a71%3A4F_%E4%BD%9C%E5%93%81%E9%99%B3%E5%88%97%E6%9A%A8%E6%95%99%E5%AD%B8%E6%AA%94%E6%A1%88%E5%AE%A4.jpg?table=block&id=2aab305d-365b-80c6-8c6e-d71b6ae4076a&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "4F 視聽教室": "https://screeching-riddle-970.notion.site/image/attachment%3A72725bd1-a87c-432c-aa7b-f0f85b0559af%3A4F_%E8%A6%96%E8%81%BD%E6%95%99%E5%AE%A4-%E5%89%8D.jpg?table=block&id=2aab305d-365b-809f-8da2-e3434e844502&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "3F 儀器室": "https://screeching-riddle-970.notion.site/image/attachment%3A0d3d7640-bc94-4fa5-abac-bd96dcb603d9%3AIMG_7300.jpeg?table=block&id=2b0b305d-365b-80ac-96ee-e1154421375c&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "3F 精測教室": "https://screeching-riddle-970.notion.site/image/attachment%3Acd3342de-085a-48da-8c4a-ceb405264c4e%3A3F_%E7%B2%BE%E5%AF%86%E9%87%8F%E6%B8%AC%E6%95%99%E5%AE%A4.jpg?table=block&id=2aab305d-365b-80b3-871a-d7adb5cf7eca&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "3F 製圖教室": "https://screeching-riddle-970.notion.site/image/attachment%3Aa20e5349-15de-4416-8c77-2f5cc130eb3a%3A3F%E8%A3%BD%E5%9C%96%E6%95%99%E5%AE%A4-%E5%BE%8C(20251119).jpg?table=block&id=2b0b305d-365b-8008-b621-c6913112578a&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "3F 電繪教室": "https://screeching-riddle-970.notion.site/image/attachment%3A933039d9-0e7e-4aba-898c-287b9541f530%3A3F_%E9%9B%BB%E7%B9%AA%E6%95%99%E5%AE%A4.jpg?table=block&id=2aab305d-365b-8025-945a-d5a6120d1b7b&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "2F 銑磨工場": "https://screeching-riddle-970.notion.site/image/attachment%3A9acf73cf-7659-4b4e-be0b-9c1c17633539%3A2F_%E9%8A%91%E7%A3%A8%E5%B7%A5%E5%A0%B41.jpg?table=block&id=2aab305d-365b-8055-a54d-ecaa299bcbdf&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "2F 銑床工場": "https://screeching-riddle-970.notion.site/image/attachment%3Ac1226839-c51f-456c-b53d-43d6fcc31022%3A2F_%E9%8A%91%E5%BA%8A%E5%B7%A5%E5%A0%B4-%E5%BE%8C(1).jpg?table=block&id=2aab305d-365b-80ea-851d-c508d5bbdf2f&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "2F 機電教室": "https://screeching-riddle-970.notion.site/image/attachment%3A47dd931f-3051-43cb-8e04-af7ba1ddbe74%3A2F_%E6%A9%9F%E9%9B%BB%E6%95%99%E5%AE%A4(%E5%81%89%E4%BF%A1).jpg?table=block&id=2aab305d-365b-80c9-b8d6-f942c677160e&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "1F CNC工場": "https://screeching-riddle-970.notion.site/image/attachment%3A1a6fcbfa-4e33-4c01-a309-b1a8749b4e19%3A1F_CNC%E5%B7%A5%E5%A0%B4.jpg?table=block&id=2aab305d-365b-80e2-86f9-eeee9ed9c838&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "1F 綜合加工場": "https://screeching-riddle-970.notion.site/image/attachment%3Afd95b53c-ff60-46d1-b793-f6b8d3f1c86b%3A%E7%B6%9C%E5%90%88%E5%8A%A0%E5%B7%A5%E5%A0%B4-2.jpg?table=block&id=2aab305d-365b-8044-a097-f8899106075a&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2",
  "1F 車床工場": "https://screeching-riddle-970.notion.site/image/attachment%3A7b06ce68-a67c-4388-83b7-c2558e950e64%3A1F_%E8%BB%8A%E5%BA%8A%E5%B7%A5%E5%A0%B4(%E5%81%89%E4%BF%A1).jpg?table=block&id=2aab305d-365b-80ac-a153-e51948bd98d4&spaceId=d11b305d-365b-81c0-b32b-0003aeb7be46&width=1600&cache=v2"
};
  const venues = readTable("venues");
  const log = [];
  venues.forEach(v => {
    const key = v.floor + " " + v.name, url = M[key];
    if (!url) { log.push(key + "：Notion 沒有照片"); return; }
    try {
      const r = UrlFetchApp.fetch(url, { followRedirects: true, muteHttpExceptions: true });
      const type = String(r.getHeaders()["Content-Type"] || r.getHeaders()["content-type"] || "");
      if (r.getResponseCode() !== 200 || type.indexOf("image") < 0) throw new Error("HTTP " + r.getResponseCode() + " " + type);
      v.photo = savePhoto(r.getBlob().setName(key.replace(/\s/g, "_") + ".jpg"));
      log.push(key + "：完成");
    } catch (e) {
      v.photo = v.photo || url;   // 複製失敗時暫用 Notion 網址
      log.push(key + "：失敗，暫用 Notion 網址（" + e.message + "）");
    }
  });
  writeTable("venues", venues);
  Logger.log(log.join("\n"));
}

/* ---------- 修正「啟用」勾選框（舊版寫成文字，選 fixCheckboxes 執行一次可修正試算表顯示） ---------- */
function fixCheckboxes() {
  ["teachers", "venues"].forEach(t => writeTable(t, readTable(t)));
  Logger.log("教師名單、場地的「啟用」欄已修正");
}
