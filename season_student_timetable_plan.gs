/** 季節講習の生徒時間割生成用・純粋関数。個人情報はソースに固定しない。
 * roster: [{code,name,school,grade,active,programmingOnly}]
 * sources: [{school,grade,code,values}] 個別はヘッダの生徒コードを指定。
 * opts: {school,start,end,closedDates,year} start/end ISO日付。
 * 戻り値はプレビュー用。書込みや講師割当はしない。
 */
function planSeasonStudentTimetable(roster,sources,opts){
  const norm=x=>String(x??'').normalize('NFKC').trim();
  const common=new Map(), individual=new Map(), errors=[], lessons=[], outside=[];
  const closed=new Set(opts.closedDates||[]);
  for(const s of sources){
    const code=norm(s.code), key=norm(s.school)+'|'+norm(s.grade);
    const map=code?individual:common, id=code?norm(s.school)+'|'+code:key;
    if(map.has(id))throw new Error('時間割の参照先が重複: '+id);
    map.set(id,s);
  }
  const seen=new Set();
  for(const student of roster){
    if(!student.active||norm(student.school)!==norm(opts.school))continue;
    const code=norm(student.code);
    if(!code||seen.has(code))throw new Error('在籍コードが不正または重複');
    seen.add(code);
    if(student.programmingOnly){errors.push({code,reason:'通常授業マスターから別途取得'});continue;}
    const own=individual.get(norm(student.school)+'|'+code);
    if(own&&(norm(own.school)!==norm(student.school)||norm(own.grade)!==norm(student.grade)))throw new Error('個別シートの校舎・学年不一致: '+code);
    const source=own||(/^中[123]$/.test(norm(student.grade))?common.get(norm(student.school)+'|'+norm(student.grade)):null);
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
        const item={code,name:student.name,date,time:time[1],subject,teacher:'',source:own?'個別':'学年共通'};
        if(date<opts.start||date>opts.end){outside.push(item);continue;}
        if(closed.has(date)){errors.push({code,date,reason:'休校日の授業'});continue;}
        const lessonKey=date+'|'+time[1]; if(lessonKeys.has(lessonKey))throw new Error('同一生徒・日時の重複: '+code+' '+lessonKey); lessonKeys.add(lessonKey); lessons.push(item);
      }
    }
  }
  return {lessons,errors,outside};
}
