/* ============================================================
   Petal — App Logic (Supabase Multi-user)
   Block-based editor backed by Supabase with real-time sync.
   ============================================================ */

(() => {
  // Read the Supabase bridge explicitly from window. This avoids relying on
  // implicit browser-global identifier resolution across script files.
  const petalSupabase = window.petalSupabase || null;

  // ---------- Config ----------
  const DEFAULT_ICONS = ['📄','🌸','📓','✨','💖','📚','🎀','🍓','🦋','🌙','☁️','💅','📒','🗒️','🎧','📸','🍰','💫'];

  // ---------- State ----------
  let user = null;
  let pages = {};           // id -> page (blocks embedded)
  let currentPageId = null;
  let selectedBlockId = null;
  let activeChannel = null; // real-time channel for current page
  let blockMenuAnchor = null;
  let slashActive = false;
  let slashInput = '';
  let slashCursorBlock = null;
  let searchQuery = '';
  let trashPageId = null;

  // ---------- DOM ----------
  const els = {
    authOverlay: document.getElementById('auth-overlay'),
    app: document.getElementById('app'),
    authForm: document.getElementById('auth-form'),
    authEmail: document.getElementById('auth-email'),
    authPassword: document.getElementById('auth-password'),
    authDisplayName: document.getElementById('auth-display-name'),
    authDisplayNameField: document.getElementById('auth-display-name-field'),
    authSubmit: document.getElementById('auth-submit'),
    authTitle: document.getElementById('auth-title'),
    authSubtitle: document.getElementById('auth-subtitle'),
    authToggle: document.getElementById('auth-toggle'),
    authSwitchToSignup: document.getElementById('auth-switch-to-signup'),
    userAvatar: document.getElementById('user-avatar'),
    userName: document.getElementById('user-name'),
    btnSignOut: document.getElementById('btn-sign-out'),
    workspaceList: document.getElementById('workspace-list'),
    sidebarSearch: document.getElementById('sidebar-search'),
    topbarSearch: document.getElementById('topbar-search'),
    sidebar: document.querySelector('.sidebar'),
    mobileMenu: document.getElementById('btn-mobile-menu'),
    trashSection: document.getElementById('trash-section'),
    trashList: document.getElementById('trash-list'),
    editor: document.getElementById('editor'),
    placeholder: document.getElementById('block-placeholder'),
    pageTitle: document.getElementById('page-title'),
    pageIcon: document.getElementById('page-icon'),
    pageMeta: document.getElementById('page-meta'),
    pageCover: document.getElementById('page-cover'),
    btnRemoveCover: document.getElementById('btn-remove-cover'),
    coverFile: document.getElementById('cover-file'),
    btnUploadCover: document.getElementById('btn-upload-cover'),
    emptyState: document.getElementById('empty-state'),
    blockMenu: document.getElementById('block-menu'),
    slashMenu: document.getElementById('slash-menu'),
    slashList: document.getElementById('slash-list'),
    btnAddPage: document.getElementById('btn-add-page'),
    btnBack: document.getElementById('btn-back'),
    btnEmptyAdd: document.getElementById('btn-empty-add'),
    btnMorePage: document.getElementById('btn-more-page'),
    btnSharePage: document.getElementById('btn-share-page'),
    btnShareWorkspace: document.getElementById('btn-share-workspace'),
    btnComments: document.getElementById('btn-comments'),
    btnFavorite: document.getElementById('btn-favorite'),
    btnUpdates: document.getElementById('btn-updates'),
    navSettings: document.getElementById('nav-settings'),
    modalDelete: document.getElementById('modal-delete'),
    btnDeleteCancel: document.getElementById('btn-delete-cancel'),
    btnDeleteConfirm: document.getElementById('btn-delete-confirm'),
    modalTrash: document.getElementById('modal-trash'),
    btnTrashCancel: document.getElementById('btn-trash-cancel'),
    btnTrashConfirm: document.getElementById('btn-trash-confirm'),
  };

  /* ------------------------------------------------------------
     Helpers
  ------------------------------------------------------------- */
  function escapeHtml(s) {
    const div = document.createElement('div');
    div.textContent = s;
    return div.innerHTML;
  }
  function pickRandomIcon() { return DEFAULT_ICONS[Math.floor(Math.random() * DEFAULT_ICONS.length)]; }
  function formatDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  function getPage(id) { return pages[id] || null; }
  function getBlock(blockId) {
    const page = getPage(currentPageId);
    if (!page) return null;
    return (page.blocks || []).find(b => b.id === blockId) || null;
  }

  /* ------------------------------------------------------------
     Auth
  ------------------------------------------------------------- */
  async function initAuth() {
    if (!petalSupabase || typeof petalSupabase.signUp !== 'function') {
      console.error(
        'Petal Supabase client is unavailable. Check that the Supabase CDN bundle loaded and supabase.js initialized.',
        { supabaseGlobalAvailable: !!window.supabase, petalBridgeAvailable: !!window.petalSupabase }
      );
      showAuth();
      els.authSubmit.disabled = true;
      els.authSubtitle.textContent = 'Connection unavailable. Please refresh the page or try again later.';
      return;
    }

    // Register once before checking the session so sign-in and sign-out work
    // from both authenticated and unauthenticated states.
    listenAuthChanges();

    try {
      user = await petalSupabase.getCurrentUser();
    } catch (e) {
      console.error('Error getting current user:', e);
      user = null;
    }

    if (!user) {
      showAuth();
      return;
    }

    try {
      await ensureProfile(user);
    } catch (e) {
      console.error('Could not initialize user profile:', e);
    }

    updateUserUI(user);
    await loadPages();
    showApp();
  }

  async function ensureProfile(u) {
    const { data: profile } = await petalSupabase.getProfile(u.id);
    if (!profile) {
      const displayName = u.user_metadata?.display_name || u.email?.split('@')[0] || 'User';
      await petalSupabase.upsertProfile({
        id: u.id,
        display_name: displayName,
        avatar_url: u.user_metadata?.avatar_url || null,
      });
    }
  }

  function updateUserUI(u) {
    if (u.user_metadata?.avatar_url) {
      els.userAvatar.src = u.user_metadata.avatar_url;
    }
    els.userName.textContent = u.user_metadata?.display_name || u.email?.split('@')[0] || 'You';
  }

  let authListenerRegistered = false;
  function listenAuthChanges() {
    if (authListenerRegistered) return;
    authListenerRegistered = true;
    petalSupabase.onAuthStateChange((sessionUser, event) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
        window.location.reload();
      }
    });
  }

  function showAuth() {
    els.authOverlay.style.display = 'flex';
    els.app.style.display = 'none';
  }
  function showApp() {
    els.authOverlay.style.display = 'none';
    els.app.style.display = 'block';
  }

  /* ------------------------------------------------------------
     Auth UI events
  ------------------------------------------------------------- */
  let authMode = 'signin'; // 'signin' | 'signup'

  els.authSwitchToSignup.addEventListener('click', () => {
    authMode = 'signup';
    els.authTitle.textContent = 'Create account ✨';
    els.authSubtitle.textContent = 'Join Petal and start organizing';
    els.authDisplayNameField.style.display = 'block';
    els.authSubmit.textContent = 'Create account';
    els.authToggle.innerHTML = 'Already have an account? <button type="button" class="auth-link" id="auth-switch-to-signin">Sign in</button>';
    document.getElementById('auth-switch-to-signin').addEventListener('click', switchToSignin);
  });

  function switchToSignin() {
    authMode = 'signin';
    els.authTitle.textContent = 'Welcome back ✨';
    els.authSubtitle.textContent = 'Sign in to access your workspace';
    els.authDisplayNameField.style.display = 'none';
    els.authSubmit.textContent = 'Sign in';
    els.authToggle.innerHTML = "Don't have an account? <button type='button' class='auth-link' id='auth-switch-to-signup'>Create account</button>";
    document.getElementById('auth-switch-to-signup').addEventListener('click', () => {
      authMode = 'signup';
      els.authTitle.textContent = 'Create account ✨';
      els.authSubtitle.textContent = 'Join Petal and start organizing';
      els.authDisplayNameField.style.display = 'block';
      els.authSubmit.textContent = 'Create account';
      els.authToggle.innerHTML = 'Already have an account? <button type="button" class="auth-link" id="auth-switch-to-signin">Sign in</button>';
      document.getElementById('auth-switch-to-signin').addEventListener('click', switchToSignin);
    });
  }

  els.authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = els.authEmail.value.trim();
    const password = els.authPassword.value;
    const btn = els.authSubmit;
    const original = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Loading…';

    try {
      if (authMode === 'signin') {
        const { error } = await petalSupabase.signIn({ email, password });
        if (error) throw error;
      } else {
        const displayName = els.authDisplayName.value.trim() || email.split('@')[0];
        const { data, error } = await petalSupabase.signUp({ email, password, displayName });
        if (error) throw error;
        if (!data?.session) {
          alert('Account created. Please check your email to confirm your address, then sign in.');
          btn.disabled = false;
          btn.textContent = original;
          return;
        }
      }
      // Auth state listener will reload the app
    } catch (err) {
      btn.disabled = false;
      btn.textContent = original;
      alert(err.message || 'Something went wrong.');
    }
  });

  const googleAuthButton = document.getElementById('auth-google');
  googleAuthButton?.addEventListener('click', async () => {
    const originalLabel = googleAuthButton.innerHTML;
    googleAuthButton.disabled = true;
    try {
      const { error } = await petalSupabase.signInWithGoogle();
      if (error) throw error;
    } catch (err) {
      googleAuthButton.disabled = false;
      alert(err.message || 'Google sign-in could not be started.');
    }
  });

  els.btnSignOut.addEventListener('click', () => {
    petalSupabase.signOut();
  });

  /* ------------------------------------------------------------
     Pages (Supabase)
  ------------------------------------------------------------- */
  async function loadPages() {
    const { data, error } = await petalSupabase.fetchPages();
    if (error) {
      console.error('loadPages error:', error);
      alert('Could not load pages. Check your Supabase connection.');
      return;
    }
    pages = {};
    (data || []).forEach(p => {
      pages[p.id] = {
        ...p,
        blocks: p.blocks || [],
      };
    });
    renderSidebar();

    if (!currentPageId || !pages[currentPageId]) {
      const requestedPage = new URLSearchParams(window.location.search).get('page');
      const firstId = requestedPage && pages[requestedPage] ? requestedPage : Object.keys(pages)[0];
      setCurrentPage(firstId || null);
    } else {
      render();
    }
  }

  async function loadTrashed() {
    const { data, error } = await petalSupabase.fetchTrashedPages();
    if (error) return;
    // Render trash in sidebar directly
    renderTrashSection(data || []);
  }

  async function createPage(title = 'Untitled page', icon = null) {
    if (!user) return;
    const page = {
      owner_id: user.id,
      title,
      icon: icon || pickRandomIcon(),
      cover_url: null,
      trashed_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      blocks: []
    };
    const { data, error } = await petalSupabase.createPage(page);
    if (error) {
      alert('Could not create page.');
      return;
    }
    pages[data.id] = { ...data, blocks: [] };
    renderSidebar();
    setCurrentPage(data.id);
    return data;
  }

  async function setCurrentPage(id) {
    currentPageId = id;
    selectedBlockId = null;
    closeBlockMenu();
    closeSlashMenu();

    // Realtime: unsubscribe from previous page
    if (activeChannel) {
      petalSupabase.removeSubscription(activeChannel);
      activeChannel = null;
    }

    // Subscribe to new page
    if (id) {
      activeChannel = petalSupabase.subscribeToPage(id, (payload) => {
        if (payload.table === 'pages') {
          handleRealtimePageChange(payload);
        } else {
          handleRealtimeBlockChange(payload);
        }
      });
    }

    render();
    closeMobileSidebar();
    if (history.replaceState) {
      const url = new URL(window.location.href);
      if (id) url.searchParams.set('page', id);
      else url.searchParams.delete('page');
      history.replaceState({}, '', url);
    }
  }

  async function updatePage(patch) {
    if (!currentPageId || !user) return;
    const { data, error } = await petalSupabase.updatePage(currentPageId, patch);
    if (error) {
      console.error(error);
      return;
    }
    // Update local cache
    if (pages[currentPageId]) {
      Object.assign(pages[currentPageId], patch);
      pages[currentPageId].updated_at = new Date().toISOString();
    }
    renderPageShell();
  }

  async function softDeleteCurrentPage() {
    if (!currentPageId) return;
    const activeCount = Object.values(pages).filter(p => !p.trashed_at).length;
    if (activeCount <= 1) {
      alert("You can't trash the last active page.");
      return;
    }
    const { error } = await petalSupabase.softDeletePage(currentPageId);
    if (error) return;
    pages[currentPageId].trashed_at = new Date().toISOString();
    const first = Object.values(pages).find(p => !p.trashed_at);
    setCurrentPage(first ? first.id : null);
    renderSidebar();
    loadTrashed();
  }

  async function restorePage(id) {
    const { error } = await petalSupabase.restorePage(id);
    if (error) return;
    pages[id].trashed_at = null;
    renderSidebar();
    loadTrashed();
  }

  async function purgePage(id) {
    const { error } = await petalSupabase.purgePage(id);
    if (error) return;
    delete pages[id];
    trashPageId = null;
    closeTrashModal();
    renderSidebar();
    loadTrashed();
    if (currentPageId === id) {
      const first = Object.values(pages).find(p => !p.trashed_at);
      setCurrentPage(first ? first.id : null);
    }
  }

  function getActivePages() {
    return Object.values(pages).filter(p => !p.trashed_at).sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
  }
  function getTrashedPages() {
    return Object.values(pages).filter(p => p.trashed_at).sort((a, b) => new Date(b.trashed_at) - new Date(a.trashed_at));
  }
  function searchPages(q) {
    const term = q.toLowerCase().trim();
    if (!term) return getActivePages();
    return getActivePages().filter(p => p.title.toLowerCase().includes(term));
  }

  /* ------------------------------------------------------------
     Blocks (Supabase)
  ------------------------------------------------------------- */
  function newBlock(type, content = '') {
    return {
      type,
      content,
      checked: type === 'todo' ? false : undefined,
      page_id: currentPageId,
      created_by: user ? user.id : null,
      position: 0, // will be set by DB / reordered on fetch
    };
  }

  async function insertBlockAfter(afterId, newBlock, focus = true) {
    if (!currentPageId) return;
    const page = getPage(currentPageId);
    if (!page) return;
    const idx = page.blocks.findIndex(b => b.id === afterId);
    const insertAt = idx === -1 ? page.blocks.length : idx + 1;

    // Set position based on neighbors
    const posBefore = page.blocks[insertAt - 1]?.position ?? 0;
    const posAfter = page.blocks[insertAt]?.position ?? posBefore + 10000;
    newBlock.position = (posBefore + posAfter) / 2;

    const { data, error } = await petalSupabase.createBlock(newBlock);
    if (error) {
      console.error(error);
      return;
    }
    // Insert into local cache optimistically
    page.blocks.splice(insertAt, 0, data);
    if (focus) focusBlock(data.id);
    renderBlocks();
    return data;
  }

  async function appendBlock(type, content = '', focus = true) {
    if (!currentPageId) return;
    const page = getPage(currentPageId);
    if (!page) return;
    const block = newBlock(type, content);
    const lastPos = page.blocks.length > 0 ? page.blocks[page.blocks.length - 1].position : 0;
    block.position = lastPos + 10000;

    const { data, error } = await petalSupabase.createBlock(block);
    if (error) return;
    page.blocks.push(data);
    if (focus) focusBlock(data.id);
    renderBlocks();
    return data;
  }

  async function updateBlock(blockId, patch) {
    const block = getBlock(blockId);
    if (!block) return;
    const { error } = await petalSupabase.updateBlock(blockId, patch);
    if (error) return;
    Object.assign(block, patch);
    renderBlock(blockId);
  }

  async function deleteBlock(blockId) {
    const page = getPage(currentPageId);
    if (!page) return;
    if (page.blocks.length <= 1 && page.blocks[0].id === blockId) {
      // Replace with empty paragraph instead of deleting last block
      await updateBlock(blockId, { type: 'paragraph', content: '', checked: false });
      return;
    }
    const { error } = await petalSupabase.deleteBlock(blockId);
    if (error) return;
    page.blocks = page.blocks.filter(b => b.id !== blockId);
    if (selectedBlockId === blockId) selectedBlockId = null;
    renderBlocks();
  }

  async function duplicateBlock(blockId) {
    const block = getBlock(blockId);
    if (!block) return;
    const clone = { ...block };
    delete clone.id;
    clone.page_id = currentPageId;
    clone.created_by = user ? user.id : null;
    const page = getPage(currentPageId);
    const idx = page.blocks.findIndex(b => b.id === blockId);
    const insertAt = idx + 1;
    const posBefore = page.blocks[insertAt - 1]?.position ?? 0;
    const posAfter = page.blocks[insertAt]?.position ?? posBefore + 10000;
    clone.position = (posBefore + posAfter) / 2;

    const { data } = await petalSupabase.createBlock(clone);
    if (data) {
      page.blocks.splice(insertAt, 0, data);
      focusBlock(data.id);
      renderBlocks();
    }
  }

  /* ------------------------------------------------------------
     Realtime
  ------------------------------------------------------------- */
  function handleRealtimePageChange(payload) {
    const { eventType, new: newRecord, old: oldRecord } = payload;
    if (eventType === 'UPDATE' && newRecord?.id && pages[newRecord.id]) {
      Object.assign(pages[newRecord.id], newRecord);
      renderSidebar();
      if (currentPageId === newRecord.id) renderPageShell();
      if (newRecord.trashed_at && currentPageId === newRecord.id) {
        const nextPage = Object.values(pages).find(p => p.id !== newRecord.id && !p.trashed_at);
        setCurrentPage(nextPage ? nextPage.id : null);
      }
    } else if (eventType === 'DELETE' && oldRecord?.id && pages[oldRecord.id]) {
      delete pages[oldRecord.id];
      renderSidebar();
      if (currentPageId === oldRecord.id) {
        const nextPage = Object.values(pages).find(p => !p.trashed_at);
        setCurrentPage(nextPage ? nextPage.id : null);
      }
    }
  }

  function handleRealtimeBlockChange(payload) {
    const { eventType, new: newRecord, old: oldRecord } = payload;
    if (!currentPageId) return;

    const page = getPage(currentPageId);
    if (!page) return;

    if (eventType === 'INSERT') {
      if (!page.blocks.find(b => b.id === newRecord.id)) {
        page.blocks.push(newRecord);
        page.blocks.sort((a, b) => a.position - b.position);
        renderBlocks();
      }
    } else if (eventType === 'UPDATE') {
      const block = page.blocks.find(b => b.id === newRecord.id);
      if (block) {
        Object.assign(block, newRecord);
        renderBlock(newRecord.id);
      }
    } else if (eventType === 'DELETE') {
      page.blocks = page.blocks.filter(b => b.id !== oldRecord.id);
      if (selectedBlockId === oldRecord.id) selectedBlockId = null;
      renderBlocks();
    }
  }

  /* ------------------------------------------------------------
     Rendering
  ------------------------------------------------------------- */
  function renderSidebar() {
    const list = els.workspaceList;
    list.innerHTML = '';
    const pagesToShow = searchQuery ? searchPages(searchQuery) : getActivePages();

    pagesToShow.forEach(page => {
      const li = document.createElement('li');
      li.className = `nav-item ${page.id === currentPageId ? 'active' : ''}`;
      li.innerHTML = `
        <span class="icon">${page.icon}</span>
        <span class="label" title="${escapeHtml(page.title)}">${escapeHtml(page.title)}</span>
      `;
      li.addEventListener('click', () => {
        searchQuery = '';
        els.sidebarSearch.value = '';
        setCurrentPage(page.id);
        closeMobileSidebar();
      });
      list.appendChild(li);
    });

    if (pagesToShow.length === 0 && searchQuery) {
      const li = document.createElement('li');
      li.className = 'nav-item';
      li.style.opacity = '0.5';
      li.style.cursor = 'default';
      li.innerHTML = `<span class="label">No pages found</span>`;
      list.appendChild(li);
    }

    renderTrashSection(getTrashedPages());
  }

  function renderTrashSection(trashed) {
    if (trashed.length) {
      els.trashSection.style.display = 'block';
      els.trashList.innerHTML = '';
      trashed.forEach(page => {
        const li = document.createElement('li');
        li.className = 'nav-item trashed-item';
        li.innerHTML = `
          <span class="icon">${page.icon}</span>
          <span class="label" title="${escapeHtml(page.title)}">${escapeHtml(page.title)}</span>
          <button class="icon-btn trash-restore" title="Restore"><span class="icon">↩</span></button>
          <button class="icon-btn trash-purge" title="Delete forever"><span class="icon">×</span></button>
        `;
        li.querySelector('.trash-restore').addEventListener('click', (e) => {
          e.stopPropagation();
          restorePage(page.id);
        });
        li.querySelector('.trash-purge').addEventListener('click', (e) => {
          e.stopPropagation();
          openTrashModal(page.id);
        });
        li.addEventListener('click', () => restorePage(page.id));
        els.trashList.appendChild(li);
      });
    } else {
      els.trashSection.style.display = 'none';
    }
  }

  function renderPageShell() {
    const page = getPage(currentPageId);
    if (els.btnFavorite) {
      const favorites = new Set(JSON.parse(localStorage.getItem('petal-favorites') || '[]'));
      const active = !!page && favorites.has(page.id);
      els.btnFavorite.setAttribute('aria-pressed', String(active));
      els.btnFavorite.title = active ? 'Remove from favorites' : 'Add to favorites';
      els.btnFavorite.style.color = active ? 'var(--pink-600)' : '';
    }
    if (!page) {
      els.emptyState.style.display = 'flex';
      els.editor.style.display = 'none';
      return;
    }
    els.emptyState.style.display = 'none';
    els.editor.style.display = 'block';

    els.pageTitle.textContent = page.title;
    els.pageIcon.textContent = page.icon;
    els.pageMeta.textContent = `Created ${formatDate(page.created_at)}`;

    const hasCover = !!page.cover_url;
    els.pageCover.style.display = hasCover ? 'block' : 'none';
    els.btnRemoveCover.style.display = hasCover ? 'block' : 'none';
    if (page.cover_url) {
      els.pageCover.style.backgroundImage = `url(${JSON.stringify(page.cover_url)})`;
      els.pageCover.style.backgroundSize = 'cover';
      els.pageCover.style.backgroundPosition = 'center';
    } else {
      els.pageCover.style.backgroundImage = 'none';
    }
  }

  function render() {
    renderSidebar();
    renderPageShell();
    renderBlocks();
  }

  function renderBlocks() {
    const page = getPage(currentPageId);
    els.editor.innerHTML = '';
    if (!page || !(page.blocks || []).length) {
      els.editor.appendChild(els.placeholder);
      return;
    }
    const fragment = document.createDocumentFragment();
    (page.blocks || []).forEach(block => {
      fragment.appendChild(buildBlockElement(block));
    });
    els.editor.appendChild(fragment);
  }

  function buildBlockElement(block) {
    const wrapper = document.createElement('div');
    wrapper.className = `block type-${block.type} ${block.id === selectedBlockId ? 'selected' : ''}`;
    wrapper.dataset.id = block.id;

    const handle = document.createElement('div');
    handle.className = 'handle';
    handle.title = 'Drag to reorder';
    wrapper.appendChild(handle);

    const content = document.createElement('div');
    content.className = 'block-content';
    content.contentEditable = 'true';
    content.dataset.id = block.id;
    content.setAttribute('placeholder', getPlaceholder(block.type));
    content.textContent = block.content || '';

    if (block.type === 'todo') {
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'todo-checkbox';
      checkbox.checked = !!block.checked;
      checkbox.addEventListener('change', () => updateBlock(block.id, { checked: checkbox.checked }));
      wrapper.insertBefore(checkbox, content);
    }

    const actions = document.createElement('div');
    actions.className = 'block-actions';
    actions.innerHTML = `
      <button class="icon-btn" title="Duplicate" data-action="duplicate">⧉</button>
      <button class="icon-btn" title="Delete" data-action="delete">×</button>
    `;
    actions.addEventListener('click', (e) => {
      e.stopPropagation();
      const actionButton = e.target.closest('[data-action]');
      if (!actionButton) return;
      const action = actionButton.dataset.action;
      if (action === 'delete') deleteBlock(block.id);
      if (action === 'duplicate') duplicateBlock(block.id);
    });
    wrapper.appendChild(actions);

    content.addEventListener('input', (e) => {
      updateBlock(block.id, { content: content.textContent });
    });
    content.addEventListener('keydown', (e) => handleBlockKeydown(e, block, content, wrapper));
    content.addEventListener('focus', () => { selectedBlockId = block.id; render(); });
    content.addEventListener('click', (e) => { e.stopPropagation(); selectedBlockId = block.id; render(); });

    wrapper.appendChild(content);
    return wrapper;
  }

  function renderBlock(blockId) {
    const page = getPage(currentPageId);
    if (!page) return;
    const block = (page.blocks || []).find(b => b.id === blockId);
    if (!block) return;
    const el = els.editor.querySelector(`.block[data-id="${blockId}"]`);
    if (!el) { renderBlocks(); return; }
    const newEl = buildBlockElement(block);
    el.parentNode.replaceChild(newEl, el);
  }

  function getPlaceholder(type) {
    const map = {
      heading: 'Heading…',
      heading2: 'Subheading…',
      todo: 'To-do…',
      bullet: 'List item…',
      number: 'List item…',
      callout: 'Note…',
      quote: '“Quote…”',
      toggle: 'Toggle summary…',
      code: '// code…',
      paragraph: 'Type something…',
    };
    return map[type] || 'Type…';
  }

  /* ------------------------------------------------------------
     Focus
  ------------------------------------------------------------- */
  function focusBlock(blockId, end = true) {
    selectedBlockId = blockId;
    render();
    const el = els.editor.querySelector(`.block-content[data-id="${blockId}"]`);
    if (!el) return;
    el.focus();
    if (end && el.textContent) {
      const range = document.createRange();
      const sel = window.getSelection();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  function focusLastOrCreate() {
    const page = getPage(currentPageId);
    if (!page) return;
    const last = (page.blocks || [])[page.blocks.length - 1];
    if (last && last.type === 'paragraph' && !last.content) {
      focusBlock(last.id);
    } else {
      appendBlock('paragraph', '', true);
    }
  }

  /* ------------------------------------------------------------
     Keyboard / input
  ------------------------------------------------------------- */
  function handleBlockKeydown(e, block, contentEl, wrapper) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (slashActive) return;
      insertBlockAfter(block.id, newBlock('paragraph', ''), true);
      return;
    }
    if (e.key === 'Backspace' && contentEl.textContent.trim() === '' && block.type !== 'heading') {
      const page = getPage(currentPageId);
      const idx = page.blocks.findIndex(b => b.id === block.id);
      if (idx > 0) {
        e.preventDefault();
        const prev = page.blocks[idx - 1];
        deleteBlock(block.id);
        focusBlock(prev.id, true);
        return;
      }
    }
    if (e.key === 'ArrowUp' && selectionAtStart(contentEl)) {
      const page = getPage(currentPageId);
      const idx = page.blocks.findIndex(b => b.id === block.id);
      if (idx > 0) { e.preventDefault(); focusBlock(page.blocks[idx - 1].id, true); }
    }
    if (e.key === 'ArrowDown' && selectionAtEnd(contentEl)) {
      const page = getPage(currentPageId);
      const idx = page.blocks.findIndex(b => b.id === block.id);
      if (idx < page.blocks.length - 1) { e.preventDefault(); focusBlock(page.blocks[idx + 1].id, false); }
    }
    if (e.key === '/' && !slashActive && contentEl.textContent.trim() === '' && !e.shiftKey) {
      e.preventDefault();
      openSlashMenu(block, contentEl);
    }
    if (e.key === 'Escape') {
      closeSlashMenu();
      closeBlockMenu();
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'd') {
      e.preventDefault();
      duplicateBlock(block.id);
    }
  }

  function selectionAtStart(el) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return true;
    const range = sel.getRangeAt(0);
    return range.startOffset === 0 && range.startContainer === el;
  }
  function selectionAtEnd(el) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return false;
    const range = sel.getRangeAt(0);
    return range.endOffset === el.textContent.length && range.endContainer === el;
  }

  /* ------------------------------------------------------------
     Floating block menu + slash menu
  ------------------------------------------------------------- */
  function openBlockMenu(blockId, insertAfter) {
    blockMenuAnchor = { blockId, insertAfter };
    const blockEl = els.editor.querySelector(`.block[data-id="${blockId}"]`);
    if (!blockEl) return;
    const rect = blockEl.getBoundingClientRect();
    els.blockMenu.style.left = (rect.right + 10) + 'px';
    els.blockMenu.style.top = (rect.top - 8) + 'px';
    els.blockMenu.style.display = 'block';
  }
  function closeBlockMenu() { els.blockMenu.style.display = 'none'; blockMenuAnchor = null; }

  const slashOptions = [
    { type: 'heading', label: 'Heading 1', icon: 'H' },
    { type: 'heading2', label: 'Heading 2', icon: 'H' },
    { type: 'paragraph', label: 'Text', icon: '¶' },
    { type: 'todo', label: 'To-do list', icon: '☐' },
    { type: 'bullet', label: 'Bulleted list', icon: '•' },
    { type: 'number', label: 'Numbered list', icon: '1.' },
    { type: 'callout', label: 'Callout box', icon: '💡' },
    { type: 'quote', label: 'Quote', icon: '“' },
    { type: 'divider', label: 'Divider', icon: '—' },
    { type: 'code', label: 'Code block', icon: '</>' },
    { type: 'toggle', label: 'Toggle list', icon: '▾' },
  ];

  function openSlashMenu(block, contentEl) {
    slashActive = true;
    slashCursorBlock = block;
    slashInput = '';
    renderSlashList();
    els.slashMenu.style.display = 'flex';
    const rect = contentEl.getBoundingClientRect();
    els.slashMenu.style.left = rect.left + 'px';
    els.slashMenu.style.top = (rect.bottom + 6) + 'px';
    els.slashMenu.style.width = Math.max(260, rect.width) + 'px';
    document.addEventListener('keydown', onSlashKeydown);
  }
  function closeSlashMenu() {
    slashActive = false;
    slashCursorBlock = null;
    slashInput = '';
    els.slashMenu.style.display = 'none';
    document.removeEventListener('keydown', onSlashKeydown);
  }
  function renderSlashList() {
    els.slashList.innerHTML = '';
    const filtered = slashOptions.filter(o =>
      o.label.toLowerCase().includes(slashInput.toLowerCase()) ||
      o.type.toLowerCase().includes(slashInput.toLowerCase())
    );
    filtered.forEach((opt) => {
      const div = document.createElement('div');
      div.className = 'slash-item';
      div.innerHTML = `
        <span style="font-size:1.1rem">${opt.icon}</span>
        <span>${opt.label}</span>
        <span class="shortcut">${opt.type}</span>
      `;
      div.addEventListener('click', () => insertSlashBlock(opt.type));
      els.slashList.appendChild(div);
    });
    if (filtered.length) highlightSlash(0);
  }
  let slashHighlight = 0;
  function highlightSlash(index) {
    const items = els.slashList.querySelectorAll('.slash-item');
    slashHighlight = Math.max(0, Math.min(items.length - 1, index));
    items.forEach((item, i) => item.classList.toggle('selected', i === slashHighlight));
    const selected = items[slashHighlight];
    if (selected) {
      const container = els.slashList;
      const offset = selected.offsetTop - container.clientHeight / 2 + selected.clientHeight / 2;
      container.scrollTop = Math.max(0, offset - 10);
    }
  }
  async function insertSlashBlock(type) {
    closeSlashMenu();
    const page = getPage(currentPageId);
    if (!page) return;
    const idx = page.blocks.findIndex(b => b.id === slashCursorBlock.id);
    const insertAt = idx === -1 ? page.blocks.length : idx + 1;
    const block = newBlock(type, '');
    const posBefore = page.blocks[insertAt - 1]?.position ?? 0;
    const posAfter = page.blocks[insertAt]?.position ?? posBefore + 10000;
    block.position = (posBefore + posAfter) / 2;
    const { data } = await petalSupabase.createBlock(block);
    if (data) {
      page.blocks.splice(insertAt, 0, data);
      renderBlocks();
      focusBlock(data.id, false);
    }
  }
  function onSlashKeydown(e) {
    if (!slashActive) return;
    if (e.key === 'Escape') { closeSlashMenu(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      const filtered = slashOptions.filter(o =>
        o.label.toLowerCase().includes(slashInput.toLowerCase()) ||
        o.type.toLowerCase().includes(slashInput.toLowerCase())
      );
      const opt = filtered[slashHighlight];
      if (opt) insertSlashBlock(opt.type);
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); highlightSlash(slashHighlight + 1); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); highlightSlash(slashHighlight - 1); return; }
  }

  /* ------------------------------------------------------------
     Page title / icon / cover
  ------------------------------------------------------------- */
  els.pageTitle.addEventListener('input', () => {
    if (!currentPageId) return;
    pages[currentPageId].title = els.pageTitle.textContent || 'Untitled page';
    updatePage({ title: pages[currentPageId].title });
  });
  els.pageTitle.addEventListener('blur', () => renderSidebar());

  els.pageIcon.addEventListener('click', () => {
    const page = getPage(currentPageId);
    if (!page) return;
    const ci = (DEFAULT_ICONS.indexOf(page.icon) + 1) % DEFAULT_ICONS.length;
    updatePage({ icon: DEFAULT_ICONS[ci] });
  });

  els.btnUploadCover.addEventListener('click', () => els.coverFile.click());
  els.coverFile.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      alert('Please choose an image file.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      alert('Please choose an image under 2 MB.');
      return;
    }
    try {
      const publicUrl = await petalSupabase.uploadCover(user.id, file);
      await updatePage({ cover_url: publicUrl });
    } catch (err) {
      alert('Upload failed: ' + err.message);
    } finally {
      els.coverFile.value = '';
    }
  });
  els.btnRemoveCover.addEventListener('click', (e) => {
    e.stopPropagation();
    updatePage({ cover_url: null });
  });

  /* ------------------------------------------------------------
     Page actions
  ------------------------------------------------------------- */
  function showToast(message) {
    let toast = document.querySelector('.toast-message');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'toast-message';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => { toast.hidden = true; }, 2600);
  }

  async function copyLink(url, successMessage) {
    try {
      if (navigator.share && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
        await navigator.share({ title: 'Petal', url });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const field = document.createElement('textarea');
        field.value = url;
        field.style.position = 'fixed';
        field.style.opacity = '0';
        document.body.appendChild(field);
        field.select();
        const copied = document.execCommand('copy');
        field.remove();
        if (!copied) throw new Error('Clipboard unavailable');
      }
      showToast(successMessage);
    } catch (error) {
      if (error.name !== 'AbortError') showToast('Could not share automatically. Copy this page URL from your browser.');
    }
  }

  function closeMobileSidebar() {
    els.sidebar?.classList.remove('open');
    els.mobileMenu?.setAttribute('aria-expanded', 'false');
    els.mobileMenu?.setAttribute('aria-label', 'Open workspace menu');
  }
  function toggleMobileSidebar() {
    if (!els.sidebar) return;
    const open = els.sidebar.classList.toggle('open');
    els.mobileMenu?.setAttribute('aria-expanded', String(open));
    els.mobileMenu?.setAttribute('aria-label', open ? 'Close workspace menu' : 'Open workspace menu');
  }

  els.mobileMenu?.addEventListener('click', toggleMobileSidebar);
  els.btnBack.addEventListener('click', toggleMobileSidebar);
  document.addEventListener('click', (event) => {
    if (window.innerWidth <= 900 && els.sidebar?.classList.contains('open') &&
        !els.sidebar.contains(event.target) && !els.mobileMenu?.contains(event.target) &&
        !els.btnBack.contains(event.target)) closeMobileSidebar();
  });

  els.topbarSearch?.addEventListener('input', (event) => {
    searchQuery = event.target.value;
    els.sidebarSearch.value = searchQuery;
    renderSidebar();
    if (window.innerWidth <= 900 && searchQuery) {
      els.sidebar.classList.add('open');
      els.mobileMenu?.setAttribute('aria-expanded', 'true');
    }
  });

  els.btnShareWorkspace?.addEventListener('click', () => copyLink(window.location.href, 'Workspace link copied.'));
  els.btnSharePage?.addEventListener('click', () => {
    if (!currentPageId) return showToast('Select a page first.');
    const url = new URL(window.location.href);
    url.searchParams.set('page', currentPageId);
    copyLink(url.toString(), 'Page link copied.');
  });
  els.btnComments?.addEventListener('click', () => showToast('Comments are not available yet.'));
  els.btnUpdates?.addEventListener('click', () => showToast('You’re all caught up!'));
  els.btnFavorite?.addEventListener('click', () => {
    if (!currentPageId) return showToast('Select a page first.');
    const key = 'petal-favorites';
    const favorites = new Set(JSON.parse(localStorage.getItem(key) || '[]'));
    const isFavorite = favorites.has(currentPageId);
    if (isFavorite) favorites.delete(currentPageId); else favorites.add(currentPageId);
    localStorage.setItem(key, JSON.stringify([...favorites]));
    els.btnFavorite.setAttribute('aria-pressed', String(!isFavorite));
    els.btnFavorite.title = isFavorite ? 'Add to favorites' : 'Remove from favorites';
    showToast(isFavorite ? 'Removed from favorites.' : 'Added to favorites.');
  });
  els.navSettings?.addEventListener('click', () => {
    showToast(user?.email ? 'Signed in as ' + user.email : 'Account settings');
  });

  els.btnAddPage.addEventListener('click', () => createPage());
  els.btnEmptyAdd.addEventListener('click', () => createPage());
  // The back control doubles as the mobile workspace-menu toggle.
  els.btnMorePage.addEventListener('click', (e) => {
    e.stopPropagation();
    openDeleteModal();
  });

  /* ------------------------------------------------------------
     Search
  ------------------------------------------------------------- */
  els.sidebarSearch.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    if (els.topbarSearch) els.topbarSearch.value = searchQuery;
    renderSidebar();
  });
  document.querySelector('.workspace-picker')?.addEventListener('click', toggleMobileSidebar);

  /* ------------------------------------------------------------
     Modals
  ------------------------------------------------------------- */
  function openDeleteModal() { els.modalDelete.style.display = 'flex'; }
  function closeDeleteModal() { els.modalDelete.style.display = 'none'; }
  function openTrashModal(id) { trashPageId = id; els.modalTrash.style.display = 'flex'; }
  function closeTrashModal() { trashPageId = null; els.modalTrash.style.display = 'none'; }

  els.btnDeleteCancel.addEventListener('click', closeDeleteModal);
  els.btnDeleteConfirm.addEventListener('click', () => {
    closeDeleteModal();
    softDeleteCurrentPage();
  });
  els.modalDelete.addEventListener('click', (e) => {
    if (e.target === els.modalDelete || e.target === document.getElementById('modal-backdrop')) closeDeleteModal();
  });

  els.btnTrashCancel.addEventListener('click', closeTrashModal);
  els.btnTrashConfirm.addEventListener('click', () => {
    if (trashPageId) purgePage(trashPageId);
  });
  els.modalTrash.addEventListener('click', (e) => {
    if (e.target === els.modalTrash || e.target === document.getElementById('modal-trash-backdrop')) closeTrashModal();
  });

  /* ------------------------------------------------------------
     Global clicks
  ------------------------------------------------------------- */
  document.addEventListener('click', (e) => {
    if (!els.blockMenu.contains(e.target)) closeBlockMenu();
    if (!els.slashMenu.contains(e.target)) closeSlashMenu();
  });

  /* ------------------------------------------------------------
     Block menu item clicks
  ------------------------------------------------------------- */
  els.blockMenu.addEventListener('click', async (e) => {
    const item = e.target.closest('.block-menu-item');
    if (!item) return;
    const type = item.dataset.type;
    closeBlockMenu();
    const { insertAfter } = blockMenuAnchor || {};
    if (insertAfter) {
      await insertBlockAfter(insertAfter, newBlock(type, ''), true);
    }
  });

  /* ------------------------------------------------------------
     Init
  ------------------------------------------------------------- */
  initAuth();

  // Expose for debugging
  window.petal = {
    pages,
    getPage,
    setCurrentPage,
    createPage,
    appendBlock,
    deleteBlock,
    restorePage,
    purgePage,
    getActivePages,
    getTrashedPages,
    user: () => user,
  };
})();
