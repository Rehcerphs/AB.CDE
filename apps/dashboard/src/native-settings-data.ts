export const features = {
  dsh:'DeepSeek Harness', longCommands:'Long commands', artifactVerification:'Artifact verification',
  budgetGuards:'Budget guards', stalledJobAlerts:'Stalled job alerts', localReasoner:'Local advisory reasoner',
  sealedSecrets:'Sealed secrets', hardwareStatus:'Hardware status', windowsContainment:'Windows containment (experimental)',
  contextDashboard:'Context dashboard (read only)', workerGrading:'Worker grading',
};
export type Feature = keyof typeof features;
export const featureKeys = Object.keys(features) as Feature[];
type Flags = Record<Feature,boolean>;
type NetworkFields = {enabled:boolean; name:string; port:number; bind:string; discovery:boolean};
export const networkName = /^[A-Za-z0-9][A-Za-z0-9._\x2d]{0,63}$/;
const defaultsPath = '/api/config/codex-subagents';
const featurePath = '/api/extensions/settings';

async function request(path:string,signal:AbortSignal,body?:object) {
  const response = await fetch(path,{
    method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',
    headers:{'x-agent-bridge':'1','content-type':'application/json'},
    body:body ? JSON.stringify(body) : undefined,
    signal:AbortSignal.any([signal,AbortSignal.timeout(path==='/api/models'?65000:30000)]),
  });
  if (!response.ok) throw Error('Settings request failed');
  return response.json();
}

export async function defaults(signal:AbortSignal, patch?:{codexSubagents:number}) {
  const {codexSubagents:value,defaultCodexSubagents:initial,maxCodexSubagents:max} = await request(defaultsPath,signal,patch);
  if (![value,initial,max].every(n=>Number.isSafeInteger(n) && n>=0 && n<=max) ||
      (patch && value!==patch.codexSubagents)) throw Error('Unconfirmed defaults');
  return {value:value as number,initial:initial as number,max:max as number};
}

export async function flags(signal:AbortSignal, patch?:Partial<Flags>) {
  const {enabled} = await request(featurePath,signal,patch && {enabled:patch});
  if (!featureKeys.every(key=>typeof enabled?.[key]==='boolean' &&
      (patch?.[key]===undefined || patch[key]===enabled[key]))) throw Error('Unconfirmed features');
  return enabled as Flags;
}

export async function featureStatus(signal:AbortSignal) {
  const {operations,capabilities} = await request('/api/extensions/status',signal);
  if (!Array.isArray(operations)) throw Error('Invalid capabilities');
  return Object.fromEntries(featureKeys.map(key=>[key,capabilities?.[key]===false?'Unsupported on this host':
    operations.some(op=>op?.feature===key)?'Dashboard action listed':'No dashboard action reported']));
}

export function changes<T extends object>(before:T,after:T):Partial<T> {
  return Object.fromEntries((Object.keys(before) as (keyof T)[]).filter(key=>before[key]!==after[key])
    .map(key=>[key,after[key]])) as Partial<T>;
}

export async function networkSettings(signal:AbortSignal, patch?:Partial<NetworkFields>) {
  const response = patch ? await request('/api/network/configure',signal,{...patch,confirm:true})
    : await request('/api/network',signal);
  const {enabled,name,port,bind,discovery,remoteJobs} = response.config;
  const fields:NetworkFields = {enabled,name,port,bind,discovery};
  if (typeof enabled!=='boolean' || typeof discovery!=='boolean' || typeof name!=='string' || !networkName.test(name) ||
      typeof bind!=='string' || !bind || !Number.isInteger(port) || port<0 || port>65535 ||
      (patch && Object.keys(changes(patch,fields)).length)) throw Error('Unconfirmed network configuration');
  const listener = response.enabled===false?'Off':response.enabled!==true?'Unknown':
    response.ready===true?'Ready':response.ready===false?'Not ready':'On · readiness unknown';
  return {fields,listener,remoteJobs:remoteJobs?.enabled===true};
}

type Report = {agent:string; defaultModel:string|null; lines:string[]};
export async function modelReports(signal:AbortSignal) {
  const {reports} = await request('/api/models',signal);
  if (!Array.isArray(reports) || !reports.every((r:Report)=>typeof r?.agent==='string' &&
      (r.defaultModel==null || typeof r.defaultModel==='string') &&
      Array.isArray(r.lines) && r.lines.every(line=>typeof line==='string'))) throw Error('Invalid models');
  return reports as Report[];
}
