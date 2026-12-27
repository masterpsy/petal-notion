// ============================================================
// Petal — Supabase Client
// Keep initialization safe if this script is accidentally loaded more than once.
if (window.petalSupabase?.supabase) {
  console.info('Petal Supabase client is already initialized; skipping duplicate script execution.');
} else {
(function initPetalSupabase() {
// ============================================================
// ⚠️  REPLACE THESE with your own Supabase project credentials
// Get them from: Supabase Dashboard > Settings > API
const SUPABASE_URL = 'https://lnjksszepkkiegfnbhdu.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_ed3c9E4ehV_VnGt1cczh9g_d9C_JFgS';

// Initialize Supabase client (loaded via CDN in index.html)
if (!window.supabase?.createClient) {
  throw new Error('Supabase JS failed to load. Check the CDN script in index.html.');
}
const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

/* ------------------------------------------------------------
   Auth
------------------------------------------------------------ */
async function signUp({ email, password, displayName }) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { display_name: displayName } }
  });
  return { data, error };
}

async function signIn({ email, password }) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  return { data, error };
}

async function signInWithGoogle() {
  const redirectTo = `${window.location.origin}${window.location.pathname}`;
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo }
  });
  return { data, error };
}

async function signOut() {
  const { error } = await supabase.auth.signOut();
  return { error };
}

async function getCurrentUser() {
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}

async function onAuthStateChange(callback) {
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    callback(session?.user ?? null, event);
  });
  return data;
}

/* ------------------------------------------------------------
   Profiles
------------------------------------------------------------ */
async function getProfile(userId) {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();
  return { data, error };
}

async function upsertProfile(profile) {
  const { data, error } = await supabase
    .from('profiles')
    .upsert(profile)
    .select()
    .single();
  return { data, error };
}

/* ------------------------------------------------------------
   Pages
------------------------------------------------------------ */
async function fetchPages() {
  // Fetch pages the user owns OR collaborates on, excluding trash
  const { data, error } = await supabase
    .from('pages')
    .select(`
      *,
      blocks (*),
      page_collaborators (user_id, role)
    `)
    .is('trashed_at', null)
    .order('updated_at', { ascending: false });
  return { data, error };
}

async function fetchTrashedPages() {
  const { data, error } = await supabase
    .from('pages')
    .select(`
      *,
      page_collaborators (user_id, role)
    `)
    .not('trashed_at', 'is', null)
    .order('trashed_at', { ascending: false });
  return { data, error };
}

async function createPage(page) {
  const { data, error } = await supabase
    .from('pages')
    .insert([page])
    .select()
    .single();
  return { data, error };
}

async function updatePage(id, updates) {
  const { data, error } = await supabase
    .from('pages')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  return { data, error };
}

async function softDeletePage(id) {
  const { error } = await supabase
    .from('pages')
    .update({ trashed_at: new Date().toISOString() })
    .eq('id', id);
  return { error };
}

async function restorePage(id) {
  const { error } = await supabase
    .from('pages')
    .update({ trashed_at: null, updated_at: new Date().toISOString() })
    .eq('id', id);
  return { error };
}

async function purgePage(id) {
  const { error } = await supabase.from('pages').delete().eq('id', id);
  return { error };
}

/* ------------------------------------------------------------
   Blocks
------------------------------------------------------------ */
async function fetchBlocks(pageId) {
  const { data, error } = await supabase
    .from('blocks')
    .select('*')
    .eq('page_id', pageId)
    .order('position', { ascending: true });
  return { data, error };
}

async function createBlock(block) {
  const { data, error } = await supabase
    .from('blocks')
    .insert([block])
    .select()
    .single();
  return { data, error };
}

async function updateBlock(id, updates) {
  const { data, error } = await supabase
    .from('blocks')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  return { data, error };
}

async function deleteBlock(id) {
  const { error } = await supabase.from('blocks').delete().eq('id', id);
  return { error };
}

/* ------------------------------------------------------------
   Collaborators
------------------------------------------------------------ */
async function addCollaborator(pageId, userId, role = 'editor') {
  const { data, error } = await supabase
    .from('page_collaborators')
    .insert([{ page_id: pageId, user_id: userId, role }]);
  return { data, error };
}

async function removeCollaborator(pageId, userId) {
  const { error } = await supabase
    .from('page_collaborators')
    .delete()
    .eq('page_id', pageId)
    .eq('user_id', userId);
  return { error };
}

/* ------------------------------------------------------------
   Storage — Cover images
------------------------------------------------------------ */
async function uploadCover(userId, file) {
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  if (!allowedTypes.has(file.type)) {
    throw new Error('Please upload a JPG, PNG, WEBP, or GIF image.');
  }
  const extensionByType = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif'
  };
  const fileExt = extensionByType[file.type];
  const filePath = `${userId}/${crypto.randomUUID()}.${fileExt}`;

  const { error: uploadError } = await supabase.storage
    .from('page-covers')
    .upload(filePath, file, {
      contentType: file.type,
      cacheControl: '3600',
      upsert: false
    });
  if (uploadError) throw uploadError;

  const { data } = supabase.storage.from('page-covers').getPublicUrl(filePath);
  return data.publicUrl;
}

/* ------------------------------------------------------------
   Realtime
------------------------------------------------------------ */
function subscribeToPage(pageId, onChange) {
  const channel = supabase.channel(`page:${pageId}`);
  channel
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'blocks', filter: `page_id=eq.${pageId}` },
      (payload) => onChange(payload)
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pages', filter: `id=eq.${pageId}` },
      (payload) => onChange(payload)
    )
    .subscribe();
  return channel;
}

function removeSubscription(channel) {
  supabase.removeChannel(channel);
}

/* ------------------------------------------------------------
   Expose globally for app.js
------------------------------------------------------------ */
window.petalSupabase = {
  supabase,
  signUp,
  signIn,
  signInWithGoogle,
  signOut,
  getCurrentUser,
  onAuthStateChange,
  getProfile,
  upsertProfile,
  fetchPages,
  fetchTrashedPages,
  createPage,
  updatePage,
  softDeletePage,
  restorePage,
  purgePage,
  fetchBlocks,
  createBlock,
  updateBlock,
  deleteBlock,
  addCollaborator,
  removeCollaborator,
  uploadCover,
  subscribeToPage,
  removeSubscription,
};
})();
}
