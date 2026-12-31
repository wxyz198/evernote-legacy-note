// Evernote Legacy Note — Frontend Application
(function () {
  const TEXT_COLORS = [
    '#000000', '#333333', '#666666', '#999999', '#e53935', '#d81b60', '#8e24aa', '#5e35b1',
    '#1565c0', '#0277bd', '#00838f', '#2e7d32', '#558b2f', '#ef6c00', '#d84315', '#6d4c41'
  ];

  const BG_COLORS = [
    '#fff59d', '#ffe082', '#ffccbc', '#f8bbd0', '#e1bee7', '#bbdefb', '#b2ebf2', '#c8e6c9',
    '#f5f5f5', '#eeeeee', '#fff9c4', '#ffecb3', '#ffcdd2', '#e8eaf6', '#e0f7fa', '#dcedc8'
  ];

  const state = {
    notesDir: '',
    stacks: [],
    notebooks: [],
    shortcuts: [],
    notes: [],
    view: { type: 'all', id: null }, // 'all' | 'notebook' | 'stack' | 'tag' | 'trash'
    searchQuery: '',
    sortBy: 'updatedDesc',
    activeNoteId: null,
    activeNote: null,
    activeTextColor: '#e53935',
    activeBgColor: '#fff59d',
    defaultNewFormat: 'html',
    mdViewMode: 'preview',
    dirty: false,
    saveTimer: null,
    savedRange: null,
    savedMdSelection: null,
    savedPreviewRange: null,
    lastFocusPane: 'notelist',
    sectionOpen: { shortcuts: true, notebooks: true, tags: true }
  };

  const POPOUT_NOTE_ID = new URLSearchParams(window.location.search).get('popout');
  const IS_POPOUT = Boolean(POPOUT_NOTE_ID);
  const WINDOW_ID = 'win_' + Math.random().toString(36).slice(2, 10);
  const syncChannel = typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('evernote_legacy_sync')
    : null;

  if (IS_POPOUT) {
    document.body.classList.add('popout-mode');
  }

  function broadcastSync(type, payload = {}) {
    if (!syncChannel) return;
    try {
      syncChannel.postMessage({ type, senderId: WINDOW_ID, ...payload });
    } catch (_) {}
  }

  function openNoteInPopout(noteId) {
    if (!noteId) return;
    flushSave();
    const w = 920;
    const h = 680;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - w) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - h) / 2));
    const features = `popup=yes,width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`;
    const url = `/?popout=${encodeURIComponent(noteId)}`;
    const win = window.open(url, `en_note_${noteId}`, features);
    if (win) {
      win.focus();
    }
  }

  // DOM Shortcuts
  const $ = (id) => document.getElementById(id);

  // --- API Helper ---
  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || '請求失敗');
    }
    return res.json();
  }

  function setSyncStatus(mode, text) {
    const dot = $('syncStatus').querySelector('.status-dot');
    dot.className = 'status-dot ' + mode;
    $('syncStatusText').textContent = text;
  }

  function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  }

  function formatDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // --- Load & Refresh State ---
  async function loadState(preserveSelection = true) {
    const data = await api('/api/state');
    state.notesDir = data.notesDir || '';
    state.stacks = data.stacks || [];
    state.notebooks = data.notebooks || [];
    state.shortcuts = data.shortcuts || [];
    state.notes = data.notes || [];

    $('notesDirHint').textContent = `本地資料夾：${state.notesDir}`;
    $('notesDirHint').title = state.notesDir;

    if (data.layout && !IS_POPOUT) {
      applyLayoutWidths(data.layout.sidebarWidth, data.layout.notelistWidth);
      if (!state.windowSized && data.layout.windowWidth >= 500 && data.layout.windowHeight >= 400) {
        state.windowSized = true;
        try {
          if (
            Math.abs(window.outerWidth - data.layout.windowWidth) > 8 ||
            Math.abs(window.outerHeight - data.layout.windowHeight) > 8
          ) {
            window.resizeTo(data.layout.windowWidth, data.layout.windowHeight);
          }
        } catch (_) {}
      }
    }

    if (IS_POPOUT) {
      const exists = state.notes.some((n) => n.id === POPOUT_NOTE_ID);
      if (exists) {
        await openNote(POPOUT_NOTE_ID, true);
      } else {
        clearEditor();
        document.title = '找不到記事 - Evernote Legacy Note';
      }
      return;
    }

    renderSidebar();
    renderNoteList();

    if (preserveSelection && state.activeNoteId) {
      const exists = state.notes.some((n) => n.id === state.activeNoteId);
      if (exists) {
        await openNote(state.activeNoteId, true);
        return;
      }
    }

    const visibleNotes = getFilteredNotes();
    if (visibleNotes.length > 0) {
      await openNote(visibleNotes[0].id);
    } else {
      clearEditor();
    }
  }

  // --- Sidebar Rendering (Evernote Legacy Style) ---
  function getNotebookNoteCount(nbId) {
    return state.notes.filter((n) => !n.trashed && n.notebookId === nbId).length;
  }

  function getStackNotebookCount(stackId) {
    return state.notebooks.filter((n) => n.stackId === stackId).length;
  }

  function renderSidebar() {
    const trashedNotes = state.notes.filter((n) => n.trashed);

    $('trashCount').textContent = `(${trashedNotes.length})`;
    $('navTrash').classList.toggle('active', state.view.type === 'trash');

    renderShortcuts();
    renderNotebooksTree();
  }

  function renderShortcuts() {
    const container = $('shortcutsList');
    container.innerHTML = '';
    if (!state.sectionOpen.shortcuts) {
      container.classList.add('hidden');
      return;
    }
    container.classList.remove('hidden');

    for (const sc of state.shortcuts) {
      if (sc.type === 'note') {
        const note = state.notes.find((n) => n.id === sc.id && !n.trashed);
        if (!note) continue;
        const el = document.createElement('div');
        el.className = 'nav-item';
        if (state.activeNoteId === note.id) el.classList.add('active');
        el.innerHTML = `<span class="nav-icon">📄</span><span class="nav-label"></span>`;
        el.querySelector('.nav-label').textContent = note.title;
        el.addEventListener('click', async () => {
          await flushSave();
          state.view = { type: 'notebook', id: note.notebookId };
          renderSidebar();
          renderNoteList();
          await openNote(note.id);
        });
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          showContextMenu(e.clientX, e.clientY, [
            {
              label: '從捷徑移除',
              action: () => toggleShortcut('note', note.id)
            }
          ]);
        });
        container.appendChild(el);
      } else if (sc.type === 'notebook') {
        const nb = state.notebooks.find((n) => n.id === sc.id);
        if (!nb) continue;
        const el = document.createElement('div');
        el.className = 'nav-item';
        if (state.view.type === 'notebook' && state.view.id === nb.id) el.classList.add('active');
        el.innerHTML = `<span class="nav-icon">◫</span><span class="nav-label"></span><span class="nav-count">(${getNotebookNoteCount(nb.id)})</span>`;
        el.querySelector('.nav-label').textContent = nb.name;
        el.addEventListener('click', () => {
          state.lastFocusPane = 'sidebar';
          selectView('notebook', nb.id);
        });
        bindNotebookDropTarget(el, nb.id);
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          showContextMenu(e.clientX, e.clientY, [
            {
              label: '從捷徑移除',
              action: () => toggleShortcut('notebook', nb.id)
            }
          ]);
        });
        container.appendChild(el);
      }
    }
  }

  function renderNotebooksTree() {
    const container = $('notebooksTree');
    container.innerHTML = '';
    if (!state.sectionOpen.notebooks) {
      container.classList.add('hidden');
      return;
    }
    container.classList.remove('hidden');

    // Combine top-level notebooks and stacks, sorted alphabetically (just like Evernote Legacy!)
    const topLevelItems = [
      ...state.notebooks
        .filter((n) => !n.stackId)
        .map((n) => ({ kind: 'notebook', name: n.name, data: n })),
      ...state.stacks.map((s) => ({ kind: 'stack', name: s.name, data: s }))
    ].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant', { numeric: true, sensitivity: 'base' }));

    for (const item of topLevelItems) {
      if (item.kind === 'notebook') {
        container.appendChild(createNotebookEl(item.data));
      } else {
        container.appendChild(createStackEl(item.data));
      }
    }
  }

  function createNotebookEl(nb) {
    const el = document.createElement('div');
    el.className = 'nav-item nb-item';
    if (state.view.type === 'notebook' && state.view.id === nb.id) {
      el.classList.add('active');
    }
    el.draggable = true;
    el.dataset.notebookId = nb.id;

    const count = getNotebookNoteCount(nb.id);
    el.innerHTML = `<span class="nav-label"></span><span class="nav-count">(${count})</span>`;
    el.querySelector('.nav-label').textContent = nb.name;

    el.addEventListener('click', () => {
      state.lastFocusPane = 'sidebar';
      selectView('notebook', nb.id);
    });

    // Drag start (dragging a notebook into a stack)
    el.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('application/x-en-notebook', nb.id);
      e.dataTransfer.effectAllowed = 'move';
    });

    // Drop target (dropping a note or external OS files onto this notebook)
    bindNotebookDropTarget(el, nb.id);

    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const isStarred = state.shortcuts.some((s) => s.type === 'notebook' && s.id === nb.id);
      const items = [
        { label: '在此新增 HTML 記事', action: () => createNote('html', nb.id) },
        { label: '在此新增 Markdown 記事', action: () => createNote('md', nb.id) },
        { sep: true },
        { label: '重新命名筆記本', action: () => promptRenameNotebook(nb) },
        { label: '移動至堆疊...', action: () => promptMoveNotebookToStack(nb) },
        { label: '建立新堆疊並移入...', action: () => promptCreateStackWithNotebook(nb) },
        ...(nb.stackId
          ? [{ label: '移出堆疊（至最上層）', action: () => updateNotebookStack(nb.id, null) }]
          : []),
        { label: isStarred ? '從捷徑移除' : '加入捷徑', action: () => toggleShortcut('notebook', nb.id) },
        { sep: true },
        { label: '刪除筆記本', danger: true, action: () => deleteNotebook(nb) }
      ];
      showContextMenu(e.clientX, e.clientY, items);
    });

    return el;
  }

  function createStackEl(stack) {
    const wrap = document.createElement('div');
    wrap.className = 'stack-group';

    const header = document.createElement('div');
    header.className = 'stack-header';
    if (state.view.type === 'stack' && state.view.id === stack.id) {
      header.classList.add('active');
    }

    const totalCount = getStackNotebookCount(stack.id);
    header.innerHTML = `
      <span class="caret ${stack.expanded ? 'open' : 'closed'}">▾</span>
      <span class="nav-label"></span>
      <span class="nav-count">(${totalCount})</span>
    `;
    header.querySelector('.nav-label').textContent = stack.name;

    // Clicking caret toggles expand; clicking label selects stack view
    header.querySelector('.caret').addEventListener('click', async (e) => {
      e.stopPropagation();
      stack.expanded = !stack.expanded;
      renderNotebooksTree();
      await api(`/api/stacks/${stack.id}`, { method: 'PATCH', body: { expanded: stack.expanded } });
    });

    header.addEventListener('click', () => selectView('stack', stack.id));

    // Drag-drop a notebook onto this stack
    header.addEventListener('dragover', (e) => {
      if (e.dataTransfer.types.includes('application/x-en-notebook')) {
        e.preventDefault();
        header.classList.add('drag-over');
      }
    });
    header.addEventListener('dragleave', () => header.classList.remove('drag-over'));
    header.addEventListener('drop', async (e) => {
      e.preventDefault();
      header.classList.remove('drag-over');
      const nbId = e.dataTransfer.getData('application/x-en-notebook');
      if (nbId) {
        await updateNotebookStack(nbId, stack.id);
      }
    });

    header.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showContextMenu(e.clientX, e.clientY, [
        { label: '在堆疊中新增筆記本', action: () => promptCreateNotebook(stack.id) },
        { label: '重新命名堆疊', action: () => promptRenameStack(stack) },
        { sep: true },
        { label: '解散堆疊（保留子筆記本）', danger: true, action: () => deleteStack(stack) }
      ]);
    });

    wrap.appendChild(header);

    const childrenWrap = document.createElement('div');
    childrenWrap.className = 'stack-children';
    if (!stack.expanded) childrenWrap.classList.add('hidden');

    const childNbs = state.notebooks
      .filter((n) => n.stackId === stack.id)
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant', { numeric: true, sensitivity: 'base' }));

    for (const childNb of childNbs) {
      childrenWrap.appendChild(createNotebookEl(childNb));
    }

    wrap.appendChild(childrenWrap);
    return wrap;
  }

  function renderTagsList() {
    const container = $('tagsList');
    container.innerHTML = '';
    if (!state.sectionOpen.tags) {
      container.classList.add('hidden');
      return;
    }
    container.classList.remove('hidden');

    const tagCounts = new Map();
    for (const note of state.notes) {
      if (note.trashed) continue;
      for (const tag of note.tags || []) {
        tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
      }
    }

    const sortedTags = [...tagCounts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hant'));
    for (const [tag, count] of sortedTags) {
      const el = document.createElement('div');
      el.className = 'nav-item nb-item';
      if (state.view.type === 'tag' && state.view.id === tag) el.classList.add('active');
      el.innerHTML = `<span class="nav-label"></span><span class="nav-count">(${count})</span>`;
      el.querySelector('.nav-label').textContent = tag;
      el.addEventListener('click', () => selectView('tag', tag));
      container.appendChild(el);
    }
  }

  // --- Middle Pane: Note List ---
  function getFilteredNotes() {
    let list = state.notes.filter((n) => (state.view.type === 'trash' ? n.trashed : !n.trashed));

    if (state.view.type === 'notebook') {
      list = list.filter((n) => n.notebookId === state.view.id);
    } else if (state.view.type === 'stack') {
      const childIds = new Set(state.notebooks.filter((nb) => nb.stackId === state.view.id).map((nb) => nb.id));
      list = list.filter((n) => childIds.has(n.notebookId));
    } else if (state.view.type === 'tag') {
      list = list.filter((n) => (n.tags || []).includes(state.view.id));
    }

    const q = state.searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((n) => {
        const title = (n.title || '').toLowerCase();
        const preview = (n.preview || '').toLowerCase();
        const tags = (n.tags || []).join(' ').toLowerCase();
        return title.includes(q) || preview.includes(q) || tags.includes(q);
      });
    }

    list.sort((a, b) => {
      if (state.sortBy === 'titleAsc') {
        return (a.title || '').localeCompare(b.title || '', 'zh-Hant', { numeric: true });
      }
      if (state.sortBy === 'createdDesc') {
        return new Date(b.createdAt) - new Date(a.createdAt);
      }
      return new Date(b.updatedAt) - new Date(a.updatedAt);
    });

    return list;
  }

  function getCurrentViewTitle() {
    if (state.view.type === 'all') return '所有記事';
    if (state.view.type === 'trash') return '垃圾桶';
    if (state.view.type === 'tag') return `標籤：${state.view.id}`;
    if (state.view.type === 'notebook') {
      const nb = state.notebooks.find((n) => n.id === state.view.id);
      return nb ? nb.name : '筆記本';
    }
    if (state.view.type === 'stack') {
      const st = state.stacks.find((s) => s.id === state.view.id);
      return st ? `${st.name} (堆疊)` : '堆疊';
    }
    return '所有記事';
  }

  function renderNoteList() {
    const notes = getFilteredNotes();
    $('currentViewTitle').textContent = getCurrentViewTitle();
    $('noteListCount').textContent = `${notes.length} 則記事`;
    $('btnEmptyTrash').classList.toggle('hidden', state.view.type !== 'trash' || notes.length === 0);

    const container = $('noteListItems');
    container.innerHTML = '';

    if (notes.length === 0) {
      container.innerHTML = `<div class="notelist-empty">目前沒有符合條件的記事</div>`;
      return;
    }

    for (const note of notes) {
      const card = document.createElement('div');
      card.className = 'note-card';
      if (note.id === state.activeNoteId) card.classList.add('active');
      card.draggable = true;
      card.tabIndex = 0;

      const nb = state.notebooks.find((n) => n.id === note.notebookId);
      card.innerHTML = `
        <div class="note-card-top">
          <div class="note-card-title"></div>
          <span class="fmt-pill ${note.format}">${note.format.toUpperCase()}</span>
        </div>
        <div class="note-card-preview"></div>
        <div class="note-card-meta">
          <span>${formatDate(note.updatedAt)}</span>
          <span></span>
        </div>
      `;
      card.querySelector('.note-card-title').textContent = note.title || '未命名記事';
      card.querySelector('.note-card-preview').textContent = note.preview || '（尚無內容）';
      card.querySelector('.note-card-meta span:last-child').textContent = nb ? nb.name : '';

      card.addEventListener('click', () => {
        state.lastFocusPane = 'notelist';
        card.focus();
        openNote(note.id);
      });

      card.addEventListener('dblclick', (e) => {
        e.preventDefault();
        openNoteInPopout(note.id);
      });

      card.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('application/x-en-note', note.id);
        e.dataTransfer.effectAllowed = 'move';
      });

      card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const isStarred = state.shortcuts.some((s) => s.type === 'note' && s.id === note.id);
        if (note.trashed) {
          showContextMenu(e.clientX, e.clientY, [
            { label: '在新視窗開啟', action: () => openNoteInPopout(note.id) },
            { sep: true },
            { label: '還原記事', action: () => restoreNote(note.id) },
            { label: '永久刪除', danger: true, action: () => permanentlyDeleteNote(note.id) }
          ]);
        } else {
          showContextMenu(e.clientX, e.clientY, [
            { label: '在新視窗編輯', action: () => openNoteInPopout(note.id) },
            { label: isStarred ? '從捷徑移除' : '加入捷徑', action: () => toggleShortcut('note', note.id) },
            { label: '切換格式 (HTML ↔ MD)', action: () => openNote(note.id).then(() => switchActiveNoteFormat()) },
            { sep: true },
            { label: '移至垃圾桶', danger: true, action: () => trashNote(note.id) }
          ]);
        }
      });

      container.appendChild(card);
    }
  }

  async function selectView(type, id = null) {
    await flushSave();
    state.view = { type, id };
    renderSidebar();
    renderNoteList();
    const visible = getFilteredNotes();
    if (visible.length > 0) {
      if (!visible.some((n) => n.id === state.activeNoteId)) {
        await openNote(visible[0].id);
      }
    } else {
      clearEditor();
    }
  }

  // --- Right Pane: Editor ---
  function clearEditor() {
    state.activeNoteId = null;
    state.activeNote = null;
    state.dirty = false;
    $('editorContainer').classList.add('hidden');
    $('editorEmpty').classList.remove('hidden');
  }

  async function openNote(noteId, forceReload = false) {
    if (!forceReload && state.activeNoteId === noteId && state.activeNote) return;
    await flushSave();

    try {
      const note = await api(`/api/notes/${noteId}`);
      state.activeNoteId = note.id;
      state.activeNote = note;
      state.dirty = false;
      renderEditor();
      renderNoteList();
      renderShortcuts();
    } catch (err) {
      console.error(err);
    }
  }

  function renderEditor() {
    const note = state.activeNote;
    if (!note) {
      clearEditor();
      return;
    }

    $('editorEmpty').classList.add('hidden');
    $('editorContainer').classList.remove('hidden');

    $('noteTitleInput').value = note.title || '';
    if (IS_POPOUT) {
      document.title = `${note.title || '未命名記事'} - Evernote Legacy Note`;
    }
    $('noteDateDisplay').textContent = formatDateTime(note.updatedAt);
    $('noteFilePath').textContent = note.filePath || '';
    $('noteFilePath').title = note.filePath || '';
    $('saveIndicator').textContent = '已儲存';

    // Star button
    const isStarred = state.shortcuts.some((s) => s.type === 'note' && s.id === note.id);
    $('btnStarNote').textContent = isStarred ? '★' : '☆';
    $('btnStarNote').classList.toggle('starred', isStarred);

    // Format badge
    const fmtBtn = $('btnSwitchFormat');
    fmtBtn.textContent = note.format === 'md' ? 'Markdown (.md)' : 'HTML (.html)';
    fmtBtn.classList.toggle('md', note.format === 'md');

    // Trash / Restore controls
    $('btnTrashNote').classList.toggle('hidden', note.trashed);
    $('btnRestoreNote').classList.toggle('hidden', !note.trashed);

    // Notebook selector
    const nbSelect = $('noteNotebookSelect');
    nbSelect.innerHTML = '';
    for (const nb of state.notebooks) {
      const opt = document.createElement('option');
      opt.value = nb.id;
      const stack = nb.stackId ? state.stacks.find((s) => s.id === nb.stackId) : null;
      opt.textContent = stack ? `${stack.name} / ${nb.name}` : nb.name;
      if (nb.id === note.notebookId) opt.selected = true;
      nbSelect.appendChild(opt);
    }

    // Switch between HTML and Markdown editor
    const isMd = note.format === 'md';
    $('htmlEditorWrap').classList.toggle('hidden', isMd);
    $('mdEditorWrap').classList.toggle('hidden', !isMd);
    $('tbFontFamily').classList.toggle('hidden', isMd);
    $('tbFontSize').classList.toggle('hidden', isMd);

    if (isMd) {
      $('mdTextarea').value = note.content || '';
      updateMdPreview();
      $('mdEditorWrap').dataset.mode = 'preview';
    } else {
      $('htmlEditor').innerHTML = note.content || '';
      updateToolbarFontState();
    }
  }

  function renderNoteTags() {
    const container = $('noteTagChips');
    container.innerHTML = '';
    const tags = state.activeNote?.tags || [];
    for (const tag of tags) {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      chip.innerHTML = `<span></span><button title="移除標籤">×</button>`;
      chip.querySelector('span').textContent = tag;
      chip.querySelector('button').addEventListener('click', () => {
        state.activeNote.tags = state.activeNote.tags.filter((t) => t !== tag);
        renderNoteTags();
        scheduleSave(true);
      });
      container.appendChild(chip);
    }
  }

  function getCurrentEditorContent() {
    if (!state.activeNote) return '';
    return state.activeNote.format === 'md'
      ? $('mdTextarea').value
      : $('htmlEditor').innerHTML;
  }

  function scheduleSave(immediate = false) {
    if (!state.activeNote) return;
    state.dirty = true;
    $('saveIndicator').textContent = '儲存中...';
    setSyncStatus('saving', '正在寫入本機檔案...');

    if (state.saveTimer) clearTimeout(state.saveTimer);
    if (immediate) {
      flushSave();
    } else {
      state.saveTimer = setTimeout(() => flushSave(), 450);
    }
  }

  async function flushSave() {
    if (state.saveTimer) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
    }
    if (!state.dirty || !state.activeNote) return;

    const noteId = state.activeNote.id;
    const payload = {
      title: $('noteTitleInput').value.trim() || '未命名記事',
      notebookId: $('noteNotebookSelect').value || state.activeNote.notebookId,
      format: state.activeNote.format,
      tags: state.activeNote.tags || [],
      content: getCurrentEditorContent()
    };

    state.dirty = false;
    try {
      const updated = await api(`/api/notes/${noteId}`, { method: 'PATCH', body: payload });
      const idx = state.notes.findIndex((n) => n.id === noteId);
      if (idx >= 0) {
        const { content, filePath, ...summary } = updated;
        state.notes[idx] = summary;
      }
      if (state.activeNote && state.activeNote.id === noteId) {
        state.activeNote = updated;
        $('noteDateDisplay').textContent = formatDateTime(updated.updatedAt);
        $('noteFilePath').textContent = updated.filePath || '';
      }
      $('saveIndicator').textContent = '已儲存';
      setSyncStatus('ok', '本機檔案同步正常');
      if (IS_POPOUT) {
        document.title = `${updated.title || '未命名記事'} - Evernote Legacy Note`;
      } else {
        renderSidebar();
        renderNoteList();
      }
      broadcastSync('note-updated', { noteId });
    } catch (err) {
      state.dirty = true;
      $('saveIndicator').textContent = '儲存失敗';
      setSyncStatus('error', '儲存失敗：' + err.message);
    }
  }

  // --- Note CRUD ---
  async function createNote(format = null, targetNotebookId = null) {
    await flushSave();
    const fmt = format || state.defaultNewFormat;
    state.defaultNewFormat = fmt;

    let nbId = targetNotebookId;
    if (!nbId) {
      if (state.view.type === 'notebook') {
        nbId = state.view.id;
      } else if (state.view.type === 'stack') {
        const firstChild = state.notebooks.find((n) => n.stackId === state.view.id);
        nbId = firstChild ? firstChild.id : null;
      }
    }
    if (!nbId && state.notebooks.length > 0) {
      nbId = state.notebooks[0].id;
    }

    const created = await api('/api/notes', {
      method: 'POST',
      body: {
        title: fmt === 'md' ? '新 Markdown 記事' : '新記事',
        notebookId: nbId,
        format: fmt,
        content: ''
      }
    });

    const { content, filePath, ...summary } = created;
    state.notes.unshift(summary);
    if (state.view.type === 'trash') {
      state.view = { type: 'notebook', id: created.notebookId };
    }
    state.activeNoteId = created.id;
    state.activeNote = created;
    renderSidebar();
    renderNoteList();
    renderEditor();
    $('noteTitleInput').focus();
    $('noteTitleInput').select();
  }

  async function moveNoteToNotebook(noteId, targetNbId) {
    await flushSave();
    const updated = await api(`/api/notes/${noteId}`, {
      method: 'PATCH',
      body: { notebookId: targetNbId, trashed: false }
    });
    const idx = state.notes.findIndex((n) => n.id === noteId);
    if (idx >= 0) {
      const { content, filePath, ...summary } = updated;
      state.notes[idx] = summary;
    }
    if (state.activeNote && state.activeNote.id === noteId) {
      state.activeNote = updated;
      renderEditor();
    }
    renderSidebar();
    renderNoteList();
  }

  function hasDraggedFiles(e) {
    return e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  }

  function bindNotebookDropTarget(el, notebookId) {
    el.addEventListener('dragover', (e) => {
      const isInternalNote = e.dataTransfer.types.includes('application/x-en-note');
      const isExternalFile = hasDraggedFiles(e);
      if (isInternalNote || isExternalFile) {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = isExternalFile ? 'copy' : 'move';
        el.classList.add('drag-over');
      }
    });
    el.addEventListener('dragleave', (e) => {
      if (!el.contains(e.relatedTarget)) {
        el.classList.remove('drag-over');
      }
    });
    el.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      el.classList.remove('drag-over');
      const noteId = e.dataTransfer.getData('application/x-en-note');
      if (noteId) {
        await moveNoteToNotebook(noteId, notebookId);
        return;
      }
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        await importDroppedFilesToNotebook(Array.from(e.dataTransfer.files), notebookId);
      }
    });
  }

  function escapeHtmlText(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function readFileAsText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('讀取檔案失敗'));
      reader.readAsText(file, 'utf-8');
    });
  }

  function readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('讀取圖片失敗'));
      reader.readAsDataURL(file);
    });
  }

  async function importDroppedFilesToNotebook(files, notebookId) {
    await flushSave();
    const mdExts = new Set(['.md', '.markdown']);
    const htmlExts = new Set(['.html', '.htm']);
    const imgExts = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp']);
    const textExts = new Set([
      '.txt', '.log', '.csv', '.json', '.xml', '.ini', '.cfg', '.conf',
      '.yaml', '.yml', '.js', '.ts', '.jsx', '.tsx', '.css', '.py',
      '.c', '.h', '.cpp', '.hpp', '.java', '.go', '.rs', '.sh', '.bat', '.ps1', '.sql'
    ]);

    const imported = [];
    const skipped = [];
    setSyncStatus('saving', '正在匯入檔案...');

    for (const file of files) {
      const name = file.name || '未命名檔案';
      const dotIdx = name.lastIndexOf('.');
      const ext = dotIdx >= 0 ? name.slice(dotIdx).toLowerCase() : '';
      const baseTitle = dotIdx > 0 ? name.slice(0, dotIdx) : name;

      try {
        let format = 'html';
        let content = '';

        if (mdExts.has(ext)) {
          format = 'md';
          content = await readFileAsText(file);
        } else if (htmlExts.has(ext)) {
          format = 'html';
          content = await readFileAsText(file);
        } else if (imgExts.has(ext) || (file.type && file.type.startsWith('image/'))) {
          if (file.size > 15 * 1024 * 1024) {
            skipped.push(`${name}（圖片超過 15MB）`);
            continue;
          }
          format = 'html';
          const dataUrl = await readFileAsDataURL(file);
          content = `<p><img src="${dataUrl}" alt="${escapeHtmlText(baseTitle)}" style="max-width: 100%; height: auto;"></p>`;
        } else if (textExts.has(ext) || (file.type && file.type.startsWith('text/'))) {
          format = 'html';
          const raw = await readFileAsText(file);
          const lines = raw.replace(/\r\n/g, '\n').split('\n');
          content = lines
            .map((line) => (line ? `<div>${escapeHtmlText(line)}</div>` : '<div><br></div>'))
            .join('');
        } else {
          skipped.push(name);
          continue;
        }

        const created = await api('/api/notes', {
          method: 'POST',
          body: {
            title: baseTitle,
            notebookId,
            format,
            content
          }
        });
        const { content: _c, filePath: _fp, ...summary } = created;
        state.notes.unshift(summary);
        imported.push(created);
      } catch (err) {
        console.error('Import failed:', name, err);
        skipped.push(`${name}（讀取失敗）`);
      }
    }

    if (imported.length > 0) {
      const last = imported[imported.length - 1];
      state.view = { type: 'notebook', id: notebookId };
      state.activeNoteId = last.id;
      state.activeNote = last;
      renderSidebar();
      renderNoteList();
      renderEditor();
      setSyncStatus('ok', `已匯入 ${imported.length} 個檔案`);
    } else {
      setSyncStatus('ok', '本機檔案同步正常');
    }

    if (skipped.length > 0) {
      alert(
        `以下檔案無法匯入（目前支援 .md、.html、.txt、程式碼文字檔與圖片）：\n• ${skipped.join('\n• ')}`
      );
    }
  }

  async function trashNote(noteId) {
    await flushSave();
    await api(`/api/notes/${noteId}`, { method: 'PATCH', body: { trashed: true } });
    broadcastSync('state-changed', { noteId });
    await loadState(false);
  }

  async function restoreNote(noteId) {
    await api(`/api/notes/${noteId}`, { method: 'PATCH', body: { trashed: false } });
    broadcastSync('state-changed', { noteId });
    await loadState(false);
  }

  async function permanentlyDeleteNote(noteId) {
    if (!confirm('確定要永久刪除此記事與其實體檔案嗎？此操作無法復原。')) return;
    await api(`/api/notes/${noteId}`, { method: 'DELETE' });
    broadcastSync('state-changed', { noteId });
    await loadState(false);
  }

  async function emptyTrash() {
    if (!confirm('確定要清空垃圾桶中的所有記事嗎？實體檔案也會一併刪除。')) return;
    await api('/api/trash/empty', { method: 'POST' });
    await loadState(false);
  }

  async function toggleShortcut(type, id) {
    const res = await api('/api/shortcuts/toggle', { method: 'POST', body: { type, id } });
    state.shortcuts = res.shortcuts || [];
    renderSidebar();
    if (state.activeNote) renderEditor();
  }

  async function switchActiveNoteFormat() {
    if (!state.activeNote) return;
    const isCurrentlyMd = state.activeNote.format === 'md';
    const nextFormat = isCurrentlyMd ? 'html' : 'md';
    const msg = isCurrentlyMd
      ? '要將此記事從 Markdown (.md) 轉換為 HTML (.html) 嗎？（會保留目前渲染的樣式與文字顏色）'
      : '要將此記事從 HTML (.html) 切換為 Markdown (.md) 嗎？（會保留內文與顏色標籤）';
    if (!confirm(msg)) return;

    let nextContent = getCurrentEditorContent();
    if (isCurrentlyMd) {
      nextContent = window.renderMarkdown(nextContent);
    } else {
      // Basic HTML -> Markdown keeping <span style="color:..."> intact
      nextContent = htmlToSimpleMarkdown(nextContent);
    }

    state.activeNote.format = nextFormat;
    const updated = await api(`/api/notes/${state.activeNote.id}`, {
      method: 'PATCH',
      body: { format: nextFormat, content: nextContent }
    });
    const idx = state.notes.findIndex((n) => n.id === updated.id);
    if (idx >= 0) {
      const { content, filePath, ...summary } = updated;
      state.notes[idx] = summary;
    }
    state.activeNote = updated;
    state.dirty = false;
    renderEditor();
    renderNoteList();
  }

  function htmlToSimpleMarkdown(html) {
    return String(html || '')
      .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '# $1\n\n')
      .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '## $1\n\n')
      .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '### $1\n\n')
      .replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, '**$1**')
      .replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, '**$1**')
      .replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, '*$1*')
      .replace(/<i[^>]*>([\s\S]*?)<\/i>/gi, '*$1*')
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|ul|ol|pre)>/gi, '\n\n')
      .replace(/<(p|div|ul|ol)[^>]*>/gi, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function exportActiveNote() {
    if (!state.activeNote) return;
    const isMd = state.activeNote.format === 'md';
    const content = getCurrentEditorContent();
    const blob = new Blob([content], { type: isMd ? 'text/markdown;charset=utf-8' : 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = state.activeNote.fileName || `${state.activeNote.title}.${isMd ? 'md' : 'html'}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // --- Notebook & Stack Modals ---
  function openModal({ title, html, onConfirm }) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = html;
    $('modalBackdrop').classList.remove('hidden');

    const firstInput = $('modalBody').querySelector('input, select');
    if (firstInput) {
      setTimeout(() => {
        firstInput.focus();
        if (firstInput.select) firstInput.select();
      }, 20);
    }

    const close = () => {
      $('modalBackdrop').classList.add('hidden');
      $('modalConfirm').onclick = null;
    };

    $('modalClose').onclick = close;
    $('modalCancel').onclick = close;
    $('modalConfirm').onclick = async () => {
      const ok = await onConfirm();
      if (ok !== false) close();
    };

    // Enter key submits text inputs
    $('modalBody').querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') $('modalConfirm').click();
      });
    });
  }

  function promptCreateNotebook(defaultStackId = '') {
    const stackOptions = [
      `<option value="">（無堆疊 — 最上層）</option>`,
      ...state.stacks.map(
        (s) => `<option value="${s.id}" ${s.id === defaultStackId ? 'selected' : ''}>${escapeAttr(s.name)}</option>`
      )
    ].join('');

    openModal({
      title: '新增筆記本',
      html: `
        <div class="modal-field">
          <label>筆記本名稱</label>
          <input type="text" id="mNbName" placeholder="例如：Linux Driver、AI..." />
        </div>
        <div class="modal-field">
          <label>所屬堆疊（選填）</label>
          <select id="mNbStack">${stackOptions}</select>
        </div>
      `,
      onConfirm: async () => {
        const name = $('mNbName').value.trim();
        if (!name) return false;
        const stackId = $('mNbStack').value || null;
        const nb = await api('/api/notebooks', { method: 'POST', body: { name, stackId } });
        state.notebooks.push(nb);
        renderSidebar();
        if (state.activeNote) renderEditor();
      }
    });
  }

  function promptCreateStack() {
    openModal({
      title: '新增筆記本堆疊（Stack）',
      html: `
        <div class="modal-field">
          <label>堆疊名稱</label>
          <input type="text" id="mStackName" placeholder="例如：IC 規格、專案..." />
        </div>
      `,
      onConfirm: async () => {
        const name = $('mStackName').value.trim();
        if (!name) return false;
        const stack = await api('/api/stacks', { method: 'POST', body: { name } });
        state.stacks.push(stack);
        renderSidebar();
      }
    });
  }

  function promptCreateStackWithNotebook(nb) {
    openModal({
      title: `建立新堆疊並移入「${nb.name}」`,
      html: `
        <div class="modal-field">
          <label>新堆疊名稱</label>
          <input type="text" id="mNewStackName" placeholder="例如：IC 規格、專案..." />
        </div>
      `,
      onConfirm: async () => {
        const name = $('mNewStackName').value.trim();
        if (!name) return false;
        const stack = await api('/api/stacks', { method: 'POST', body: { name } });
        await api(`/api/notebooks/${nb.id}`, { method: 'PATCH', body: { stackId: stack.id } });
        await loadState(true);
      }
    });
  }

  function promptRenameNotebook(nb) {
    openModal({
      title: '重新命名筆記本',
      html: `
        <div class="modal-field">
          <label>新名稱</label>
          <input type="text" id="mRenameNb" value="${escapeAttr(nb.name)}" />
        </div>
      `,
      onConfirm: async () => {
        const name = $('mRenameNb').value.trim();
        if (!name) return false;
        await api(`/api/notebooks/${nb.id}`, { method: 'PATCH', body: { name } });
        await loadState(true);
      }
    });
  }

  function promptMoveNotebookToStack(nb) {
    const stackOptions = [
      `<option value="" ${!nb.stackId ? 'selected' : ''}>（無堆疊 — 最上層）</option>`,
      ...state.stacks.map(
        (s) => `<option value="${s.id}" ${s.id === nb.stackId ? 'selected' : ''}>${escapeAttr(s.name)}</option>`
      )
    ].join('');

    openModal({
      title: `移動「${nb.name}」至堆疊`,
      html: `
        <div class="modal-field">
          <label>選擇目標堆疊</label>
          <select id="mMoveStack">${stackOptions}</select>
        </div>
      `,
      onConfirm: async () => {
        const stackId = $('mMoveStack').value || null;
        await updateNotebookStack(nb.id, stackId);
      }
    });
  }

  async function updateNotebookStack(nbId, stackId) {
    await api(`/api/notebooks/${nbId}`, { method: 'PATCH', body: { stackId } });
    await loadState(true);
  }

  async function deleteNotebook(nb) {
    const count = getNotebookNoteCount(nb.id);
    const msg = count > 0
      ? `確定要刪除筆記本「${nb.name}」嗎？裡面的 ${count} 則記事將會移至垃圾桶。`
      : `確定要刪除空的筆記本「${nb.name}」嗎？`;
    if (!confirm(msg)) return;
    await api(`/api/notebooks/${nb.id}`, { method: 'DELETE' });
    if (state.view.type === 'notebook' && state.view.id === nb.id) {
      state.view = { type: 'all', id: null };
    }
    await loadState(false);
  }

  function promptRenameStack(stack) {
    openModal({
      title: '重新命名堆疊',
      html: `
        <div class="modal-field">
          <label>新堆疊名稱</label>
          <input type="text" id="mRenameStack" value="${escapeAttr(stack.name)}" />
        </div>
      `,
      onConfirm: async () => {
        const name = $('mRenameStack').value.trim();
        if (!name) return false;
        await api(`/api/stacks/${stack.id}`, { method: 'PATCH', body: { name } });
        await loadState(true);
      }
    });
  }

  async function deleteStack(stack) {
    if (!confirm(`確定要解散堆疊「${stack.name}」嗎？裡面的子筆記本與記事都會保留並移回最上層。`)) return;
    await api(`/api/stacks/${stack.id}`, { method: 'DELETE' });
    if (state.view.type === 'stack' && state.view.id === stack.id) {
      state.view = { type: 'all', id: null };
    }
    await loadState(true);
  }

  function escapeAttr(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  // --- Context Menu ---
  function showContextMenu(x, y, items) {
    const menu = $('contextMenu');
    menu.innerHTML = '';
    for (const item of items) {
      if (item.sep) {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        menu.appendChild(sep);
        continue;
      }
      const el = document.createElement('div');
      el.className = 'ctx-item' + (item.danger ? ' danger' : '');
      el.textContent = item.label;
      el.addEventListener('click', () => {
        hideContextMenu();
        item.action();
      });
      menu.appendChild(el);
    }
    menu.classList.remove('hidden');
    const rect = menu.getBoundingClientRect();
    const left = Math.min(x, window.innerWidth - rect.width - 8);
    const top = Math.min(y, window.innerHeight - rect.height - 8);
    menu.style.left = `${Math.max(4, left)}px`;
    menu.style.top = `${Math.max(4, top)}px`;
  }

  function hideContextMenu() {
    $('contextMenu').classList.add('hidden');
  }

  // --- Rich Text & Markdown Formatting + Color Picker ---
  function saveHtmlSelection() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if ($('htmlEditor').contains(range.commonAncestorContainer)) {
        state.savedRange = range.cloneRange();
      }
    }
  }

  function restoreHtmlSelection() {
    if (!state.savedRange) return;
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(state.savedRange);
  }

  function saveMdTextareaSelection() {
    const ta = $('mdTextarea');
    if (ta.selectionStart !== ta.selectionEnd) {
      state.savedMdSelection = { start: ta.selectionStart, end: ta.selectionEnd };
      state.savedPreviewRange = null;
    } else {
      state.savedMdSelection = null;
    }
  }

  function saveMdPreviewSelection() {
    const sel = window.getSelection();
    const previewEl = $('mdPreview');
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (previewEl.contains(range.commonAncestorContainer)) {
        state.savedPreviewRange = range.cloneRange();
        state.savedMdSelection = null;
      }
    }
  }

  function restoreMdPreviewSelection() {
    if (!state.savedPreviewRange) return;
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(state.savedPreviewRange);
  }

  function syncMdFromPreview() {
    if (!state.activeNote || state.activeNote.format !== 'md') return;
    const md = window.domToMarkdown($('mdPreview'));
    $('mdTextarea').value = md;
    scheduleSave();
  }

  function isMdPreviewTarget() {
    if (!state.activeNote || state.activeNote.format !== 'md') return false;
    if (state.mdViewMode === 'preview') return true;
    if (document.activeElement === $('mdPreview')) return true;
    return Boolean(state.savedPreviewRange && !state.savedMdSelection);
  }

  function execRichOnElement(el, restoreFn, saveFn, cmd, onDone) {
    el.focus();
    restoreFn();
    document.execCommand('styleWithCSS', false, true);

    switch (cmd) {
      case 'bold': document.execCommand('bold'); break;
      case 'italic': document.execCommand('italic'); break;
      case 'underline': document.execCommand('underline'); break;
      case 'strikethrough': document.execCommand('strikeThrough'); break;
      case 'ul': document.execCommand('insertUnorderedList'); break;
      case 'ol': document.execCommand('insertOrderedList'); break;
      case 'hr': document.execCommand('insertHorizontalRule'); break;
      case 'clear': document.execCommand('removeFormat'); break;
      case 'checkbox':
        document.execCommand('insertHTML', false, '<input type="checkbox"> ');
        break;
      case 'inlineCode': {
        const sel = window.getSelection().toString() || 'code';
        document.execCommand('insertHTML', false, `<code>${escapeAttr(sel)}</code>`);
        break;
      }
      case 'codeBlock': {
        const sel = window.getSelection().toString() || '// 程式碼';
        document.execCommand('insertHTML', false, `<pre><code>${escapeAttr(sel)}</code></pre><p><br></p>`);
        break;
      }
      case 'link': {
        const url = prompt('請輸入連結網址 (URL)：', 'https://');
        if (url) document.execCommand('createLink', false, url);
        break;
      }
    }
    saveFn();
    onDone();
  }

  function applyTextColor(color, isReset = false) {
    if (!state.activeNote) return;
    if (!isReset) {
      state.activeTextColor = color;
      $('activeTextColorBar').style.background = color;
      $('customTextColor').value = color;
    }

    if (state.activeNote.format === 'md') {
      if (isMdPreviewTarget()) {
        $('mdPreview').focus();
        restoreMdPreviewSelection();
        document.execCommand('styleWithCSS', false, true);
        document.execCommand('foreColor', false, isReset ? '#222222' : color);
        saveMdPreviewSelection();
        syncMdFromPreview();
      } else {
        wrapMdSelection(`<span style="color: ${color};">`, '</span>', '', {
          styleProp: 'color',
          reset: isReset
        });
      }
    } else {
      $('htmlEditor').focus();
      restoreHtmlSelection();
      document.execCommand('styleWithCSS', false, true);
      document.execCommand('foreColor', false, color);
      saveHtmlSelection();
      scheduleSave();
    }
  }

  function applyBgColor(color) {
    if (!state.activeNote) return;
    const isReset = !color;
    if (color) {
      state.activeBgColor = color;
      $('activeBgColorBar').style.background = color;
      $('customBgColor').value = color;
    }

    if (state.activeNote.format === 'md') {
      if (isMdPreviewTarget()) {
        $('mdPreview').focus();
        restoreMdPreviewSelection();
        document.execCommand('styleWithCSS', false, true);
        document.execCommand('hiliteColor', false, color || 'transparent');
        saveMdPreviewSelection();
        syncMdFromPreview();
      } else {
        wrapMdSelection(`<span style="background-color: ${color};">`, '</span>', '', {
          styleProp: 'background-color',
          reset: isReset
        });
      }
    } else {
      $('htmlEditor').focus();
      restoreHtmlSelection();
      document.execCommand('styleWithCSS', false, true);
      document.execCommand('hiliteColor', false, color || 'transparent');
      saveHtmlSelection();
      scheduleSave();
    }
  }

  function wrapMdSelection(before, after, placeholder = '', options = {}) {
    const ta = $('mdTextarea');
    let start = ta.selectionStart;
    let end = ta.selectionEnd;
    if (start === end && state.savedMdSelection) {
      start = state.savedMdSelection.start;
      end = state.savedMdSelection.end;
    }
    const val = ta.value;
    const selected = val.slice(start, end);
    if (!selected && !placeholder) {
      $('saveIndicator').textContent = '請先選取要套用顏色的文字';
      return;
    }

    const content = selected || placeholder;
    if (options.reset && selected) {
      const cleaned = selected.replace(
        new RegExp(`<span\\s+style=["']\\s*${options.styleProp}\\s*:[^"']*["']\\s*>([\\s\\S]*?)<\\/span>`, 'gi'),
        '$1'
      );
      ta.value = val.slice(0, start) + cleaned + val.slice(end);
      ta.focus();
      ta.setSelectionRange(start, start + cleaned.length);
    } else {
      ta.value = val.slice(0, start) + before + content + after + val.slice(end);
      ta.focus();
      ta.setSelectionRange(start + before.length, start + before.length + content.length);
    }
    state.savedMdSelection = { start: ta.selectionStart, end: ta.selectionEnd };
    updateMdPreview();
    scheduleSave();
  }

  function prefixMdLines(prefix) {
    const ta = $('mdTextarea');
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const val = ta.value;
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const block = val.slice(lineStart, end);
    const updated = block
      .split('\n')
      .map((line) => `${prefix}${line}`)
      .join('\n');
    ta.value = val.slice(0, lineStart) + updated + val.slice(end);
    ta.focus();
    ta.setSelectionRange(lineStart, lineStart + updated.length);
    updateMdPreview();
    scheduleSave();
  }

  function executeToolbarCmd(cmd) {
    if (!state.activeNote) return;
    const isMd = state.activeNote.format === 'md';

    if (isMd) {
      if (isMdPreviewTarget()) {
        execRichOnElement(
          $('mdPreview'),
          restoreMdPreviewSelection,
          saveMdPreviewSelection,
          cmd,
          syncMdFromPreview
        );
        return;
      }

      switch (cmd) {
        case 'bold': return wrapMdSelection('**', '**', '粗體文字');
        case 'italic': return wrapMdSelection('*', '*', '斜體文字');
        case 'underline': return wrapMdSelection('<u>', '</u>', '底線文字');
        case 'strikethrough': return wrapMdSelection('~~', '~~', '刪除線');
        case 'inlineCode': return wrapMdSelection('`', '`', 'code');
        case 'codeBlock': return wrapMdSelection('\n```\n', '\n```\n', '// 程式碼');
        case 'ul': return prefixMdLines('- ');
        case 'ol': return prefixMdLines('1. ');
        case 'checkbox': return prefixMdLines('- [ ] ');
        case 'hr': return wrapMdSelection('\n---\n', '', '');
        case 'link': {
          const url = prompt('請輸入連結網址 (URL)：', 'https://');
          if (url) wrapMdSelection('[', `](${url})`, '連結文字');
          return;
        }
        case 'clear': {
          const ta = $('mdTextarea');
          const start = ta.selectionStart;
          const end = ta.selectionEnd;
          if (start === end) return;
          const cleaned = ta.value
            .slice(start, end)
            .replace(/<\/?span[^>]*>/gi, '')
            .replace(/<\/?u>/gi, '')
            .replace(/\*\*|~~|`/g, '');
          ta.value = ta.value.slice(0, start) + cleaned + ta.value.slice(end);
          updateMdPreview();
          scheduleSave();
          return;
        }
      }
      return;
    }

    // HTML mode
    execRichOnElement(
      $('htmlEditor'),
      restoreHtmlSelection,
      saveHtmlSelection,
      cmd,
      () => scheduleSave()
    );
  }

  function updateMdPreview() {
    $('mdPreview').innerHTML = window.renderMarkdown($('mdTextarea').value);
  }

  function applyMdViewMode(mode) {
    state.mdViewMode = mode;
    $('mdEditorWrap').dataset.mode = mode;
    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mdview === mode);
    });
  }

  function initColorPopovers() {
    const textSwatches = $('textColorSwatches');
    for (const hex of TEXT_COLORS) {
      const btn = document.createElement('button');
      btn.className = 'swatch';
      btn.style.background = hex;
      btn.title = hex;
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        applyTextColor(hex);
        $('textColorPopover').classList.add('hidden');
      });
      textSwatches.appendChild(btn);
    }

    const bgSwatches = $('bgColorSwatches');
    for (const hex of BG_COLORS) {
      const btn = document.createElement('button');
      btn.className = 'swatch';
      btn.style.background = hex;
      btn.title = hex;
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        applyBgColor(hex);
        $('bgColorPopover').classList.add('hidden');
      });
      bgSwatches.appendChild(btn);
    }

    $('btnApplyTextColor').addEventListener('mousedown', (e) => e.preventDefault());
    $('btnApplyTextColor').addEventListener('click', () => applyTextColor(state.activeTextColor));

    $('btnTextColorPalette').addEventListener('mousedown', (e) => e.preventDefault());
    $('btnTextColorPalette').addEventListener('click', (e) => {
      e.stopPropagation();
      $('bgColorPopover').classList.add('hidden');
      $('textColorPopover').classList.toggle('hidden');
    });

    $('customTextColor').addEventListener('input', (e) => applyTextColor(e.target.value));
    $('btnResetTextColor').addEventListener('click', () => {
      applyTextColor('#222222', true);
      $('textColorPopover').classList.add('hidden');
    });

    $('btnApplyBgColor').addEventListener('mousedown', (e) => e.preventDefault());
    $('btnApplyBgColor').addEventListener('click', () => applyBgColor(state.activeBgColor));

    $('btnBgColorPalette').addEventListener('mousedown', (e) => e.preventDefault());
    $('btnBgColorPalette').addEventListener('click', (e) => {
      e.stopPropagation();
      $('textColorPopover').classList.add('hidden');
      $('bgColorPopover').classList.toggle('hidden');
    });

    $('customBgColor').addEventListener('input', (e) => applyBgColor(e.target.value));
    $('btnResetBgColor').addEventListener('click', () => {
      applyBgColor('');
      $('bgColorPopover').classList.add('hidden');
    });
  }

  // --- Resizable Splitters & Window Size (Auto-remember in localStorage + meta.json) ---
  function applyLayoutWidths(sidebarW, listW) {
    if (sidebarW >= 140 && sidebarW <= 600) {
      $('sidebar').style.width = `${sidebarW}px`;
      localStorage.setItem('en_sidebar_width', String(sidebarW));
    }
    if (listW >= 180 && listW <= 700) {
      $('notelistPane').style.width = `${listW}px`;
      localStorage.setItem('en_notelist_width', String(listW));
    }
  }

  let layoutSaveTimer = null;
  function saveLayoutToServer(partial) {
    if (layoutSaveTimer) clearTimeout(layoutSaveTimer);
    layoutSaveTimer = setTimeout(() => {
      api('/api/layout', { method: 'PATCH', body: partial }).catch(() => {});
    }, 300);
  }

  function initSplitters() {
    if (IS_POPOUT) return;
    const savedSidebar = Number(localStorage.getItem('en_sidebar_width'));
    const savedList = Number(localStorage.getItem('en_notelist_width'));
    applyLayoutWidths(savedSidebar, savedList);

    setupSplitter($('splitter1'), $('sidebar'), 140, 600, 'en_sidebar_width', 'sidebarWidth');
    setupSplitter($('splitter2'), $('notelistPane'), 180, 700, 'en_notelist_width', 'notelistWidth');

    window.addEventListener('resize', () => {
      if (window.outerWidth >= 500 && window.outerHeight >= 400) {
        saveLayoutToServer({
          windowWidth: window.outerWidth,
          windowHeight: window.outerHeight
        });
      }
    });
  }

  function setupSplitter(splitter, targetPane, minW, maxW, storageKey, layoutKey) {
    let startX = 0;
    let startW = 0;

    const onMove = (e) => {
      const nextW = Math.min(maxW, Math.max(minW, startW + (e.clientX - startX)));
      targetPane.style.width = `${nextW}px`;
    };
    const onUp = () => {
      splitter.classList.remove('dragging');
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      const finalW = Math.round(targetPane.getBoundingClientRect().width);
      if (storageKey) {
        localStorage.setItem(storageKey, String(finalW));
      }
      if (layoutKey) {
        saveLayoutToServer({ [layoutKey]: finalW });
      }
    };

    splitter.addEventListener('mousedown', (e) => {
      startX = e.clientX;
      startW = targetPane.getBoundingClientRect().width;
      splitter.classList.add('dragging');
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  // --- Event Wiring ---
  function bindEvents() {
    // Top bar & sidebar create buttons
    $('btnNewHtml').addEventListener('click', () => createNote('html'));
    $('btnNewMd').addEventListener('click', () => createNote('md'));
    $('btnEmptyNewHtml').addEventListener('click', () => createNote('html'));
    $('btnEmptyNewMd').addEventListener('click', () => createNote('md'));
    $('btnSidebarNewNote').addEventListener('click', () => createNote(state.defaultNewFormat));

    $('btnSidebarNewMenu').addEventListener('click', (e) => {
      e.stopPropagation();
      $('newNoteDropdown').classList.toggle('hidden');
    });
    $('newNoteDropdown').querySelectorAll('.dropdown-item').forEach((item) => {
      item.addEventListener('click', () => {
        $('newNoteDropdown').classList.add('hidden');
        createNote(item.dataset.format);
      });
    });

    $('btnNewNotebook').addEventListener('click', () => promptCreateNotebook());
    $('btnNewStack').addEventListener('click', () => promptCreateStack());

    $('btnRescan').addEventListener('click', async () => {
      await flushSave();
      setSyncStatus('saving', '正在掃描本機資料夾...');
      await api('/api/rescan', { method: 'POST' });
      await loadState(true);
      setSyncStatus('ok', '已同步本機資料夾');
    });

    // Sidebar section toggles
    document.querySelectorAll('.nav-section-header').forEach((hdr) => {
      hdr.addEventListener('click', () => {
        const key = hdr.dataset.toggle;
        state.sectionOpen[key] = !state.sectionOpen[key];
        hdr.querySelector('.caret').classList.toggle('closed', !state.sectionOpen[key]);
        renderSidebar();
      });
      if (hdr.dataset.toggle === 'notebooks') {
        hdr.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          showContextMenu(e.clientX, e.clientY, [
            { label: '新增筆記本', action: () => promptCreateNotebook() },
            { label: '新增筆記本堆疊', action: () => promptCreateStack() }
          ]);
        });
      }
    });

    $('navTrash').addEventListener('click', () => {
      state.lastFocusPane = 'sidebar';
      selectView('trash');
    });
    $('navTrash').addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const trashedCount = state.notes.filter((n) => n.trashed).length;
      showContextMenu(e.clientX, e.clientY, [
        { label: '檢視垃圾桶', action: () => selectView('trash') },
        ...(trashedCount > 0
          ? [{ sep: true }, { label: `清空垃圾桶 (${trashedCount})`, danger: true, action: () => emptyTrash() }]
          : [])
      ]);
    });

    // Note list search & sort
    $('searchInput').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      $('btnClearSearch').classList.toggle('hidden', !state.searchQuery);
      renderNoteList();
    });
    $('btnClearSearch').addEventListener('click', () => {
      state.searchQuery = '';
      $('searchInput').value = '';
      $('btnClearSearch').classList.add('hidden');
      renderNoteList();
    });
    $('sortSelect').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      renderNoteList();
    });
    $('btnEmptyTrash').addEventListener('click', emptyTrash);

    // Prevent browser from navigating away when dropping external files anywhere on window
    window.addEventListener('dragover', (e) => {
      if (hasDraggedFiles(e)) {
        e.preventDefault();
      }
    });
    window.addEventListener('drop', (e) => {
      if (hasDraggedFiles(e)) {
        e.preventDefault();
      }
    });

    // Also allow dropping external files onto the middle note list pane into current notebook
    const notelistPane = $('notelistPane');
    notelistPane.addEventListener('dragover', (e) => {
      if (!hasDraggedFiles(e)) return;
      if (state.view.type === 'trash') return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      notelistPane.classList.add('drag-over');
    });
    notelistPane.addEventListener('dragleave', (e) => {
      if (!notelistPane.contains(e.relatedTarget)) {
        notelistPane.classList.remove('drag-over');
      }
    });
    notelistPane.addEventListener('drop', async (e) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      notelistPane.classList.remove('drag-over');
      if (state.view.type === 'trash') return;
      let targetNbId = null;
      if (state.view.type === 'notebook') {
        targetNbId = state.view.id;
      } else if (state.view.type === 'stack') {
        const firstChild = state.notebooks.find((n) => n.stackId === state.view.id);
        targetNbId = firstChild ? firstChild.id : null;
      }
      if (!targetNbId && state.notebooks.length > 0) {
        targetNbId = state.notebooks[0].id;
      }
      if (targetNbId && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        await importDroppedFilesToNotebook(Array.from(e.dataTransfer.files), targetNbId);
      }
    });

    // Editor inputs
    $('noteTitleInput').addEventListener('input', () => {
      if (IS_POPOUT) {
        document.title = `${$('noteTitleInput').value.trim() || '未命名記事'} - Evernote Legacy Note`;
      }
      scheduleSave();
    });
    $('noteNotebookSelect').addEventListener('change', () => scheduleSave(true));

    $('btnStarNote').addEventListener('click', () => {
      if (state.activeNote) toggleShortcut('note', state.activeNote.id);
    });
    $('btnSwitchFormat').addEventListener('click', switchActiveNoteFormat);
    $('btnExportNote').addEventListener('click', exportActiveNote);
    $('btnTrashNote').addEventListener('click', () => {
      if (state.activeNote) trashNote(state.activeNote.id);
    });
    $('btnRestoreNote').addEventListener('click', () => {
      if (state.activeNote) restoreNote(state.activeNote.id);
    });

    // HTML editor events
    const htmlEd = $('htmlEditor');
    htmlEd.addEventListener('input', () => scheduleSave());
    htmlEd.addEventListener('mouseup', () => {
      saveHtmlSelection();
      updateToolbarFontState();
    });
    htmlEd.addEventListener('keyup', () => {
      saveHtmlSelection();
      updateToolbarFontState();
    });
    htmlEd.addEventListener('focus', updateToolbarFontState);
    htmlEd.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        document.execCommand('insertHTML', false, '&nbsp;&nbsp;&nbsp;&nbsp;');
      }
    });

    document.addEventListener('selectionchange', () => {
      if (!state.activeNote || state.activeNote.format !== 'html') return;
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && htmlEd.contains(sel.anchorNode)) {
        updateToolbarFontState();
      }
    });

    // Markdown editor events
    const mdTa = $('mdTextarea');
    mdTa.addEventListener('input', () => {
      updateMdPreview();
      scheduleSave();
    });
    mdTa.addEventListener('mouseup', saveMdTextareaSelection);
    mdTa.addEventListener('keyup', saveMdTextareaSelection);
    mdTa.addEventListener('select', saveMdTextareaSelection);
    mdTa.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = mdTa.selectionStart;
        const end = mdTa.selectionEnd;
        mdTa.value = mdTa.value.slice(0, start) + '  ' + mdTa.value.slice(end);
        mdTa.setSelectionRange(start + 2, start + 2);
        updateMdPreview();
        scheduleSave();
      }
    });

    const mdPreview = $('mdPreview');
    mdPreview.addEventListener('input', () => {
      syncMdFromPreview();
    });
    mdPreview.addEventListener('change', (e) => {
      if (e.target && e.target.type === 'checkbox') {
        syncMdFromPreview();
      }
    });
    mdPreview.addEventListener('mouseup', saveMdPreviewSelection);
    mdPreview.addEventListener('keyup', saveMdPreviewSelection);
    mdPreview.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        document.execCommand('insertHTML', false, '&nbsp;&nbsp;&nbsp;&nbsp;');
        syncMdFromPreview();
      }
    });

    // Toolbar buttons
    document.querySelectorAll('.tb-btn[data-cmd]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => executeToolbarCmd(btn.dataset.cmd));
    });

    $('tbFontFamily').addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val) return;
      $('htmlEditor').focus();
      restoreHtmlSelection();
      document.execCommand('fontName', false, val);
      saveHtmlSelection();
      updateToolbarFontState();
      scheduleSave();
    });

    $('tbFontSize').addEventListener('change', (e) => {
      const pt = Number(e.target.value);
      if (!pt) return;
      applyHtmlFontSizePt(pt);
      saveHtmlSelection();
      updateToolbarFontState();
      scheduleSave();
    });

    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => applyMdViewMode(btn.dataset.mdview));
    });

    // Global click to close popovers & context menu
    document.addEventListener('click', (e) => {
      hideContextMenu();
      if (!e.target.closest('#textColorPopover') && !e.target.closest('#btnTextColorPalette')) {
        $('textColorPopover').classList.add('hidden');
      }
      if (!e.target.closest('#bgColorPopover') && !e.target.closest('#btnBgColorPalette')) {
        $('bgColorPopover').classList.add('hidden');
      }
      if (!e.target.closest('#newNoteDropdown') && !e.target.closest('#btnSidebarNewMenu')) {
        $('newNoteDropdown').classList.add('hidden');
      }
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        flushSave();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        $('searchInput').focus();
        $('searchInput').select();
      } else if (e.key === 'Delete' && $('modalBackdrop').classList.contains('hidden')) {
        const active = document.activeElement;
        const isTyping =
          active &&
          (active.tagName === 'INPUT' ||
            active.tagName === 'TEXTAREA' ||
            active.tagName === 'SELECT' ||
            active.isContentEditable);
        if (isTyping) return;

        if (state.lastFocusPane === 'sidebar' && state.view.type === 'notebook') {
          const nb = state.notebooks.find((n) => n.id === state.view.id);
          if (nb) {
            e.preventDefault();
            deleteNotebook(nb);
          }
        } else if (state.activeNoteId && state.activeNote) {
          e.preventDefault();
          if (state.activeNote.trashed) {
            permanentlyDeleteNote(state.activeNoteId);
          } else {
            trashNote(state.activeNoteId);
          }
        }
      }
    });

    // Cross-window real-time sync (between main window and pop-out editor windows)
    if (syncChannel) {
      syncChannel.addEventListener('message', async (e) => {
        const msg = e.data;
        if (!msg || msg.senderId === WINDOW_ID) return;
        if (msg.type === 'note-updated' || msg.type === 'state-changed') {
          const data = await api('/api/state').catch(() => null);
          if (!data) return;
          state.stacks = data.stacks || [];
          state.notebooks = data.notebooks || [];
          state.shortcuts = data.shortcuts || [];
          state.notes = data.notes || [];
          if (!IS_POPOUT) {
            renderSidebar();
            renderNoteList();
          }
          if (state.activeNoteId && msg.noteId === state.activeNoteId && !state.dirty) {
            const stillExists = state.notes.some((n) => n.id === state.activeNoteId);
            if (stillExists) {
              await openNote(state.activeNoteId, true);
            } else {
              clearEditor();
            }
          }
        }
      });
    }

    window.addEventListener('beforeunload', () => {
      if (state.dirty && state.activeNote) {
        // Best-effort beacon save on tab close
        navigator.sendBeacon?.(`/api/notes/${state.activeNote.id}`);
      }
    });
  }

  // --- Toolbar Font & Size Real-time Sync (HTML Editor) ---
  function applyHtmlFontSizePt(pt) {
    const htmlEd = $('htmlEditor');
    htmlEd.focus();
    restoreHtmlSelection();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !htmlEd.contains(sel.anchorNode)) return;

    if (sel.isCollapsed) {
      const span = document.createElement('span');
      span.style.fontSize = `${pt}pt`;
      span.appendChild(document.createTextNode('\u200B'));
      const range = sel.getRangeAt(0);
      range.insertNode(span);
      const nextRange = document.createRange();
      nextRange.setStart(span.firstChild, 1);
      nextRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(nextRange);
      return;
    }

    document.execCommand('fontSize', false, '7');
    const fonts = htmlEd.querySelectorAll('font[size="7"]');
    const createdSpans = [];
    fonts.forEach((f) => {
      const span = document.createElement('span');
      span.style.fontSize = `${pt}pt`;
      while (f.firstChild) {
        span.appendChild(f.firstChild);
      }
      f.replaceWith(span);
      createdSpans.push(span);
    });
    if (createdSpans.length > 0) {
      const range = document.createRange();
      range.setStartBefore(createdSpans[0]);
      range.setEndAfter(createdSpans[createdSpans.length - 1]);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  function setSelectDynamicValue(selectEl, value, label) {
    // Remove any previously added custom option
    const oldCustom = selectEl.querySelector('option[data-custom="1"]');
    if (oldCustom) oldCustom.remove();

    const matched = Array.from(selectEl.options).find((opt) => opt.value === value);
    if (matched) {
      selectEl.value = value;
    } else {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label || value;
      opt.dataset.custom = '1';
      selectEl.appendChild(opt);
      selectEl.value = value;
    }
  }

  function updateToolbarFontState() {
    if (!state.activeNote || state.activeNote.format !== 'html') return;
    const htmlEd = $('htmlEditor');
    let targetEl = htmlEd;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && htmlEd.contains(sel.anchorNode)) {
      let node = sel.anchorNode;
      if (node.nodeType === Node.TEXT_NODE) {
        node = node.parentElement;
      }
      if (node && htmlEd.contains(node)) {
        targetEl = node;
      }
    }

    const cs = window.getComputedStyle(targetEl);

    // 1. Font size in pt
    const px = parseFloat(cs.fontSize) || 14.67;
    const pt = Math.max(6, Math.round((px * 72) / 96));
    setSelectDynamicValue($('tbFontSize'), String(pt), String(pt));

    // 2. Font family
    const rawFamily = (cs.fontFamily || '').split(',')[0].replace(/['"]/g, '').trim();
    const lower = rawFamily.toLowerCase();
    const fontSelect = $('tbFontFamily');
    let matchedVal = null;
    if (lower.includes('jhenghei') || lower.includes('微軟正黑體')) {
      matchedVal = "'Microsoft JhengHei', sans-serif";
    } else if (lower.includes('pmingliu') || lower.includes('新細明體')) {
      matchedVal = "'PMingLiU', serif";
    } else if (lower.includes('dfkai') || lower.includes('標楷體')) {
      matchedVal = "'DFKai-SB', serif";
    } else if (lower.includes('segoe ui')) {
      matchedVal = "'Segoe UI', sans-serif";
    } else if (lower === 'arial') {
      matchedVal = 'Arial, sans-serif';
    } else if (lower.includes('consolas') || lower.includes('courier')) {
      matchedVal = "Consolas, 'Courier New', monospace";
    } else if (lower === 'georgia') {
      matchedVal = 'Georgia, serif';
    } else if (lower.includes('times new roman')) {
      matchedVal = "'Times New Roman', serif";
    }

    if (matchedVal) {
      setSelectDynamicValue(fontSelect, matchedVal, rawFamily);
    } else if (rawFamily) {
      setSelectDynamicValue(fontSelect, rawFamily, rawFamily);
    }
  }

  // --- Init ---
  initColorPopovers();
  initSplitters();
  bindEvents();
  loadState(false);
})();
