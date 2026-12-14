const $ = id => document.getElementById(id);
const state = { storyEncountersEnabled: false, saved: null, busy: false, startupError: '', candidate: '', toastTimer: null, companion: null, companionNotice: '', companionBusy: false, installingCompanion: false };

function toast(message, error = false) {
  clearTimeout(state.toastTimer);
  $('toast').textContent = message;
  $('toast').classList.toggle('error', error);
  $('toast').hidden = false;
  state.toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500);
}

function galleryStatus() {
  const installation = state.saved;
  const button = $('gallery-folder');
  button.dataset.connected = String(!!installation);
  $('gallery-folder-text').textContent = installation?.selectedPath || 'Choose SPT Folder';
  button.title = installation?.selectedPath || 'Choose SPT Folder';
  button.setAttribute('aria-label', installation ? 'Change SPT Folder' : 'Choose SPT Folder');
  $('connection-status').textContent = installation ? 'SPT READY' : 'SETUP REQUIRED';
  for (const id of ['status-light', 'rail-indicator']) $(id).classList.toggle('connected', !!installation);
  for (const id of ['open-server', 'examples']) $(id).hidden = !installation;
  for (const nav of document.querySelectorAll('.workspace-nav')) nav.disabled = !installation;
  $('gallery-description').textContent = installation
    ? 'Choose a workspace to get straight to work.'
    : 'Choose your SPT folder to start using the workspaces.';
}

function folderMessage(message = '', error = false) {
  $('folder-message').textContent = message;
  $('folder-message').hidden = !message;
  $('folder-message').dataset.error = String(error);
  $('directory').setAttribute('aria-invalid', String(error));
}

function updateSetupControls() {
  $('directory').readOnly = state.busy;
  $('browse').disabled = state.busy;
  $('cancel-folder').disabled = state.busy;
  $('save').disabled = state.busy || !$('directory').value.trim();
  $('save').textContent = state.busy ? 'Checking...' : 'Use this folder';
}

function showFolderPicker() {
  if ($('folder-dialog').open) return;
  $('directory').value = state.saved?.selectedPath || state.candidate;
  folderMessage(state.startupError, !!state.startupError);
  updateSetupControls();
  $('folder-dialog').showModal();
  $('directory').focus();
  $('directory').select();
}

async function useFolder(event) {
  event.preventDefault();
  const directory = $('directory').value.trim();
  if (state.busy || !directory) return;
  state.busy = true;
  updateSetupControls();
  folderMessage('Checking your SPT installation...');
  try {
    const result = await window.spt.validateDirectory(directory);
    if (!result.valid) { folderMessage(result.message || 'This is not a supported SPT folder.', true); return; }
    const saved = await window.spt.saveDirectory(directory);
    if (!saved.ok) { folderMessage(saved.message || 'The folder could not be saved.', true); return; }
    state.saved = saved.installation;
    state.candidate = saved.installation.selectedPath;
    state.startupError = '';
    state.companion = null;
    state.companionNotice = '';
    galleryStatus();
    renderHomeCompanion();
    $('folder-dialog').close();
    $('gallery-folder').focus();
    window.dispatchEvent(new CustomEvent('spt:connected', { detail: saved.installation }));
  } catch { folderMessage('The folder could not be checked. Please try again.', true); }
  finally { state.busy = false; updateSetupControls(); }
}

async function browseFolder() {
  if (state.busy) return;
  state.busy = true;
  updateSetupControls();
  try {
    const result = await window.spt.browseDirectory();
    if (result.canceled) return;
    if (!result.directory) { folderMessage(result.message || 'Could not open the folder picker.', true); return; }
    $('directory').value = result.directory;
    folderMessage();
  } catch { folderMessage('Could not open the folder picker. You can enter the path here instead.', true); }
  finally { state.busy = false; updateSetupControls(); $('directory').focus(); }
}

$('gallery-folder').addEventListener('click', showFolderPicker);
$('browse').addEventListener('click', browseFolder);
$('setup-form').addEventListener('submit', useFolder);
$('directory').addEventListener('input', () => { folderMessage(); updateSetupControls(); });
$('cancel-folder').addEventListener('click', () => { if (!state.busy) $('folder-dialog').close(); });
$('folder-dialog').addEventListener('cancel', event => { if (state.busy) event.preventDefault(); });
$('open-server').addEventListener('click', async () => {
  try { const result = await window.spt.openServerFolder(); if (!result.ok) toast(result.message, true); }
  catch { toast('The server folder could not be opened. Check that the drive is connected.', true); }
});
$('examples').addEventListener('click', async () => {
  try { const result = await window.spt.openExamples(); if (!result.ok) toast(result.message, true); }
  catch { toast('The examples could not be opened. Please try again.', true); }
});
for (const action of ['minimize', 'maximize', 'close']) $(action).addEventListener('click', () => window.spt[action]());

function companionCopy(s) {
  const client = s.serverState === 'ready' && s.clientState !== 'ready';
  const close = 'Close the SPT server and game before installing. Restart them afterward.';
  switch (s.companionState) {
    case 'missing': return [client ? 'In-game companion missing' : 'Generator companion not installed', 'Install directly from this app. No separate download is needed. ' + close, 'Install companion'];
    case 'repair': return [client ? 'In-game companion needs repair' : 'Generator companion needs repair', 'Reinstall the bundled files without replacing your saved creations. ' + close, 'Reinstall companion'];
    case 'update': return ['Generator companion update available', 'Use the version bundled with this app. Saved creations are preserved. ' + close, 'Update companion'];
    case 'blocked': return ['Companion install blocked', s.message];
    case 'unsupported': return ['Companion does not support this SPT version', s.message];
    case 'bundle-unavailable': return ['Companion package unavailable', s.message];
    case 'unavailable': return ['Server companion installed', 'BepInEx was not found. The in-game companion needs a complete SPT game installation.'];
    default: return ['Generator companion installed', s.bundledVersion ? 'Version ' + s.bundledVersion + ' verified in this SPT folder.' : 'Verified in this SPT folder.'];
  }
}

function renderHomeCompanion() {
  const panel = $('home-companion');
  panel.hidden = !state.saved;
  if (!state.saved) return;
  const s = state.companion;
  const [title, message, action] = s ? companionCopy(s) : ['Checking Generator companion…', 'Scanning the selected SPT folder.'];
  panel.dataset.state = s?.companionState ?? 'checking';
  $('home-companion-title').textContent = title;
  $('home-companion-description').textContent = state.companionNotice || message;
  $('home-companion-scan').disabled = state.companionBusy;
  const install = $('home-companion-install');
  install.hidden = s?.canInstall !== true;
  install.disabled = state.companionBusy;
  install.textContent = action || 'Install companion';
}

function acceptCompanion(result, folder) {
  if (!result?.ok) throw new Error(result?.message || 'Could not check the companion.');
  if (state.saved?.serverPath !== folder || result.status.serverPath !== folder) return;
  state.companion = result.status;
  window.dispatchEvent(new CustomEvent('spt:companion-status', { detail: result.status }));
}

let companionScanId = 0;
async function rescanGeneratorCompanion() {
  const folder = state.saved?.serverPath;
  if (!folder || !window.spt.rescanCompanion || state.installingCompanion) return;
  const id = ++companionScanId;
  state.companion = null;
  state.companionNotice = '';
  state.companionBusy = true;
  renderHomeCompanion();
  try {
    const result = await window.spt.rescanCompanion();
    if (id === companionScanId) acceptCompanion(result, folder);
  } catch (e) {
    if (id === companionScanId && state.saved?.serverPath === folder) {
      state.companion = { companionState: 'blocked', message: e.message };
    }
  } finally {
    if (id === companionScanId) { state.companionBusy = false; renderHomeCompanion(); }
  }
}

async function installGeneratorCompanion() {
  const folder = state.saved?.serverPath;
  if (!folder || state.installingCompanion) return;
  companionScanId++;
  state.companionBusy = state.installingCompanion = true;
  state.companionNotice = '';
  renderHomeCompanion();
  try {
    const result = await window.spt.installCompanion(folder);
    acceptCompanion(result, folder);
    if (state.saved?.serverPath !== folder) return;
    state.companionNotice = 'Installed. Restart the SPT server and game to load the companion.';
    if (result.status.clientRequired && !result.status.clientAvailable) state.companionNotice += ' The in-game companion still needs BepInEx.';
    toast(state.companionNotice);
  } catch (e) {
    toast(e.message, true);
    state.companionNotice = e.message;
  } finally {
    state.companionBusy = state.installingCompanion = false;
    renderHomeCompanion();
  }
}

$('home-companion-scan').addEventListener('click', rescanGeneratorCompanion);
$('home-companion-install').addEventListener('click', installGeneratorCompanion);
window.addEventListener('spt:ready', rescanGeneratorCompanion);
window.addEventListener('spt:connected', rescanGeneratorCompanion);

const onlineOptInKey = 'companion-online-checks-v1';
let onlineCompanionChecks = false, onlineCheckId = 0;
async function checkOnlineCompanions() {
  if (!onlineCompanionChecks || !state.saved?.serverPath) return;
  const folder = state.saved.serverPath, ticket = ++onlineCheckId, button = $('companion-online-check');
  button.disabled = true;
  $('companion-online-status').textContent = 'Checking GitHub…';
  try {
    const result = await window.spt.checkCompanionRelease(folder);
    if (ticket !== onlineCheckId || state.saved?.serverPath !== folder) return;
    if (!result.ok) throw new Error(result.message);
    $('companion-online-status').textContent = result.available
      ? 'Companion ' + result.available.version + ' is available. In-app installation is not enabled in this build.'
      : result.configured ? 'No newer compatible pair found.' : 'Online updates are not configured.';
  } catch {
    if (ticket === onlineCheckId) $('companion-online-status').textContent = 'Could not verify a release. The bundled installer is still available.';
  } finally {
    if (ticket === onlineCheckId) button.disabled = false;
  }
}
function setupOnlineCompanionPanel() {
  const panel = $('companion-online-panel');
  panel.hidden = !onlineCompanionChecks || !state.saved;
  if (!panel.hidden && $('companion-online-optin').checked) void checkOnlineCompanions();
}
$('companion-online-optin').checked = localStorage.getItem(onlineOptInKey) === 'yes';
$('companion-online-optin').addEventListener('change', event => {
  localStorage.setItem(onlineOptInKey, event.target.checked ? 'yes' : 'no');
  if (event.target.checked) void checkOnlineCompanions();
});
$('companion-online-check').addEventListener('click', checkOnlineCompanions);
window.addEventListener('spt:ready', setupOnlineCompanionPanel);
window.addEventListener('spt:connected', setupOnlineCompanionPanel);

async function initialize() {
  try {
    const setup = await window.spt.getSetup();
    if (!setup.settings) throw new Error('Setup unavailable');
    $('app-version').textContent = `VERSION ${setup.version === '0.4.6-beta.1' ? '0.4.6' : setup.version}`;
    state.storyEncountersEnabled = setup.features?.storyEncounters === true;
    state.forceTutorial = setup.forceTutorial === true;
    onlineCompanionChecks = setup.features?.onlineCompanionChecks === true;
    if(!state.storyEncountersEnabled){ const tab=$('tab-encounters');tab.disabled=true;tab.title='Story Encounters is not available in this release.';tab.textContent='Story Encounters (unavailable)'; }
    state.candidate = setup.settings.directory || '';
    state.saved = setup.installation?.valid ? setup.installation : null;
    if (!state.saved && state.candidate) state.startupError = setup.installation?.message || 'Your saved SPT folder is unavailable.';
    if (setup.settings.warning) toast(setup.settings.warning, true);
  } catch { state.startupError = 'Your setup could not be loaded. Browse to your SPT folder to continue.'; }
  finally {
    galleryStatus();
    $('gallery-folder').disabled = false;
    for (const button of document.querySelectorAll('[data-home-kind]')) button.disabled = false;
    document.body.dataset.ready = 'true';
    if (!state.saved) showFolderPicker(); else window.dispatchEvent(new Event('spt:ready'));
  }
}
initialize();
