// season_student_timetable_plan.gs
/** 季節講習の生徒時間割生成用・純粋関数。個人情報はソースに固定しない。
 * roster: [{code,name,school,grade,active,programmingOnly}]
 * sources: [{school,grade,code,values}] 個別はヘッダの生徒コードを指定。
 * opts: {school,start,end,closedDates,year} start/end ISO日付。
 * 戻り値はプレビュー用。書込みや講師割当はしない。
 */
function planSeasonStudentTimetable(roster,sources,opts){
  const norm=x=>String(x??'').normalize('NFKC').trim();
  const schoolName=x=>norm(x)==='大手'?'大手町':norm(x);
  const common=new Map(), individual=new Map(), errors=[], lessons=[], outside=[];
  const closed=new Set(opts.closedDates||[]);
  for(const s of sources){
    const code=norm(s.code), key=schoolName(s.school)+'|'+norm(s.grade);
    const map=code?individual:common, id=code||key;
    if(map.has(id))throw new Error('時間割の参照先が重複: '+id);
    map.set(id,s);
  }
  const seen=new Set();
  for(const student of roster){
    if(!student.active||schoolName(student.school)!==schoolName(opts.school))continue;
    const code=norm(student.code);
    if(!code||seen.has(code))throw new Error('在籍コードが不正または重複');
    seen.add(code);
    const own=individual.get(code);
    if(!own&&student.programmingOnly){errors.push({code,reason:'通常授業マスターから別途取得'});continue;}
    if(own&&(schoolName(own.school)!==schoolName(student.school)||norm(own.grade)!==norm(student.grade)))throw new Error('個別シートの校舎・学年不一致: '+code);
    const source=own||(/^中[123]$/.test(norm(student.grade))?common.get(schoolName(student.school)+'|'+norm(student.grade)):null);
    if(!source){errors.push({code,reason:'時間割未登録'});continue;}
    let dates=[]; const lessonKeys=new Set();
    for(const row of source.values){
      const cells=row.slice(1,8).map(norm);
      if(cells.some(v=>/^\d{1,2}月\d{1,2}日$/.test(v))){
        dates=cells.map(v=>{const m=v.match(/^(\d{1,2})月(\d{1,2})日$/);if(!m)return '';const month=Number(m[1]);const y=Number(opts.start.slice(0,4))+(month<Number(opts.start.slice(5,7))?1:0);return y+'-'+m[1].padStart(2,'0')+'-'+m[2].padStart(2,'0');});continue;
      }
      const time=norm(row[0]).match(/^(\d{1,2}:\d{2})\s*[-–〜~]\s*\d{1,2}:\d{2}$/);
      if(!time)continue;
      for(let i=0;i<7;i++){
        const subject=cells[i],date=dates[i];
        if(!date||!subject||/休校|全県模試|授業予定なし|通常授業再開/.test(subject))continue;
        const item={code,name:student.name,school:schoolName(student.school),date,time:time[1].padStart(5,'0'),subject,teacher:'',source:own?'個別':'学年共通'};
        if(date<opts.start||date>opts.end){
          outside.push(item);
          if(!own||!(opts.extraIndividualDates||[]).includes(date))continue;
        }
        if(closed.has(date)){errors.push({code,date,reason:'休校日の授業'});continue;}
        const lessonKey=date+'|'+item.time; if(lessonKeys.has(lessonKey))throw new Error('同一生徒・日時の重複: '+code+' '+lessonKey); lessonKeys.add(lessonKey); lessons.push(item);
      }
    }
  }
  return {lessons,errors,outside};
}

// 同一日時を優先して照合し、移動は同一生徒・同一科目で候補が一意な場合に判定する。
function compareSeasonStudentTimetable(current, planned) {
  const normalize = value => String(value ?? '').normalize('NFKC').trim();
  const identity = lesson => JSON.stringify([lesson.school, normalize(lesson.code)]);
  const slot = lesson => JSON.stringify([identity(lesson), lesson.date, lesson.time]);
  const subject = lesson => normalize(lesson.subject);
  const index = lessons => {
    const entries = new Map();
    for (const lesson of lessons) {
      const key = slot(lesson);
      if (entries.has(key)) throw new Error('同一生徒・日時の重複: ' + key);
      entries.set(key, lesson);
    }
    return entries;
  };

  const remaining = index(planned);
  const changes = [];
  const removed = [];
  for (const [key, before] of index(current)) {
    const after = remaining.get(key);
    if (!after) {
      removed.push(before);
      continue;
    }
    remaining.delete(key);
    if (subject(before) !== subject(after)) changes.push({type:'subject', before, after});
  }

  const added = [...remaining.values()];
  const candidates = (lesson, list) => list.filter(other =>
    identity(lesson) === identity(other) && subject(lesson) === subject(other));
  const moved = new Set();
  for (const before of removed) {
    const matches = candidates(before, added);
    const after = matches[0];
    if (matches.length === 1 && candidates(after, removed).length === 1) {
      moved.add(after);
      changes.push({type:'move', before, after});
    } else {
      changes.push({type:'remove', before});
    }
  }
  for (const after of added) {
    if (!moved.has(after)) changes.push({type:'add', after});
  }
  return changes.map(change => ({
    ...change,
    teacherReview: Boolean(change.before?.teacher || change.after?.teacher)
  }));
}

// 個別シートは G3 のコードで識別する。共通シートは設定で指定する。
function discoverSeasonStudentSources(sheets, commonSheets) {
  const normalize = value => String(value ?? '').normalize('NFKC').trim();
  const sources = [];
  for (const { name, values } of sheets) {
    const labels = values[2] || [];
    const header = values[3] || [];
    const code = normalize(labels[6]);
    const common = commonSheets[name];
    const individual = normalize(labels[0]) === '校名' && normalize(labels[2]) === '学年' &&
      normalize(labels[5]) === 'コード' && code !== '';
    if (!common && individual && !/^\d+$/.test(code)) throw new Error('G3 の生徒コードが不正です：' + name);
    if (individual || common) {
      sources.push({ school:header[0], grade:header[2], code:!common && individual ? code : '', values });
    }
  }
  return sources;
}

// season_student_timetable_audit.gs
// 生徒マスタの A 列で照合し、B 列の値を表示する理由に変換する。
function winterMasterParticipation_(rows, normalize) {
  const participation = new Map();
  for (const [id,value] of rows) {
    const code = normalize(id);
    if (!/^\d+$/.test(code)) continue;
    if (participation.has(code)) throw new Error('生徒マスタの生徒番号が重複しています：' + code);
    const flag = normalize(value);
    participation.set(code, flag === '' ? '空欄' : flag === '0' ? '0' : '');
  }
  return participation;
}

// Apps Script エディタから実行する読み取り専用の比較。既存の転記処理と同じプロジェクトで使用。
function readWinterStudentInputs_() {
  const props = PropertiesService.getScriptProperties();
  const masterId = props.getProperty('SEASON_STUDENT_MASTER_ID');
  if (!masterId) throw new Error('SEASON_STUDENT_MASTER_ID に生徒マスターの ID を設定してください。');
  const ss = SpreadsheetApp.openById(WINTER_DIRECT_ID);
  const master = SpreadsheetApp.openById(masterId);
  const masterSheet = master.getSheetByName('時間割マスタ');
  const studentMaster = master.getSheetByName('☆マスタ');
  if (!studentMaster) throw new Error('生徒マスタ「☆マスタ」がありません。');
  if (!masterSheet) throw new Error('時間割マスタがありません。');
  const rows = masterSheet.getDataRange().getDisplayValues();
  const norm = value => String(value ?? '').normalize('NFKC').replace(/\s/g, '');
  const masterParticipation = winterMasterParticipation_(
    studentMaster.getRange(1, 1, Math.max(1, studentMaster.getLastRow()), 2).getValues(), norm);
  const columns = ['生徒番号', '氏名', '学年', '教室', '標準コース'].map(name => rows[1]?.indexOf(name));
  if (columns.some(column => column == null || column < 0)) throw new Error('時間割マスタの見出しを確認してください。');
  const [codeCol, nameCol, gradeCol, schoolCol, courseCol] = columns;
  const roster = rows.slice(2).filter(row => /^\d+$/.test(norm(row[codeCol]))).map(row => ({
    code:norm(row[codeCol]), name:row[nameCol], grade:row[gradeCol],
    school:norm(row[schoolCol]) === '大手' ? '大手町' : norm(row[schoolCol]),
    active:true, masterNonParticipant:masterParticipation.get(norm(row[codeCol])), programmingOnly:/^プロ/.test(norm(row[courseCol]))
  }));

  const commonNames = new Set(['神領中1','神領中2','神領中3','大手中1','大手中2','大手中3']);
  const common = Object.create(null);
  const sourceNames = ss.getSheets().filter(sheet => {
    const name = sheet.getName();
    return !/バックアップ/.test(name) && !Object.values(WINTER_SHEETS).includes(name) &&
      sheet.getMaxColumns() >= 8;
  }).map(sheet => sheet.getName());
  const sourceRanges = sourceNames.map(name => "'" + name.replaceAll("'", "''") + "'!A:H");
  const data = Sheets.Spreadsheets.Values.batchGet(ss.getId(),{
    ranges:sourceRanges,valueRenderOption:'FORMATTED_VALUE'
  }).valueRanges;
  if (!data || data.length !== sourceNames.length) throw new Error('個別・学年共通の時間割を読み込めませんでした。');
  const sheets = sourceNames.map((name,index) => {
    if (commonNames.has(norm(name))) common[name] = true;
    return {name,values:data[index].values || []};
  });
  if (Object.keys(common).length !== commonNames.size) throw new Error('学年共通時間割は6シート必要です。');
  const sources = discoverSeasonStudentSources(sheets, common);
  return { ss, roster, sources, norm };
}

function auditWinter2026StudentTimetable() {
  const { ss, roster, sources, norm } = readWinterStudentInputs_();
  const { groups } = winterRead_(ss);
  const individual = new Set(sources.filter(source=>source.code).map(source=>source.code));
  const assigned = new Map();
  for (const group of groups) {
    const key = row => [group.school, row, group.slot].join('|');
    const teacher = group.existing || group.formula;
    assigned.set(key(group.row), teacher);
    assigned.set(key(group.row + 1), teacher);
  }

  const results = [];
  for (const [school, sheetName] of Object.entries(WINTER_SHEETS)) {
    const students = roster.filter(student => student.school === school);
    const byName = new Map();
    for (const student of students) {
      const key = norm(student.name) + '|' + norm(student.grade);
      if (byName.has(key)) throw new Error('同姓同名・同学年のため生徒コードを確認してください：' + school);
      byName.set(key, student);
    }
    const output = ss.getSheetByName(sheetName);
    const values = output.getRange(1, 1, output.getLastRow(), 26).getDisplayValues();
    const existing = [];
    let date = '';
    let unidentified = 0;
    for (const [index, row] of values.entries()) {
      const day = winterStudentOutputDate_(row[0]);
      if (day) date = day.replaceAll('/', '-');
      if (!date) continue;
      for (const [slot, time] of WINTER_SLOTS.entries()) {
        const column = 2 + 4 * slot;
        const label = norm(row[column]).match(/^(.+?)\(([中小高]\d)\)$/);
        const subject = row[column + 1];
        if (!label || !subject) continue;
        const student = byName.get(label[1] + '|' + label[2]);
        if (!student) { unidentified++; continue; }
        if (student.masterNonParticipant !== '' ||
            WINTER_EXTRA_INDIVIDUAL_DATES.includes(date) && !individual.has(student.code)) continue;
        existing.push({
          code:student.code, name:student.name, school, date, time, subject,
          teacher:assigned.get([school, index + 1, slot].join('|')) || row[column + 2]
        });
      }
    }

    const result = planSeasonStudentTimetable(roster.filter(student => student.masterNonParticipant === ''), sources, {
      school, start:'2026-12-20', end:'2027-01-04', extraIndividualDates:WINTER_EXTRA_INDIVIDUAL_DATES,
      closedDates:[school === '神領' ? '2026-12-20' : '2027-01-04']
    });
    const changes = compareSeasonStudentTimetable(existing, result.lessons);
    results.push({
      school, enrolled:students.length, skipped:students.filter(student=>student.masterNonParticipant).length,
      unmatchedMaster:students.filter(student=>student.masterNonParticipant===undefined).length, existing:existing.length, proposed:result.lessons.length,
      adds:changes.filter(change => change.type === 'add').length,
      removals:changes.filter(change => change.type === 'remove').length,
      moves:changes.filter(change => change.type === 'move').length,
      subjectChanges:changes.filter(change => change.type === 'subject').length,
      teacherReviews:changes.filter(change => change.teacherReview).length,
      unresolved:result.errors.length, outside:result.outside.length, unidentified
    });
  }
  console.log(JSON.stringify(results));
  return results;
}

// 公式の生徒マスターを読めるアカウントで、編集トリガーを一度だけ設定する。
function installWinterStudentNameAutofill() {
  const ss = SpreadsheetApp.openById(WINTER_DIRECT_ID);
  const names = winterStudentNames_();
  for (const sheet of ss.getSheets()) {
    if (!winterStudentNameTemplate_(sheet)) continue;
    const code = winterStudentNameCode_(sheet.getRange('G3').getDisplayValue());
    if (names.has(code)) winterWriteStudentName_(sheet, names.get(code));
  }
  const handler = 'winterStudentNameEdited';
  if (!ScriptApp.getProjectTriggers().some(trigger =>
    trigger.getHandlerFunction() === handler && trigger.getTriggerSourceId() === ss.getId())) {
    ScriptApp.newTrigger(handler).forSpreadsheet(ss).onEdit().create();
  }
}

function winterStudentNameEdited(e) {
  if (e?.source?.getId() !== WINTER_DIRECT_ID || !e.range) return;
  const range = e.range;
  if (range.getRow() > 3 || range.getLastRow() < 3 ||
      range.getColumn() > 8 || range.getLastColumn() < 7) return;
  const sheet = range.getSheet();
  if (!winterStudentNameTemplate_(sheet)) return;
  const code = winterStudentNameCode_(sheet.getRange('G3').getDisplayValue());
  const name = code ? winterStudentNames_().get(code) || '' : '';
  winterWriteStudentName_(sheet, name);
  if (code && !name) e.source.toast('G3の生徒番号が生徒マスターにありません。', '生徒氏名');
}

function winterStudentNameTemplate_(sheet) {
  if (sheet.getMaxColumns() < 8 || sheet.getMaxRows() < 4) return false;
  const labels = sheet.getRange('A3:H3').getDisplayValues()[0];
  return labels[0].trim() === '校名' && labels[2].trim() === '学年' && labels[5].trim() === 'コード';
}

function winterStudentNameCode_(value) {
  return String(value ?? '').normalize('NFKC').trim();
}

function winterStudentNames_() {
  const masterId = PropertiesService.getScriptProperties().getProperty('SEASON_STUDENT_MASTER_ID');
  if (!masterId) throw new Error('SEASON_STUDENT_MASTER_ID に生徒マスターの ID を設定してください。');
  const sheet = SpreadsheetApp.openById(masterId).getSheetByName('☆マスタ');
  if (!sheet || sheet.getRange('E1').getDisplayValue().trim() !== '生徒氏名') {
    throw new Error('生徒マスタ「☆マスタ」の氏名列を確認してください。');
  }
  const length = sheet.getLastRow()-1;
  const codes = sheet.getRange(2,1,length,1).getDisplayValues();
  const names = sheet.getRange(2,5,length,1).getDisplayValues();
  const byCode = new Map();
  for (const [index, row] of codes.entries()) {
    const code = winterStudentNameCode_(row[0]);
    const name = names[index][0].trim();
    if (!/^\d+$/.test(code) || !name) continue;
    if (byCode.has(code) && byCode.get(code)!==name) throw new Error('生徒マスタに異なる氏名の同じ生徒番号があります。');
    byCode.set(code,name);
  }
  return byCode;
}

function winterWriteStudentName_(sheet, name) {
  const cell = sheet.getRange('F4');
  if (cell.getDisplayValue() === name) return;
  if (name) cell.setValue(name.startsWith('=') ? "'" + name : name);
  else cell.clearContent();
}

// season_student_timetable_write.gs
// Build changes for verified student cells. Slots represent writable pairs in the existing layout.
function placeSeasonStudentChanges_(changes, slots, replace, layouts = []) {
  const slotKey = slot => [slot.school, slot.date, slot.time].join('|');
  const cellKey = slot => [slot.school, slot.insertKey || '', slot.row, slot.column].join('|');
  const edits = new Map();
  const blocked = [];
  const openings = new Map();
  const enqueue = slot => {
    const key = slotKey(slot);
    if (!openings.has(key)) openings.set(key, []);
    openings.get(key).push(slot);
  };
  for (const slot of slots) {
    if (slot.writable && !slot.label && !slot.subject) enqueue(slot);
  }
  const destinations = new Map();
  for (const change of changes) {
    const before = change.before;
    if (!before) continue;
    if (!(before.editable ?? before.writable)) {
      blocked.push({ change, reason:'生徒・科目欄の結合、数式または担当枠を確認してください。' });
      continue;
    }
    if (change.type === 'subject') {
      destinations.set(change, before);
      edits.set(cellKey(before), { slot:before, label:before.label, subject:change.after.subject });
      continue;
    }
    edits.set(cellKey(before), { slot:before, label:'', subject:'' });
    if (before.writable) enqueue(before);
  }
  for (const available of openings.values()) {
    available.sort((a,b) => Number(Boolean(a.teacher)) - Number(Boolean(b.teacher)) || a.row - b.row);
  }
  const expansions = new Map();
  const layoutByDay = new Map(layouts.map(layout => [layout.school + '|' + layout.date, layout]));
  for (const change of changes) {
    if (!change.after || change.type === 'subject') continue;
    if (change.before && !(change.before.editable ?? change.before.writable)) continue;
    let slot = openings.get(slotKey(change.after))?.shift();
    if (!slot) {
      const key = change.after.school + '|' + change.after.date;
      const layout = layoutByDay.get(key);
      const slotIndex = layout?.times.indexOf(change.after.time) ?? -1;
      if (slotIndex >= 0) {
        let expansion = expansions.get(key);
        if (!expansion) {
          expansion = { ...layout, key, counts:{}, rowCount:0 };
          expansions.set(key, expansion);
        }
        const offset = expansion.counts[change.after.time] || 0;
        expansion.counts[change.after.time] = offset + 1;
        expansion.rowCount = Math.max(expansion.rowCount, Math.ceil((offset + 1) / 2) * 2);
        slot = {school:layout.school, date:layout.date, time:change.after.time,
          sheetId:layout.sheetId, row:offset, column:3 + 4 * layout.slotIndexes[slotIndex],
          label:'', subject:'', teacher:'', writable:true, insertKey:key};
      }
    }
    if (!slot) {
      blocked.push({ change, reason:'書き込み可能な空き枠がありません。' });
      continue;
    }
    destinations.set(change, slot);
    edits.set(cellKey(slot), {
      slot, label:change.after.name + '（' + change.after.grade + '）', subject:change.after.subject
    });
  }
  return {
    expansions:[...expansions.values()],
    edits:[...edits.values()].filter(({slot,label,subject}) => slot.label !== label || slot.subject !== subject),
    blocked,
    changes:changes.map(change => ({
      ...change,
      teacherReview:!replace && Boolean(change.before?.teacher || destinations.get(change)?.teacher)
    }))
  };
}

// Explicit policy: middle-school students without an individual schedule attend the common schedule.
// Programming-only and students without a common grade are retained from the existing schedule.
function winterStudentParticipation_(student, individual, rules) {
  if (student.masterNonParticipant === '0') {
    return individual.has(student.code) ? 'individual' : 'notParticipating';
  }
  if (student.masterNonParticipant) return 'notParticipating';
  if (student.programmingOnly) return 'existing';
  if (rules[student.code] === 'excluded') return 'excluded';
  if (individual.has(student.code)) return 'individual';
  if (rules[student.code] === 'existing') return 'existing';
  return /^中[123]$/.test(String(student.grade).normalize('NFKC').trim()) ? 'common' : 'existing';
}

// Original row coordinates remain stable throughout planning; every insert is two rows or a multiple.
function winterExpandedRow_(sheetId, row, expansions) {
  return row + expansions.filter(x => x.sheetId === sheetId && x.at <= row).reduce((n,x) => n+x.rowCount+(x.addSummary ? 1 : 0),0);
}

function winterExpandedFormula_(formula, sheetId, expansions) {
  // The daily totals use both ordinary A1 ranges and literal A1 ranges inside INDIRECT.
  // Sheets updates ordinary references, but not string literals. Rewrite both from originals.
  return formula.replace(/(\$?[A-Z]{1,2}\$?)(\d+):(\$?[A-Z]{1,2}\$?)(\d+)/g,
    (_,a,first,b,last) => a+winterExpandedRow_(sheetId,Number(first),expansions)+':'+b+winterExpandedRow_(sheetId,Number(last),expansions));
}

const WINTER_EARLY_INDIVIDUAL_DATES = ['2026-12-15','2026-12-16','2026-12-17','2026-12-18','2026-12-19'];
const WINTER_EXTRA_INDIVIDUAL_DATES = [...WINTER_EARLY_INDIVIDUAL_DATES,'2027-01-05'];

function winterStudentOutputDate_(label) {
  const match = String(label ?? '').normalize('NFKC').match(/^12\/(1[5-9])(?:\s|\(|$)/);
  return match ? '2026/12/' + match[1] : winterDate_(label);
}

function winterOpenSlotIndexes_(school, date) {
  if (date === '2026-12-20' && school === '神領' || date === '2027-01-04' && school === '大手町') return [];
  if (date === '2026-12-21' || school === '大手町' && date === '2027-01-05') return [3,4,5];
  if (WINTER_EARLY_INDIVIDUAL_DATES.includes(date)) return [0,1,2,3,4,5];
  if (date >= '2026-12-20' && date <= '2026-12-28' || date === '2027-01-04' || date === '2027-01-05') return [0,1,2,3,4,5];
  return [];
}

// Find an insertion boundary inside each existing date block without splitting any merged cell.
function winterExpansionLayouts_(school, sheetId, values, formulas, ranges, groups, slots, times, requestedDates = [], maxRows = values.length, teacherSlots) {
  const layouts = [];
  const days = [];
  for (let i=1;i<values.length;i++) {
    const next = winterStudentOutputDate_(values[i][0]);
    if (next) days.push({date:next.replaceAll('/','-'), start:i+1});
  }
  const existingDates = new Set(days.map(day => day.date));
  const missingDates = [...new Set(requestedDates)].filter(date => !existingDates.has(date)).sort();
  const allDays = days.map(({date,start},i) => ({date,start,end:(days[i+1]?.start || values.length+1)-1}));
  for (const date of missingDates) {
    const next = days.find(day => day.date > date);
    const at = next?.start || values.length+1;
    allDays.push({date,start:at,end:at,newDay:true});
  }
  const cutsMerge = at => ranges.some(r => r.row<at && r.row+r.rows>at);
  for (const {date,start,end,newDay} of allDays) {
    const indexes = teacherSlots ? teacherSlots.get(date) || [] : winterOpenSlotIndexes_(school,date);
    if (!indexes.length) continue;
    const summary = values.findIndex((row,j) => j>=start && j<end && (/^本日の授業数/.test(row[0]) || formulas[j][0]))+1;
    let at = newDay ? start : summary || end;
    while (!newDay && at>start && cutsMerge(at)) at--;
    // A compact day can have a teacher merge that spans its two rows, including the
    // summary row. Append at the date boundary and relocate the compact summary.
    const compactSummary = summary === start+1 && formulas[summary-1][0] &&
      !ranges.some(r => r.column <= 2 && r.row <= summary && r.row+r.rows > summary);
    const relocateSummary = !newDay && at<=start && compactSummary ? summary : 0;
    if (relocateSummary) at = end+1;
    if (cutsMerge(at) || (!newDay && !relocateSummary && (at<=start || at>end))) continue;
    const templates = [];
    for (let k=0;k<times.length;k++) {
      const candidates = groups.filter(g => g.school===school && g.slot===k &&
        (teacherSlots || slots.some(s => s.row===g.row && s.time===times[k] && s.label && s.subject && s.editable)));
      const sameDay = candidates.filter(g => g.date.replaceAll('/','-')===date);
      const same = sameDay.find(g=>g.row>start+1 && g.row+1<at) || sameDay[0];
      const donor = same || candidates[0];
      if (indexes.includes(k) && donor) templates.push({slot:k,row:donor.row,pair:true});
    }
    const available = teacherSlots ? indexes : indexes.filter(k => templates.some(t => t.slot===k && t.pair));
    if (!available.length) continue;
    layouts.push({school,sheetId,date,at,slotIndexes:available,times:available.map(k=>times[k]),templates,
      maxRows,start,summaryRow:summary,newDay:Boolean(newDay),relocateSummary,addSummary:Boolean(newDay || relocateSummary),
      summaryFormulas:relocateSummary ? formulas[relocateSummary-1].slice(0,2) : [],
      clearPlaceholder:!teacherSlots && !newDay && values[start-1][2] === '授業予定なし' && !formulas[start-1][2] ? start : 0});
  }
  return layouts;
}

// 同じスクリプトロックで講師の一括転記と生徒の反映を直列化する。
function readWinterStudentChanges_(mode, selection) {
  const { ss, roster, sources, norm } = readWinterStudentInputs_();
  const schools = selection === 'both' ? Object.keys(WINTER_SHEETS) : [selection];
  const rawRules = PropertiesService.getScriptProperties().getProperty('SEASON_STUDENT_WINTER_2026_RULES');
  const rules = rawRules ? JSON.parse(rawRules) : {};
  if (!rules || Array.isArray(rules) || typeof rules !== 'object' ||
      Object.entries(rules).some(([code, rule]) => !/^\d+$/.test(code) || !['common','existing','excluded'].includes(rule))) {
    throw new Error('生徒時間割の参加区分設定が不正です。');
  }
  const groups = winterRead_(ss,schools).groups;
  const slots = [], current = [], proposed = [], warnings = [], notCreated = [], teachers = [], outputSignature = [], layouts = [], formulaCells = [];
  for (const school of schools) {
    const sheet = ss.getSheetByName(WINTER_SHEETS[school]);
    const data = sheet.getRange(1, 1, sheet.getLastRow(), 26);
    const values = data.getDisplayValues(), formulas = data.getFormulas();
    const merged = new Set(), mergeRanges = [];
    for (const range of data.getMergedRanges()) {
      mergeRanges.push({row:range.getRow(),rows:range.getNumRows(),column:range.getColumn(),columns:range.getNumColumns()});
      for (let row = range.getRow(); row < range.getRow() + range.getNumRows(); row++) {
        for (let col = range.getColumn(); col < range.getColumn() + range.getNumColumns(); col++) merged.add(row + '|' + col);
      }
    }
    const byRow = new Map();
    for (const group of groups.filter(group => group.school === school)) {
      byRow.set(group.row + '|' + group.slot, group);
      byRow.set((group.row + 1) + '|' + group.slot, group);
      if (group.existing && !group.formula) teachers.push({
        sheetId:sheet.getSheetId(), row:group.row, column:group.col, value:group.existing
      });
    }
    const eligible = roster.filter(student => student.school === school);
    const individual = new Set(sources.filter(source => source.code).map(source => source.code));
    for (const student of eligible) {
      if (student.masterNonParticipant === undefined) {
        warnings.push(school + ' ' + student.code + ' 生徒マスタのB列を確認できません。');
      } else if (student.masterNonParticipant === '0' && !individual.has(student.code)) {
        notCreated.push(school + ' ' + student.code + ' ' + student.name + ' — B列が0で個別時間割が未登録');
      } else if (student.masterNonParticipant === '空欄') {
        notCreated.push(school + ' ' + student.code + ' ' + student.name + ' — 生徒マスタのB列が' +
          student.masterNonParticipant + 'のため作成対象外');
      }
    }
    const participation = new Map(eligible.map(student => [
      student.code, student.masterNonParticipant === undefined ? 'unmatched' : winterStudentParticipation_(student,individual,rules)
    ]));
    const managed = new Set(eligible.filter(student => ['individual','common'].includes(participation.get(student.code))).map(student => student.code));
    const byName = new Map();
    for (const student of eligible) {
      const key = norm(student.name) + '|' + norm(student.grade);
      if (byName.has(key)) throw new Error('同姓同名・同学年のため識別できません。');
      byName.set(key, student);
    }
    const activeRoster = eligible.filter(student => managed.has(student.code));
    const retained = new Set();
    const gradeByCode = new Map(eligible.map(student => [student.code, student.grade]));
    const closedDates = [school === '神領' ? '2026-12-20' : '2027-01-04'];
    const plan = planSeasonStudentTimetable(activeRoster, sources, {
      school, start:'2026-12-20', end:'2027-01-04', extraIndividualDates:WINTER_EXTRA_INDIVIDUAL_DATES, closedDates
    });
    for (const lesson of plan.lessons) proposed.push({...lesson, grade:gradeByCode.get(lesson.code)});
    for (const issue of plan.errors) warnings.push(school + ' ' + issue.code + ' ' + issue.reason);
    const dates = [];
    const lessonRows = [];
    let date = '';
    let insideDay = false;
    for (const [index,row] of values.entries()) {
      const next = winterStudentOutputDate_(row[0]);
      if (next) {
        date = next.replaceAll('/', '-');
        insideDay = true;
      }
      if (/^(授業\s*\d|本日の授業数)/.test(row[0]) || formulas[index][0]) insideDay = false;
      dates[index] = date;
      lessonRows[index] = insideDay;
    }
    // The lecturer transfer serves the regular winter dates. Read the early merged
    // teacher cells here for the individual student changes.
    for (const merge of mergeRanges) {
      const earlyDate = dates[merge.row-1];
      const slot = (merge.column-5)/4;
      if (!WINTER_EARLY_INDIVIDUAL_DATES.includes(earlyDate) || dates[merge.row]!==earlyDate ||
          !lessonRows[merge.row-1] || !lessonRows[merge.row] ||
          merge.rows!==2 || merge.columns!==1 || !Number.isInteger(slot) || slot<0 || slot>=WINTER_SLOTS.length ||
          byRow.has(merge.row+'|'+slot)) continue;
      const group = {school,date:earlyDate.replaceAll('-','/'),slot,row:merge.row,col:merge.column,
        existing:values[merge.row-1][merge.column-1],formula:formulas[merge.row-1][merge.column-1]};
      groups.push(group);
      byRow.set(merge.row+'|'+slot, group);
      byRow.set((merge.row+1)+'|'+slot, group);
    }
    for (const [index, row] of values.entries()) {
      date = dates[index];
      if (!date || date < WINTER_EARLY_INDIVIDUAL_DATES[0] || date > '2027-01-05' || closedDates.includes(date)) continue;
      for (const [slotIndex, time] of WINTER_SLOTS.entries()) {
        const column = 3 + 4 * slotIndex;
        const group = byRow.get((index + 1) + '|' + slotIndex);
        const label = row[column - 1] || '', subject = row[column] || '';
        const formula = formulas[index][column - 1] || formulas[index][column];
        const editable = !formula && !merged.has((index + 1) + '|' + column) && !merged.has((index + 1) + '|' + (column + 1));
        const writable = lessonRows[index] && Boolean(group) && editable && winterOpenSlotIndexes_(school,date).includes(slotIndex);
        const slot = { school, date, time, sheetId:sheet.getSheetId(), row:index + 1, column, label, subject,
          writable, editable, teacher:group?.existing || group?.formula || row[column + 1] || '' };
        slots.push(slot);
        const nameGrade = norm(label).match(/^(.+?)\(([中小高]\d)\)$/);
        if (!nameGrade || !subject) continue;
        const student = byName.get(nameGrade[1] + '|' + nameGrade[2]);
        if (!student) {
          if (mode === 'create') warnings.push(school + ' ' + date + ' ' + time + ' 在籍マスターとの照合が必要な既存授業');
          continue;
        }
        if (['notParticipating','unmatched'].includes(participation.get(student.code))) continue;
        const candidate = plan.lessons.find(lesson => lesson.code === student.code &&
          lesson.date === date && lesson.time === time);
        if (student.masterNonParticipant !== '0' && rules[student.code] !== 'excluded' && /プロ|入試特訓|申込者未確認/.test(norm(subject)) &&
            norm(candidate?.subject) !== norm(subject)) {
          if (candidate) warnings.push(school + ' ' + student.code + ' ' + date + ' ' + time + ' 特別授業と重複しています。');
          retained.add(student.code);
          continue;
        }
        if (participation.get(student.code) === 'existing') {
          retained.add(student.code);
          continue;
        }
        if (WINTER_EXTRA_INDIVIDUAL_DATES.includes(date) && !individual.has(student.code)) continue;
        if (mode === 'create' || managed.has(student.code)) current.push({...slot, code:student.code, name:student.name});

      }
    }
    if (mode === 'create') {
      for (const student of eligible) {
        if (participation.get(student.code) === 'existing' && !retained.has(student.code)) {
          warnings.push(school + ' ' + student.code + ' 引き継ぐ通常・特別授業が全体時間割にありません。');
        }
      }
    }
    layouts.push(...winterExpansionLayouts_(school,sheet.getSheetId(),values,formulas,mergeRanges,groups,slots.filter(s=>s.school===school),WINTER_SLOTS,plan.lessons.map(l=>l.date),sheet.getMaxRows()));
    for (let r=0;r<formulas.length;r++) for (let c=0;c<formulas[r].length;c++) if (formulas[r][c]) formulaCells.push({sheetId:sheet.getSheetId(),row:r+1,column:c+1,formula:formulas[r][c]});
    outputSignature.push([school, values, formulas, [...merged]]);
  }
  const placed = placeSeasonStudentChanges_(compareSeasonStudentTimetable(current, proposed), slots, mode === 'create', layouts);
  const teacherClears = mode === 'create' ? teachers : [];
  const summary = {
    students:new Set(proposed.map(lesson => lesson.code)).size, lessons:proposed.length,
    added:placed.changes.filter(change => change.type === 'add').length,
    removed:placed.changes.filter(change => change.type === 'remove').length,
    moved:placed.changes.filter(change => change.type === 'move').length,
    subjects:placed.changes.filter(change => change.type === 'subject').length,
    existing:current.length, teacherClears:teacherClears.length
  };
  const signature = winterDirectHash_(JSON.stringify([outputSignature, proposed, warnings, notCreated, placed.edits, placed.expansions, teacherClears]));
  return { ss, schools, ...placed, warnings, notCreated, teacherClears, summary, signature, formulaCells };
}

function winterStudentAuth_(token) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 256) throw new Error('STEP 管理者としてログインしてください。');
  const response = UrlFetchApp.fetch('https://script.google.com/macros/s/AKfycbypkUc0MqZ07E7pZRglNPeRM56WbCcuWaLpRzi9bVFcPklHDxaaLC7GfzG6ozTGCbEX/exec', {
    method:'post', contentType:'text/plain; charset=utf-8',
    payload:JSON.stringify({action:'verifySystemPortal',systemPortalSessionToken:token}),
    muteHttpExceptions:true
  });
  let staff;
  try { staff = JSON.parse(response.getContentText()); } catch (_) {}
  if (response.getResponseCode() !== 200 || staff?.success !== true || !staff.code ||
      !['2','3','4'].includes(String(staff.permissionLevel))) throw new Error('STEP 管理者権限を確認できませんでした。');
  return String(staff.code);
}

function winterStudentPreview_(params) {
  const mode = params.studentAction, school = params.school, token = params.stepToken;
  if (!['create','update'].includes(mode) || !['both', ...Object.keys(WINTER_SHEETS)].includes(school)) {
    throw new Error('操作と校舎を選択してください。');
  }
  const staff = winterStudentAuth_(token);
  const plan = readWinterStudentChanges_(mode, school);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
  const subtitle = mode === 'create' ? '生徒時間割の新規作成' : '生徒時間割の変更反映';
  const text = Object.entries({追加:plan.summary.added,削除:plan.summary.removed,
    日時変更:plan.summary.moved,科目変更:plan.summary.subjects}).map(([label,count]) => label + ' ' + count + '件').join(' ／ ');
  const warnings = [...plan.warnings, ...plan.blocked.map(({change,reason}) => {
    const lesson = change.after || change.before;
    return lesson.name + ' ' + lesson.date + ' ' + lesson.time + ' ' + reason;
  })];
  const lessonText = lesson => lesson ? [lesson.school, lesson.name, lesson.date, lesson.time, lesson.subject].join(' ') : '—';
  const labels = { add:'追加', remove:'削除', move:'日時変更', subject:'科目変更' };
  const rows = plan.changes.map(change => '<tr><td>' + labels[change.type] + '</td><td>' +
    esc(lessonText(change.before)) + '</td><td>' + esc(lessonText(change.after)) +
    '</td><td>' + (change.teacherReview ? '<strong>担当の再確認</strong>' : '') + '</td></tr>').join('');
  const notCreated = plan.notCreated.length
    ? '<details open><summary>生徒マスタB列により作成対象外：' + plan.notCreated.length +
      '名</summary><ul><li>' + plan.notCreated.map(esc).join('</li><li>') + '</li></ul></details>'
    : '';
  const canApply = !warnings.length && Boolean(plan.edits.length || plan.teacherClears.length);
  const nonce = Utilities.getUuid();
  if (canApply) CacheService.getUserCache().put('student:' + nonce,
    JSON.stringify({mode,school,staff,token,signature:plan.signature}), 600);
  const status = warnings.length ? '以下の項目を解消すると反映できます。' : canApply ?
    '内容を確認してから反映してください。' : '変更はありません。';
  const create = mode === 'create';
  const instructions = create
    ? '選択校舎の生徒時間割を作成します。既存の講師担当欄を空欄にする予定は' + plan.summary.teacherClears + '件です。'
    : '下の一覧にある生徒時間割の差分を反映します。既存の講師担当は保持します。';
  const script = canApply ? '<script>const b=document.getElementById("apply"),s=document.getElementById("apply-status"),' +
    'ack=document.getElementById("confirm-rebuild");' +
    'if(ack)ack.onchange=()=>{b.disabled=!ack.checked;};' +
    'const idleLabel=b.textContent;' +
    'b.onclick=()=>{if(b.disabled||(ack&&!ack.checked))return;b.disabled=true;if(ack)ack.disabled=true;' +
    'b.textContent="反映中…";document.getElementById("status").hidden=true;' +
    's.style.color="";s.textContent="時間割を反映しています。";' +
    'google.script.run.withSuccessHandler(r=>{s.style.color="#14532d";s.textContent=r;b.hidden=true;})' +
    '.withFailureHandler(e=>{s.style.color="#991b1b";s.textContent="反映できませんでした。"+e.message;' +
    'if(ack)ack.disabled=false;b.disabled=false;b.textContent=idleLabel;})' +
    '.winterStudentApply(' + JSON.stringify(nonce) + ');};</script>' : '';
  const apply = canApply
    ? (create ? '<p><label><input type="checkbox" id="confirm-rebuild"> 作成内容と講師担当欄の初期化を確認しました</label></p>' : '') +
      '<p><button id="apply" type="button"' + (create ? ' disabled' : '') + '>' +
      (create ? 'バックアップして新規作成する' : '変更を反映する') + '</button></p><p id="apply-status" role="status" aria-live="polite"></p>'
    : '';
  return HtmlService.createHtmlOutput('<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<base target="_top"><title>' + subtitle + '</title><style>body{font:16px system-ui;color:#172554;margin:24px}' +
    'main{max-width:1050px;margin:auto}table{border-collapse:collapse;width:100%}td,th{padding:8px;border-bottom:1px solid #cbd5e1;text-align:left}' +
    'strong{color:#9a3412}#apply{width:100%;min-height:60px;font:700 1.2rem system-ui;background:#1d4ed8;color:white;border:0;border-radius:8px;padding:14px 20px;cursor:pointer}#apply:disabled{opacity:.55;cursor:default}#status,#apply-status{font-weight:700;white-space:pre-wrap}</style>' +
    '<main><h1>' + subtitle + '</h1><p>' + esc(plan.schools.join('・')) + '　' + plan.summary.students + '名／' + plan.summary.lessons + 'コマ</p>' +
    '<p>' + esc(instructions) + '</p><p>' + text + '</p><p>追加する時間割行：' + plan.expansions.reduce((n,x)=>n+x.rowCount+(x.addSummary ? 1 : 0),0) + '行（担当欄は2行結合）</p><p role="status" id="status">' + status + '</p>' +
    (warnings.length ? '<ul><li>' + warnings.map(esc).join('</li><li>') + '</li></ul>' : '') +
    notCreated +
    (rows ? '<table><thead><tr><th>変更</th><th>変更前</th><th>変更後</th><th>講師担当</th></tr></thead><tbody>' + rows + '</tbody></table>' : '') +
    apply +
    '<p><a href="' + WINTER_ADMIN_URL + '">管理者画面へ戻る</a></p></main>' + script + '</html>').setTitle(subtitle);
}

function winterStudentApply(nonce) {
  if (typeof nonce !== 'string' || !/^[-a-f0-9]{36}$/.test(nonce)) throw new Error('無効な確認番号です。');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const cache = CacheService.getUserCache(), key = 'student:' + nonce, raw = cache.get(key);
    if (!raw) throw new Error('確認期限が切れました。管理者画面から再実行してください。');
    const record = JSON.parse(raw);
    if (winterStudentAuth_(record.token) !== record.staff) throw new Error('STEP 管理者権限を確認できませんでした。');
    const plan = readWinterStudentChanges_(record.mode, record.school);
    if (plan.signature !== record.signature || plan.warnings.length || plan.blocked.length) {
      throw new Error('確認後に時間割が変更されました。プレビューし直してください。');
    }
    const result = writeWinterStudentChanges_(plan, record.mode, nonce);
    cache.remove(key);
    return result;
  } finally {
    lock.releaseLock();
  }
}


function winterStudentResultPage_(heading, message, applied = false) {
  const title = '生徒時間割の変更反映';
  const escape = value => String(value).replace(/[&<>"']/g, character => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[character]);
  return HtmlService.createHtmlOutput(
    '<!doctype html><html lang="ja"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><base target="_top">' +
    '<style>body{margin:0;padding:24px;background:#eef4ff;color:#17324d;font:16px system-ui,sans-serif}' +
    'main{max-width:720px;margin:auto;padding:24px;background:#fff;border-radius:16px;box-shadow:0 8px 25px #17324d20}' +
    'h1{font-size:24px}.outcome{margin:0;padding:14px 16px;border-radius:8px;background:#eef3fb;font-size:1.35rem}' +
    '.outcome.applied{background:#e7f6eb;color:#166534}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;line-height:1.7}' +
    '.return-link{box-sizing:border-box;display:flex;width:100%;min-height:60px;align-items:center;justify-content:center;' +
    'margin-top:24px;padding:12px 18px;border-radius:8px;background:#1555bc;color:#fff;font-size:1.2rem;font-weight:700;text-decoration:none}' +
    '.return-link:hover{background:#124794}.return-link:focus-visible{outline:3px solid #17324d;outline-offset:3px}</style></head>' +
    '<body><main><h1>' + title + '</h1><h2 class="outcome' + (applied ? ' applied' : '') + '">' + escape(heading) + '</h2>' +
    '<pre>' + escape(message) + '</pre><a class="return-link" href="' + WINTER_ADMIN_URL +
    '">閉じて管理画面へ</a></main></body></html>'
  ).setTitle(title);
}

function winterStudentQuickApply_(school) {
  if (!Object.hasOwn(WINTER_SHEETS,school)) throw new Error('変更を反映する校舎を選択してください。');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const plan = readWinterStudentChanges_('update',school);
    const warnings = [...plan.warnings,...plan.blocked.map(({change,reason})=>{
      const lesson = change.after || change.before;
      return [lesson.name,lesson.date,lesson.time,reason].join(' ');
    })];
    const skipped = plan.notCreated.length
      ? '\n\n生徒マスタB列により作成対象外：'+plan.notCreated.length+'名\n'+plan.notCreated.join('\n')
      : '';
    if (warnings.length) return winterStudentResultPage_('変更を反映できません',school+'校\n'+warnings.join('\n')+skipped);
    if (!plan.edits.length) return winterStudentResultPage_('更新なし',school+'校の生徒時間割に変更はありません。'+skipped);
    const result = writeWinterStudentChanges_(plan,'update',Utilities.getUuid());
    const reviews = plan.changes.filter(change=>change.teacherReview).map(change=>{
      const lesson = change.after || change.before;
      return [lesson.name,lesson.date,lesson.time,lesson.subject].join(' ');
    });
    const reviewText = '\n\n講師担当の再確認：'+reviews.length+'件'+(reviews.length?'\n'+reviews.join('\n'):'');
    return winterStudentResultPage_('✓ 反映しました',result.replace(/^✓ 変更反映完了\n/, '')+reviewText+skipped,true);
  } finally {
    lock.releaseLock();
  }
}

function writeWinterScheduleBatch_(plan, nonce, backupLabel) {
  const requests = [];
  const ids = new Set(plan.ss.getSheets().map(sheet => sheet.getSheetId()));
  const stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmmss');
  let backupId = 2000000000;
  for (const school of plan.schools) {
    while (ids.has(backupId)) backupId++;
    ids.add(backupId);
    requests.push({duplicateSheet:{
      sourceSheetId:plan.ss.getSheetByName(WINTER_SHEETS[school]).getSheetId(),
      newSheetId:backupId, newSheetName:backupLabel + '_' + school + '_' + stamp + '_' + nonce.slice(0,8)
    }}, {updateSheetProperties:{properties:{sheetId:backupId,hidden:true},fields:'hidden'}});
  }
  const update = (sheetId,row,column,value,isFormula=false) => ({
    updateCells:{
      start:{sheetId,rowIndex:row - 1,columnIndex:column - 1},
      rows:[{values:[value ? {userEnteredValue:isFormula?{formulaValue:value}:{stringValue:value}} : {}]}], fields:'userEnteredValue'
    }
  });
  const expansions = plan.expansions || [];
  const addedRows = x => x.rowCount+(x.addSummary ? 1 : 0);
  const insertedStart = x => x.at + expansions.filter(other => other.sheetId===x.sheetId &&
    (other.at<x.at || (other.at===x.at && other.date<x.date))).reduce((n,other)=>n+addedRows(other),0);
  const availableRows = new Map(expansions.map(x=>[x.sheetId,x.maxRows]));
  for (const x of [...expansions].sort((a,b)=>a.sheetId-b.sheetId || b.at-a.at || b.date.localeCompare(a.date))) {
    const maxRows = availableRows.get(x.sheetId);
    const endIndex = x.at-1+addedRows(x);
    if (x.at === maxRows+1) {
      requests.push({appendDimension:{sheetId:x.sheetId,dimension:'ROWS',length:addedRows(x)}});
      availableRows.set(x.sheetId,endIndex);
      continue;
    }
    const padding = Math.max(0,endIndex-maxRows);
    if (padding) requests.push({appendDimension:{sheetId:x.sheetId,dimension:'ROWS',length:padding}});
    requests.push({insertDimension:{range:{sheetId:x.sheetId,dimension:'ROWS',startIndex:x.at-1,endIndex},inheritFromBefore:true}});
    availableRows.set(x.sheetId,maxRows+padding+addedRows(x));
  }
  const grid = (sheetId,row,rows,col,cols) => ({sheetId,startRowIndex:row-1,endRowIndex:row-1+rows,startColumnIndex:col-1,endColumnIndex:col-1+cols});
  for (const x of expansions) {
    const first = insertedStart(x);
    if (x.clearPlaceholder) requests.push(update(x.sheetId,winterExpandedRow_(x.sheetId,x.clearPlaceholder,expansions),3,''));
    if (x.newDay) {
      const d = new Date(x.date+'T00:00:00Z');
      const weekday = '日月火水木金土'[d.getUTCDay()];
      requests.push(update(x.sheetId,first,1,(d.getUTCMonth()+1)+'/'+d.getUTCDate()+'（'+weekday+'）'),
        update(x.sheetId,first,2,weekday));
    }
    if (x.addSummary) {
      if (x.relocateSummary) {
        const oldSummary = winterExpandedRow_(x.sheetId,x.relocateSummary,expansions);
        requests.push(update(x.sheetId,oldSummary,1,''),update(x.sheetId,oldSummary,2,''));
      }
      const summary = first+x.rowCount;
      const count = (base, condition) => x.slotIndexes.map(k => {
        const col = String.fromCharCode(base+k*4);
        return 'COUNTIF('+col+first+':'+col+(summary-1)+',"'+condition+'")';
      }).join('+');
      const formula = (index, fallback) => {
        const original = x.summaryFormulas[index];
        if (!original) return fallback;
        const oldRow = winterExpandedRow_(x.sheetId,x.relocateSummary,expansions);
        return winterExpandedFormula_(original,x.sheetId,expansions)
          .replace(/(:\$?[A-Z]{1,2}\$?)(\d+)/g, (match,col,row) => Number(row)===oldRow ? col+(summary-1) : match);
      };
      requests.push(update(x.sheetId,summary,1,formula(0,'="授業 "&('+count(68,'?*')+')'),true),
        update(x.sheetId,summary,2,formula(1,'="先生 "&('+count(69,'?*')+')'),true));
    }
    for (const template of x.templates) {
      const col = 3 + template.slot*4;
      const donor = winterExpandedRow_(x.sheetId,template.row,expansions);
      for (let offset=0;offset<x.rowCount;offset+=2) {
        requests.push({copyPaste:{source:grid(x.sheetId,donor,2,col,4),destination:grid(x.sheetId,first+offset,2,col,4),pasteType:'PASTE_FORMAT',pasteOrientation:'NORMAL'}});
      }
    }
    requests.push({unmergeCells:{range:grid(x.sheetId,first,x.rowCount,3,24)}});
    for (const k of x.slotIndexes) for (let offset=0;offset<x.rowCount;offset+=2) {
      requests.push({mergeCells:{range:grid(x.sheetId,first+offset,2,5+k*4,1),mergeType:'MERGE_ALL'}});
    }
    for (const k of [0,1,2,3,4,5].filter(k=>!x.slotIndexes.includes(k))) {
      requests.push({repeatCell:{range:grid(x.sheetId,first,x.rowCount,3+k*4,4),cell:{userEnteredFormat:{backgroundColor:{red:0.72,green:0.85,blue:0.98}}},fields:'userEnteredFormat.backgroundColor'}});
    }
  }
  for (const {slot,label,subject} of plan.edits) {
    const row = slot.insertKey ? insertedStart(expansions.find(x=>x.key===slot.insertKey))+slot.row : winterExpandedRow_(slot.sheetId,slot.row,expansions);
    if (slot.label !== label) requests.push(update(slot.sheetId,row,slot.column,label));
    if (slot.subject !== subject) requests.push(update(slot.sheetId,row,slot.column + 1,subject));
  }
  for (const teacher of plan.teacherClears) requests.push(update(teacher.sheetId,winterExpandedRow_(teacher.sheetId,teacher.row,expansions),teacher.column,''));
  for (const teacher of plan.teacherWrites || []) {
    const expansion = expansions.find(x => x.key === teacher.insertKey);
    const row = expansion ? insertedStart(expansion) + teacher.row : winterExpandedRow_(teacher.sheetId,teacher.row,expansions);
    requests.push(update(teacher.sheetId,row,teacher.column,teacher.value));
  }
  for (const cell of plan.formulaCells || []) {
    if (expansions.some(x=>x.sheetId===cell.sheetId && x.relocateSummary===cell.row)) continue;
    if (cell.column>2 || !expansions.some(x=>x.sheetId===cell.sheetId)) continue;
    const expansion = expansions.find(x=>x.extendTotals && x.sheetId===cell.sheetId && x.summaryRow===cell.row);
    const formula = expansion ? cell.formula.replace(/(\$?[A-Z]{1,2}\$?)(\d+):(\$?[A-Z]{1,2}\$?)(\d+)/g,
      (_,a,first,b,last) => {
        const adjustedFirst = winterExpandedRow_(cell.sheetId,Number(first),expansions);
        const adjustedLast = Number(first)>=expansion.start && Number(last)===expansion.at-1
          ? insertedStart(expansion)+expansion.rowCount-1
          : winterExpandedRow_(cell.sheetId,Number(last),expansions);
        return a+adjustedFirst+':'+b+adjustedLast;
      }) : winterExpandedFormula_(cell.formula,cell.sheetId,expansions);
    if (formula!==cell.formula) requests.push(update(cell.sheetId,winterExpandedRow_(cell.sheetId,cell.row,expansions),cell.column,formula,true));
  }
  // Backup, row expansion, formulas and cell edits are one atomic Sheets API request.
  Sheets.Spreadsheets.batchUpdate({requests}, plan.ss.getId());
}

function writeWinterStudentChanges_(plan, mode, nonce) {
  writeWinterScheduleBatch_(plan, nonce, '生徒時間割バックアップ');
  const {students,lessons,added,removed,moved,subjects} = plan.summary;
  return (mode === 'create' ? '✓ 時間割作成完了' : '✓ 変更反映完了') + '\n' +
    plan.schools.join('・') + '校　' + students + '名／' + lessons + 'コマ　追加 ' + added + '／削除 ' + removed +
    '／日時変更 ' + moved + '／科目変更 ' + subjects + '\n' +
    Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
}
