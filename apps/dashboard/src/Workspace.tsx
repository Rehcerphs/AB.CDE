import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { DevelopmentWorkspace, developmentWorkspaceStorageKey, readDevelopmentProjects } from './DevelopmentWorkspace';
import { HarnessIcon } from './HarnessIcon';
import { projectDisplayLabel, projectFolder, projectFolderKey } from './project-label';

import { assign, memberships, type Group, type Peer } from './directory';
export type { Group } from './directory';
type Session = { sessionId?:string|null; id: string; name: string; agent: string; cwd?: string; projectRoot?: string; chatTitle?: string | null; host?: string; jobAgent?: boolean; subagent?: boolean };
export async function saveAssignment(peer:Peer,id:string,move:boolean,preview:Group[]) {
  const write=()=>{
    const current=readGroups();
    if(JSON.stringify(current)!==JSON.stringify(preview))throw Error('Groups changed. Review again.');
    const next=assign(current,peer,id,move);
    localStorage.setItem(storageKey,JSON.stringify(next));
    const project=projectFolder(peer);
    if(project&&peer.sessionId&&!peer.host&&JSON.stringify(next)!==JSON.stringify(current)){
      try{
        const key='ab-cde:assignments:v1',at=Date.now();
        const previous=JSON.parse(localStorage.getItem(key)??'[]');
        const record={project,kind:'assignment',id:crypto.randomUUID(),at,session:peer.sessionId,agent:peer.agent,
          peer:peer.id,label:(move?'Moved to ':'Linked to ')+next.find(g=>g.id===id)?.name,
          detail:peer.name+' · '+memberships(next,peer).map(g=>g.name).join(', ')};
        localStorage.setItem(key,JSON.stringify([record,...previous.filter((r:{at:number})=>r.at>=at-7*86400000)].slice(0,500)));
      }catch{/* Assignment remains authoritative if optional history is unavailable. */}
    }
    return next;
  };
  return navigator.locks ? navigator.locks.request(storageKey,write) : write();
}
const storageKey = 'abcde.workspace.groups';
const projectRefreshMs = 15_000;

export function readGroups(): Group[] {
  try {
    const groups: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    if (Array.isArray(groups)) {
      return groups.filter((group): group is Group =>
        typeof group?.id === 'string' && typeof group.name === 'string' &&
        [group.linked,group.exclusive].every(keys=>keys===undefined||(Array.isArray(keys)&&keys.every(k=>typeof k==='string'))) &&
        Array.isArray(group.projects) && group.projects.every((project: unknown) => typeof project === 'string'));
    }
  } catch {
    // The dashboard can still show connected projects when storage is unavailable.
  }
  return [];
}

export function Workspace({ contextControl, onGroupsChanged, section }: {
  section?: 'files'|'git'|'trees';
  contextControl?: (group: Group) => ReactNode;
  onGroupsChanged?: (groups: Group[]) => void;
}) {
  const [groups, setGroups] = useState(readGroups);
  const [developmentProjects, setDevelopmentProjects] = useState(readDevelopmentProjects);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [sessions, setSessions] = useState<Session[]>([]);
  const [chatQuery, setChatQuery] = useState('');
  const [nativeChats, setNativeChats] = useState<{id: string; title: string; projects: string[]}[]>([]);
  const [chatStatus, setChatStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const projects = new Map<string, { path: string; title?: string | null; sessions: Session[] }>();
  const reportedFolders = new Map<string, string | null>();
  for (const session of sessions) {
    const path = projectFolder(session);
    if (!path) continue;
    const key = projectFolderKey(path);
    const project = projects.get(key) ?? { path, title: session.chatTitle, sessions: [] };
    project.title ||= session.chatTitle;
    project.sessions.push(session);
    projects.set(key, project);
    if (session.cwd) {
      const cwd = projectFolderKey(session.cwd);
      const prior = reportedFolders.get(cwd);
      reportedFolders.set(cwd, prior === undefined || prior === key ? key : null);
    }
  }
  function linkedProjectKey(path: string) {
    const key = projectFolderKey(path);
    return projects.has(key) ? key : reportedFolders.get(key) ?? key;
  }
  if (contextControl) for (const entry of developmentProjects) {
    const key = projectFolderKey(entry.path);
    if ((entry.manual || entry.items.length) && !projects.has(key)) projects.set(key, { path: entry.path, sessions: [] });
  }
  for (const chat of nativeChats) for (const path of chat.projects) {
    const key = projectFolderKey(path);
    if (!projects.has(key)) projects.set(key, { path, sessions: [] });
  }
  const projectOptions = [...projects].map(([key, { path, title }]) => ({ key, path, label: projectDisplayLabel(path, title) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  async function refresh(background = false) {
    if (background && pending.current) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    if (!background) {
      setLoading(true);
      setLoadError('');
    }
    const timeout = AbortSignal.timeout(10000);
    try {
      const response = await fetch('/api/state', {
        credentials: 'same-origin',
        signal: AbortSignal.any([controller.signal, timeout]),
      });
      if (!response.ok) throw new Error();
      const { peers,rosterConfirmed } = await response.json() as { peers?: Session[]; rosterConfirmed?:boolean };
      if(rosterConfirmed===false)throw Error();
      if (!controller.signal.aborted) {
        setSessions((peers ?? []).filter(peer => !peer.host && !peer.jobAgent && !peer.subagent && peer.agent !== 'other'));
        setLoadError('');
      }
    } catch {
      if (!controller.signal.aborted) setLoadError('Connected projects could not be refreshed.');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    const refreshOnReturn = () => {
      if (!document.hidden) void refresh(true);
    };
    void refresh();
    window.addEventListener('focus', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);
    const timer = window.setInterval(refreshOnReturn, projectRefreshMs);
    return () => {
      window.removeEventListener('focus', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
      window.clearInterval(timer);
      pending.current?.abort();
      pending.current = null;
    };
  }, []);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === developmentWorkspaceStorageKey || event.key === null) setDevelopmentProjects(readDevelopmentProjects());
      if (event.key === storageKey || event.key === null) {
        const current = readGroups();
        setGroups(current);
        onGroupsChanged?.(current);
      }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [onGroupsChanged]);

  async function save(change: (current: Group[]) => Group[] | null) {
    const write = () => {
      const current = readGroups();
      const next = change(current);
      if (next === null) {
        setGroups(current);
        setError('A group with that name already exists.');
        return false;
      }
      localStorage.setItem(storageKey, JSON.stringify(next));
      setGroups(next);
      onGroupsChanged?.(next);
      setError('');
      return true;
    };
    try {
      return navigator.locks ? await navigator.locks.request(storageKey, write) : write();
    } catch {
      setError('This browser could not save project groups.');
      return false;
    }
  }

  async function findChats() {
    setChatStatus('Searching Antigravity chats...');
    try {
      const response = await fetch('/api/local/antigravity/chats?q=' + encodeURIComponent(chatQuery.trim()),
        { credentials: 'same-origin', signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error();
      const result = await response.json();
      setNativeChats(result.chats);
      setChatStatus(result.chats.length ? '' : 'No matching Antigravity chats.');
    } catch {
      setChatStatus('Antigravity chats could not be loaded.');
    }
  }

  async function addGroup() {
    const groupName = name.trim();
    if (!groupName) return;
    const added = await save(current => current.some(group => group.name.toLowerCase() === groupName.toLowerCase())
      ? null
      : [...current, { id: crypto.randomUUID(), name: groupName, projects: [] }]);
    if (added) setName(value => value === name ? '' : value);
  }

  if (!contextControl) return <View className="gap-4">
    {!!loadError && <Text accessibilityRole="alert" className="text-red-300">{loadError}</Text>}
    <DevelopmentWorkspace connected={projectOptions} section={section}/>
  </View>;

  return <View className="gap-4">
    <Text className="text-sm text-neutral-300">Project groups are saved in this browser.</Text>
    <View className="flex-row flex-wrap items-center gap-3">
      <TextInput accessibilityLabel="Project group name" value={name} onChangeText={setName}
        placeholder="Project group name" placeholderTextColor="#a3a3a3" maxLength={80}
        onSubmitEditing={addGroup} className="min-w-[180px] rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-white"/>
      <Pressable accessibilityRole="button" onPress={addGroup}
        disabled={!name.trim() || groups.some(group => group.name.toLowerCase() === name.trim().toLowerCase())}
        className="rounded-lg border border-neutral-700 px-4 py-2 disabled:opacity-40">
        <Text className="text-white">Create group</Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={loading} onPress={() => void refresh()}
        className="rounded-lg border border-neutral-700 px-4 py-2">
        <Text className="text-neutral-200">{loading ? 'Loading projects…' : 'Refresh projects'}</Text>
      </Pressable>
    </View>
    {!!error && <Text accessibilityRole="alert" className="text-red-300">{error}</Text>}
    {!!loadError && <Text accessibilityRole="alert" className="text-red-300">{loadError}</Text>}
    {!groups.length && <Text className="text-neutral-400">Create a group to link projects across harnesses.</Text>}
    <View className="gap-2 rounded-xl border border-neutral-800 bg-neutral-900 p-4">
      <Text accessibilityRole="header" className="text-lg font-semibold text-white">Find Antigravity chats</Text>
      <View className="flex-row flex-wrap items-center gap-2">
        <TextInput accessibilityLabel="Antigravity chat search" placeholder="Chat title, project or session ID"
          placeholderTextColor="#a3a3a3" maxLength={256} value={chatQuery} onChangeText={setChatQuery}
          onSubmitEditing={() => void findChats()} className="min-w-[260px] rounded-lg border border-neutral-700 px-3 py-2 text-white"/>
        <Pressable accessibilityRole="button" onPress={() => void findChats()} className="rounded-lg border border-neutral-700 px-4 py-2">
          <Text className="text-white">Find chats</Text>
        </Pressable>
      </View>
      {!!chatStatus && <Text accessibilityLiveRegion="polite" className="text-neutral-400">{chatStatus}</Text>}
      {nativeChats.map(chat => <View key={chat.id} className="border-t border-neutral-800 pt-2">
        <Text className="font-semibold text-white">{chat.title}</Text>
        <Text selectable className="text-neutral-400">{chat.id}</Text>
        <Text className="text-sm text-neutral-300">{loadError||loading?'Registration unknown':sessions.some(s=>s.agent==='antigravity'&&s.sessionId===chat.id)?'Registered · connected':'Saved chat · no live registration found. Open this chat and run AB.CDE peers to connect.'}</Text>
        {chat.projects.map(path => <Text key={path} selectable className="text-neutral-300">{path}</Text>)}
      </View>)}
    </View>
    {groups.map(group => {
      const linked = new Map(group.projects.map(path => [linkedProjectKey(path), path]));
      return <View key={group.id} className="gap-3 rounded-xl border border-neutral-800 bg-neutral-900 p-4">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text accessibilityRole="header" className="text-lg font-semibold text-white">{group.name}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`Remove group ${group.name}`}
          onPress={() => void save(current => current.filter(item => item.id !== group.id))}>
          <Text className="text-neutral-300">Remove group</Text>
        </Pressable>
      </View>
      <Text className="text-sm text-neutral-300">Assigned sessions · {sessions.filter(p=>memberships(groups,p).includes(group)).map(p=>p.name).join(', ')||'None connected'}</Text>
      {contextControl(group)}
      <select aria-label={`Link project to ${group.name}`} value=""
        onChange={event => {
          const project = event.currentTarget.value;
          if (project) void save(current => current.map(item => item.id === group.id &&
            !item.projects.some(path => linkedProjectKey(path) === linkedProjectKey(project))
            ? { ...item, projects: [...item.projects, project] } : item));
        }}
        style={{ maxWidth: '100%', background: '#222', color: '#eee', padding: 8 }}>
        <option value="">Link a project</option>
        {projectOptions.filter(({ key }) => !linked.has(key))
          .map(({ path, label }) => <option key={path} value={path}>{label}</option>)}
      </select>
      {[...linked].map(([key, savedPath]) => {
        const project = projects.get(key);
        const path = project?.path ?? savedPath;
        const connected = project?.sessions ?? [];
        return <View key={key} className="gap-2 border-t border-neutral-800 pt-3">
          <View className="flex-row flex-wrap items-center justify-between gap-2">
            <Text selectable className="text-neutral-200">{projectDisplayLabel(path, project?.title)}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={`Unlink ${path} from ${group.name}`}
              onPress={() => void save(current => current.map(item => item.id === group.id
                ? { ...item, projects: item.projects.filter(value => linkedProjectKey(value) !== key) } : item))}>
              <Text className="text-neutral-300">Unlink</Text>
            </Pressable>
          </View>
          {!connected.length && <Text className="text-neutral-400">No connected sessions</Text>}
          {connected.map(session => <View key={session.id} className="flex-row items-center gap-2">
            <HarnessIcon agent={session.agent}/>
            <Text className="text-neutral-300">{session.name} · {session.agent}</Text>
          </View>)}
        </View>;
      })}
    </View>;
    })}
  </View>;
}
