import { bundleRequest, executionHistoryRequest, getProjectRequest, treeRequest } from '../api/projects';
import { guessEntryFile } from './language';

const workspaceMemoryCache = new Map();
const inFlightPrefetches = new Map();
let assetsWarmPromise = null;

const WS_STORAGE_PREFIX = 'skycode_ws_';
const MAX_LOCALSTORAGE_BYTES = 360000;

/**
 * Populates a case-tolerant lookup map from a file map or open-tabs array.
 */
export function buildFileContentsMap(allFiles, openFiles) {
  const map = {};
  if (allFiles && typeof allFiles === 'object') {
    for (const [path, content] of Object.entries(allFiles)) {
      if (path && typeof content === 'string') {
        map[path] = content;
        map[path.toLowerCase()] = content;
      }
    }
  }
  if (Array.isArray(openFiles)) {
    for (const f of openFiles) {
      if (f?.path && typeof f.content === 'string') {
        map[f.path] = f.content;
        map[f.path.toLowerCase()] = f.content;
      }
    }
  }
  return map;
}

/**
 * Reads cached workspace metadata, file tree, open tabs, and all preloaded file contents.
 */
export function readWorkspaceCache(projectId) {
  if (!projectId) return null;
  const mem = workspaceMemoryCache.get(projectId);
  if (mem) return mem;

  try {
    const raw = localStorage.getItem(`${WS_STORAGE_PREFIX}${projectId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      workspaceMemoryCache.set(projectId, parsed);
      return parsed;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

/**
 * Persists workspace data to instant RAM cache and bounded localStorage.
 */
export function writeWorkspaceCache(projectId, data) {
  if (!projectId || !data) return;
  const existing = workspaceMemoryCache.get(projectId) || {};
  const merged = {
    ...existing,
    ...data,
    allFiles: data.allFiles ?? existing.allFiles ?? {},
    updatedAt: Date.now()
  };

  workspaceMemoryCache.set(projectId, merged);

  try {
    let serialized = JSON.stringify(merged);
    if (serialized.length > MAX_LOCALSTORAGE_BYTES) {
      // Drop bulky allFiles map first while preserving open tabs and tree
      const trimmed = { ...merged, allFiles: undefined };
      serialized = JSON.stringify(trimmed);
    }
    if (serialized.length <= MAX_LOCALSTORAGE_BYTES) {
      localStorage.setItem(`${WS_STORAGE_PREFIX}${projectId}`, serialized);
    }
  } catch {
    // Ignore quota errors cleanly
  }
}

/**
 * Preloads the WorkspacePage route chunk and warms Monaco Editor assets in the background.
 */
export function prefetchWorkspaceAssets() {
  if (assetsWarmPromise) return assetsWarmPromise;

  assetsWarmPromise = Promise.all([
    import('../pages/WorkspacePage').catch(() => null),
    import('@monaco-editor/react')
      .then(({ loader }) => loader.init())
      .catch(() => null)
  ]);

  return assetsWarmPromise;
}

/**
 * Returns an active in-flight prefetch promise for a project, if one is currently running.
 */
export function getInFlightProjectPrefetch(projectId) {
  return projectId ? inFlightPrefetches.get(projectId) || null : null;
}

/**
 * Fetches project metadata, file tree, all file contents, and execution history in parallel
 * before the user even enters the workspace. Deduplicated per projectId.
 */
export function prefetchProjectWorkspace(projectOrId, { force = false } = {}) {
  const projectId = typeof projectOrId === 'string' ? projectOrId : projectOrId?._id;
  if (!projectId) return Promise.resolve(null);

  const existingInFlight = inFlightPrefetches.get(projectId);
  if (existingInFlight) return existingInFlight;

  const existingCache = readWorkspaceCache(projectId);
  if (!force && existingCache?.updatedAt && Date.now() - existingCache.updatedAt < 15000 && existingCache.project && (existingCache.tree?.length || existingCache.openFiles?.length)) {
    return Promise.resolve(existingCache);
  }

  const projectPromise =
    typeof projectOrId === 'object' && projectOrId?._id && projectOrId?.language && existingCache?.project
      ? Promise.resolve(projectOrId)
      : getProjectRequest(projectId).catch(() => (typeof projectOrId === 'object' ? projectOrId : existingCache?.project || null));

  const bundlePromise = bundleRequest(projectId).catch(async () => {
    const tree = await treeRequest(projectId).catch(() => []);
    return { tree, files: [] };
  });

  const historyPromise = executionHistoryRequest(projectId).catch(() => []);

  const task = Promise.all([projectPromise, bundlePromise, historyPromise])
    .then(([nextProject, bundle, history]) => {
      const tree = bundle?.tree || existingCache?.tree || [];
      const preloadedFiles = bundle?.files || [];
      const allFiles = { ...(existingCache?.allFiles || {}) };

      for (const f of preloadedFiles) {
        if (f?.path && typeof f.content === 'string') {
          allFiles[f.path] = f.content;
        }
      }

      const preferred =
        existingCache?.activeFile ||
        (tree.length > 0 ? guessEntryFile(tree, nextProject?.language ?? 'python') : null);

      const baseOpen =
        existingCache?.openFiles?.length > 0
          ? existingCache.openFiles
          : preferred
            ? [{ path: preferred, content: allFiles[preferred] ?? '', dirty: false }]
            : [];

      const openFiles = baseOpen.map((f) => {
        if (f.dirty) return f;
        const freshContent = allFiles[f.path];
        return freshContent !== undefined ? { ...f, content: freshContent, dirty: false } : f;
      });

      const hydrated = {
        project: nextProject,
        tree,
        allFiles,
        openFiles,
        activeFile: preferred || openFiles[0]?.path || null,
        history
      };

      writeWorkspaceCache(projectId, hydrated);
      return hydrated;
    })
    .finally(() => {
      inFlightPrefetches.delete(projectId);
    });

  inFlightPrefetches.set(projectId, task);
  return task;
}
