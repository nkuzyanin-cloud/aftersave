import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionDashboardData, sessionChartPoints, sessionJournalData, groupSessionDays, sessionEventKey } from '../session-model.js';

const today=20814;
const elden={id:'elden',title:'Elden Ring',steam:{appid:1245620}};
const witcher={id:'witcher',title:'The Witcher 3',steam:{appid:292030}};
const event=(game,day,minutes)=>({game,day,minutes});
const events=[
  event(elden,today,180),event(witcher,today,45),
  event(elden,today-1,90),event(witcher,today-6,30),
  event(elden,today-7,120),event(witcher,today-29,60),
  event(elden,today-30,15),event(elden,today+1,500),
  event(witcher,today-2,NaN),event(elden,today-3,0),
];
const context={events,unlocks:new Map([[sessionEventKey(events[0]),[{name:'Example'}]]])};

test('journal matches statistics period boundaries and excludes invalid rows',()=>{
  for (const period of ['7','30','90','all']) {
    const journal=sessionJournalData(context,period,{today});
    const stats=sessionDashboardData(context,period,today);
    assert.deepEqual(journal.events,stats.events);
    assert.equal(journal.events.reduce((sum,row)=>sum+row.minutes,0),stats.metrics.minutes);
  }
  assert.equal(sessionJournalData(context,'7',{today}).events.length,4);
  assert.equal(sessionJournalData(context,'30',{today}).events.length,6);
});

test('search is case-insensitive, finds localized names and supports multiple terms',()=>{
  assert.deepEqual(sessionJournalData(context,'30',{today,query:'  ELDEN ring  '}).events,[events[0],events[2],events[4]]);
  assert.deepEqual(sessionJournalData(context,'30',{today,query:'дикая охота'}).events,[events[1],events[3],events[5]]);
  assert.equal(sessionJournalData(context,'30',{today,query:'nonexistent'}).events.length,0);
});

test('daily chart drill-down works beyond the current journal period',()=>{
  const stats=sessionDashboardData(context,'90',today);
  const point=sessionChartPoints(stats,'days').find(point=>point.periodKey===today-30);
  assert.equal(point.minutes,15);
  const journal=sessionJournalData(context,'7',{today,day:point.periodKey});
  assert.deepEqual(journal.events,[events[6]]);
  assert.equal(sessionJournalData(context,'7',{today,day:today+1}).events.length,0);
});

test('grouping preserves chronological order and exact sums without double counting',()=>{
  const grouped=groupSessionDays(sessionJournalData(context,'7',{today}).events);
  assert.deepEqual(grouped.map(day=>day.day),[today,today-1,today-6]);
  assert.equal(grouped[0].minutes,225);
  assert.equal(grouped[0].events.length,2);
  assert.notEqual(sessionEventKey(events[0]),sessionEventKey(events[1]));
  assert.notEqual(sessionEventKey(events[0]),sessionEventKey(events[2]));
});

test('empty history gracefully produces empty groups',()=>{
  const empty=sessionJournalData({events:[],unlocks:new Map()},'all',{today});
  assert.equal(empty.metrics.minutes,0);
  assert.deepEqual(groupSessionDays(empty.events),[]);
});
