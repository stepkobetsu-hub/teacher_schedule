import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const context = vm.createContext({});
vm.runInContext(readFileSync(new URL('../season_student_timetable_plan.gs', import.meta.url), 'utf8'), context);
const { planSeasonStudentTimetable: plan, compareSeasonStudentTimetable: compare, discoverSeasonStudentSources: discover } = context;

test('selects a new individual timetable by normalized code and includes a configured extra date', () => {
  const student = { code:'9001', name:'テスト', school:'大手', grade:'中１', active:true };
  const source = { school:'大手町', grade:'中１', values:[['','1月5日'],['13：00-14：15','英語']] };
  const [individual] = discover([{
    name:'任意の新規シート名',
    values:[[], [], ['校名', '', '学年', '', '氏名', 'コード', '９００１'],
      ['大手町', '', '中１'], ['', '1月5日'], ['13：00-14：15', '数学']]
  }], {});
  assert.equal(individual.code, '9001');
  const result = plan([student], [source, individual], {
    school:'大手町', start:'2026-12-20', end:'2027-01-04', extraIndividualDates:['2027-01-05']
  });
  assert.equal(result.lessons.length, 1);
  assert.equal(result.lessons[0].subject, '数学');
  assert.equal(result.lessons[0].date, '2027-01-05');
  assert.equal(result.outside.length, 1);
  assert.throws(() => plan([student], [source, individual, individual], {
    school:'大手町', start:'2026-12-20', end:'2027-01-05'
  }), /重複/);
});

test('detects changes without mutating confirmed assignments and reports no change on repeat', () => {
  const base = { school:'神領', code:'9001', date:'2026-12-24', time:'13:00', subject:'英語' };
  const existing = [
    { ...base, teacher:'担当A' },
    { ...base, time:'14:20', subject:'数学', teacher:'担当B' },
    { ...base, time:'15:45', subject:'国語', teacher:'担当C' },
    { ...base, time:'17:10', subject:'理科' }
  ];
  const desired = [
    base,
    { ...base, time:'14:20', subject:'社会' },
    { ...base, time:'18:35', subject:'国語' },
    { ...base, time:'20:00', subject:'算数' }
  ];
  const changes = Array.from(compare(existing, desired));
  assert.deepEqual(changes.map(change => change.type), ['subject','move','remove','add']);
  assert.deepEqual(changes.filter(change => change.teacherReview).map(change => change.before.teacher), ['担当B','担当C']);
  assert.equal(existing[0].teacher, '担当A');
  assert.equal(compare(desired, desired).length, 0);
});
