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
