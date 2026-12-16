import {createHash} from 'node:crypto';
import {appendFile,readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {betaVersion,verifyLatest} from './discord-download.mjs';

const repo='TrickZzley/Beta-1.0';
const branch='discord-updates-state';
const updates='1544747086006980699';
const guild='1544710827125243995';
const downloadLine='➡️ **Download:** <#1544747006981971998>';
const begin='<!-- discord-updates:begin -->';
const end='<!-- discord-updates:end -->';
const snowflake=/^[1-9]\d{16,19}$/;
const tagPattern=/^beta-test-(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const digestPattern=/^[a-f0-9]{64}$/;
const dateFormat=new Intl.DateTimeFormat('de-AT',{timeZone:'Europe/Vienna',year:'numeric',month:'2-digit',day:'2-digit'});
class CheckError extends Error {}
function requireCheck(condition,message) {
  if(!condition) throw new CheckError(message);
}
const initialSections=[
  '## ⚔️ Arena & Dungeon',
  '- Siegchancen direkt in den unterstützten Spielansichten.',
  '- Geprüfte Dungeon-Kartenanker für Licht und Schatten sind enthalten. Einzelne Sonderfälle sind noch offen.',
  '',
  '## 🐾 Pets',
  '- Unterstützung für alle fünf Elemente mit Habitat-Siegchancen, Fund- und Fütterungshinweisen im geprüften Umfang.',
  '- Charakter- und Ansichtswechsel werden berücksichtigt.',
  '',
  '## 📋 Daily Manager',
  '- Statusfarben an den nativen Menübuttons im kompakten und klassischen Layout.',
  '- Interne Hilfsrahmen werden im normalen Spiel ausgeblendet.',
  '',
  '## 🧩 Installation & Beta-Test',
  '- Standardkalibrierungen sind enthalten. Interne Editoren, Backend-Dienste und Forschungsuploads sind deaktiviert.',
  '- Die Installation in einem frischen Chrome-Profil wurde technisch geprüft. Der Live-Abgleich des veröffentlichten Pakets steht noch aus.',
  '',
  '> Die Beta ist ein freiwilliger Test. Nicht alle Server, Events und Sonderfälle sind abschließend geprüft.'
].join('\n');

export function extractChangelog(body) {
  requireCheck(typeof body==='string','Freigegebener Changelog fehlt.');
  const lines=body.replaceAll('\r\n','\n').split('\n');
  const start=lines.indexOf(begin);
  const stop=lines.indexOf(end);
  requireCheck(start>=0 && stop>start && start===lines.lastIndexOf(begin) && stop===lines.lastIndexOf(end),
    'Changelog-Markierungen fehlen oder sind mehrdeutig.');
  const sections=new Map();
  let bullets;
  for(const raw of lines.slice(start+1,stop)) {
    const line=raw.trim();
    if(!line) continue;
    const heading=line.match(/^### ([\p{L}\d][\p{L}\p{M}\d &()–+/-]{0,59})$/u);
    const bullet=line.match(/^- (.+)$/u);
    const value=heading?.[1]??bullet?.[1]??'';
    const unsafe=/[@<>\[\]{}\\|*=#~\x00-\x1f\x60\u007f\p{Cf}]|(?:\b(?:https?|ftp|mailto|file|discord|chrome):)|(?:\bwww\.)|(?:[\p{L}\d-]+\.(?:com|net|org|io|gg|de|at|dev|eu)\b)|\b(?:TEST[\s-]*\d+|sha-?256|[a-f0-9]{12,}|[A-Za-z0-9_-]{32,}|token|api[- ]?key|webhook|supabase|secret)\b|SF-Unterstuetzung-DEV/iu;
    requireCheck(value && !unsafe.test(value),'Der Changelog enthält ein unzulässiges Format oder interne Angaben.');
    if(heading) {
      requireCheck(!sections.has(value) && (!bullets || bullets.length),'Leere oder doppelte Changelog-Rubrik.');
      bullets=[];
      sections.set(value,bullets);
    } else {
      requireCheck(bullets,'Änderung ohne Modulüberschrift.');
      bullets.push('- '+value);
    }
  }
  requireCheck(bullets?.length,'Der freigegebene Changelog enthält keine vollständigen Änderungen.');
  return [...sections].map(([heading,items])=>['## '+heading,...items].join('\n')).join('\n\n');
}

export function render(release,initial) {
  const version=betaVersion(release);
  const timestamp=Date.parse(release.published_at);
  requireCheck(version && Number.isFinite(timestamp) && (!initial || version==='1.0'),'Ungültige Beta-Ankündigung.');
  const day=initial?'15.12.2026':dateFormat.format(timestamp);
  const content=[
    '# 🚀 Neues Update für S&F Unterstützung',
    '**Beta-Test-'+version+' · '+day+'**',
    '',
    initial?'Mit dieser Beta steht die neu aufgebaute, kontextbezogene Unterstützung erstmals als öffentlicher Testerdownload bereit.':
      'Die neue öffentliche Beta ist verfügbar. Das hat sich geändert.',
    '',
    initial?initialSections:extractChangelog(release.body),
    '',
    'Falls euch Fehler oder ungewöhnliche Werte auffallen, meldet sie bitte.',
    '',
    downloadLine,
    '',
    '**Viel Spaß beim Testen!**',
    '**Euer S&F Unterstützung – Updates**'
  ].join('\n');
  requireCheck(content.length<=2000,'Ankündigung überschreitet das Discord-Limit von 2.000 Zeichen. Changelog kürzen.');
  return content;
}

const releaseKey=release=>JSON.stringify([release?.id,release?.tag_name,release?.published_at,
  release?.draft,release?.prerelease,release?.body,release?.assets?.map(a=>[a.id,a.name,a.size,a.digest,a.state,a.browser_download_url])]);

export async function makePlan({mode,event,confirmed,github,pause=delay}) {
  requireCheck(['dry-run','initialize','sync'].includes(mode),'Unbekannter Modus.');
  if(mode==='initialize') requireCheck(confirmed,'Erstankündigung erfordert einen neuen bestätigten Lauf des Repository-Inhabers.');
  if(event && !betaVersion(event)) return null;
  let release;
  for(let attempt=0;attempt<(event?3:1);attempt++) {
    release=await github.latest();
    if(!event || (release?.id===event.id && release.tag_name===event.tag_name)) break;
    release=null;
    if(attempt<2) await pause(1800);
  }
  if(!betaVersion(release)) return null;
  const first=release.tag_name==='beta-test-1.0';
  if(mode==='initialize') requireCheck(first,'Nur Beta-Test-1.0 kann erstmalig angekündigt werden.');
  if(mode==='sync' && first) return null;
  const content=render(release,first);
  let digest;
  try { ({digest}=await verifyLatest(release,github.download)); }
  catch { throw new CheckError('Der anonyme Download oder die Beta-Assets konnten nicht bestätigt werden.'); }
  const key=releaseKey(release);
  const fingerprint=createHash('sha256').update(JSON.stringify([key,digest,content])).digest('hex');
  return {tag:release.tag_name,releaseId:release.id,digest,content,key,fingerprint};
}

export function requireDownloadReceipt(plan,receipt) {
  requireCheck(receipt?.releaseId===plan.releaseId && receipt.tag===plan.tag &&
    receipt.digest===plan.digest && snowflake.test(receipt.messageId??''),
  'Der bestätigte Download-Beitrag passt nicht zur aktuell geprüften Beta.');
}

export async function reserve(store,plan,run) {
  const existing=await store.get(plan.tag);
  if(existing?.state.status==='posted') return false;
  requireCheck(!existing,'Für diese Beta gibt es eine offene Reservierung. Kanal und Workflow manuell prüfen.');
  await store.put(plan.tag,{status:'reserved',...run,fingerprint:plan.fingerprint});
  return true;
}

async function reservation(store,plan,run) {
  const entry=await store.get(plan.tag);
  requireCheck(entry?.state.status==='reserved' && entry.state.runId===run.runId &&
    entry.state.attempt===run.attempt && entry.state.fingerprint===plan.fingerprint,
  'Keine passende Reservierung für diesen Versuch. Es wird keine Discord-Anfrage wiederholt.');
  return entry;
}

export async function send({store,plan,run,discord,latest}) {
  await reservation(store,plan,run);
  await discord.verifyChannel();
  requireCheck(releaseKey(await latest())===plan.key,'Latest hat sich zwischen Prüfung und Versand geändert.');
  return discord.post(plan.content);
}

export async function record(store,plan,run,id) {
  requireCheck(typeof id==='string' && snowflake.test(id),'Ungültige Discord-Nachrichten-ID.');
  const entry=await reservation(store,plan,run);
  await store.put(plan.tag,{...entry.state,status:'posted',messageId:id},entry.sha);
}

export function makeDiscord(secret,fetchRequest=fetch) {
  requireCheck(typeof secret==='string' &&
    /^https:\/\/discord\.com\/api(?:\/v10)?\/webhooks\/[1-9]\d{16,19}\/[A-Za-z0-9_.-]+(?![\s\S])/.test(secret),
  'Discord-Webhook für Updates fehlt oder ist ungültig.');
  const webhook=new URL(secret);
  const webhookId=webhook.pathname.split('/').at(-2);
  async function request(method,content) {
    const url=new URL(webhook.href);
    if(method==='POST') url.search='wait=true';
    let response;
    try {
      response=await fetchRequest(url,{method,headers:content?{'Content-Type':'application/json'}:undefined,
        body:content?JSON.stringify({content,allowed_mentions:{parse:[]}}):undefined,
        redirect:'error',signal:AbortSignal.timeout(20000)});
    } catch { throw new CheckError('Discord '+method+' konnte nicht bestätigt werden. Keine automatische Wiederholung.'); }
    requireCheck(response.ok,'Discord '+method+' fehlgeschlagen (HTTP '+response.status+').');
    try { return await response.json(); }
    catch { throw new CheckError('Discord-Antwort konnte nicht bestätigt werden.'); }
  }
  return {
    async verifyChannel() {
      const result=await request('GET');
      requireCheck(result?.type===1 && result.id===webhookId && result.channel_id===updates &&
        (!result.guild_id || result.guild_id===guild),'Der Webhook gehört nicht zum erwarteten Updates-Kanal.');
    },
    async post(content) {
      const result=await request('POST',content);
      requireCheck(typeof result?.id==='string' && snowflake.test(result.id) && result.channel_id===updates &&
        result.webhook_id===webhookId && result.content===content,'Discord hat den erwarteten Beitrag nicht bestätigt.');
      return result.id;
    }
  };
}

async function fetchZip(url,size) {
  const response=await fetch(url,{headers:{'User-Agent':'sf-beta-discord-updates'},signal:AbortSignal.timeout(35000)});
  requireCheck(response.ok && response.body,'Anonymer Download fehlgeschlagen.');
  const chunks=[];
  let length=0;
  for await(const chunk of response.body) {
    length+=chunk.length;
    requireCheck(length<=size,'ZIP überschreitet die erwartete Größe.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,length);
}

function makeGitHub(token) {
  async function request(endpoint,body,allowMissing=false) {
    let response;
    try {
      response=await fetch('https://api.github.com/repos/'+repo+endpoint,{
        headers:{'User-Agent':'sf-beta-discord-updates','Accept':'application/vnd.github+json',
          'Authorization':'Bearer '+token,'Content-Type':'application/json'},
        method:body?'PUT':'GET',body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(15000)
      });
    } catch { throw new CheckError('GitHub-Anfrage konnte nicht bestätigt werden.'); }
    if(allowMissing && response.status===404) return null;
    requireCheck(response.ok,'GitHub-Prüfung oder Statusspeicherung fehlgeschlagen (HTTP '+response.status+').');
    return response.json();
  }
  function path(tag) {
    requireCheck(tagPattern.test(tag),'Ungültiger Beta-Tag für Versandstatus.');
    return '/contents/announcements/'+tag+'.json';
  }
  return {
    latest:()=>request('/releases/latest'), download:fetchZip,
    async get(tag) {
      await request('/git/ref/heads/'+branch);
      const file=await request(path(tag)+'?ref='+branch,undefined,true);
      if(!file) return null;
      const state=JSON.parse(Buffer.from(file.content,'base64').toString('utf8'));
      requireCheck(file.encoding==='base64' && /^[a-f0-9]{40}$/.test(file.sha) &&
        ['reserved','posted'].includes(state.status) && digestPattern.test(state.fingerprint) &&
        /^\d+$/.test(state.runId) && /^\d+$/.test(state.attempt) &&
        (state.status!=='posted' || snowflake.test(state.messageId)),'Ungültiger gespeicherter Versandstatus.');
      return {state,sha:file.sha};
    },
    put:(tag,state,sha)=>request(path(tag),{branch,...(sha?{sha}:{}),
      message:'Record '+state.status+' Discord update for '+tag,
      content:Buffer.from(JSON.stringify(state)+'\n').toString('base64')})
  };
}

async function main(env,stage) {
  requireCheck(env.GITHUB_REPOSITORY===repo && env.GITHUB_TOKEN,'Unerwartetes Workflow-Repository.');
  const payload=JSON.parse(await readFile(env.GITHUB_EVENT_PATH,'utf8'));
  const published=env.GITHUB_EVENT_NAME==='release' && payload.action==='published';
  requireCheck((published && payload.release) ||
    (env.GITHUB_EVENT_NAME==='workflow_dispatch' && env.GITHUB_REF==='refs/heads/main'),'Unerwarteter Workflow-Trigger.');
  const mode=published?'sync':env.UPDATES_MODE;
  const run={runId:env.GITHUB_RUN_ID,attempt:env.GITHUB_RUN_ATTEMPT};
  requireCheck(/^\d+$/.test(run.runId??'') && /^\d+$/.test(run.attempt??''),'Ungültiger Workflow-Lauf.');
  const github=makeGitHub(env.GITHUB_TOKEN);
  const expected={tag:env.EXPECTED_TAG,fingerprint:env.EXPECTED_FINGERPRINT};
  const output=(key,value)=>appendFile(env.GITHUB_OUTPUT,key+'='+value+'\n');
  if(stage==='record') {
    requireCheck(mode!=='dry-run' && tagPattern.test(expected.tag??'') && digestPattern.test(expected.fingerprint??''),
      'Ungültige Versanddaten.');
    await record(github,expected,run,env.MESSAGE_ID);
    console.log('Versand dauerhaft bestätigt. Discord-Nachricht '+env.MESSAGE_ID+'.');
    return;
  }
  const plan=await makePlan({mode,event:published?payload.release:null,
    confirmed:env.CONFIRM_FIRST==='true' && env.GITHUB_ACTOR_ID==='168263188' && run.attempt==='1',github});
  if(plan && mode!=='dry-run') requireDownloadReceipt(plan,JSON.parse(env.DOWNLOAD_RECEIPT||'null'));
  if(stage==='check') {
    await output('ready',Boolean(plan));
    if(plan) {
      await output('tag',plan.tag);
      await output('fingerprint',plan.fingerprint);
      console.log('Öffentliche Beta, anonymer ZIP-Download und Ankündigung geprüft: '+plan.tag+'.');
    } else console.log('Kein aktueller Beta-Release für diesen Auslöser.');
    return;
  }
  requireCheck(mode!=='dry-run' && plan && plan.tag===expected.tag && plan.fingerprint===expected.fingerprint,
    'Der geprüfte Release-Plan ist nicht mehr aktuell.');
  if(stage==='reserve') {
    const reserved=await reserve(github,plan,run);
    await output('reserved',reserved);
    if(!reserved) console.log('Diese Beta wurde bereits angekündigt.');
    return;
  }
  requireCheck(stage==='post','Unerwarteter Workflow-Schritt.');
  const id=await send({store:github,plan,run,discord:makeDiscord(env.DISCORD_WEBHOOK_UPDATES),latest:github.latest});
  await output('message_id',id);
  console.log('Discord hat Nachricht '+id+' bestätigt.');
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { await main(process.env,process.argv[2]); }
  catch(error) {
    console.error(error instanceof CheckError?error.message:'Technische Prüfung fehlgeschlagen. Versandstatus vor Wiederholung kontrollieren.');
    process.exitCode=1;
  }
}
