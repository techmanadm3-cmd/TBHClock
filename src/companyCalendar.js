const {normalizeDate}=require('./attendance');
const str=v=>String(v??'').trim();
function calendarRows(raw){
  if(!['Date','Daynum','Day','PH'].every((h,i)=>str(raw[0]?.[i])===h))throw Error('DateDim columns changed. Contact IT.');
  const seen=new Set(),items=[];
  for(let i=1;i<raw.length;i++){
    const r=raw[i];if(!r.some(v=>str(v)))continue;
    const date=normalizeDate(r[0]);
    if(!date||seen.has(date))throw Error('DateDim has an invalid or duplicate date. Contact IT.');
    seen.add(date);
    const daynum=(new Date(date+'T00:00:00Z').getUTCDay()+6)%7+1;
    const holiday=str(r[3]);
    // Column D is authoritative; B and C are existing sheet array formulas.
    items.push({row:i+1,date,daynum,day:holiday?'PH':daynum===7?'SUN':'WD',holiday});
  }
  return items.sort((a,b)=>a.date.localeCompare(b.date));
}
function yearCalendar(raw,year){
  const all=calendarRows(raw);
  return {year,firstDate:all[0]?.date||'',lastDate:all.at(-1)?.date||'',years:[...new Set(all.map(r=>r.date.slice(0,4)))],items:all.filter(r=>r.date.slice(0,4)===year).map(({row,...r})=>r)};
}
function holidayChange(raw,body){
  const date=normalizeDate(body?.date);
  if(!date||body.date!==date||typeof body.holiday!=='string'||typeof body.previous!=='string')throw Error('Select a valid date and holiday name.');
  const holiday=body.holiday.trim();
  if(holiday.length>200||/[\x00-\x1f\x7f]/.test(holiday))throw Error('Holiday name must be 200 characters or fewer, on one line.');
  const r=calendarRows(raw).find(x=>x.date===date);
  if(!r)throw Error('This date has not been created in DateDim.');
  if(r.holiday!==body.previous)throw Error('This holiday was changed. Refresh and try again.');
  return {row:r.row,holiday};
}
module.exports={calendarRows,yearCalendar,holidayChange};
