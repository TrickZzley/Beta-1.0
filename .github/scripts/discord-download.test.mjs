import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {downloadLink,makeDiscord,previousVersion,render,run,verifyLatest} from './discord-download.mjs';

const zip=Buffer.from([0x50,0x4b,3,4,0,1,2,3,4]);
const digest=createHash('sha256').update(zip).digest('hex');
const messageId='123456789012345678';
const hookId='234567890123456789';
const base='https://github.com/TrickZzley/Beta-1.0/releases';
function release(version='1.2',id=12,time='2026-12-16T23:26:01Z') {
  const tag='beta-test-'+version;
  const assets=['SF-Unterstuetzung-Beta-Test-'+version+'.zip','SF-Unterstuetzung-Beta-Test.zip'].map((name,index)=>({
    id:id*2+index,name,size:zip.length,state:'uploaded',digest:'sha256:'+digest,browser_download_url:base+'/download/'+tag+'/'+name
  }));
  return {id,tag_name:tag,draft:false,prerelease:false,published_at:time,assets};
}
const older=release('1.1',11,'2026-12-15T23:00:00Z');
const current=release();
const previousFields={version:'1.1',previous:'–',updated:'16.12.2026'};
const fields={version:'1.2',previous:'1.1',updated:'17.12.2026'};
function fixture({message=render(previousFields),latest=current,mode='sync'}={}) {
  const writes=[],counts={downloads:0,gets:0,checks:0};
  const github={
    latest:async()=>latest,list:async()=>[current,older,{tag_name:'v1.2',draft:false,prerelease:false}],
    download:async()=>{counts.downloads++;return zip;},assertFirstInitialization:async()=>{counts.checks++;}
  };
  const discord={
    get:async()=>{counts.gets++;return{content:message};},
    patch:async(id,body)=>{writes.push({method:'PATCH',id,body});},
    post:async body=>{writes.push({method:'POST',body});return {id:messageId};}
  };
  return {options:{mode,id:messageId,confirmed:false,github,discord,pause:async()=>{}},writes,counts};
}

test('dry-run verifies bytes and Vienna dates without Discord calls',async()=>{
  const {options,counts,writes}=fixture({mode:'dry-run'});
  options.discord=null;
  assert.deepEqual(await run(options),{status:'verified',...fields});
  assert.equal(counts.downloads,2);
  assert.equal(counts.gets,0);
  assert.deepEqual(writes,[]);
});

test('initialize is authorized once, uses the current layout and suppresses mentions',async()=>{
  const {options,counts,writes}=fixture({mode:'initialize'});
  await assert.rejects(run(options),/Bestätigung/);
  options.id='';
  options.confirmed=true;
  const result=await run(options);
  assert.deepEqual(result,{status:'initialized',id:messageId});
  assert.equal(counts.checks,1);
  assert.equal(writes.length,1);
  assert.equal(writes[0].method,'POST');
  assert.equal(writes[0].body.content,render(fields));
  assert.deepEqual(writes[0].body.allowed_mentions,{parse:[]});
  options.github.assertFirstInitialization=async()=>{throw Error('bereits versucht');};
  await assert.rejects(run(options),/bereits versucht/);
  assert.equal(writes.length,1);
});

test('sync changes exactly three fields and uses PATCH on the single configured ID',async()=>{
  const {options,writes}=fixture();
  const outcome=await run(options);
  assert.equal(outcome.status,'updated');
  assert.equal(outcome.id,messageId);
  assert.equal(outcome.proof.messageId,messageId);
  assert.equal(outcome.proof.tag,'beta-test-1.2');
  assert.equal(writes.length,1);
  assert.equal(writes[0].method,'PATCH');
  assert.equal(writes[0].id,messageId);
  assert.deepEqual(writes[0].body.allowed_mentions,{parse:[]});
  const old=render(previousFields).split('\n');
  const next=writes[0].body.content.split('\n');
  assert.deepEqual(old.filter((line,i)=>line!==next[i]).map(line=>line.split(':')[0]),[
    '**Aktuelle Beta-Version','**Vorherige Beta-Version','**Letztes Update'
  ]);
  assert.ok(writes[0].body.content.includes(downloadLink));
});

test('unchanged message is idempotent and newer posted versions cannot be downgraded',async()=>{
  const unchanged=fixture({message:render(fields)});
  assert.equal((await run(unchanged.options)).status,'unchanged');
  assert.deepEqual(unchanged.writes,[]);
  const newer=fixture({message:render({...fields,version:'1.3'})});
  assert.equal((await run(newer.options)).status,'would-downgrade');
  assert.deepEqual(newer.writes,[]);
});

test('missing ID, deleted message, changed text and duplicate fields never post or patch',async()=>{
  const missing=fixture();
  missing.options.id='';
  await assert.rejects(run(missing.options),/ID fehlt/);
  const deleted=fixture();
  deleted.options.discord.get=async()=>{throw Error('Discord GET fehlgeschlagen (HTTP 404).');};
  await assert.rejects(run(deleted.options),/404/);
  const changed=fixture({message:render(previousFields).replace('1544747036908326952','1544747036908326000')});
  await assert.rejects(run(changed.options),/statische Inhalt/);
  const duplicate=fixture({message:render(previousFields)+'\n'+render(previousFields).split('\n')[7]});
  await assert.rejects(run(duplicate.options),/Feldformat/);
  for(const sample of [missing,deleted,changed,duplicate]) assert.deepEqual(sample.writes,[]);
});

test('release events wait briefly for Latest but skip a superseded release',async()=>{
  const {options,writes}=fixture();
  options.event=older;
  assert.equal((await run(options)).status,'superseded-event');
  assert.deepEqual(writes,[]);
  options.event=current;
  let loads=0;
  options.github.latest=async()=>++loads===1?older:current;
  assert.equal((await run(options)).status,'updated');
  assert.equal(writes.length,1);
});

test('a Latest replacement during GET leaves the message unchanged',async()=>{
  const {options,writes}=fixture();
  let reads=0;
  options.github.latest=async()=>++reads===1?current:release('1.3',13,'2026-12-17T23:20:00Z');
  assert.equal((await run(options)).status,'latest-changed');
  assert.deepEqual(writes,[]);
});

test('missing alias, draft and mismatched anonymous ZIP leave Discord unchanged',async()=>{
  for(const invalid of [{...current,assets:current.assets.slice(0,1)},{...current,draft:true}]){
    const sample=fixture({latest:invalid});
    await assert.rejects(run(sample.options));
    assert.deepEqual(sample.writes,[]);
  }
  const mismatched=fixture();
  mismatched.options.github.download=async()=>Buffer.from([0x50,0x4b,3,4,1,1,2,3,4]);
  await assert.rejects(run(mismatched.options),/erwartete ZIP/);
  assert.deepEqual(mismatched.writes,[]);
});

test('without asset digests the two public downloads are hashed against each other',async()=>{
  const noDigests={...current,assets:current.assets.map(asset=>({...asset,digest:null}))};
  const visited=[];
  const verified=await verifyLatest(noDigests,async url=>{visited.push(url);return zip;});
  assert.equal(verified.digest,digest);
  assert.deepEqual(visited,[downloadLink, current.assets[0].browser_download_url]);
});

test('previous Beta ignores legacy tags and Beta 1.0 enforces the released checksum',async()=>{
  const initial=release('1.0',10,'2026-12-14T23:26:01Z');
  assert.equal(previousVersion(initial,[{tag_name:'v1.2',id:9,draft:false,prerelease:false}]),'–');
  await assert.rejects(verifyLatest(initial,async()=>zip),/freigegebene Beta 1.0/);
});

test('Discord wrapper uses wait=true and distinguishes GET, PATCH and POST',async()=>{
  const requests=[];
  const mock=makeDiscord('https://discord.com/api/webhooks/'+hookId+'/fake-token',async(url,request)=>{
    requests.push({url:url.pathname,query:url.search,method:request.method,body:request.body});
    return {ok:true,json:async()=>({webhook_id:hookId,channel_id:'1544747006981971998',id:messageId,content:request.body&&JSON.parse(request.body).content})};
  });
  const payload={content:render(fields),allowed_mentions:{parse:[]}};
  await mock.get(messageId);
  await mock.patch(messageId,payload);
  await mock.post(payload);
  assert.deepEqual(requests.map(r=>r.method),['GET','PATCH','POST']);
  assert.ok(requests[0].url.endsWith('/messages/'+messageId));
  assert.ok(requests[1].url.endsWith('/messages/'+messageId));
  assert.equal(requests[2].query,'?wait=true');
  assert.deepEqual(JSON.parse(requests[1].body).allowed_mentions,{parse:[]});
});

test('Discord wrapper rejects unauthorized URLs and does not expose a failed request URL',async()=>{
  const secret='https://discord.com/api/webhooks/'+hookId+'/fake-token';
  assert.throws(()=>makeDiscord(secret.replace('discord.com','example.com')),/Format/);
  const mock=makeDiscord(secret,async()=>{throw Error(secret);});
  await assert.rejects(mock.post({content:'probe'}),error=>error.message.includes('Keine automatische Wiederholung') &&
    !error.message.includes('fake-token'));
  const stranger=makeDiscord(secret,async()=>({ok:true,json:async()=>({webhook_id:'999999999999999999',id:messageId})}));
  await assert.rejects(stranger.get(messageId),/erwarteten Webhook-Beitrag/);
});

test('only the original download post can migrate its plain installation footer',async()=>{
  const existing=render(fields).replace('<#1544747036908326952>','#installation');
  const unrelated=fixture({message:existing});
  await assert.rejects(run(unrelated.options),/statische Inhalt/);
  assert.deepEqual(unrelated.writes,[]);
  const original=fixture({message:existing});
  original.options.id='1582191728159367178';
  const result=await run(original.options);
  assert.equal(result.status,'updated');
  assert.equal(original.writes.length,1);
  assert.equal(original.writes[0].method,'PATCH');
  assert.equal(original.writes[0].id,original.options.id);
  assert.equal(original.writes[0].body.content,render(fields));
  assert.deepEqual(original.writes[0].body.allowed_mentions,{parse:[]});
});
