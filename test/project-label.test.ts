import { expect, it } from 'vitest';
import { projectDisplayLabel, projectFolder, projectFolderKey } from '../apps/dashboard/src/project-label.js';

it('uses a reported project root across nested working directories', () => {
  expect(projectFolder({ projectRoot: 'C:/Work/Atlas', cwd: 'C:/Work/Atlas/app' })).toBe('C:/Work/Atlas');
  expect(projectFolder({ cwd: 'C:/Work/Atlas/app' })).toBe('C:/Work/Atlas/app');
});

it('matches Windows paths without merging distinct case-sensitive folders', () => {
  expect(projectFolderKey('C:\\Work\\Atlas\\')).toBe(projectFolderKey('c:/work/atlas'));
  expect(projectFolderKey('\\\\host\\Share\\Atlas')).toBe(projectFolderKey('//host/share/atlas'));
  expect(projectFolderKey('/work/Atlas')).not.toBe(projectFolderKey('/work/atlas'));
  expect(projectFolderKey('/')).toBe('/');
});

it('labels opaque Codex folders without changing their identity', () => {
  const path = 'C:/data/.chatgpt-projects/g-p-aabbccdd00112233';
  expect(projectDisplayLabel(path, 'Atlas review')).toBe('Atlas review · Codex project · 00112233');
  expect(projectDisplayLabel(path)).toBe('Codex project · 00112233');
  expect(projectDisplayLabel('C:/Work/Atlas', 'Atlas review')).toBe('C:/Work/Atlas');
});
