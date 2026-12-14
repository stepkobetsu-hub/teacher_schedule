import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

test('adds merged space for all remaining teachers and extends the daily count', () => {
  const batches = [];
  const ctx = vm.createContext({
    Utilities:{formatDate:()=> '20261214_120000'},
    Sheets:{Spreadsheets:{batchUpdate:({requests})=>batches.push(...requests)}}
  });
  for (const file of ['winter_2026_timetable_transfer.gs','season_student_timetable_write.gs']) {
    vm.runInContext(readFileSync(new URL('../'+file,import.meta.url),'utf8'),ctx);
  }
  const school='大手町', date='2026/12/20', sheetId=1;
  const sh={getSheetId:()=>sheetId,getMaxRows:()=>30};
  const groups=[{school,date,slot:2,row:2,col:13,existing:'既存 講師',formula:'',students:1,sh}];
  const names=new Map([['9001','既存 講師'],['9002','追加 講師'],['9003','別の 講師'],['9004','条件付き 講師']]);
  const input={names,map:new Map([[school+'|'+date+'|2',new Map([...names].map(([code,name])=>[
    code,{code,name,value:code==='9004'?'△':'○'}
  ]))]])};
  const read={groups,sheets:new Map([[school,{
    sh,values:[[],['12/20（日）'],[],['授業 1','先生 1']],
    formulas:[[],[],[],['="授業 "&COUNTA(D2:D3)','="先生 "&COUNTA(INDIRECT("M2:M3"))']],
    ranges:[{row:2,rows:2,column:13}]
  }]])};
  const planned=ctx.winterTeacherOverflowPlan_(input,read,ctx.winterDirectPlan_(input,groups,false,false,school),false,school);
  assert.equal(planned.changes.length,2);
  assert.equal(planned.expansions[0].rowCount,4);
  assert.equal(planned.expansions[0].at,4);
  const teacherWrites=planned.changes.map(g=>({sheetId,row:g.row,column:g.col,value:g.name,insertKey:g.insertKey}));
  ctx.writeWinterScheduleBatch_({ss:{getSheets:()=>[sh],getSheetByName:()=>sh,getId:()=> 'test'},schools:[school],
    expansions:planned.expansions,edits:[],teacherClears:[],teacherWrites,formulaCells:planned.formulaCells},'test-nonce','backup');
  assert.equal(batches.filter(r=>r.mergeCells).length,2);
  const edits=batches.filter(r=>r.updateCells).map(r=>r.updateCells);
  assert.ok(edits.some(r=>r.start.rowIndex===3 && r.start.columnIndex===12 && r.rows[0].values[0].userEnteredValue.stringValue==='追加 講師'));
  assert.ok(edits.some(r=>r.start.rowIndex===5 && r.start.columnIndex===12 && r.rows[0].values[0].userEnteredValue.stringValue==='別の 講師'));
  assert.ok(edits.some(r=>r.rows[0].values[0].userEnteredValue.formulaValue?.includes('INDIRECT("M2:M7")')));
  const assigned=[...groups,...planned.changes.map((g,i)=>({...g,row:4+i*2,existing:g.name,formula:''}))];
  const again=ctx.winterTeacherOverflowPlan_(input,{...read,groups:assigned},
    ctx.winterDirectPlan_(input,assigned,false,false,school),false,school);
  assert.equal(again.expansions.length,0);
  assert.equal(again.changes.length,0);
});
