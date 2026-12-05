import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { Sidebar } from '../components/layout/Sidebar';
import { Explorer } from '../components/editor/Explorer';
import { SearchPanel } from '../components/editor/SearchPanel';
import { SettingsPanel } from '../components/editor/SettingsPanel';
import { FileTabs } from '../components/editor/FileTabs';
import { CodeEditor } from '../components/editor/CodeEditor';
import { BottomPanel } from '../components/editor/BottomPanel';
import {
  bundleRequest,
  createFolderRequest,
  deleteItemRequest,
  executionHistoryRequest,
  getProjectRequest,
  readFileRequest,
  renameItemRequest,
  runProjectRequest,
  saveFileRequest,
  searchProjectRequest,
  treeRequest,
  updateProjectRequest,
  uploadFilesRequest
} from '../api/projects';
import { useThemeMode } from '../hooks/useThemeMode';
import { detectLanguageFromPath, guessEntryFile } from '../utils/language';
import { addNodeToTree, removeNodeFromTree, renameNodeInTree } from '../utils/tree';
import {
  buildFileContentsMap,
  getInFlightProjectPrefetch,
  prefetchWorkspaceAssets,
  readWorkspaceCache,
  writeWorkspaceCache
} from '../utils/workspaceCache';
import { Play, Terminal, Cloud } from 'lucide-react';

const hasCachedWorkspace = (cached) =>
  Boolean(cached?.project && ((cached.tree && cached.tree.length > 0) || (cached.openFiles && cached.openFiles.length > 0)));

export function WorkspacePage() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const { theme } = useThemeMode();

  const initialWorkspace = useMemo(() => readWorkspaceCache(projectId), [projectId]);

  const [sidebarView, setSidebarView] = useState('explorer');
  const [currentProjectId, setCurrentProjectId] = useState(projectId);
  const [isWorkspaceReady, setIsWorkspaceReady] = useState(() => hasCachedWorkspace(initialWorkspace));
  const [isEditorReady, setIsEditorReady] = useState(false);
  const [overlayPhase, setOverlayPhase] = useState('visible'); // 'visible' | 'fading' | 'hidden'
  const [project, setProject] = useState(() => initialWorkspace?.project || null);
  const [tree, setTree] = useState(() => initialWorkspace?.tree || []);
  const [openFiles, setOpenFiles] = useState(() => initialWorkspace?.openFiles || []);
  const [activeFile, setActiveFile] = useState(() => initialWorkspace?.activeFile || (initialWorkspace?.openFiles?.[0]?.path ?? null));
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [latestExecution, setLatestExecution] = useState(() => initialWorkspace?.history?.[0] ?? null);

  const autosaveTimer = useRef(null);
  const editorMountedOnceRef = useRef(false);
  const fileContentsRef = useRef(
    buildFileContentsMap(initialWorkspace?.allFiles, initialWorkspace?.openFiles)
  );
  const activeFileRef = useRef(activeFile);
  activeFileRef.current = activeFile;
  const openFilesRef = useRef(openFiles);
  openFilesRef.current = openFiles;
  const projectRef = useRef(project);
  projectRef.current = project;

  // Synchronously adjust state during render when switching projects (0ms instant transition, zero frame lag)
  if (currentProjectId !== projectId) {
    setCurrentProjectId(projectId);

    const cached = readWorkspaceCache(projectId);
    const cachedProject = cached?.project || null;
    const cachedTree = Array.isArray(cached?.tree) ? cached.tree : [];
    const cachedOpenFiles = Array.isArray(cached?.openFiles) ? cached.openFiles : [];
    const cachedActive = cached?.activeFile || (cachedOpenFiles[0]?.path ?? null);

    setIsWorkspaceReady(hasCachedWorkspace(cached));
    setIsEditorReady(editorMountedOnceRef.current);
    setOverlayPhase('visible');
    setProject(cachedProject);
    setTree(cachedTree);
    setOpenFiles(cachedOpenFiles);
    setActiveFile(cachedActive);
    setLatestExecution(cached?.history?.[0] ?? null);

    fileContentsRef.current = buildFileContentsMap(cached?.allFiles, cachedOpenFiles);
    activeFileRef.current = cachedActive;
    openFilesRef.current = cachedOpenFiles;
    projectRef.current = cachedProject;
  }

  const handleEditorReady = useCallback(() => {
    editorMountedOnceRef.current = true;
    setIsEditorReady(true);
  }, []);

  // Dismiss Loading Workspace overlay smoothly only once BOTH project files/code AND Monaco editor are 100% ready
  useEffect(() => {
    if (overlayPhase !== 'visible') return;
    if (!isWorkspaceReady || !project) return;

    if (isEditorReady || !activeFile) {
      const raf = requestAnimationFrame(() => {
        setOverlayPhase('fading');
      });
      return () => cancelAnimationFrame(raf);
    }

    const safetyTimer = window.setTimeout(() => {
      setOverlayPhase('fading');
    }, 1500);
    return () => window.clearTimeout(safetyTimer);
  }, [overlayPhase, isWorkspaceReady, project, isEditorReady, activeFile]);

  useEffect(() => {
    if (overlayPhase !== 'fading') return;
    const timer = window.setTimeout(() => {
      setOverlayPhase('hidden');
    }, 260);
    return () => window.clearTimeout(timer);
  }, [overlayPhase]);
  const [bottomTab, setBottomTab] = useState('terminal');
  const [stdin, setStdin] = useState('');
  const [busy, setBusy] = useState(false);
  const [terminalHeight, setTerminalHeight] = useState(250);
  const [isTerminalVisible, setIsTerminalVisible] = useState(true);
  const isResizingRef = useRef(false);
  const terminalRef = useRef(null);

  const [windowWidth, setWindowWidth] = useState(typeof window !== 'undefined' ? window.innerWidth : 1200);

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const dynamicCodeFontSize = useMemo(() => {
    const customSize = project?.settings?.fontSize;
    if (customSize && customSize !== 14 && customSize !== 15) {
      return customSize;
    }
    // Perfect responsive font sizes calibrated for each device screen:
    if (windowWidth < 480) return 12.5; // Small mobile phones (iPhone SE, Galaxy A)
    if (windowWidth < 640) return 13;   // Standard mobile phones (iPhone 14/15, Pixel)
    if (windowWidth < 768) return 13.5; // Large mobile / Phablets
    if (windowWidth < 1024) return 14;  // Tablets / iPads
    if (windowWidth < 1280) return 14.5;// Compact Laptops / Chromebooks
    if (windowWidth < 1536) return 15;  // Standard 13-15" Laptops (MacBook Air/Pro)
    if (windowWidth < 1920) return 15.5;// External 1080p Desktop Monitors
    if (windowWidth < 2560) return 16;  // 2K / 1440p Desktop Monitors
    return 17;                          // 4K / Ultrawide Displays
  }, [windowWidth, project?.settings?.fontSize]);

  const toggleTerminal = () => {
    setIsTerminalVisible((prev) => !prev);
    if (!isTerminalVisible) {
      setBottomTab('terminal');
    }
  };

  const handleResizeMouseDown = useCallback((e) => {
    e.preventDefault();
    isResizingRef.current = true;
    const startY = e.clientY;
    const startHeight = terminalHeight;

    const handleMouseMove = (moveEvent) => {
      if (!isResizingRef.current) return;
      const deltaY = startY - moveEvent.clientY;
      const newHeight = Math.max(100, Math.min(600, startHeight + deltaY));
      setTerminalHeight(newHeight);
    };

    const handleMouseUp = () => {
      isResizingRef.current = false;
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  }, [terminalHeight]);

  const [selectedFolder, setSelectedFolder] = useState(null);
  const [pathDialog, setPathDialog] = useState(null);
  const [pathInput, setPathInput] = useState('');
  const [pathDialogBusy, setPathDialogBusy] = useState(false);
  const [pathDialogSaveSelectedFile, setPathDialogSaveSelectedFile] = useState(true);

  const activeContent = useMemo(() => {
    if (!activeFile) return '';
    const cached = fileContentsRef.current[activeFile] ?? fileContentsRef.current[activeFile.toLowerCase()];
    if (cached !== undefined) return cached;
    const lower = activeFile.toLowerCase();
    const inOpen = openFiles.find((file) => file.path && file.path.toLowerCase() === lower);
    return inOpen?.content ?? '';
  }, [activeFile, openFiles]);

  const loadWorkspace = async (targetId = projectId) => {
    if (!targetId) return;
    void prefetchWorkspaceAssets();

    try {
      const inFlight = getInFlightProjectPrefetch(targetId);
      let nextProject;
      let treeFiles = [];
      let preloadedFiles = [];
      let history = [];

      if (inFlight) {
        const prefetched = await inFlight.catch(() => null);
        if (targetId !== projectId) return;
        nextProject = prefetched?.project || null;
        treeFiles = prefetched?.tree || [];
        history = prefetched?.history || [];
        if (prefetched?.allFiles) {
          for (const [p, content] of Object.entries(prefetched.allFiles)) {
            if (typeof content === 'string') {
              fileContentsRef.current[p] = content;
              fileContentsRef.current[p.toLowerCase()] = content;
              preloadedFiles.push({ path: p, content });
            }
          }
        }
      }

      if (!nextProject) {
        // 1. Fetch project metadata, full bundled code files, and execution history in parallel
        const [projRes, bundle, histRes] = await Promise.all([
          getProjectRequest(targetId),
          bundleRequest(targetId).catch(async () => {
            const tree = await treeRequest(targetId).catch(() => []);
            return { tree, files: [] };
          }),
          executionHistoryRequest(targetId).catch(() => [])
        ]);

        if (targetId !== projectId) return;
        nextProject = projRes;
        treeFiles = bundle.tree || [];
        preloadedFiles = bundle.files || [];
        history = histRes || [];
      }

      // 2. Pre-populate memory cache with EVERY single code file immediately!
      for (const f of preloadedFiles) {
        if (f.path && typeof f.content === 'string') {
          fileContentsRef.current[f.path] = f.content;
          fileContentsRef.current[f.path.toLowerCase()] = f.content;
        }
      }

      // If bundle had no files (e.g. older backend deployment), pre-fetch all files from tree in parallel
      if (preloadedFiles.length === 0 && treeFiles.length > 0) {
        const textPaths = [];
        const walkTree = (nodes) => {
          for (const n of nodes) {
            if (n.type === 'file') {
              const lower = n.name.toLowerCase();
              if (!lower.endsWith('.zip') && !lower.endsWith('.tar.gz') && !lower.endsWith('.tar') && !lower.endsWith('.rar')) {
                textPaths.push(n.path);
              }
            } else if (n.children) {
              walkTree(n.children);
            }
          }
        };
        walkTree(treeFiles);

        await Promise.all(
          textPaths.map((p) =>
            readFileRequest(targetId, p)
              .then((file) => {
                if (file && typeof file.content === 'string') {
                  fileContentsRef.current[file.path] = file.content;
                  fileContentsRef.current[file.path.toLowerCase()] = file.content;
                }
              })
              .catch(() => {})
          )
        );
      }

      // 3. Auto-create starter file if project has no files
      if (treeFiles.length === 0 && nextProject) {
        const defaultEntryMap = {
          python: 'main.py',
          javascript: 'index.js',
          c: 'main.c',
          java: 'Main.java',
          cpp: 'main.cpp'
        };
        const defaultContentMap = {
          python: 'print("Hello from SkyCode!")\n',
          javascript: 'console.log("Hello from SkyCode!");\n',
          c: '#include <stdio.h>\n\nint main() {\n    printf("Hello from SkyCode!\\n");\n    return 0;\n}\n',
          java: 'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from SkyCode!");\n    }\n}\n',
          cpp: '#include <iostream>\n\nint main() {\n    std::cout << "Hello from SkyCode!" << std::endl;\n    return 0;\n}\n'
        };
        const lang = nextProject.language || 'python';
        const initialFile = defaultEntryMap[lang] || 'main.py';
        const initialContent = defaultContentMap[lang] || 'print("Hello from SkyCode!")\n';
        try {
          await saveFileRequest(targetId, initialFile, initialContent);
          treeFiles = await treeRequest(targetId);
          fileContentsRef.current[initialFile] = initialContent;
          fileContentsRef.current[initialFile.toLowerCase()] = initialContent;
        } catch (err) {
          console.warn('Initial starter file setup:', err);
        }
      }

      // 4. Resolve the active entry file
      const preferred = activeFileRef.current || activeFile || (treeFiles.length > 0 ? guessEntryFile(treeFiles, nextProject?.language ?? 'python') : null);

      if (preferred && fileContentsRef.current[preferred] === undefined && fileContentsRef.current[preferred.toLowerCase()] === undefined) {
        try {
          const fetched = await readFileRequest(targetId, preferred);
          if (fetched && typeof fetched.content === 'string') {
            fileContentsRef.current[fetched.path] = fetched.content;
            fileContentsRef.current[fetched.path.toLowerCase()] = fetched.content;
          }
        } catch {}
      }

      // 5. Populate and keep all previously opened tabs with their full preloaded code (preserving unsaved local edits)
      setOpenFiles((current) => {
        let baseFiles = current.length > 0 ? current : (preferred ? [{ path: preferred, content: fileContentsRef.current[preferred] ?? '', dirty: false }] : []);
        return baseFiles.map((f) => {
          if (f.dirty) return f;
          const content = fileContentsRef.current[f.path] ?? fileContentsRef.current[f.path.toLowerCase()] ?? f.content ?? '';
          return { ...f, content, dirty: false };
        });
      });

      if (preferred && !activeFileRef.current) {
        setActiveFile(preferred);
      }

      setProject(nextProject);
      setTree(treeFiles);
      setLatestExecution(history[0] ?? null);
      writeWorkspaceCache(targetId, {
        project: nextProject,
        tree: treeFiles,
        allFiles: fileContentsRef.current,
        history
      });
    } finally {
      // 6. Complete loading screen if it wasn't already instant-rendered from cache
      setIsWorkspaceReady(true);
    }
  };

  useEffect(() => {
    if (!projectId) {
      navigate('/');
      return;
    }
    void loadWorkspace();
  }, [projectId]);

  // Persist workspace state to RAM + localStorage for instantaneous re-entries and refresh recovery
  useEffect(() => {
    if (!projectId || !project) return;
    writeWorkspaceCache(projectId, {
      project,
      tree,
      openFiles: openFiles.map((f) => ({
        path: f.path,
        content: fileContentsRef.current[f.path] ?? f.content ?? '',
        dirty: Boolean(f.dirty)
      })),
      activeFile,
      allFiles: fileContentsRef.current
    });
  }, [projectId, project, tree, openFiles, activeFile]);

  const updateOpenFile = (filePath, content, dirty = true) => {
    fileContentsRef.current[filePath] = content;
    const currentFile = openFilesRef.current.find((f) => f.path === filePath);
    if (currentFile && !currentFile.dirty && dirty) {
      setOpenFiles((current) =>
        current.map((file) => (file.path === filePath ? { ...file, dirty: true } : file))
      );
    }
  };

  const saveFile = useCallback(
    async (filePath) => {
      if (!projectId || !filePath) return;
      const currentFile = openFilesRef.current.find((file) => file.path === filePath);
      const contentToSave = fileContentsRef.current[filePath] ?? currentFile?.content;
      if (contentToSave === undefined) return;

      await saveFileRequest(projectId, filePath, contentToSave);

      setOpenFiles((current) =>
        current.map((file) =>
          file.path === filePath ? { ...file, content: contentToSave, dirty: false } : file
        )
      );
    },
    [projectId]
  );

  const saveActiveFile = useCallback(async () => {
    const currentActive = activeFileRef.current;
    if (currentActive) {
      await saveFile(currentActive);
    }
  }, [saveFile]);

  const triggerAutosave = useCallback(
    (filePath) => {
      if (autosaveTimer.current) {
        window.clearTimeout(autosaveTimer.current);
      }
      autosaveTimer.current = window.setTimeout(() => {
        void saveFile(filePath);
      }, 1500);
    },
    [saveFile]
  );

  useEffect(() => {
    const handleShortcut = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveActiveFile();
      }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        void runActiveFile();
      }
    };

    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [saveActiveFile, project]);

  const openFile = async (filePath) => {
    if (!projectId || !filePath) return;
    const clean = filePath.trim().replace(/^['"]|['"]$/g, '').replace(/^\.\//, '').replace(/^\/+/, '');
    const lower = clean.toLowerCase();

    // 1. Instant check in preloaded memory cache (0ms switch, zero latency)
    const cachedContent = fileContentsRef.current[clean] ?? fileContentsRef.current[lower];

    const existing = openFilesRef.current.find(
      (file) => file.path.toLowerCase() === lower
    );

    if (existing) {
      setActiveFile(existing.path);
      if (cachedContent !== undefined && existing.content !== cachedContent) {
        setOpenFiles((current) =>
          current.map((f) => (f.path.toLowerCase() === lower ? { ...f, content: cachedContent } : f))
        );
      }
      return;
    }

    if (cachedContent !== undefined) {
      setOpenFiles((current) => [...current, { path: clean, content: cachedContent, dirty: false }]);
      setActiveFile(clean);
      return;
    }

    // 2. Binary archive protection: avoid corrupting or displaying raw binary text for archives
    if (lower.endsWith('.zip') || lower.endsWith('.tar.gz') || lower.endsWith('.tar') || lower.endsWith('.rar')) {
      const notice = `// Binary archive file (${clean})\n// Archives cannot be edited directly in the code editor.`;
      fileContentsRef.current[clean] = notice;
      fileContentsRef.current[lower] = notice;
      setOpenFiles((current) => [...current, { path: clean, content: notice, dirty: false }]);
      setActiveFile(clean);
      return;
    }

    // 3. Fallback: fetch from server if newly created or not in initial bundle
    try {
      const file = await readFileRequest(projectId, clean);
      if (file && typeof file.content === 'string') {
        fileContentsRef.current[file.path] = file.content;
        fileContentsRef.current[file.path.toLowerCase()] = file.content;
        setOpenFiles((current) => [...current, { path: file.path, content: file.content, dirty: false }]);
        setActiveFile(file.path);
      }
    } catch (err) {
      console.warn('Failed to read file:', err);
    }
  };

  const runActiveFile = async (overrideStdin = null) => {
    if (!projectId) return;

    // 1. Resolve target file with robust multi-layer fallback
    const rawTarget =
      activeFileRef.current ||
      activeFile ||
      openFilesRef.current[0]?.path ||
      (tree && guessEntryFile(tree, projectRef.current?.language ?? 'python'));

    if (!rawTarget) {
      return;
    }

    const cleanPath = (p) => (p ? p.trim().replace(/^['"]|['"]$/g, '').replace(/^\.\//, '').replace(/^\/+/, '') : '');
    let targetFile = cleanPath(rawTarget);

    if (!activeFile && targetFile) {
      setActiveFile(targetFile);
    }

    // 2. Find exact canonical node in tree (case-insensitive lookup to handle OS/casing discrepancies)
    let canonicalTarget = targetFile;
    const findExactNode = (nodes, p) => {
      if (!nodes || !p) return null;
      const lower = p.toLowerCase();
      for (const n of nodes) {
        if (n.path && cleanPath(n.path).toLowerCase() === lower) return cleanPath(n.path);
        if (n.children) {
          const res = findExactNode(n.children, p);
          if (res) return res;
        }
      }
      return null;
    };
    if (tree) {
      const matched = findExactNode(tree, targetFile);
      if (matched) canonicalTarget = matched;
    }

    // 3. Make terminal visible and switch tab immediately
    setIsTerminalVisible(true);
    setBottomTab('terminal');

    // 4. Retrieve latest content if loaded/dirty
    const matchedDoc = openFilesRef.current.find((f) => cleanPath(f.path).toLowerCase() === targetFile.toLowerCase());
    const contentToSave =
      fileContentsRef.current[targetFile] ??
      fileContentsRef.current[canonicalTarget] ??
      matchedDoc?.content;

    const usingInteractiveTerminal = Boolean(terminalRef.current && terminalRef.current.startInteractiveExecution);

    // 5. Save non-active dirty tabs in background; active entry file is saved atomically over WS when interactive
    try {
      if (!usingInteractiveTerminal && typeof contentToSave === 'string' && contentToSave.length > 0) {
        saveFileRequest(projectId, canonicalTarget, contentToSave).catch(() => {});
        if (targetFile !== canonicalTarget) {
          saveFileRequest(projectId, targetFile, contentToSave).catch(() => {});
        }
      }
      for (const doc of openFilesRef.current) {
        if (doc.dirty && cleanPath(doc.path) !== canonicalTarget && cleanPath(doc.path) !== targetFile) {
          const docContent = fileContentsRef.current[doc.path] ?? doc.content;
          if (typeof docContent === 'string' && docContent.length > 0) {
            saveFileRequest(projectId, doc.path, docContent).catch(() => {});
          }
        }
      }
      setOpenFiles((current) => current.map((f) => ({ ...f, dirty: false })));
    } catch (err) {
      console.warn('Background save error:', err);
    }

    const effectiveLanguage = detectLanguageFromPath(canonicalTarget) || (projectRef.current?.language || 'python');

    // 6. Ensure Node.js projects support CommonJS require()
    if (effectiveLanguage === 'javascript' && tree) {
      const hasPackageJson = (function checkPkg(nodes) {
        for (const n of nodes) {
          if (n.type === 'file' && (n.name === 'package.json' || n.path === 'package.json')) return true;
          if (n.children && checkPkg(n.children)) return true;
        }
        return false;
      })(tree);

      if (!hasPackageJson) {
        try {
          saveFileRequest(
            projectId,
            'package.json',
            JSON.stringify({ name: 'my-app', version: '1.0.0', type: 'commonjs' }, null, 2)
          ).then(() => treeRequest(projectId).then(setTree)).catch(() => {});
        } catch (e) {
          console.warn('Auto package.json setup:', e);
        }
      }
    }

    // 7. Run immediately in interactive terminal with content override (0ms latency!)
    if (terminalRef.current && terminalRef.current.startInteractiveExecution) {
      terminalRef.current.startInteractiveExecution(
        canonicalTarget,
        effectiveLanguage,
        typeof contentToSave === 'string' && contentToSave.length > 0 ? contentToSave : undefined
      );
      return;
    }

    const currentStdin = overrideStdin !== null ? overrideStdin : stdin;

    setBusy(true);
    try {
      const response = await runProjectRequest(
        projectId,
        canonicalTarget,
        effectiveLanguage,
        currentStdin
      );
      setLatestExecution(response.execution);
      await loadWorkspace();
    } finally {
      setBusy(false);
    }
  };

  const createFile = async (parentFolder = null) => {
    if (!projectId) return;
    const baseFolder = parentFolder || selectedFolder || '';
    setPathDialog({
      mode: 'create-file',
      title: 'Create File',
      confirmLabel: 'Create file',
      initialValue: baseFolder ? `${baseFolder}/` : '',
      onConfirm: async (value) => {
        const filePath = value.trim();
        if (!filePath) return;

        // 1. Optimistically update tree & open tab instantly in 0ms!
        setTree((current) => addNodeToTree(current, filePath, 'file'));
        fileContentsRef.current[filePath] = '';
        setOpenFiles((current) => [...current, { path: filePath, content: '', dirty: false }]);
        setActiveFile(filePath);

        // 2. Persist in background
        try {
          await saveFileRequest(projectId, filePath, '');
        } catch (err) {
          console.warn('Failed to save new file:', err);
        }
      }
    });
    setPathInput(baseFolder ? `${baseFolder}/` : '');
  };

  const createFolder = async (parentFolder = null) => {
    if (!projectId) return;
    const currentActive = activeFileRef.current;
    const activeFileName = currentActive ? currentActive.split('/').pop() : null;
    const baseFolder = parentFolder || selectedFolder || '';

    setPathDialogSaveSelectedFile(Boolean(currentActive));
    setPathDialog({
      mode: 'create-folder',
      title: 'Create Folder',
      confirmLabel: 'Create folder',
      initialValue: baseFolder ? `${baseFolder}/` : '',
      selectedFile: currentActive,
      selectedFileName: activeFileName,
      onConfirm: async (folderNameInput, saveSelectedInside = true) => {
        const folderPath = folderNameInput.trim().replace(/\/+$/, '');
        if (!folderPath) return;

        // 1. Optimistically add folder to tree in 0ms!
        setTree((current) => addNodeToTree(current, folderPath, 'directory'));

        // 2. If moving current active file inside:
        if (currentActive && saveSelectedInside) {
          const targetFilePath = `${folderPath}/${activeFileName}`;
          setTree((current) => addNodeToTree(removeNodeFromTree(current, currentActive), targetFilePath, 'file'));
          setOpenFiles((current) =>
            current.map((file) =>
              file.path === currentActive ? { ...file, path: targetFilePath } : file
            )
          );
          setActiveFile(targetFilePath);
          void renameItemRequest(projectId, currentActive, targetFilePath);
        }

        // 3. Persist folder on backend in background
        try {
          await createFolderRequest(projectId, folderPath);
        } catch (err) {
          console.warn('Failed to create folder:', err);
        }
      }
    });
    setPathInput(baseFolder ? `${baseFolder}/` : '');
  };

  const renamePath = async (path) => {
    if (!projectId) return;
    setPathDialog({
      mode: 'rename',
      title: 'Rename Item',
      confirmLabel: 'Rename',
      initialValue: path,
      onConfirm: async (value) => {
        if (!value || value === path) return;

        // 1. Optimistically update tree & tabs in 0ms!
        setTree((current) => renameNodeInTree(current, path, value));
        setOpenFiles((current) =>
          current.map((file) =>
            file.path === path || file.path.startsWith(`${path}/`)
              ? { ...file, path: file.path.replace(path, value) }
              : file
          )
        );
        if (activeFileRef.current && (activeFileRef.current === path || activeFileRef.current.startsWith(`${path}/`))) {
          setActiveFile(activeFileRef.current.replace(path, value));
        }

        // 2. Persist in background
        try {
          await renameItemRequest(projectId, path, value);
        } catch (err) {
          console.warn('Rename failed:', err);
        }
      }
    });
    setPathInput(path);
  };

  const deletePath = async (path) => {
    if (!projectId) return;
    if (!window.confirm(`Delete ${path}?`)) return;

    // 1. Optimistically remove from tree & tabs in 0ms!
    setTree((current) => removeNodeFromTree(current, path));
    setOpenFiles((current) =>
      current.filter((file) => file.path !== path && !file.path.startsWith(`${path}/`))
    );
    if (activeFileRef.current && (activeFileRef.current === path || activeFileRef.current.startsWith(`${path}/`))) {
      setActiveFile(null);
    }

    // 2. Persist in background
    try {
      await deleteItemRequest(projectId, path);
    } catch (err) {
      console.warn('Delete failed:', err);
    }
  };

  const uploadFiles = async () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = async () => {
      if (!projectId || !input.files?.length) return;
      const fileList = Array.from(input.files);

      // 1. Optimistically add files to tree and cache content in 0ms!
      for (const f of fileList) {
        setTree((current) => addNodeToTree(current, f.name, 'file'));
        try {
          const text = await f.text();
          fileContentsRef.current[f.name] = text;
        } catch {}
      }

      // 2. Persist upload in background
      try {
        await uploadFilesRequest(projectId, fileList);
        const nextTree = await treeRequest(projectId);
        setTree(nextTree);
      } catch (err) {
        console.warn('Upload failed:', err);
      }
    };
    input.click();
  };

  const submitPathDialog = () => {
    if (!pathDialog) return;
    const value = pathInput.trim();
    if (!value) return;

    const dialog = pathDialog;
    setPathDialog(null);
    setPathInput('');

    if (dialog.mode === 'create-folder') {
      void dialog.onConfirm(value, pathDialogSaveSelectedFile);
    } else {
      void dialog.onConfirm(value);
    }
  };

  const search = async () => {
    if (!projectId || !searchQuery.trim()) return;
    setSearchResults(await searchProjectRequest(projectId, searchQuery));
  };

  const updateSettings = async (updates) => {
    if (!projectId || !project) return;
    // Optimistic local state update so sliders and toggles respond instantly with 0ms delay
    setProject((prev) => ({
      ...prev,
      settings: { ...prev?.settings, ...(updates.settings || {}) }
    }));
    try {
      const updated = await updateProjectRequest(projectId, updates);
      setProject(updated);
    } catch (e) {
      console.warn('Update settings failed:', e);
    }
  };

  return (
    <>
      {overlayPhase !== 'hidden' && (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 nb-grid-bg"
          style={{
            background: 'var(--color-canvas)',
            opacity: overlayPhase === 'fading' ? 0 : 1,
            pointerEvents: overlayPhase === 'fading' ? 'none' : 'auto',
            transition: 'opacity 260ms cubic-bezier(0.22, 1, 0.36, 1)',
            willChange: 'opacity',
          }}
        >
          <div
            className="flex flex-col items-center gap-3.5 px-8 py-7 nb-fade-in w-full max-w-xs text-center select-none"
            style={{
              background: '#FFD93D',
              border: '3px solid #000',
              boxShadow: '8px 8px 0px 0px #000',
            }}
          >
            <div
              className="flex items-center justify-center overflow-hidden"
              style={{
                width: 62,
                height: 62,
                background: '#280736',
                border: '3px solid #000',
                boxShadow: '4px 4px 0px 0px #000',
              }}
            >
              <img src="/logo-icon.png" alt="SkyCode" width={62} height={62} decoding="sync" className="w-full h-full object-cover" />
            </div>
            <div className="text-2xl font-black uppercase tracking-tight text-black">SkyCode</div>
            <div className="text-xs font-black uppercase tracking-widest text-black/75">Loading Workspace…</div>
            <div className="w-full h-2.5 bg-black/15 border-2 border-black mt-2 overflow-hidden">
              <div className="h-full bg-black nb-progress-infinite" />
            </div>
          </div>
        </div>
      )}

      <AppShell projectName={project?.name || 'Workspace'}>
        <div className="flex flex-col md:grid h-auto md:h-[calc(100vh-95px)] md:grid-cols-[60px_280px_1fr] gap-3">
        {/* Left Sidebar */}
        <Sidebar
          active={sidebarView}
          onChange={setSidebarView}
          onRun={() => void runActiveFile()}
          isTerminalVisible={isTerminalVisible}
          onToggleTerminal={toggleTerminal}
        />

        {/* Dynamic Left Panel */}
        <div className="min-h-0 h-[280px] md:h-full">
          {sidebarView === 'explorer' ? (
            <Explorer
              tree={tree}
              activeFile={activeFile}
              onOpen={(path) => void openFile(path)}
              onCreateFile={() => void createFile()}
              onCreateFolder={() => void createFolder()}
              onRename={(path) => void renamePath(path)}
              onDelete={(path) => void deletePath(path)}
              onUpload={() => void uploadFiles()}
              onToggleTerminal={toggleTerminal}
            />
          ) : null}
          {sidebarView === 'search' ? (
            <SearchPanel
              query={searchQuery}
              results={searchResults}
              onQueryChange={setSearchQuery}
              onSearch={() => void search()}
              onOpenFile={(path) => void openFile(path)}
            />
          ) : null}
          {sidebarView === 'settings' ? (
            <SettingsPanel
              project={project || {}}
              onAutoSaveChange={(enabled) => void updateSettings({ settings: { autoSave: enabled } })}
              onFontSizeChange={(fontSize) => void updateSettings({ settings: { fontSize } })}
            />
          ) : null}
        </div>

        {/* Main Editor & Terminal Shell */}
        <div
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
          style={{
            background: 'var(--color-panel)',
            border: '3px solid var(--color-border)',
            boxShadow: 'var(--shadow-md)',
          }}
        >
          {/* Unified Minimal Header Bar: File Tabs on Left, Language & Run on Right */}
          <div
            className="flex items-center justify-between px-2.5 py-1.5 shrink-0 select-none"
            style={{
              background: 'var(--color-surface)',
              borderBottom: '3px solid var(--color-border)',
            }}
          >
            {/* File Tabs */}
            <div className="flex items-center gap-1.5 overflow-x-auto min-w-0 flex-1 py-0.5">
              <FileTabs
                openFiles={openFiles.map((file) => file.path)}
                activeFile={activeFile}
                onSelect={(p) => void openFile(p)}
                onClose={(closedPath) =>
                  setOpenFiles((current) => {
                    const next = current.filter((file) => file.path !== closedPath);
                    if (activeFileRef.current === closedPath) {
                      const nextActive = next.length > 0 ? next[next.length - 1].path : null;
                      setActiveFile(nextActive);
                    }
                    return next;
                  })
                }
              />
            </div>

            {/* Right: Language Badge & Run Button */}
            <div className="flex items-center gap-2 shrink-0 pl-2">
              <span
                className="hidden sm:inline px-2.5 py-1 text-xs font-black uppercase tracking-widest"
                style={{
                  background: '#C4B5FD',
                  border: '2px solid #000',
                  boxShadow: '2px 2px 0px 0px #000',
                  color: '#000',
                }}
              >
                {project?.language || 'python'}
              </span>

              <button
                id="workspace-run-btn"
                onClick={() => void runActiveFile()}
                disabled={busy}
                className="flex items-center gap-1.5 px-3 py-1 text-xs font-black uppercase tracking-wider transition-all duration-100 active:translate-x-[1px] active:translate-y-[1px]"
                style={{
                  background: '#FFD93D',
                  border: '2px solid #000',
                  boxShadow: '2px 2px 0px 0px #000',
                  color: '#000',
                  cursor: 'pointer',
                }}
                title="Run Code"
              >
                <Play size={12} strokeWidth={3} className="fill-black" />
                <span>{busy ? 'Running…' : 'Run'}</span>
              </button>
            </div>
          </div>

          {/* Main Editor View */}
          <div className="relative min-h-0 flex-1">
            <div className={`h-full w-full ${activeFile ? 'block' : 'hidden'}`}>
              <CodeEditor
                projectId={projectId}
                filePath={activeFile || ''}
                value={activeContent}
                onReady={handleEditorReady}
                onChange={(nextContent) => {
                  if (!activeFile) return;
                  updateOpenFile(activeFile, nextContent, true);
                  if (projectRef.current?.settings?.autoSave) {
                    triggerAutosave(activeFile);
                  }
                }}
                fontSize={dynamicCodeFontSize}
                theme={theme}
              />
            </div>
            {!activeFile && (
              /* Empty state */
              <div
                className="grid h-full place-items-center text-center select-none p-6"
                style={{ background: 'var(--color-canvas)' }}
              >
                <div className="flex flex-col items-center gap-4">
                  <div
                    className="flex h-16 w-16 items-center justify-center overflow-hidden"
                    style={{
                      background: '#280736',
                      border: '3px solid #000',
                      boxShadow: '6px 6px 0px 0px #000',
                    }}
                  >
                    <img src="/logo-icon.png" alt="SkyCode" className="w-full h-full object-cover" />
                  </div>
                  <div>
                    <div className="text-lg font-black uppercase tracking-tight" style={{ color: 'var(--color-text)' }}>
                      Build Something Great
                    </div>
                    <div className="mt-1 text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--color-muted)' }}>
                      Select a file from the explorer →
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Resizable Terminal - Kept mounted to prevent null ref on 1st click and preserve terminal history */}
          <div
            style={{
              height: `${terminalHeight}px`,
              display: isTerminalVisible ? 'flex' : 'none',
            }}
            className="relative flex-col shrink-0"
          >
            {/* Resize handle */}
            <div
              onMouseDown={handleResizeMouseDown}
              className="group flex h-3 w-full cursor-ns-resize items-center justify-center select-none shrink-0"
              style={{ borderTop: '2px solid var(--color-border)', background: 'var(--color-surface)' }}
            >
              <div
                className="h-1 w-10 transition-colors"
                style={{ background: 'var(--color-border)', opacity: 0.4 }}
              />
            </div>

            <div className="min-h-0 flex-1">
              <BottomPanel
                ref={terminalRef}
                activeTab={bottomTab}
                onTabChange={setBottomTab}
                latestExecution={latestExecution}
                stdin={stdin}
                onStdinChange={setStdin}
                onRun={(customStdin) => void runActiveFile(customStdin)}
                busy={busy}
                projectId={projectId}
                activeFile={activeFile || (tree && guessEntryFile(tree, project?.language ?? 'python'))}
                language={
                  activeFile
                    ? detectLanguageFromPath(activeFile)
                    : (tree && guessEntryFile(tree, project?.language ?? 'python')
                      ? detectLanguageFromPath(guessEntryFile(tree, project?.language ?? 'python'))
                      : (project?.language || 'python'))
                }
                onHide={() => setIsTerminalVisible(false)}
              />
            </div>
          </div>

          {/* Footer Status Bar */}
          <div
            className="flex items-center justify-between px-3.5 py-1.5 text-xs font-mono select-none shrink-0"
            style={{
              background: '#000',
              borderTop: '3px solid var(--color-border)',
              color: '#FFD93D',
            }}
          >
            <div className="flex items-center gap-4 font-bold uppercase tracking-wider text-[10px]">
              {!isTerminalVisible && (
                <button
                  id="footer-terminal-toggle"
                  onClick={toggleTerminal}
                  className="flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider transition-all"
                  style={{
                    background: '#FFD93D',
                    color: '#000',
                    border: '1px solid #000',
                    boxShadow: '1px 1px 0px 0px #000',
                  }}
                  title="Open Terminal"
                >
                  <Terminal size={11} strokeWidth={3} />
                  <span>Terminal</span>
                </button>
              )}
              <span>{
                (() => {
                  const currentLang = activeFile ? detectLanguageFromPath(activeFile) : (project?.language || 'python');
                  if (currentLang === 'python') return 'Python 3.11.6';
                  if (currentLang === 'javascript') return 'Node.js';
                  if (currentLang === 'c') return 'GCC C17';
                  if (currentLang === 'java') return 'JDK 21';
                  return currentLang.toUpperCase();
                })()
              }</span>
              <span>UTF-8</span>
              <span>Spaces: 4</span>
            </div>
            <div className="flex items-center gap-1.5 font-black uppercase tracking-widest text-[10px]">
              <Cloud size={12} strokeWidth={3} />
              <span>Synced</span>
            </div>
          </div>
        </div>
      </div>

      {/* Path Dialog Modal */}
      {pathDialog ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 transition-opacity duration-200"
          style={{ background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' }}
        >
          <div
            className="w-full max-w-md nb-modal-anim"
            style={{
              background: 'var(--color-panel)',
              border: '3px solid var(--color-border)',
              boxShadow: 'var(--shadow-xl)',
            }}
          >
            {/* Modal header */}
            <div
              className="px-5 py-4"
              style={{
                background: '#FFD93D',
                borderBottom: '3px solid var(--color-border)',
              }}
            >
              <div className="text-sm font-black uppercase tracking-widest text-black">
                {pathDialog.title}
              </div>
            </div>

            {/* Modal body */}
            <div className="p-5">
              <input
                id="path-dialog-input"
                autoFocus
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); void submitPathDialog(); }
                  if (e.key === 'Escape') { setPathDialog(null); setPathInput(''); }
                }}
                placeholder={pathDialog.mode === 'rename' ? 'Enter new path' : pathDialog.mode === 'create-folder' ? 'e.g. components or pages' : 'e.g. src/main.py'}
                className="nb-input"
              />

              {/* Option to move selected file into newly created folder */}
              {pathDialog.mode === 'create-folder' && pathDialog.selectedFile && (
                <div className="mt-3 p-3 rounded border-2 border-black/20 bg-sky-50 dark:bg-sky-950/40 flex flex-col gap-1.5">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-black dark:text-white select-none">
                    <input
                      type="checkbox"
                      checked={pathDialogSaveSelectedFile}
                      onChange={(e) => setPathDialogSaveSelectedFile(e.target.checked)}
                      className="w-4 h-4 accent-[#0284C7] rounded cursor-pointer"
                    />
                    <span>
                      Save selected file <span className="font-mono text-sky-600 dark:text-sky-400 font-bold underline">{pathDialog.selectedFileName}</span> inside this folder
                    </span>
                  </label>
                  {pathDialogSaveSelectedFile && pathInput.trim() && (
                    <div className="text-[11px] font-mono text-black/70 dark:text-white/70 pl-6">
                      → Will save to: <span className="text-[#0284C7] dark:text-[#38BDF8] font-bold">{pathInput.trim().replace(/\/+$/, '')}/{pathDialog.selectedFileName}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="mt-4 flex justify-end gap-2">
                <button
                  id="path-dialog-cancel"
                  onClick={() => { setPathDialog(null); setPathInput(''); }}
                  className="nb-btn-ghost"
                >
                  Cancel
                </button>
                <button
                  id="path-dialog-confirm"
                  onClick={() => void submitPathDialog()}
                  disabled={pathDialogBusy || !pathInput.trim()}
                  className="nb-btn"
                >
                  {pathDialogBusy ? 'Saving…' : pathDialog.confirmLabel}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </AppShell>
    </>
  );
}
