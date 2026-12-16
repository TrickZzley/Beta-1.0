import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const repo = 'TrickZzley/Beta-1.0';
const api = 'https://api.github.com/repos/'+repo;
const releases = 'https://github.com/'+repo+'/releases';
const alias = 'SF-Unterstuetzung-Beta-Test.zip';
export const downloadLink = releases+'/latest/download/'+alias;
const firstPublished = '15.12.2026';
const firstSize = 381473;
const firstHash = '9c91f5138ee630e1c9da6397ba504b45bf3bf6ae20bd1a641c2586befab82449';
const ownerId = '168263188';
const initTitle = 'Discord Download (initialize)';
const dateFormat = new Intl.DateTimeFormat('de-AT',{
  timeZone:'Europe/Vienna',year:'numeric',month:'2-digit',day:'2-digit'
});
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)(?![\s\S])/;
const messagePattern = /^[1-9]\d{16,19}(?![\s\S])/;
const hashPattern = /^sha256:([a-f0-9]{64})(?![\s\S])/;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const guard = (condition,error) => {if(!condition) throw new Error(error);};
const headers = {'User-Agent':'sf-beta-discord-download','Accept':'application/vnd.github+json'};

function compareVersions(a,b) {
  const [aMajor,aMinor] = a.split('.').map(BigInt);
  const [bMajor,bMinor] = b.split('.').map(BigInt);
  return aMajor === bMajor ? (aMinor === bMinor ? 0 : aMinor < bMinor ? -1 : 1) : aMajor < bMajor ? -1 : 1;
}

function readDate(iso) {
  const timestamp = Date.parse(iso);
  guard(typeof iso === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(iso) &&
    Number.isFinite(timestamp) && timestamp >= Date.parse('2026-12-14T23:00:00Z'),'Ungültiges Beta-Veröffentlichungsdatum.');
  return timestamp;
}

function dateKey(date) {
  const [day,month,year] = date.split('.');
  const timestamp = Date.parse(year+'-'+month+'-'+day+'T00:00:00Z');
  guard(Number.isFinite(timestamp) && dateFormat.format(timestamp) === date,'Ungültiges Datum im Download-Beitrag.');
  return timestamp;
}

export function betaVersion(release) {
  const tag=release?.tag_name;
  if (typeof tag !== 'string' || !tag.startsWith('beta-test-') ||
      !versionPattern.test(tag.slice(10)) || release.draft !== false || release.prerelease !== false) return null;
  return tag.slice(10);
}

function assetsFor(release) {
  const version=betaVersion(release);
  guard(version && Number.isSafeInteger(release.id) && release.id>0 && Array.isArray(release.assets),
    'Latest ist kein veröffentlichter Beta-Test-Release.');
  const versioned='SF-Unterstuetzung-Beta-Test-'+version+'.zip';
  const assets=[versioned,alias].map(name=>{
    const candidates=release.assets.filter(asset=>asset.name===name);
    guard(candidates.length===1,'Ein versioniertes oder fest benanntes Beta-Asset fehlt.');
    const [asset]=candidates;
    guard(Number.isSafeInteger(asset.id) && asset.id>0 && asset.state==='uploaded' &&
      Number.isSafeInteger(asset.size) && asset.size>=4 && asset.size<=64*1024*1024 &&
      asset.browser_download_url===releases+'/download/'+release.tag_name+'/'+name,
    'Unerwartete GitHub-Asset-Metadaten.');
    const match=asset.digest?.match(hashPattern);
    guard(!asset.digest || match,'Ungültiger SHA-256-Eintrag der GitHub-Assets.');
    return {id:asset.id,size:asset.size,url:asset.browser_download_url,digest:match?.[1]??null};
  });
  const [original,stable]=assets;
  guard(original.size===stable.size && (!original.digest || !stable.digest || original.digest===stable.digest),
    'Die beiden Beta-Assets stimmen laut GitHub nicht überein.');
  return {version,original,stable,time:readDate(release.published_at),id:release.id};
}

export async function verifyLatest(release,download) {
  const metadata=assetsFor(release);
  const {version,original,stable}=metadata;
  const bytes=await download(downloadLink,stable.size);
  const digest=sha(bytes);
  guard(bytes.length===stable.size && bytes.subarray(0,4).equals(Buffer.from([0x50,0x4b,3,4])) &&
    (!stable.digest || digest===stable.digest) && (!original.digest || digest===original.digest),
  'Permanenter Link liefert nicht die erwartete ZIP.');
  const source=await download(original.url,original.size);
  guard(source.length===original.size && sha(source)===digest,'Die ZIP-Dateien sind nicht bytegleich.');
  if(version==='1.0') guard(stable.size===firstSize && digest===firstHash,'Die freigegebene Beta 1.0 wurde nicht bestätigt.');
  return {metadata,digest};
}

export function previousVersion(latest,releasesList) {
  const current=assetsFor(latest);
  const previous=releasesList.filter(release=>release.id!==latest.id && betaVersion(release))
    .map(assetsFor)
    .filter(candidate=>(candidate.time<current.time || (candidate.time===current.time && candidate.id<current.id)) &&
      compareVersions(candidate.version,current.version)<0)
    .sort((a,b)=>b.time-a.time || b.id-a.id)[0];
  return previous?.version ?? '–';
}

const tick = String.fromCharCode(96);
const fieldLabels = ['Aktuelle Beta-Version','Vorherige Beta-Version','Letztes Update'];
const formatField = (label,value) => '**'+label+':** '+tick+value+tick;

export function render({version,previous,updated}) {
  return [
    '# 📦 S&F Unterstützung – Download',
    '',
    'Hier findest du immer die aktuelle öffentliche Testversion von S&F Unterstützung.',
    '',
    '> Bitte verwende diese Version. Einzelne Funktionen können während der Beta-Testphase noch Fehler enthalten.',
    '',
    '## ✅ Aktuelle Version',
    formatField(fieldLabels[0],version),
    formatField(fieldLabels[1],previous),
    '**Status:** Beta-Test',
    '**Browser:** Google Chrome',
    formatField('Veröffentlichung',firstPublished),
    formatField(fieldLabels[2],updated),
    '',
    '## 📥 Download',
    '**[S&F Beta-Version herunterladen]('+downloadLink+')**',
    '',
    '## 🧩 Installation',
    'Nach dem Download findest du die vollständige Anleitung hier:',
    '➡️ **<#1544747036908326952>**'
  ].join('\n');
}

function readMessage(content) {
  guard(typeof content==='string','Download-Beitrag enthält keinen prüfbaren Text.');
  const values=fieldLabels.map(label=>{
    const prefix='**'+label+':** '+tick;
    const matches=content.split('\n').filter(line=>line.startsWith(prefix));
    guard(matches.length===1 && matches[0].endsWith(tick),'Download-Beitrag hat ein unerwartetes Feldformat.');
    return matches[0].slice(prefix.length,-1);
  });
  const [version,previous,updated]=values;
  guard(versionPattern.test(version) &&
    (previous==='–' || (versionPattern.test(previous) && compareVersions(previous,version)<0)) &&
    dateKey(updated)>=dateKey(firstPublished) &&
    content===render({version,previous,updated}),'Der statische Inhalt des Download-Beitrags weicht ab.');
  return {version,previous,updated};
}

function payload(content) {
  return {content,allowed_mentions:{parse:[]},flags:4};
}

async function currentForEvent(latest,event,pause) {
  for(let attempt=0;attempt<(event?3:1);attempt++){
    const release=await latest();
    if(!event || (release?.id===event.id && release.tag_name===event.tag_name)) return release;
    if(attempt<2) await pause(1800);
  }
  return null;
}

export async function run({mode,id,confirmed,event,github,discord,pause=delay}) {
  guard(['dry-run','initialize','sync'].includes(mode),'Unbekannter Modus.');
  if(mode==='initialize') {
    guard(confirmed===true && !id,'Initialisierung erfordert eine Bestätigung und eine leere Nachrichten-ID.');
    await github.assertFirstInitialization();
  }
  if(mode==='sync') guard(typeof id==='string' && messagePattern.test(id),'Gültige Discord-Nachrichten-ID fehlt.');
  if(event && !betaVersion(event)) return {status:'ignored-event'};
  const release=await currentForEvent(github.latest,event,pause);
  if(!release) return {status:'superseded-event'};
  const {metadata,digest}=await verifyLatest(release,github.download);
  const fields={version:metadata.version,previous:previousVersion(release,await github.list()),updated:dateFormat.format(metadata.time)};
  const content=render(fields);
  const proof={releaseId:release.id,tag:release.tag_name,digest,messageId:id};
  if(mode==='dry-run') return {status:'verified',...fields};
  if(mode==='sync') {
    const message=await discord.get(id);
    // Only the original download message may migrate from its exact plain-text footer.
    const normalized = id==='1582191728159367178' && message.content?.endsWith('\n➡️ **#installation**')
      ? message.content.slice(0,-'\n➡️ **#installation**'.length)+'\n➡️ **<#1544747036908326952>**'
      : message.content;
    const saved=readMessage(normalized);
    if(compareVersions(saved.version,fields.version)>0 || dateKey(saved.updated)>dateKey(fields.updated)) return {status:'would-downgrade'};
    if(message.content===content) return {status:'unchanged',id,proof};
  }
  const rechecked=await github.latest();
  if(!rechecked || rechecked.id!==release.id || JSON.stringify(assetsFor(rechecked))!==JSON.stringify(metadata))
    return {status:'latest-changed'};
  if(mode==='initialize') {
    const message=await discord.post(payload(content));
    return {status:'initialized',id:message.id};
  }
  await discord.patch(id,payload(content));
  return {status:'updated',id,proof};
}

async function githubRequest(endpoint,token) {
  const url=api+endpoint;
  const options={signal:AbortSignal.timeout(15000),redirect:'error'};
  let response=await fetch(url,{...options,headers:token?{...headers,Authorization:'Bearer '+token}:headers});
  // These endpoints in the public download repository also support anonymous reads.
  if(token && response.status===403) response=await fetch(url,{...options,headers});
  guard(response.ok,'GitHub-Prüfung '+endpoint.split('?')[0]+' fehlgeschlagen (HTTP '+response.status+').');
  return response.json();
}

async function download(url,size) {
  const response=await fetch(url,{headers:{'User-Agent':headers['User-Agent']},signal:AbortSignal.timeout(30000)});
  guard(response.ok && response.body,'Anonymer ZIP-Download fehlgeschlagen.');
  const chunks=[];
  let length=0;
  for await(const chunk of response.body) {
    length+=chunk.length;
    guard(length<=size,'ZIP-Download ist größer als von GitHub angegeben.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,length);
}

function makeGitHub(env) {
  return {
    latest:()=>githubRequest('/releases/latest',env.GITHUB_TOKEN),download,
    async list() {
      const results=[];
      for(let page=1;page<=10;page++){
        const entries=await githubRequest('/releases?per_page=100&page='+page,env.GITHUB_TOKEN);
        results.push(...entries);
        if(entries.length<100) return results;
      }
      throw new Error('Veröffentlichungsverlauf konnte nicht vollständig geprüft werden.');
    },
    async assertFirstInitialization() {
      guard(env.GITHUB_ACTOR_ID===ownerId && env.GITHUB_RUN_ATTEMPT==='1' &&
        env.GITHUB_EVENT_NAME==='workflow_dispatch' && env.GITHUB_REF==='refs/heads/main' && env.GITHUB_TOKEN,
        'Initialisierung erfordert den Repository-Inhaber und einen neuen manuellen Lauf auf main.');
      const current=await githubRequest('/actions/runs/'+env.GITHUB_RUN_ID,env.GITHUB_TOKEN);
      guard(current.display_title===initTitle && current.event==='workflow_dispatch','Unerwarteter Initialisierungslauf.');
      for(let page=1;page<=10;page++){
        const {workflow_runs:runs}=await githubRequest('/actions/workflows/discord-download.yml/runs?event=workflow_dispatch&branch=main&per_page=100&page='+page,env.GITHUB_TOKEN);
        // This one historical run failed on a GitHub read before any Discord request.
        // Every other earlier initialization, even a failed run, blocks another POST.
        const failedBeforeDiscord = run => run.id===49428437386 && run.conclusion==='failure' &&
          run.head_sha==='8c3c3e3a6783a0cb0d44af6e3079a1043345fbb0';
        guard(!runs.some(run=>run.display_title===initTitle && run.run_number<current.run_number && !failedBeforeDiscord(run)),
          'Es gab bereits einen Initialisierungsversuch. Discord-Beitrag manuell prüfen und keine Nachricht erneut erzeugen.');
        if(runs.length<100) return;
      }
      throw new Error('Verlauf der Initialisierungsversuche konnte nicht vollständig geprüft werden.');
    }
  };
}

export function makeDiscord(secret,fetchRequest=fetch) {
  guard(typeof secret==='string' && /^https:\/\/discord\.com\/api(?:\/v10)?\/webhooks\/[1-9]\d{16,19}\/[A-Za-z0-9_.-]+(?![\s\S])/.test(secret),
    'Discord-Webhook fehlt oder hat ein unerwartetes Format.');
  const webhook=new URL(secret);
  const webhookId=webhook.pathname.split('/').at(-2);
  async function request(method,id,body) {
    guard(!id || messagePattern.test(id),'Ungültige Discord-Nachrichten-ID.');
    const url=new URL(webhook.href);
    if(id) url.pathname+='/messages/'+id;
    if(method==='POST') url.search='wait=true';
    let response;
    try {
      response=await fetchRequest(url,{method,headers:body?{'Content-Type':'application/json'}:undefined,
        body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(20000)});
    } catch {
      throw new Error('Discord '+method+' konnte nicht bestätigt werden. Keine automatische Wiederholung.');
    }
    guard(response.ok,'Discord '+method+' fehlgeschlagen (HTTP '+response.status+').');
    let message;
    try { message=await response.json(); } catch { throw new Error('Discord-Antwort konnte nicht bestätigt werden.'); }
    guard(message.webhook_id===webhookId && message.channel_id==='1544747006981971998' && typeof message.id==='string' &&
      messagePattern.test(message.id) && (!id || id===message.id) && (!body || message.content===body.content),
    'Discord antwortete nicht mit dem erwarteten Webhook-Beitrag.');
    return message;
  }
  return {
    get:id=>request('GET',id),
    post:body=>request('POST',null,body),
    patch:(id,body)=>request('PATCH',id,body)
  };
}

async function main(env) {
  guard(env.GITHUB_REPOSITORY===repo,'Dieses Skript läuft nur im öffentlichen Beta-Kanal.');
  const payload=JSON.parse(await readFile(env.GITHUB_EVENT_PATH,'utf8'));
  const published=env.GITHUB_EVENT_NAME==='release' && payload.action==='published';
  guard(published || (env.GITHUB_EVENT_NAME==='workflow_dispatch' && env.GITHUB_REF==='refs/heads/main'),
    'Unerwarteter Workflow-Trigger.');
  const mode=published?'sync':env.DOWNLOAD_MODE;
  const result=await run({mode,id:env.DISCORD_DOWNLOAD_MESSAGE_ID,confirmed:env.CONFIRM_INITIALIZE==='true',
    event:published?payload.release:null,github:makeGitHub(env),
    discord:mode==='dry-run'?null:makeDiscord(env.DISCORD_WEBHOOK_DOWNLOAD)});
  console.log(JSON.stringify(result));
  if(result.id && env.GITHUB_OUTPUT) {
    const {appendFile}=await import('node:fs/promises');
    await appendFile(env.GITHUB_OUTPUT,'message_id='+result.id+'\n');
    if(result.proof) await appendFile(env.GITHUB_OUTPUT,'receipt='+JSON.stringify(result.proof)+'\n');
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { await main(process.env); } catch(error) {
    const message=String(error?.message ?? 'Prüfung fehlgeschlagen.').replace(/https?:\/\/\S+|\S*\/api\/(?:v10\/)?webhooks\/\S*/g,'[URL entfernt]');
    console.error(message.slice(0,240));
    process.exitCode=1;
  }
}
