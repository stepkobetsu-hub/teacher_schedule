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

vm.runInContext(readFileSync(new URL('../season_student_timetable_write.gs', import.meta.url), 'utf8'), context);
const { placeSeasonStudentChanges_: place } = context;
const oldSlot = {
  school:'神領', row:5, column:3, date:'2026-12-24', time:'13:00',
  label:'テスト（中１）', subject:'数学', teacher:'担当A', writable:true
};
const newSlot = {
  ...oldSlot, row:8, date:'2026-12-25', label:'', subject:'', teacher:'担当B'
};

test('keeps both merged teacher cells out of edits and flags a move into an assigned slot', () => {
  const after = { ...newSlot, name:'テスト', grade:'中１', subject:'数学' };
  const result = place([{type:'move', before:oldSlot, after}], [oldSlot, newSlot], false);
  assert.equal(result.blocked.length, 0);
  assert.equal(result.edits.length, 2);
  assert.equal(result.edits[0].label, '');
  assert.equal(result.edits[1].label, oldSlot.label);
  assert.equal(result.changes[0].teacherReview, true);
  assert.equal(oldSlot.teacher, '担当A');
  assert.equal(newSlot.teacher, '担当B');
});

test('blocks a move if available rows are formula or template cells', () => {
  const after = { ...newSlot, name:'テスト', grade:'中１', subject:'数学' };
  const result = place([{type:'move', before:oldSlot, after}], [oldSlot, {...newSlot, writable:false}], false);
  assert.equal(result.blocked.length, 1);
});

test('prefers an empty teacher group and keeps unrelated student cells untouched', () => {
  const after = { ...newSlot, name:'テスト', grade:'中１', subject:'数学' };
  const free = { ...newSlot, row:9, teacher:'' };
  const result = place([{type:'add', after}], [oldSlot, newSlot, free], false);
  assert.equal(result.edits.length, 1);
  assert.equal(result.edits[0].slot.row, free.row);
  assert.equal(result.changes[0].teacherReview, false);
});

test('middle-school participation uses individual, then common, except programming-only', () => {
  const p = context.winterStudentParticipation_;
  const child = {code:'9001',grade:'中１'};
  assert.equal(p(child,new Set(),{}),'common');
  assert.equal(p(child,new Set(['9001']),{}),'individual');
  assert.equal(p({...child,programmingOnly:true},new Set(['9001']),{}),'existing');
  assert.equal(p({...child,grade:'小６'},new Set(),{}),'existing');
});

test('shortage expands two-row groups and shares new rows between time slots', () => {
  const after = {...newSlot,name:'テスト',grade:'中１',subject:'数学'};
  const layout = {school:after.school,date:after.date,sheetId:1,at:20,times:['13:00','14:20'],slotIndexes:[0,1],templates:[]};
  const changes = [0,1,2,3].map(i=>({type:'add',after:{...after,name:'生徒'+i,time:i===3?'14:20':'13:00'}}));
  const result = place(changes,[],false,[layout]);
  assert.equal(result.blocked.length,0);
  assert.equal(result.expansions.length,1);
  assert.equal(result.expansions[0].rowCount,4);
  assert.deepEqual(Array.from(result.edits,x=>[x.slot.row,x.slot.column]),[[0,3],[1,3],[2,3],[0,7]]);
});

test('adjusts direct and INDIRECT daily ranges while preserving the same formula', () => {
  const expansions = [{sheetId:1,at:20,rowCount:4},{sheetId:1,at:40,rowCount:2}];
  assert.equal(context.winterExpandedFormula_('=COUNTIF(INDIRECT("D10:D25"),"英語")+COUNTIF(E30:E50,"?*")',1,expansions),
    '=COUNTIF(INDIRECT("D10:D29"),"英語")+COUNTIF(E34:E56,"?*")');
  assert.equal(context.winterExpandedRow_(1,20,expansions),24);
  assert.equal(context.winterExpandedRow_(2,20,expansions),20);
});

test('backs up the destination and writes only student cell values in one batch', () => {
  const calls = [];
  const record = {mode:'update', school:'神領', staff:'staff', token:'test token', signature:'fresh'};
  const cache = {get:() => JSON.stringify(record), remove:() => calls.push('consumed')};
  const sheet = {getSheetId:() => 2026112901};
  const plan = {
    ss:{getId:() => 'workbook', getSheets:() => [sheet], getSheetByName:() => sheet},
    schools:['神領'], signature:'fresh', warnings:[], blocked:[], teacherClears:[],
    edits:[{slot:{...oldSlot, sheetId:2026112901}, label:oldSlot.label, subject:'英語'}],
    summary:{students:1, lessons:1, added:0, removed:0, moved:0, subjects:1}
  };
  Object.assign(context, {
    WINTER_SHEETS:{'神領':'神領時間割'},
    LockService:{getScriptLock:() => ({waitLock:() => {}, releaseLock:() => calls.push('released')})},
    CacheService:{getUserCache:() => cache},
    Utilities:{formatDate:() => 'test-date'},
    Sheets:{Spreadsheets:{batchUpdate:(body,id) => calls.push({body,id})}},
    winterStudentAuth_:() => 'staff',
    readWinterStudentChanges_:() => plan
  });
  const nonce = '00000000-0000-0000-0000-000000000000';
  assert.match(context.winterStudentApply(nonce), /変更反映完了/);
  const [call] = calls;
  assert.equal(call.id, 'workbook');
  const requests = call.body.requests;
  assert.equal(requests.length, 3);
  assert.equal(requests[0].duplicateSheet.sourceSheetId, 2026112901);
  assert.equal(requests[1].updateSheetProperties.properties.hidden, true);
  assert.equal(requests[2].updateCells.fields, 'userEnteredValue');
  assert.equal(requests[2].updateCells.start.columnIndex, 3);
  assert.equal(requests[2].updateCells.rows[0].values[0].userEnteredValue.stringValue, '英語');
  assert.equal(calls[1], 'consumed');

  calls.length = 0;
  plan.signature = 'changed';
  assert.throws(() => context.winterStudentApply(nonce), /プレビューし直してください/);
  assert.deepEqual(calls, ['released']);
});

test('creates capacity for a compact day and for a requested day missing from the output tab', () => {
  const values = [
    ['日付'], ['12/20（日）'], ['授業 0'], ['12/21（月）', '月', '授業予定なし'],
    ['授業 0'], ['12/22（火）'], [], [], ['授業 0']
  ];
  const formulas = values.map(value => value[0] === '授業 0' ? ['=COUNTA(P4:P5)', '=COUNTA(Q4:Q5)'] : []);
  context.winterDate_ = value => ({
    '12/20（日）':'2026/12/20', '12/21（月）':'2026/12/21', '12/22（火）':'2026/12/22'
  })[value] || '';
  const school = '大手町';
  const times = ['13:00','14:20','15:45','17:10','18:35','20:00'];
  const groups = [{school, date:'2026/12/22', slot:3, row:6}];
  const slots = [{row:6, time:'17:10', label:'テスト', subject:'英語', editable:true}];
  const layouts = context.winterExpansionLayouts_(school,1,values,formulas,[{row:4,rows:2,column:17}],
    groups,slots,times,['2027-01-04','2027-01-05'],9);
  const compact = layouts.find(layout => layout.date === '2026-12-21');
  const missing = layouts.find(layout => layout.date === '2027-01-05');
  assert.equal(compact.at, 6);
  assert.equal(compact.relocateSummary, 5);
  assert.equal(compact.clearPlaceholder, 4);
  assert.equal(compact.addSummary, true);
  assert.equal(missing.at, 10);
  assert.equal(missing.newDay, true);
  assert.equal(missing.addSummary, true);
  assert.equal(layouts.some(layout => layout.date === '2027-01-04'), false);
  const changes = [compact, missing].map(({date}) => ({type:'add',
    after:{school,date,time:'17:10',name:'テスト',grade:'中１',subject:'英語'}}));
  const plan = place(changes,[],false,layouts);
  assert.equal(plan.blocked.length, 0);
  assert.deepEqual(Array.from(plan.expansions,x=>[x.date,x.rowCount]), [['2026-12-21',2],['2027-01-05',2]]);
  assert.equal(context.winterExpandedRow_(1,6,plan.expansions),9);
});

test('matches the student master by code and uses individual lessons for zero and excludes blank', () => {
  vm.runInContext(readFileSync(new URL('../season_student_timetable_audit.gs', import.meta.url), 'utf8'), context);
  const normalize = value => String(value ?? '').normalize('NFKC').replace(/\s/g, '');
  const flags = context.winterMasterParticipation_([
    ['生徒番号','数'], [9001,0], [9002,''], ['９００３',' ０ '], [9004,1]
  ], normalize);
  const participation = context.winterStudentParticipation_;
  assert.equal(flags.get('9001'),'0');
  assert.equal(flags.get('9002'),'空欄');
  assert.equal(flags.get('9003'),'0');
  assert.equal(flags.get('9004'),'');
  assert.equal(flags.has('9005'),false);
  for (const code of ['9001','9002','9003','9004']) {
    const student = {code,grade:'中１',masterNonParticipant:flags.get(code)};
    assert.equal(participation(student,new Set([code]),{}),code==='9002'?'notParticipating':'individual');
    assert.equal(participation(student,new Set(),{}),code==='9004'?'common':'notParticipating');
  }
});

test('lists master exclusions in preview while keeping confirmation available', () => {
  Object.assign(context, {
    WINTER_SHEETS:{神領:'神領時間割'}, WINTER_ADMIN_URL:'https://example.test/',
    winterStudentAuth_:()=> 'staff',
    readWinterStudentChanges_:()=> ({
      schools:['神領'],summary:{students:1,lessons:1,added:1,removed:0,moved:0,subjects:0,teacherClears:2},
      warnings:[],blocked:[],notCreated:['神領 9001 テスト <除外> — B列が空欄のため作成対象外'],
      edits:[{}],teacherClears:[],changes:[],expansions:[],signature:'fresh'
    }),
    Utilities:{getUuid:()=> 'nonce'},
    CacheService:{getUserCache:()=> ({put:()=> {}})},
    HtmlService:{createHtmlOutput: html => ({setTitle:()=> html})}
  });
  const html = context.winterStudentPreview_({studentAction:'update',school:'神領',stepToken:'test'});
  assert.match(html,/生徒マスタB列により作成対象外：1名/);
  assert.match(html,/&lt;除外&gt;/);
  assert.match(html,/変更を反映する<\/button>/);
  assert.doesNotMatch(html,/以下の項目を解消すると反映できます/);
  assert.match(html,/既存の講師担当は保持します/);
  assert.doesNotMatch(html,/id="confirm-rebuild"/);
  const create = context.winterStudentPreview_({studentAction:'create',school:'神領',stepToken:'test'});
  assert.match(create,/講師担当欄を空欄にする予定は2件/);
  assert.match(create,/id="confirm-rebuild"/);
  assert.match(create,/id="apply" type="button" disabled/);

  for (const [page, isCreate] of [[html,false],[create,true]]) {
    const button = {disabled:isCreate,textContent:isCreate?'バックアップして新規作成する':'変更を反映する'};
    const status = {style:{}};
    const checkbox = {checked:false};
    const elements = {apply:button,status:{},'apply-status':status,'confirm-rebuild':isCreate?checkbox:null};
    let submitted = 0;
    const runner = {
      withSuccessHandler(){ return this; },
      withFailureHandler(){ return this; },
      winterStudentApply(nonce){ assert.equal(nonce,'nonce'); submitted++; }
    };
    vm.runInNewContext(page.match(/<script>([\s\S]*)<\/script>/)[1], {
      document:{getElementById:id=>elements[id]},google:{script:{run:runner}}
    });
    if (isCreate) {
      button.onclick();
      assert.equal(submitted,0);
      checkbox.checked = true;
      checkbox.onchange();
    }
    button.onclick();
    assert.equal(submitted,1);
    assert.equal(status.textContent,'時間割を反映しています。');
    assert.equal(button.textContent,'反映中…');
    assert.equal(button.disabled,true);
  }
});

test('includes an early-date move for individual schedules without generating common classes for that date', () => {
  const school = '神領';
  const student = {school,code:'9001',name:'テスト',grade:'中１',active:true};
  const other = {...student,code:'9002',name:'学年共通'};
  const values = [['','12月15日'],['17：10-18：25','数学'],['18：35-19：50','英語'],['20：00-21：15','国語']];
  const options = vm.runInContext('WINTER_EXTRA_INDIVIDUAL_DATES',context);
  const result = plan([student,other],[
    {school,grade:'中１',values},
    {school,grade:'中１',code:student.code,values}
  ],{school,start:'2026-12-20',end:'2027-01-04',extraIndividualDates:options});
  assert.deepEqual(Array.from(result.lessons,x=>[x.code,x.date,x.time]),[
    ['9001','2026-12-15','17:10'],['9001','2026-12-15','18:35'],['9001','2026-12-15','20:00']
  ]);
  assert.equal(context.winterStudentOutputDate_('12/15（火）'),'2026/12/15');
  assert.deepEqual(Array.from(context.winterOpenSlotIndexes_(school,'2026-12-15')),[0,1,2,3,4,5]);
});

test('fills F4 from a normalized G3 code and keeps configured common timetable sources shared', () => {
  vm.runInContext(readFileSync(new URL('../season_student_timetable_audit.gs', import.meta.url), 'utf8'), context);
  const values = [[],[],['校名','','学年','','氏名','コード','９００１'],['大手町','','中３']];
  const [common, individual] = discover([
    {name:'大手中３',values},
    {name:'個別',values}
  ],{'大手中３':true});
  assert.equal(common.code,'');
  assert.equal(individual.code,'9001');

  let code = '９００１';
  let name = '';
  const ranges = {
    'A3:H3':{getDisplayValues:()=>[values[2]]},
    G3:{getDisplayValue:()=>code},
    F4:{getDisplayValue:()=>name, setValue:value=>{name=value;},clearContent:()=>{name='';}}
  };
  const sheet = {getMaxColumns:()=>8,getMaxRows:()=>20,getRange:address=>ranges[address]};
  Object.assign(context,{WINTER_DIRECT_ID:'winter',winterStudentNames_:()=>new Map([['9001','テスト生徒']])});
  const event = {source:{getId:()=> 'winter'},range:{
    getRow:()=>3,getLastRow:()=>3,getColumn:()=>7,getLastColumn:()=>8,getSheet:()=>sheet
  }};
  context.winterStudentNameEdited(event);
  assert.equal(name,'テスト生徒');
  code = '';
  context.winterStudentNameEdited(event);
  assert.equal(name,'');
});

test('direct update plans once for the selected school and returns a result without a second confirmation', () => {
  const lifecycle = [];
  const plan = {edits:[{}],notCreated:['作成対象外の生徒'],changes:[],warnings:[],blocked:[]};
  Object.assign(context,{
    WINTER_SHEETS:{神領:'神領時間割',大手町:'大手町時間割'},
    LockService:{getScriptLock:()=>({waitLock:()=>lifecycle.push('lock'),releaseLock:()=>lifecycle.push('release')})},
    Utilities:{getUuid:()=> 'nonce'},
    readWinterStudentChanges_:(mode,school)=>{lifecycle.push([mode,school]);return plan;},
    writeWinterStudentChanges_:(p,mode,nonce)=>{assert.equal(p,plan);lifecycle.push([mode,nonce]);return '✓ 変更反映完了\n神領 <確認>';},
    WINTER_ADMIN_URL:'https://example.test/winter_admin.html',
    HtmlService:{createHtmlOutput:html=>({setTitle:()=>html})}
  });
  const success = context.winterStudentQuickApply_('大手町');
  assert.match(success,/<h2 class="outcome applied">✓ 反映しました<\/h2>[\s\S]*神領 &lt;確認&gt;[\s\S]*作成対象外の生徒/);
  assert.match(success,/<a class="return-link" href="https:\/\/example.test\/winter_admin.html">閉じて管理画面へ<\/a>/);
  assert.deepEqual(lifecycle,['lock',['update','大手町'],['update','nonce'],'release']);
  lifecycle.length=0;
  plan.warnings.push('警告');
  const blocked = context.winterStudentQuickApply_('神領');
  assert.match(blocked,/<h2 class="outcome">変更を反映できません<\/h2>/);
  assert.doesNotMatch(blocked,/反映しました/);
  assert.deepEqual(lifecycle,['lock',['update','神領'],'release']);
});
