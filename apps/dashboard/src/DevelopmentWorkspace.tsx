import { useEffect, useState, type FormEvent } from 'react';
import { projectFolderKey } from './project-label';

type Item = { path: string; kind: 'file' | 'folder' };
type SavedProject = { path: string; manual?: boolean; items: Item[] };
type GitOverview = { state: 'unavailable' } | {
  state: 'ready'; root: string; branch: string; truncated: boolean;
  changes: { path: string; status: string }[];
  worktrees: { path: string; head: string; branch: string | null; detached: boolean; locked: boolean; prunable: boolean }[];
};
type Project = { key: string; path: string; label: string };
export const developmentWorkspaceStorageKey = 'abcde.development.workspace';
const button = 'rounded-lg border border-neutral-700 px-3 py-2 text-sm text-neutral-100 disabled:opacity-40';

export function readDevelopmentProjects(): SavedProject[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(developmentWorkspaceStorageKey) ?? '[]');
    if (Array.isArray(value)) return value.filter(project => project && typeof project.path === 'string' &&
      Array.isArray(project.items) && project.items.every((item: Item) =>
        item && typeof item.path === 'string' && (item.kind === 'file' || item.kind === 'folder')));
  } catch { /* The workspace can still show connected projects. */ }
  return [];
}

async function inspect(path: string, git = false): Promise<Item & { git?: GitOverview }> {
  const response = await fetch('/api/local/workspace/inspect', {
    method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(15_000),
    headers: { 'content-type': 'application/json', 'x-agent-bridge': '1' },
    body: JSON.stringify({path, git}),
  });
  if (response.status === 404) throw new Error('No accessible local file or folder at that path.');
  if (!response.ok) throw new Error('Workspace inspection failed. Try again.');
  return response.json();
}

function PathForm({ label, action, onAdd }: { label: string; action: string; onAdd: (path: string) => Promise<void> }) {
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !path.trim()) return;
    setBusy(true);
    setError('');
    try { await onAdd(path.trim()); setPath(''); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The path could not be added.'); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="flex flex-wrap items-start gap-2">
    <input aria-label={label} placeholder={label} value={path} maxLength={4096}
      onChange={event => setPath(event.currentTarget.value)}
      className="min-w-0 flex-1 rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-white"/>
    <button className={button} disabled={busy || !path.trim()}>{busy ? 'Checking path…' : action}</button>
    {error && <p role="alert" className="basis-full text-sm text-red-300">{error}</p>}
  </form>;
}

type Section='files'|'git'|'trees';
function ProjectDetails({ project, saved, save, section }: {
  section?:Section;
  project: Project; saved?: SavedProject; save: (change: (current: SavedProject[]) => SavedProject[]) => void;
}) {
  const [git, setGit] = useState<GitOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function refreshGit() {
    if (loading) return;
    setLoading(true);
    setError('');
    try { setGit((await inspect(project.path, true)).git ?? { state: 'unavailable' }); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Git inspection failed.'); }
    finally { setLoading(false); }
  }
  function updateItems(change: (items: Item[]) => Item[]) {
    save(current => {
      const existing = current.find(entry => projectFolderKey(entry.path) === project.key);
      return [...current.filter(entry => projectFolderKey(entry.path) !== project.key),
        { path: saved?.path ?? project.path, manual: existing?.manual, items: change(existing?.items ?? []) }];
    });
  }
  return <details className="rounded-xl border border-neutral-800 bg-neutral-900 p-4">
    <summary className="cursor-pointer break-all font-semibold text-white">{project.label}</summary>
    {project.label !== project.path && <p className="mt-2 break-all text-sm text-neutral-400">{project.path}</p>}
    {(!section||section==='files')&&<section aria-label={project.label + ' attachments'} className="mt-4 space-y-2">
      <h3 className="text-sm font-semibold text-white">Files and folders</h3>
      {saved?.manual && <button type="button" className={button} onClick={()=>{
        const prompt = 'Remove ' + saved.path + ' and its saved references (' + saved.items.length + ') from this browser? Files, Git worktrees, groups and sessions stay intact. Connected projects remain visible.';
        if (!window.confirm(prompt)) return;
        save(current => current.filter(entry => {
          if (projectFolderKey(entry.path) !== project.key) return true;
          if (JSON.stringify(entry) !== JSON.stringify(saved)) throw new Error('changed');
          return false;
        }));
      }}>Remove saved project</button>}
      <PathForm label={'Local file or folder path for ' + project.label} action="Add path" onAdd={async path=>{
        const item = await inspect(path);
        updateItems(items => items.some(entry => projectFolderKey(entry.path) === projectFolderKey(item.path))
          ? items : [...items, {path:item.path,kind:item.kind}]);
      }}/>
      {(saved?.items ?? []).map(item => <div key={item.path} className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="break-all text-neutral-200">{item.path} <span className="text-neutral-400">({item.kind})</span></span>
        <button type="button" aria-label={'Remove reference to ' + item.path} className={button}
          onClick={()=>updateItems(items=>items.filter(entry=>entry.path!==item.path))}>Remove reference</button>
      </div>)}
    </section>}
    {section!=='files'&&<section aria-label={project.label + ' Git overview'} className="mt-4 space-y-2 border-t border-neutral-800 pt-3">
      <button type="button" className={button} disabled={loading} onClick={()=>void refreshGit()}>
        {loading ? 'Reading Git…' : git ? 'Refresh Git overview' : 'View Git overview'}
      </button>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {!error && git?.state === 'unavailable' && <p className="text-sm text-neutral-400">Git information is unavailable for this folder.</p>}
      {!error && git?.state === 'ready' && <>
        <p className="break-all text-sm text-neutral-300">{git.root} · {git.branch}</p>
        {section!=='trees'&&<><h3 className="text-sm font-semibold text-white">Changed files</h3>
        {git.changes.length ? <ul className="space-y-1">{git.changes.map(change=>
          <li key={change.path} className="break-all text-sm text-neutral-300"><code className="mr-2 whitespace-pre text-amber-300">{change.status}</code>{change.path}</li>)}</ul>
          : <p className="text-sm text-neutral-400">Working tree is clean.</p>}
        </>}
        {section!=='git'&&<><h3 className="text-sm font-semibold text-white">Worktrees</h3>
        <ul className="space-y-1">{git.worktrees.map(tree=><li key={tree.path} className="break-all text-sm text-neutral-300">
          {tree.path} · {tree.branch || (tree.detached ? 'Detached HEAD' : 'No branch')}{tree.head ? ' · ' + tree.head.slice(0, 12) : ''}
          {tree.locked ? ' · Locked' : ''}{tree.prunable ? ' · Missing or prunable' : ''}
        </li>)}</ul>
        </>}
        {git.truncated && <p className="text-sm text-neutral-400">Showing the first 150 entries in each list.</p>}
      </>}
    </section>}
  </details>;
}

export function DevelopmentWorkspace({ connected, section }: { connected: Project[]; section?:Section }) {
  const [saved, setSaved] = useState(readDevelopmentProjects);
  const [storageError, setStorageError] = useState("");
  useEffect(()=>{
    const sync = (event: StorageEvent) => { if (event.key === developmentWorkspaceStorageKey || event.key === null) setSaved(readDevelopmentProjects()); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  function save(change: (current: SavedProject[]) => SavedProject[]) {
    let next: SavedProject[];
    try { next = change(readDevelopmentProjects()); }
    catch {
      setSaved(readDevelopmentProjects());
      setStorageError('Project references changed in another tab. Review them and try again.');
      return;
    }
    try {
      localStorage.setItem(developmentWorkspaceStorageKey, JSON.stringify(next));
      setSaved(next);
      setStorageError('');
    } catch {
      setStorageError('This browser could not save the Workspace change.');
    }
  }
  const projects = new Map(connected.map(project=>[project.key,project]));
  const savedByKey = new Map(saved.map(project=>[projectFolderKey(project.path),project]));
  for (const [key, entry] of savedByKey) if ((entry.manual || entry.items.length) && !projects.has(key)) {
    projects.set(key,{key,path:entry.path,label:entry.path});
  }
  return <div className="space-y-4">
    {(!section||section==='files')?<PathForm label="Local project folder path"  action="Add project folder" onAdd={async path=>{
      const folder = await inspect(path);
      if (folder.kind !== 'folder') throw new Error('Choose a folder for the project.');
      const key = projectFolderKey(folder.path);
      save(current=>{
        const existing = current.find(entry=>projectFolderKey(entry.path)===key);
        return [...current.filter(entry=>projectFolderKey(entry.path)!==key), { path:folder.path, manual:true, items:existing?.items??[] }];
      });
    }}/>:<a className="bridge-section-link" href="#/context/files">Add a project folder</a>}
    {storageError && <p role="alert" className="text-sm text-red-300">{storageError}</p>}
    {projects.size===0 && <p className="text-sm text-neutral-400">Add a project folder to attach paths and inspect Git.</p>}
    {[...projects.values()].sort((a,b)=>a.label.localeCompare(b.label)).map(project=>
      <ProjectDetails section={section} key={project.key} project={project} saved={savedByKey.get(project.key)} save={save}/>)}
  </div>;
}
