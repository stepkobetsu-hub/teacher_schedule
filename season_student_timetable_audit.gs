// Apps Script エディタから実行する読み取り専用の比較。既存の転記処理と同じプロジェクトで使用。
function readWinterStudentInputs_() {
  const props = PropertiesService.getScriptProperties();
  const masterId = props.getProperty('SEASON_STUDENT_MASTER_ID');
  if (!masterId) throw new Error('SEASON_STUDENT_MASTER_ID に生徒マスターの ID を設定してください。');
  const ss = SpreadsheetApp.openById(WINTER_DIRECT_ID);
  const masterSheet = SpreadsheetApp.openById(masterId).getSheetByName('時間割マスタ');
  if (!masterSheet) throw new Error('時間割マスタがありません。');
  const rows = masterSheet.getDataRange().getDisplayValues();
  const norm = value => String(value ?? '').normalize('NFKC').replace(/\s/g, '');
  const columns = ['生徒番号', '氏名', '学年', '教室', '標準コース'].map(name => rows[1]?.indexOf(name));
  if (columns.some(column => column == null || column < 0)) throw new Error('時間割マスタの見出しを確認してください。');
  const [codeCol, nameCol, gradeCol, schoolCol, courseCol] = columns;
  const roster = rows.slice(2).filter(row => /^\d+$/.test(norm(row[codeCol]))).map(row => ({
    code:norm(row[codeCol]), name:row[nameCol], grade:row[gradeCol],
    school:norm(row[schoolCol]) === '大手' ? '大手町' : norm(row[schoolCol]),
    active:true, programmingOnly:/^プロ/.test(norm(row[courseCol]))
  }));

  const commonNames = new Set(['神領中1','神領中2','神領中3','大手中1','大手中2','大手中3']);
  const common = Object.create(null);
  const sheets = ss.getSheets().filter(sh => sh.getMaxColumns() >= 8).map(sh => {
    const name = sh.getName();
    if (commonNames.has(norm(name))) common[name] = true;
    return { name, values:sh.getRange(1, 1, Math.max(4, sh.getLastRow()), 8).getDisplayValues() };
  });
  if (Object.keys(common).length !== commonNames.size) throw new Error('学年共通時間割は6シート必要です。');
  const sources = discoverSeasonStudentSources(sheets, common);
  return { ss, roster, sources, norm };
}

function auditWinter2026StudentTimetable() {
  const { ss, roster, sources, norm } = readWinterStudentInputs_();
  const { groups } = winterRead_(ss);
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
      const day = winterDate_(row[0]);
      if (day) date = day.replaceAll('/', '-');
      if (!date) continue;
      for (const [slot, time] of WINTER_SLOTS.entries()) {
        const column = 2 + 4 * slot;
        const label = norm(row[column]).match(/^(.+?)\(([中小高]\d)\)$/);
        const subject = row[column + 1];
        if (!label || !subject) continue;
        const student = byName.get(label[1] + '|' + label[2]);
        if (!student) { unidentified++; continue; }
        existing.push({
          code:student.code, name:student.name, school, date, time, subject,
          teacher:assigned.get([school, index + 1, slot].join('|')) || row[column + 2]
        });
      }
    }

    const result = planSeasonStudentTimetable(roster, sources, {
      school, start:'2026-12-20', end:'2027-01-04', extraIndividualDates:['2027-01-05'],
      closedDates:[school === '神領' ? '2026-12-20' : '2027-01-04']
    });
    const changes = compareSeasonStudentTimetable(existing, result.lessons);
    results.push({
      school, enrolled:students.length, existing:existing.length, proposed:result.lessons.length,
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
