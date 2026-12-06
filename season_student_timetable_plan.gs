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
