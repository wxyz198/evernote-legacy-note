const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3847;
const HOST = '127.0.0.1';

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const NOTES_DIR = path.join(ROOT_DIR, 'notes');
const TRASH_DIR = path.join(NOTES_DIR, '.trash');
const META_PATH = path.join(DATA_DIR, 'meta.json');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function generateId(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function sanitizeFileName(name) {
  const cleaned = String(name || '未命名')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\.+$/g, '')
    .trim();
  return cleaned || '未命名';
}

function wrapHtmlDocument(title, bodyHtml) {
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: "Microsoft JhengHei", "Segoe UI", sans-serif; line-height: 1.65; color: #222; max-width: 900px; margin: 24px auto; padding: 0 20px; }
    pre, code { font-family: Consolas, "Courier New", monospace; }
    pre { background: #f5f5f5; padding: 12px; border-radius: 4px; overflow-x: auto; }
  </style>
</head>
<body>
<!-- EN_NOTE_BODY_START -->
${bodyHtml || ''}
<!-- EN_NOTE_BODY_END -->
</body>
</html>`;
}

function extractHtmlBody(rawHtml) {
  if (!rawHtml) return '';
  const markerMatch = rawHtml.match(/<!-- EN_NOTE_BODY_START -->\r?\n?([\s\S]*?)\r?\n?<!-- EN_NOTE_BODY_END -->/);
  if (markerMatch) return markerMatch[1];
  const bodyMatch = rawHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) return bodyMatch[1].trim();
  return rawHtml;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripTagsForPreview(content, format) {
  if (!content) return '';
  let text = content;
  if (format === 'html') {
    text = text
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, ' ')
      .replace(/<[^>]+>/g, '');
  } else {
    text = text
      .replace(/<[^>]+>/g, '')
      .replace(/```[\s\S]*?```/g, (m) => m.replace(/```/g, ''))
      .replace(/[#>*`_~\-\[\]()]/g, ' ');
  }
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

// --- Metadata & File Storage ---

function getNotebookDir(meta, notebookId) {
  const nb = meta.notebooks.find((n) => n.id === notebookId);
  if (!nb) return NOTES_DIR;
  if (nb.stackId) {
    const stack = meta.stacks.find((s) => s.id === nb.stackId);
    if (stack) {
      return path.join(NOTES_DIR, sanitizeFileName(stack.name), sanitizeFileName(nb.name));
    }
  }
  return path.join(NOTES_DIR, sanitizeFileName(nb.name));
}

function getNoteFilePath(meta, note) {
  if (note.trashed) {
    return path.join(TRASH_DIR, note.fileName);
  }
  const dir = getNotebookDir(meta, note.notebookId);
  return path.join(dir, note.fileName);
}

function buildUniqueFileName(dir, title, format, excludeFileName = null) {
  const ext = format === 'md' ? '.md' : '.html';
  const base = sanitizeFileName(title);
  let candidate = `${base}${ext}`;
  let counter = 2;
  while (
    candidate !== excludeFileName &&
    fs.existsSync(path.join(dir, candidate))
  ) {
    candidate = `${base} (${counter})${ext}`;
    counter++;
  }
  return candidate;
}

function readNoteContent(meta, note) {
  const filePath = getNoteFilePath(meta, note);
  if (!fs.existsSync(filePath)) return '';
  const raw = fs.readFileSync(filePath, 'utf8');
  if (note.format === 'html') {
    return extractHtmlBody(raw);
  }
  return raw;
}

function writeNoteContent(meta, note, content) {
  const targetDir = note.trashed ? TRASH_DIR : getNotebookDir(meta, note.notebookId);
  ensureDir(targetDir);
  const filePath = path.join(targetDir, note.fileName);
  if (note.format === 'html') {
    fs.writeFileSync(filePath, wrapHtmlDocument(note.title, content), 'utf8');
  } else {
    fs.writeFileSync(filePath, content || '', 'utf8');
  }
}

function loadMeta() {
  ensureDir(DATA_DIR);
  ensureDir(NOTES_DIR);
  ensureDir(TRASH_DIR);

  if (!fs.existsSync(META_PATH)) {
    const initial = createStarterWorkspace();
    saveMeta(initial);
    return initial;
  }

  try {
    const meta = JSON.parse(fs.readFileSync(META_PATH, 'utf8'));
    meta.stacks = meta.stacks || [];
    meta.notebooks = meta.notebooks || [];
    meta.notes = meta.notes || [];
    meta.shortcuts = meta.shortcuts || [];
    meta.layout = meta.layout || {};
    return meta;
  } catch (err) {
    console.error('Failed to parse meta.json:', err);
    return { stacks: [], notebooks: [], notes: [], shortcuts: [] };
  }
}

function saveMeta(meta) {
  ensureDir(DATA_DIR);
  fs.writeFileSync(META_PATH, JSON.stringify(meta, null, 2), 'utf8');
}

function createStarterWorkspace() {
  const now = new Date().toISOString();
  const stackSpecId = generateId('stk');
  const nbWelcomeId = generateId('nb');
  const nbGitId = generateId('nb');
  const nbSub1Id = generateId('nb');
  const nbSub2Id = generateId('nb');

  const meta = {
    stacks: [
      { id: stackSpecId, name: '技術文件堆疊', expanded: true }
    ],
    notebooks: [
      { id: nbWelcomeId, name: '使用說明', stackId: null },
      { id: nbGitId, name: 'Git 筆記', stackId: null },
      { id: nbSub1Id, name: '硬體規格', stackId: stackSpecId },
      { id: nbSub2Id, name: '通訊協定', stackId: stackSpecId }
    ],
    shortcuts: [],
    notes: []
  };

  const welcomeHtml = `<p>歡迎使用 <b style="color: #2dbe60;">Evernote Legacy 風格本地筆記</b>！</p>
<p>這個筆記軟體專為喜愛 <b>Evernote Legacy 左側筆記本與堆疊分類方式</b> 的使用者設計，所有筆記皆以實體 <code>.html</code> 與 <code>.md</code> 檔案儲存在 <code>D:\\Quota\\Evernote Legacy\\notes\\</code> 資料夾中。</p>
<h3>主要特色</h3>
<ul>
  <li><span style="color: #1565c0;"><b>筆記本與堆疊（Stack）管理</b></span>：在左側「筆記本」區可自由建立筆記本、堆疊，支援右鍵選單與拖曳分類。</li>
  <li><span style="color: #e53935;"><b>文字顏色與螢光標記</b></span>：無論是 HTML 或 Markdown 模式，都可以直接選取文字套用各種字體顏色與底色。</li>
  <li><span style="color: #2e7d32;"><b>雙格式支援（HTML / Markdown）</b></span>：自由建立富文本 HTML 記事，或即時預覽的 Markdown 記事。</li>
  <li><span style="color: #7b1fa2;"><b>實體檔案儲存</b></span>：資料夾結構對應你的筆記本與堆疊，備份、搜尋、用其他工具開啟都完全沒問題。</li>
</ul>`;

  const gitMd = `# Git 常用指令速查

<span style="color: #e53935;">**基本提交流程**</span>

\`\`\`bash
git init
git add --all          # 處理新增、修改、刪除檔案
git commit -m "message"
git status -uno .      # 查看當前目錄且不顯示 untracked files
git diff .             # 查詢目前目錄與 repo 的差異
\`\`\`

<span style="color: #2e7d32;">**檢視紀錄與還原**</span>

- <span style="color: #1565c0;">\`git log --oneline\`</span>：精簡顯示提交紀錄
- <span style="color: #1565c0;">\`git checkout -- filename\`</span>：回復成前一版本
- <span style="color: #ef6c00;">\`git reset --hard <commit-id>\`</span>：重置到指定版本

> 提示：在 Markdown 編輯模式中，選取任何文字後點擊工具列的 **A（文字顏色）**，就會自動套用 \`<span style="color: ...">\` 並在右側即時顯示顏色！
`;

  const specHtml = `<p>這是一則放在 <b style="color: #1565c0;">技術文件堆疊 → 硬體規格</b> 裡的範例筆記。</p>
<p>你可以試著在左側點擊「技術文件堆疊」旁的三角形展開或收合子筆記本，或在筆記本上按右鍵將它移入／移出堆疊。</p>`;

  const starterNotes = [
    {
      id: generateId('note'),
      title: '歡迎使用 Evernote Legacy 本地筆記',
      notebookId: nbWelcomeId,
      format: 'html',
      tags: [],
      createdAt: now,
      updatedAt: now,
      trashed: false,
      fileName: '歡迎使用 Evernote Legacy 本地筆記.html',
      content: welcomeHtml
    },
    {
      id: generateId('note'),
      title: 'git commands (Markdown 範例)',
      notebookId: nbGitId,
      format: 'md',
      tags: [],
      createdAt: now,
      updatedAt: now,
      trashed: false,
      fileName: 'git commands (Markdown 範例).md',
      content: gitMd
    },
    {
      id: generateId('note'),
      title: '堆疊分類範例記事',
      notebookId: nbSub1Id,
      format: 'html',
      tags: [],
      createdAt: now,
      updatedAt: now,
      trashed: false,
      fileName: '堆疊分類範例記事.html',
      content: specHtml
    }
  ];

  // Create folders for all notebooks
  for (const nb of meta.notebooks) {
    ensureDir(getNotebookDir(meta, nb.id));
  }

  for (const item of starterNotes) {
    const { content, ...noteMeta } = item;
    noteMeta.preview = stripTagsForPreview(content, noteMeta.format);
    meta.notes.push(noteMeta);
    writeNoteContent(meta, noteMeta, content);
  }

  meta.shortcuts.push({ type: 'note', id: starterNotes[0].id });
  return meta;
}

// Rescan disk for any manually added .md or .html files in notes/
function scanDiskIntoMeta(meta) {
  ensureDir(NOTES_DIR);
  const existingPaths = new Set();
  for (const note of meta.notes) {
    existingPaths.add(path.resolve(getNoteFilePath(meta, note)));
  }

  const topEntries = fs.readdirSync(NOTES_DIR, { withFileTypes: true });
  let changed = false;

  for (const entry of topEntries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const entryPath = path.join(NOTES_DIR, entry.name);
    const subEntries = fs.readdirSync(entryPath, { withFileTypes: true });
    const hasSubDirs = subEntries.some((s) => s.isDirectory() && !s.name.startsWith('.'));
    const hasNoteFiles = subEntries.some((s) => s.isFile() && /\.(md|html?)$/i.test(s.name));

    if (hasSubDirs && !hasNoteFiles) {
      // Treat as Stack
      let stack = meta.stacks.find((s) => sanitizeFileName(s.name) === entry.name);
      if (!stack) {
        stack = { id: generateId('stk'), name: entry.name, expanded: true };
        meta.stacks.push(stack);
        changed = true;
      }
      for (const sub of subEntries) {
        if (!sub.isDirectory() || sub.name.startsWith('.')) continue;
        let nb = meta.notebooks.find(
          (n) => n.stackId === stack.id && sanitizeFileName(n.name) === sub.name
        );
        if (!nb) {
          nb = { id: generateId('nb'), name: sub.name, stackId: stack.id };
          meta.notebooks.push(nb);
          changed = true;
        }
        const nbDir = path.join(entryPath, sub.name);
        changed = importFilesInDir(meta, nb, nbDir, existingPaths) || changed;
      }
    } else {
      // Treat as top-level Notebook
      let nb = meta.notebooks.find(
        (n) => !n.stackId && sanitizeFileName(n.name) === entry.name
      );
      if (!nb) {
        nb = { id: generateId('nb'), name: entry.name, stackId: null };
        meta.notebooks.push(nb);
        changed = true;
      }
      changed = importFilesInDir(meta, nb, entryPath, existingPaths) || changed;
    }
  }

  // Remove metadata entries whose physical files were deleted externally
  const beforeLen = meta.notes.length;
  meta.notes = meta.notes.filter((n) => fs.existsSync(getNoteFilePath(meta, n)));
  if (meta.notes.length !== beforeLen) changed = true;

  if (changed) saveMeta(meta);
  return changed;
}

function importFilesInDir(meta, nb, dirPath, existingPaths) {
  let changed = false;
  const files = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const f of files) {
    if (!f.isFile()) continue;
    const ext = path.extname(f.name).toLowerCase();
    if (ext !== '.md' && ext !== '.html' && ext !== '.htm') continue;
    const fullPath = path.resolve(path.join(dirPath, f.name));
    if (existingPaths.has(fullPath)) continue;

    const stat = fs.statSync(fullPath);
    const format = ext === '.md' ? 'md' : 'html';
    const raw = fs.readFileSync(fullPath, 'utf8');
    const content = format === 'html' ? extractHtmlBody(raw) : raw;
    const title = path.basename(f.name, ext);

    meta.notes.push({
      id: generateId('note'),
      title,
      notebookId: nb.id,
      format,
      tags: [],
      createdAt: stat.birthtime.toISOString(),
      updatedAt: stat.mtime.toISOString(),
      trashed: false,
      fileName: f.name,
      preview: stripTagsForPreview(content, format)
    });
    existingPaths.add(fullPath);
    changed = true;
  }
  return changed;
}

function moveDirectoryContents(oldDir, newDir) {
  if (path.resolve(oldDir) === path.resolve(newDir)) return;
  if (!fs.existsSync(oldDir)) {
    ensureDir(newDir);
    return;
  }
  ensureDir(newDir);
  const items = fs.readdirSync(oldDir, { withFileTypes: true });
  for (const item of items) {
    const src = path.join(oldDir, item.name);
    const dst = path.join(newDir, item.name);
    if (item.isFile()) {
      fs.renameSync(src, dst);
    }
  }
  try {
    if (fs.readdirSync(oldDir).length === 0) {
      fs.rmdirSync(oldDir);
    }
  } catch (_) {}
}

// --- HTTP Helpers ---

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString('utf8');
      if (body.length > 25 * 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function serveStatic(req, res, pathname) {
  let filePath = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.resolve(PUBLIC_DIR, '.' + filePath);
  if (!resolved.startsWith(path.resolve(PUBLIC_DIR))) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(resolved).pipe(res);
}

// --- API Router ---

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method;
  const meta = loadMeta();

  // GET /api/state
  if (method === 'GET' && pathname === '/api/state') {
    return sendJson(res, 200, {
      notesDir: NOTES_DIR,
      stacks: meta.stacks,
      notebooks: meta.notebooks,
      shortcuts: meta.shortcuts,
      notes: meta.notes,
      layout: meta.layout || {}
    });
  }

  // PATCH /api/layout
  if (method === 'PATCH' && pathname === '/api/layout') {
    const body = await readJsonBody(req);
    meta.layout = meta.layout || {};
    for (const key of ['sidebarWidth', 'notelistWidth', 'windowWidth', 'windowHeight']) {
      if (typeof body[key] === 'number' && Number.isFinite(body[key]) && body[key] > 100) {
        meta.layout[key] = Math.round(body[key]);
      }
    }
    saveMeta(meta);
    console.log('[Layout saved]', JSON.stringify(meta.layout));
    return sendJson(res, 200, { layout: meta.layout });
  }

  // POST /api/rescan
  if (method === 'POST' && pathname === '/api/rescan') {
    scanDiskIntoMeta(meta);
    return sendJson(res, 200, {
      notesDir: NOTES_DIR,
      stacks: meta.stacks,
      notebooks: meta.notebooks,
      shortcuts: meta.shortcuts,
      notes: meta.notes
    });
  }

  // --- Stacks ---
  if (method === 'POST' && pathname === '/api/stacks') {
    const { name } = await readJsonBody(req);
    const trimmed = String(name || '').trim();
    if (!trimmed) return sendJson(res, 400, { error: '堆疊名稱不能為空' });
    const stack = { id: generateId('stk'), name: trimmed, expanded: true };
    meta.stacks.push(stack);
    ensureDir(path.join(NOTES_DIR, sanitizeFileName(trimmed)));
    saveMeta(meta);
    return sendJson(res, 201, stack);
  }

  const stackMatch = pathname.match(/^\/api\/stacks\/([^/]+)$/);
  if (stackMatch) {
    const stackId = decodeURIComponent(stackMatch[1]);
    const stack = meta.stacks.find((s) => s.id === stackId);
    if (!stack) return sendJson(res, 404, { error: '找不到堆疊' });

    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      if (typeof body.expanded === 'boolean') {
        stack.expanded = body.expanded;
      }
      if (typeof body.name === 'string' && body.name.trim() && body.name.trim() !== stack.name) {
        const oldStackDir = path.join(NOTES_DIR, sanitizeFileName(stack.name));
        const newName = body.name.trim();
        const newStackDir = path.join(NOTES_DIR, sanitizeFileName(newName));
        if (fs.existsSync(oldStackDir) && oldStackDir !== newStackDir) {
          if (!fs.existsSync(newStackDir)) {
            fs.renameSync(oldStackDir, newStackDir);
          } else {
            for (const nb of meta.notebooks.filter((n) => n.stackId === stack.id)) {
              const oldNbDir = path.join(oldStackDir, sanitizeFileName(nb.name));
              const newNbDir = path.join(newStackDir, sanitizeFileName(nb.name));
              moveDirectoryContents(oldNbDir, newNbDir);
            }
          }
        }
        stack.name = newName;
      }
      saveMeta(meta);
      return sendJson(res, 200, stack);
    }

    if (method === 'DELETE') {
      // Move child notebooks out to top level before deleting stack
      const oldStackDir = path.join(NOTES_DIR, sanitizeFileName(stack.name));
      for (const nb of meta.notebooks.filter((n) => n.stackId === stack.id)) {
        const oldNbDir = path.join(oldStackDir, sanitizeFileName(nb.name));
        nb.stackId = null;
        const newNbDir = getNotebookDir(meta, nb.id);
        moveDirectoryContents(oldNbDir, newNbDir);
      }
      try {
        if (fs.existsSync(oldStackDir) && fs.readdirSync(oldStackDir).length === 0) {
          fs.rmdirSync(oldStackDir);
        }
      } catch (_) {}
      meta.stacks = meta.stacks.filter((s) => s.id !== stackId);
      saveMeta(meta);
      return sendJson(res, 200, { ok: true });
    }
  }

  // --- Notebooks ---
  if (method === 'POST' && pathname === '/api/notebooks') {
    const { name, stackId } = await readJsonBody(req);
    const trimmed = String(name || '').trim();
    if (!trimmed) return sendJson(res, 400, { error: '筆記本名稱不能為空' });
    const nb = { id: generateId('nb'), name: trimmed, stackId: stackId || null };
    meta.notebooks.push(nb);
    ensureDir(getNotebookDir(meta, nb.id));
    saveMeta(meta);
    return sendJson(res, 201, nb);
  }

  const nbMatch = pathname.match(/^\/api\/notebooks\/([^/]+)$/);
  if (nbMatch) {
    const nbId = decodeURIComponent(nbMatch[1]);
    const nb = meta.notebooks.find((n) => n.id === nbId);
    if (!nb) return sendJson(res, 404, { error: '找不到筆記本' });

    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const oldDir = getNotebookDir(meta, nb.id);
      if (typeof body.name === 'string' && body.name.trim()) {
        nb.name = body.name.trim();
      }
      if ('stackId' in body) {
        nb.stackId = body.stackId || null;
      }
      const newDir = getNotebookDir(meta, nb.id);
      moveDirectoryContents(oldDir, newDir);
      saveMeta(meta);
      return sendJson(res, 200, nb);
    }

    if (method === 'DELETE') {
      // Move notes in this notebook to trash
      for (const note of meta.notes.filter((n) => n.notebookId === nbId && !n.trashed)) {
        const oldPath = getNoteFilePath(meta, note);
        note.trashed = true;
        note.fileName = buildUniqueFileName(TRASH_DIR, note.title, note.format);
        const newPath = path.join(TRASH_DIR, note.fileName);
        if (fs.existsSync(oldPath)) fs.renameSync(oldPath, newPath);
      }
      const nbDir = getNotebookDir(meta, nb.id);
      try {
        if (fs.existsSync(nbDir) && fs.readdirSync(nbDir).length === 0) {
          fs.rmdirSync(nbDir);
        }
      } catch (_) {}
      meta.notebooks = meta.notebooks.filter((n) => n.id !== nbId);
      meta.shortcuts = meta.shortcuts.filter((s) => !(s.type === 'notebook' && s.id === nbId));
      saveMeta(meta);
      return sendJson(res, 200, { ok: true });
    }
  }

  // --- Shortcuts ---
  if (method === 'POST' && pathname === '/api/shortcuts/toggle') {
    const { type, id } = await readJsonBody(req);
    const idx = meta.shortcuts.findIndex((s) => s.type === type && s.id === id);
    if (idx >= 0) {
      meta.shortcuts.splice(idx, 1);
    } else {
      meta.shortcuts.push({ type, id });
    }
    saveMeta(meta);
    return sendJson(res, 200, { shortcuts: meta.shortcuts });
  }

  // --- Notes ---
  if (method === 'POST' && pathname === '/api/notes') {
    const body = await readJsonBody(req);
    let notebookId = body.notebookId;
    if (!notebookId || !meta.notebooks.some((n) => n.id === notebookId)) {
      if (meta.notebooks.length === 0) {
        const defNb = { id: generateId('nb'), name: '一般記事', stackId: null };
        meta.notebooks.push(defNb);
        ensureDir(getNotebookDir(meta, defNb.id));
      }
      notebookId = meta.notebooks[0].id;
    }
    const format = body.format === 'md' ? 'md' : 'html';
    const title = String(body.title || '未命名記事').trim() || '未命名記事';
    const rawContent = typeof body.content === 'string' ? body.content : '';
    const content = format === 'html' ? extractHtmlBody(rawContent) : rawContent;
    const now = new Date().toISOString();
    const dir = getNotebookDir(meta, notebookId);
    ensureDir(dir);
    const fileName = buildUniqueFileName(dir, title, format);

    const note = {
      id: generateId('note'),
      title,
      notebookId,
      format,
      tags: Array.isArray(body.tags) ? body.tags : [],
      createdAt: now,
      updatedAt: now,
      trashed: false,
      fileName,
      preview: stripTagsForPreview(content, format)
    };
    meta.notes.push(note);
    writeNoteContent(meta, note, content);
    saveMeta(meta);
    return sendJson(res, 201, { ...note, content, filePath: getNoteFilePath(meta, note) });
  }

  // Empty trash
  if (method === 'POST' && pathname === '/api/trash/empty') {
    const trashedNotes = meta.notes.filter((n) => n.trashed);
    for (const n of trashedNotes) {
      const fp = getNoteFilePath(meta, n);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    }
    meta.notes = meta.notes.filter((n) => !n.trashed);
    saveMeta(meta);
    return sendJson(res, 200, { ok: true });
  }

  const noteMatch = pathname.match(/^\/api\/notes\/([^/]+)$/);
  if (noteMatch) {
    const noteId = decodeURIComponent(noteMatch[1]);
    const note = meta.notes.find((n) => n.id === noteId);
    if (!note) return sendJson(res, 404, { error: '找不到記事' });

    if (method === 'GET') {
      const content = readNoteContent(meta, note);
      return sendJson(res, 200, {
        ...note,
        content,
        filePath: getNoteFilePath(meta, note)
      });
    }

    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const oldPath = getNoteFilePath(meta, note);
      const currentContent = readNoteContent(meta, note);
      const nextContent = typeof body.content === 'string' ? body.content : currentContent;

      let needsMoveOrRename = false;

      if (typeof body.title === 'string' && body.title.trim() && body.title.trim() !== note.title) {
        note.title = body.title.trim();
        needsMoveOrRename = true;
      }
      if (body.format && (body.format === 'html' || body.format === 'md') && body.format !== note.format) {
        note.format = body.format;
        needsMoveOrRename = true;
      }
      if (body.notebookId && body.notebookId !== note.notebookId && meta.notebooks.some((n) => n.id === body.notebookId)) {
        note.notebookId = body.notebookId;
        needsMoveOrRename = true;
      }
      if (typeof body.trashed === 'boolean' && body.trashed !== note.trashed) {
        note.trashed = body.trashed;
        // If restoring and original notebook no longer exists, attach to first notebook
        if (!note.trashed && !meta.notebooks.some((n) => n.id === note.notebookId)) {
          if (meta.notebooks.length === 0) {
            const defNb = { id: generateId('nb'), name: '一般記事', stackId: null };
            meta.notebooks.push(defNb);
            ensureDir(getNotebookDir(meta, defNb.id));
          }
          note.notebookId = meta.notebooks[0].id;
        }
        needsMoveOrRename = true;
      }
      if (Array.isArray(body.tags)) {
        note.tags = [...new Set(body.tags.map((t) => String(t).trim()).filter(Boolean))];
      }

      const targetDir = note.trashed ? TRASH_DIR : getNotebookDir(meta, note.notebookId);
      ensureDir(targetDir);

      if (needsMoveOrRename) {
        const sameDir = path.resolve(path.dirname(oldPath)) === path.resolve(targetDir);
        note.fileName = buildUniqueFileName(
          targetDir,
          note.title,
          note.format,
          sameDir ? note.fileName : null
        );
      }

      const newPath = getNoteFilePath(meta, note);
      if (oldPath !== newPath && fs.existsSync(oldPath)) {
        try {
          fs.unlinkSync(oldPath);
        } catch (_) {}
      }

      note.updatedAt = new Date().toISOString();
      note.preview = stripTagsForPreview(nextContent, note.format);
      writeNoteContent(meta, note, nextContent);
      saveMeta(meta);

      return sendJson(res, 200, {
        ...note,
        content: nextContent,
        filePath: newPath
      });
    }

    if (method === 'DELETE') {
      const fp = getNoteFilePath(meta, note);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
      meta.notes = meta.notes.filter((n) => n.id !== noteId);
      meta.shortcuts = meta.shortcuts.filter((s) => !(s.type === 'note' && s.id === noteId));
      saveMeta(meta);
      return sendJson(res, 200, { ok: true });
    }
  }

  return sendJson(res, 404, { error: 'API route not found' });
}

// --- Start Server ---

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://${HOST}:${PORT}`);
    if (urlObj.pathname.startsWith('/api/')) {
      await handleApi(req, res, urlObj);
    } else {
      serveStatic(req, res, urlObj.pathname);
    }
  } catch (err) {
    console.error('Request error:', err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: err.message || 'Internal Server Error' });
    }
  }
});

// Initialize workspace on startup
const initMeta = loadMeta();
scanDiskIntoMeta(initMeta);

server.listen(PORT, HOST, () => {
  console.log(`Evernote Legacy Note running at http://${HOST}:${PORT}`);
  console.log(`Notes folder: ${NOTES_DIR}`);
});
