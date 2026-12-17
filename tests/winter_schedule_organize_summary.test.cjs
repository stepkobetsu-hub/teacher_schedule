const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const context=vm.createContext({WINTER_SHEETS:{'神領':'★神領冬時間割'},WINTER_SLOTS:['13:00','14:20','15:45','17:10','18:35','20:00'],winterDirectHash_:s=>crypto.createHash('sha256').update(s).digest('hex')});
vm.runInContext(fs.readFileSync('winter_schedule_organize.gs','utf8'),context);
const v=Array.from({length:18},()=>Array(26).fill(''));
const formulas=Array.from({length:18},()=>Array(26).fill(''));
const notes=Array.from({length:18},()=>Array(26).fill(''));
const m=[];
for(let k=0;k<6;k++){
  v[0][2+4*k]=context.WINTER_SLOTS[k];
  v[0][4+4*k]='担当';
  for(const r of [1,3,5,7,9,11,13,15]){
    const col=5+4*k;
    m.push({getRow:()=>r+1,getColumn:()=>col,getNumRows:()=>2,getNumColumns:()=>1});
  }
}
v[1][0]='12/25（金）';v[1][1]='金';
v[11][0]='本日の授業数';v[11][1]='先生';
v[12][0]='30';v[12][1]='27';formulas[12][0]='=COUNTIF(P2:P13,"英語")';formulas[12][1]='=COUNTA(Q2:Q13)';
v[13][0]='12/26（土）';v[13][1]='土';
v[15][0]='本日の授業数';v[15][1]='先生';
v[16][0]='5';v[16][1]='4';formulas[16][0]='=COUNTIF(P14:P17,"英語")';
const set=(r,k,n,s,t)=>{v[r][2+4*k]=n;v[r][3+4*k]=s;if(t)v[r][4+4*k]=t;};
// 旧処理ではA・B列に集計が入る11・12行目の授業が取り残された。
set(2,3,'A（中２）','英語');set(5,3,'B（中３）','FP英語');set(12,3,'C（小５）','国語');
set(3,4,'D（中３）','FP社会');set(11,4,'E（中２）','FP国語','先生A');
set(13,3,'F（小２）','算数');set(16,3,'G（小１）','国語');
const sh={getSheetId:()=>123,getLastRow:()=>18,getRange:()=>({getDisplayValues:()=>v,getValues:()=>v,getFormulas:()=>formulas,getNotes:()=>notes,getMergedRanges:()=>m}),getConditionalFormatRules:()=>[]};
context.ss={getSheetByName:()=>sh};
const beforeAB=JSON.stringify(v.map(r=>r.slice(0,2)));
const beforeAllLessons=v.flatMap(r=>Array.from({length:6},(_,k)=>r[2+4*k]&&r[3+4*k]?[r[2+4*k],r[3+4*k]].join('|'):'')).filter(Boolean).sort();
const p=vm.runInContext("winterOrganizeReadPlan_(ss,'神領')",context);
assert.equal(p.stats.students,7);assert.equal(p.stats.teachers,1);assert(!p.edits.some(e=>e.c<2));
for(const e of p.edits)v[e.r][e.c]=e.value;
assert.deepEqual(v.slice(1,4).map(r=>r[14]),['C（小５）','A（中２）','B（中３）']);
assert.deepEqual(v.slice(1,3).map(r=>r[18]),['E（中２）','D（中３）']);
assert.equal(v[1][20],'先生A');assert.equal(v[11][18],'');assert.equal(v[12][14],'');
assert.deepEqual(v.slice(13,15).map(r=>r[14]),['G（小１）','F（小２）']);
assert.equal(JSON.stringify(v.map(r=>r.slice(0,2))),beforeAB);
const afterAllLessons=v.flatMap(r=>Array.from({length:6},(_,k)=>r[2+4*k]&&r[3+4*k]?[r[2+4*k],r[3+4*k]].join('|'):'')).filter(Boolean).sort();
assert.deepEqual(afterAllLessons,beforeAllLessons);
assert.equal(vm.runInContext("winterOrganizeReadPlan_(ss,'神領')",context).edits.length,0);
console.log('PASS: summary rows are included; student, teacher, subject, date, summary formula and lesson count preserved');
