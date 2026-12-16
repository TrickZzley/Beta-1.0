import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {extractChangelog,makeDiscord,makePlan,record,render,requireDownloadReceipt,reserve,send} from './discord-updates.mjs';

const channel='1544747086006980699';
const webhookId='1544747086006980799';
const messageId='1544747086006980899';
const download='<#1544747006981971998>';
const secret='https://discord.com/api/webhooks/'+webhookId+'/syntheticSecret';
const begin='<!-- discord-updates:begin -->';
const end='<!-- discord-updates:end -->';
const notes=lines=>['## Änderungen',begin,...lines,end,'## Installation','https://example.com/archive'].join('\n');
const zip=Buffer.from([0x50,0x4b,3,4,0,1]);
const zipDigest=createHash('sha256').update(zip).digest('hex');
function release(version='1.1') {
  const tag='beta-test-'+version;
  return {id:1234,tag_name:tag,published_at:'2026-12-14T23:59:00Z',draft:false,prerelease:false,
    body:notes(['### Arena','- Anzeige folgt dem Portrait.','### Pets','- Fundhinweise aktualisiert.']),
    assets:['SF-Unterstuetzung-Beta-Test-'+version+'.zip','SF-Unterstuetzung-Beta-Test.zip'].map((name,index)=>
      ({id:index+1,name,size:zip.length,digest:'sha256:'+zipDigest,state:'uploaded',
        browser_download_url:'https://github.com/TrickZzley/Beta-1.0/releases/download/'+tag+'/'+name}))};
}
const githubFor=value=>({latest:async()=>value,download:async()=>zip});
const planFor=value=>makePlan({mode:'sync',github:githubFor(value)});
function memoryStore() {
  let entry;
  return {get:async()=>entry,async put(tag,state,sha) {
    if(entry?.sha!==sha) throw new Error('conflict');
    entry={state,sha:state.status};
  }};
}
const run={runId:'100',attempt:'1'};

test('Changelog filtert ausschließlich markierte öffentliche Stichpunkte',()=>{
  const text=render(release(),false);
  assert.match(text,/Beta-Test-1\.1 · 15\.12\.2026/);
  assert.match(text,/## Arena\n- Anzeige folgt dem Portrait/);
  assert.match(text,/## Pets/);
  assert.equal(text.includes(download),true);
  assert.doesNotMatch(text,/https:|Installation|@/);
});
test('Starttext nennt geprüfte Module und verlinkt den Discord-Kanal',()=>{
  const text=render(release('1.0'),true);
  assert.match(text,/15\.12\.2026/);
  assert.match(text,/Arena & Dungeon/);
  assert.match(text,/Live-Abgleich/);
  assert.equal(text.includes(download),true);
  assert.doesNotMatch(text,/https:|@/);
});
test('Fehlende, leere, doppelte und mehrdeutige Rubriken stoppen',()=>{
  for(const body of ['',notes([begin]),notes(['### Arena']),notes(['- Zeile']),notes(['### A','- Zeile','### A','- Zeile']),
    notes(['### A','Text']),notes(['### A','- Zeile',end])]) assert.throws(()=>extractChangelog(body));
});
test('Pings, direkte Links, Rohcodes und interne Angaben werden verworfen',()=>{
  for(const value of ['@everyone','@here','<@&1544747006981971998>','<#1544747006981971998>','https://example.com',
    'www.example.gg','[Text](beispiel.de)','TEST 157','0123456789abcdef','SF-Unterstuetzung-DEV','API-Key','\x60Code\x60','Text\u202e']) {
    assert.throws(()=>extractChangelog(notes(['### Arena','- '+value])));
  }
});
test('Überlange Beiträge werden vollständig abgelehnt',()=>{
  assert.throws(()=>render({...release(),body:notes(['### Arena','- '+'abc '.repeat(600)])}),/2.000/);
});
test('Latest, ZIP, Freigabe und alte Auslöser werden geprüft',async()=>{
  const latest=release();
  assert.ok(await planFor(latest));
  assert.equal(await makePlan({mode:'sync',event:release('1.0'),github:githubFor(latest),pause:async()=>{}}),null);
  for(const field of ['draft','prerelease']) {
    assert.equal(await planFor({...latest,[field]:true}),null);
    assert.equal(await makePlan({mode:'sync',event:{...latest,[field]:true},github:githubFor(latest)}),null);
  }
  assert.equal(await planFor(release('1.0')),null);
  await assert.rejects(makePlan({mode:'initialize',github:githubFor(release('1.0'))}),/bestätigten Lauf/);
  await assert.rejects(makePlan({mode:'initialize',confirmed:true,github:githubFor(latest)}),/Nur Beta/);
  await assert.rejects(planFor({...latest,assets:[]}),/ZIP|Download/);
  await assert.rejects(makePlan({mode:'sync',github:{...githubFor(latest),download:async()=>Buffer.alloc(zip.length)}}),/Download/);
});
test('Reservierung ist atomar; nach Erfolg bleiben Reruns ohne POST',async()=>{
  const store=memoryStore();
  const current=release();
  const plan=await planFor(current);
  const two=await Promise.allSettled([reserve(store,plan,run),reserve(store,plan,{...run,runId:'101'})]);
  assert.equal(two.filter(result=>result.status==='fulfilled').length,1);
  let posts=0;
  const args={store,plan,run,latest:async()=>current,
    discord:{verifyChannel:async()=>{},post:async()=>{posts++;return messageId;}}};
  assert.equal(await send(args),messageId);
  await record(store,plan,run,messageId);
  assert.equal((await store.get(plan.tag)).state.messageId,messageId);
  assert.equal(await reserve(store,plan,run),false);
  await assert.rejects(send(args),/Reservierung/);
  assert.equal(posts,1);
});
test('Unklare Zustellung und fehlgeschlagene Statusspeicherung sperren spätere Versuche',async()=>{
  const store=memoryStore();
  const current=release();
  const plan=await planFor(current);
  let posts=0;
  const args={store,plan,run,latest:async()=>current,
    discord:{verifyChannel:async()=>{},post:async()=>{posts++;throw new Error('Ambiguous');}}};
  await reserve(store,plan,run);
  await assert.rejects(send(args),/Ambiguous/);
  await assert.rejects(record({...store,put:async()=>{throw new Error('Write failed');}},plan,run,messageId),/Write failed/);
  await assert.rejects(reserve(store,plan,{...run,attempt:'2'}),/offene Reservierung/);
  await assert.rejects(send({...args,run:{...run,attempt:'2'}}),/Reservierung/);
  assert.equal(posts,1);
});
test('Änderung von Latest nach Reservierung verhindert den POST',async()=>{
  const store=memoryStore();
  const plan=await planFor(release());
  await reserve(store,plan,run);
  await assert.rejects(send({store,plan,run,latest:async()=>release('1.2'),
    discord:{verifyChannel:async()=>{},post:()=>assert.fail('kein POST')}}),/Latest/);
});
test('Discord prüft Ziel, deaktiviert Pings und quittiert exakt den Beitrag',async()=>{
  const content='Test '+download;
  const good=makeDiscord(secret,async (url,options)=>{
    if(options.method==='GET') return Response.json({type:1,id:webhookId,channel_id:channel});
    assert.equal(url.search,'?wait=true');
    assert.equal(options.redirect,'error');
    assert.deepEqual(JSON.parse(options.body),{content,allowed_mentions:{parse:[]}});
    return Response.json({id:messageId,webhook_id:webhookId,channel_id:channel,content});
  });
  await good.verifyChannel();
  assert.equal(await good.post(content),messageId);
  const wrong=makeDiscord(secret,async()=>Response.json({type:1,id:webhookId,channel_id:'1544747006981971998'}));
  await assert.rejects(wrong.verifyChannel(),/Updates-Kanal/);
  await assert.rejects(wrong.post(content),/nicht bestätigt/);
});
test('Fehler und Redirects geben keine Webhook-URL oder Token preis',async()=>{
  const failed=makeDiscord(secret,async()=>{throw new Error(secret);});
  await assert.rejects(failed.post('Test'),error=>!error.message.includes('syntheticSecret') && /keine automatische/i.test(error.message));
  const redirects=makeDiscord(secret,async()=>new Response(secret,{status:302}));
  await assert.rejects(redirects.post('Test'),error=>!error.message.includes('syntheticSecret') && /302/.test(error.message));
  assert.throws(()=>makeDiscord(secret+'\n'));
});

test('Updates require the confirmed Download message for the exact release and bytes',async()=>{
  const plan=await planFor(release());
  const proof={releaseId:1234,tag:'beta-test-1.1',digest:zipDigest,messageId:'1582191728159367178'};
  assert.doesNotThrow(()=>requireDownloadReceipt(plan,proof));
  for(const wrong of [null,{...proof,releaseId:1233},{...proof,tag:'beta-test-1.0'},
    {...proof,digest:'a'.repeat(64)},{...proof,messageId:''}]) {
    assert.throws(()=>requireDownloadReceipt(plan,wrong),/Download-Beitrag/);
  }
});
