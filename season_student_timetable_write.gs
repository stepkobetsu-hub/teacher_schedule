// Build changes for verified student cells. Slots represent writable pairs in the existing layout.
function placeSeasonStudentChanges_(changes, slots, replace) {
  const slotKey = slot => [slot.school, slot.date, slot.time].join('|');
  const cellKey = slot => [slot.school, slot.row, slot.column].join('|');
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
    if (!before.writable) {
      blocked.push({ change, reason:'生徒・科目欄の結合、数式または担当枠を確認してください。' });
      continue;
    }
    if (change.type === 'subject') {
      destinations.set(change, before);
      edits.set(cellKey(before), { slot:before, label:before.label, subject:change.after.subject });
      continue;
    }
    edits.set(cellKey(before), { slot:before, label:'', subject:'' });
    enqueue(before);
  }
  for (const available of openings.values()) {
    available.sort((a,b) => Number(Boolean(a.teacher)) - Number(Boolean(b.teacher)) || a.row - b.row);
  }
  for (const change of changes) {
    if (!change.after || change.type === 'subject') continue;
    if (change.before && !change.before.writable) continue;
    const slot = openings.get(slotKey(change.after))?.shift();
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
    edits:[...edits.values()].filter(({slot,label,subject}) => slot.label !== label || slot.subject !== subject),
    blocked,
    changes:changes.map(change => ({
      ...change,
      teacherReview:!replace && Boolean(change.before?.teacher || destinations.get(change)?.teacher)
    }))
  };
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
  const groups = winterRead_(ss).groups;
  const slots = [], current = [], proposed = [], warnings = [], teachers = [], outputSignature = [];
  for (const school of schools) {
    const sheet = ss.getSheetByName(WINTER_SHEETS[school]);
    const data = sheet.getRange(1, 1, sheet.getLastRow(), 26);
    const values = data.getDisplayValues(), formulas = data.getFormulas();
    const merged = new Set();
    for (const range of data.getMergedRanges()) {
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
    const managed = new Set(eligible.filter(student =>
      rules[student.code] !== 'excluded' && (individual.has(student.code) || rules[student.code] === 'common')
    ).map(student => student.code));
    const byName = new Map();
    for (const student of eligible) {
      const key = norm(student.name) + '|' + norm(student.grade);
      if (byName.has(key)) throw new Error('同姓同名・同学年のため識別できません。');
      byName.set(key, student);
    }
    const activeRoster = eligible.filter(student => managed.has(student.code));
    const retained = new Set();
    if (mode === 'create') {
      for (const student of eligible) {
        if (!managed.has(student.code) && !rules[student.code]) {
          warnings.push(school + ' ' + student.code + ' 講習参加区分を確認してください。');
        }
      }
    }
    const gradeByCode = new Map(eligible.map(student => [student.code, student.grade]));
    const closedDates = [school === '神領' ? '2026-12-20' : '2027-01-04'];
    const plan = planSeasonStudentTimetable(activeRoster, sources, {
      school, start:'2026-12-20', end:'2027-01-04', extraIndividualDates:['2027-01-05'], closedDates
    });
    for (const lesson of plan.lessons) proposed.push({...lesson, grade:gradeByCode.get(lesson.code)});
    for (const issue of plan.errors) warnings.push(school + ' ' + issue.code + ' ' + issue.reason);
    const dates = [];
    const lessonRows = [];
    let date = '';
    let insideDay = false;
    for (const [index,row] of values.entries()) {
      const next = winterDate_(row[0]);
      if (next) {
        date = next.replaceAll('/', '-');
        insideDay = true;
      }
      if (/^(授業\s*\d|本日の授業数)/.test(row[0]) || formulas[index][0]) insideDay = false;
      dates[index] = date;
      lessonRows[index] = insideDay;
    }
    for (const [index, row] of values.entries()) {
      date = dates[index];
      if (!date || date < '2026-12-20' || date > '2027-01-05' || closedDates.includes(date)) continue;
      for (const [slotIndex, time] of WINTER_SLOTS.entries()) {
        const column = 3 + 4 * slotIndex;
        const group = byRow.get((index + 1) + '|' + slotIndex);
        const label = row[column - 1] || '', subject = row[column] || '';
        const formula = formulas[index][column - 1] || formulas[index][column];
        const writable = lessonRows[index] && Boolean(group) && !formula &&
          !merged.has((index + 1) + '|' + column) && !merged.has((index + 1) + '|' + (column + 1));
        const slot = { school, date, time, sheetId:sheet.getSheetId(), row:index + 1, column, label, subject,
          writable, teacher:group?.existing || group?.formula || row[column + 1] || '' };
        slots.push(slot);
        const nameGrade = norm(label).match(/^(.+?)\(([中小高]\d)\)$/);
        if (!nameGrade || !subject) continue;
        const student = byName.get(nameGrade[1] + '|' + nameGrade[2]);
        if (!student) {
          if (mode === 'create') warnings.push(school + ' ' + date + ' ' + time + ' 在籍マスターとの照合が必要な既存授業');
          continue;
        }
        const candidate = plan.lessons.find(lesson => lesson.code === student.code &&
          lesson.date === date && lesson.time === time);
        if (rules[student.code] !== 'excluded' && /プロ|入試特訓|申込者未確認/.test(norm(subject)) &&
            norm(candidate?.subject) !== norm(subject)) {
          if (candidate) warnings.push(school + ' ' + student.code + ' ' + date + ' ' + time + ' 特別授業と重複しています。');
          retained.add(student.code);
          continue;
        }
        if (mode === 'create' && rules[student.code] === 'existing' && !managed.has(student.code)) {
          retained.add(student.code);
          continue;
        }
        if (date === '2027-01-05' && !individual.has(student.code)) continue;
        if (mode === 'create' || managed.has(student.code)) current.push({...slot, code:student.code, name:student.name});

      }
    }
    if (mode === 'create') {
      for (const student of eligible) {
        if (rules[student.code] === 'existing' && !managed.has(student.code) && !retained.has(student.code)) {
          warnings.push(school + ' ' + student.code + ' 引き継ぐ通常・特別授業が全体時間割にありません。');
        }
      }
    }
    outputSignature.push([school, values, formulas, [...merged]]);
  }
  const placed = placeSeasonStudentChanges_(compareSeasonStudentTimetable(current, proposed), slots, mode === 'create');
  const teacherClears = mode === 'create' ? teachers : [];
  const summary = {
    students:new Set(proposed.map(lesson => lesson.code)).size, lessons:proposed.length,
    added:placed.changes.filter(change => change.type === 'add').length,
    removed:placed.changes.filter(change => change.type === 'remove').length,
    moved:placed.changes.filter(change => change.type === 'move').length,
    subjects:placed.changes.filter(change => change.type === 'subject').length,
    existing:current.length, teacherClears:teacherClears.length
  };
  const signature = winterDirectHash_(JSON.stringify([outputSignature, proposed, warnings, placed.edits, teacherClears]));
  return { ss, schools, ...placed, warnings, teacherClears, summary, signature };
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
  const canApply = !warnings.length && Boolean(plan.edits.length || plan.teacherClears.length);
  const nonce = Utilities.getUuid();
  if (canApply) CacheService.getUserCache().put('student:' + nonce,
    JSON.stringify({mode,school,staff,token,signature:plan.signature}), 600);
  const status = warnings.length ? '以下の項目を解消すると反映できます。' : canApply ?
    '内容を確認してから反映してください。' : '変更はありません。';
  const script = canApply ? '<script>const b=document.querySelector("button"),s=document.querySelector("#status");' +
    'b.onclick=()=>{if(!confirm("時間割を更新しますか？"))return;b.disabled=true;s.textContent="処理中…";' +
    'google.script.run.withSuccessHandler(r=>{s.style.color="#14532d";s.textContent=r;})' +
    '.withFailureHandler(e=>{s.style.color="#991b1b";s.textContent=e.message;})' +
    '.winterStudentApply(' + JSON.stringify(nonce) + ');};</script>' : '';
  return HtmlService.createHtmlOutput('<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<base target="_top"><title>' + subtitle + '</title><style>body{font:16px system-ui;color:#172554;margin:24px}' +
    'main{max-width:1050px;margin:auto}table{border-collapse:collapse;width:100%}td,th{padding:8px;border-bottom:1px solid #cbd5e1;text-align:left}' +
    'strong{color:#9a3412}button{font:inherit;background:#1d4ed8;color:white;border:0;border-radius:6px;padding:12px 18px}#status{font-weight:700;white-space:pre-wrap}</style>' +
    '<main><h1>' + subtitle + '</h1><p>' + esc(plan.schools.join('・')) + '　' + plan.summary.students + '名／' + plan.summary.lessons + 'コマ</p>' +
    '<p>' + text + '</p><p role="status" id="status">' + status + '</p>' +
    (warnings.length ? '<ul><li>' + warnings.map(esc).join('</li><li>') + '</li></ul>' : '') +
    (rows ? '<table><thead><tr><th>変更</th><th>変更前</th><th>変更後</th><th>講師担当</th></tr></thead><tbody>' + rows + '</tbody></table>' : '') +
    (canApply ? '<p><button type="button">' + (mode === 'create' ? 'バックアップして新規作成する' : '変更を反映する') + '</button></p>' : '') +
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
    const requests = [];
    const ids = new Set(plan.ss.getSheets().map(sheet => sheet.getSheetId()));
    const stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmmss');
    let backupId = 2000000000;
    for (const school of plan.schools) {
      while (ids.has(backupId)) backupId++;
      ids.add(backupId);
      requests.push({duplicateSheet:{
        sourceSheetId:plan.ss.getSheetByName(WINTER_SHEETS[school]).getSheetId(),
        newSheetId:backupId, newSheetName:'生徒時間割バックアップ_' + school + '_' + stamp + '_' + nonce.slice(0,8)
      }}, {updateSheetProperties:{properties:{sheetId:backupId,hidden:true},fields:'hidden'}});
    }
    const update = (sheetId,row,column,value) => ({
      updateCells:{
        start:{sheetId,rowIndex:row - 1,columnIndex:column - 1},
        rows:[{values:[value ? {userEnteredValue:{stringValue:value}} : {}]}], fields:'userEnteredValue'
      }
    });
    for (const {slot,label,subject} of plan.edits) {
      if (slot.label !== label) requests.push(update(slot.sheetId,slot.row,slot.column,label));
      if (slot.subject !== subject) requests.push(update(slot.sheetId,slot.row,slot.column + 1,subject));
    }
    for (const teacher of plan.teacherClears) requests.push(update(teacher.sheetId,teacher.row,teacher.column,''));
    // Sheets batchUpdate applies backup and cell edits atomically. Only entered values change.
    Sheets.Spreadsheets.batchUpdate({requests}, plan.ss.getId());
    cache.remove(key);
    const {students,lessons,added,removed,moved,subjects} = plan.summary;
    return (record.mode === 'create' ? '✓ 時間割作成完了' : '✓ 変更反映完了') + '\n' +
      students + '名／' + lessons + 'コマ　追加 ' + added + '／削除 ' + removed +
      '／日時変更 ' + moved + '／科目変更 ' + subjects + '\n' +
      Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
  } finally {
    lock.releaseLock();
  }
}
