export function projectFolder(peer: { projectRoot?: string; cwd?: string }) {
  return peer.projectRoot || peer.cwd || '';
}

export function projectFolderKey(path: string) {
  const windows = /^(?:[a-z]:|\\\\|\/\/)/i.test(path);
  const normalized = windows ? path.replaceAll('\\', '/').toLowerCase() : path;
  return normalized.replace(/\/+$/, '') || normalized;
}

export function projectDisplayLabel(path: string, chatTitle?: string | null) {
  const projectId = /(?:^|[\\/])\.chatgpt-projects[\\/]g-p-([0-9a-f]+)[\\/]*$/i.exec(path)?.[1];
  if (!projectId) return path;
  const identity = 'Codex project · ' + projectId.slice(-8);
  const title = chatTitle?.trim();
  return title ? title + ' · ' + identity : identity;
}
