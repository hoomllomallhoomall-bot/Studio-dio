import './styles.css';

const PROJECT_KEY = 'studio-dio-project-v1';
const PROJECTS_KEY = 'studio-dio-projects-v1';
const SETTINGS_KEY = 'studio-dio-settings-v1';
const AI_CONFIG_KEY = 'studio-dio-ai-connection-v1';
const STUDIO_SESSION_KEY = 'studio-dio-studio-session-v1';
const MAX_OBJECTS = 500;

const $ = selector => document.querySelector(selector);
const canvas = $('#sceneCanvas');
const ctx = canvas.getContext('2d');
const homeView = $('#homeView');
const editorView = $('#editorView');
const toast = $('#toast');
const outputLog = $('#outputLog');
const objectList = $('#objectList');
const properties = $('#properties');

const templates = [
  { name: 'Baseplate', category: 'Blank', description: 'A simple world with a sky and a tiled baseplate.', art: 'baseplate',
    objects: [{ name: 'SpawnLocation', x: 50, y: 59, width: 13, height: 8, color: '#b8c1cf', kind: 'SpawnLocation' }] },
  { name: 'Classic Baseplate', category: 'Blank', description: 'A classic studded platform ready to build on.', art: 'classic',
    objects: [{ name: 'Baseplate', x: 50, y: 60, width: 86, height: 20, color: '#737984', kind: 'Part', material: 'Studs' }] },
  { name: 'Flat Terrain', category: 'Themed', description: 'A wide green field for your next creation.', art: 'terrain',
    objects: [{ name: 'Grass', x: 50, y: 59, width: 90, height: 26, color: '#57965b', kind: 'Terrain', material: 'Grass' }] },
  { name: 'Platformer', category: 'Gameplay', description: 'A set of platforms to start a jumping game.', art: 'platformer',
    objects: [
      { name: 'StartPlatform', x: 28, y: 72, width: 25, height: 9, color: '#438fbe', kind: 'Part' },
      { name: 'Platform', x: 51, y: 53, width: 19, height: 8, color: '#8c63c8', kind: 'Part' },
      { name: 'GoalPlatform', x: 76, y: 34, width: 17, height: 8, color: '#e6a638', kind: 'Part' }
    ] },
  { name: 'Laser Tag', category: 'Gameplay', description: 'A colorful arena with cover and spawn points.', art: 'lasertag',
    objects: [
      { name: 'ArenaFloor', x: 50, y: 64, width: 82, height: 23, color: '#596a83', kind: 'Part' },
      { name: 'BlueCover', x: 31, y: 48, width: 15, height: 19, color: '#37a7c7', kind: 'Part' },
      { name: 'RedCover', x: 68, y: 42, width: 15, height: 22, color: '#cc4667', kind: 'Part' }
    ] },
  { name: 'Obby Course', category: 'Gameplay', description: 'A small obstacle course with varied blocks.', art: 'obby',
    objects: [
      { name: 'Start', x: 20, y: 73, width: 20, height: 8, color: '#53a85e', kind: 'Part' },
      { name: 'Jump1', x: 41, y: 60, width: 13, height: 7, color: '#e0a43c', kind: 'Part' },
      { name: 'Jump2', x: 59, y: 46, width: 13, height: 7, color: '#d96956', kind: 'Part' },
      { name: 'Finish', x: 81, y: 32, width: 18, height: 8, color: '#8065c6', kind: 'Part' }
    ] }
];

let settings = loadSettings();
let project = null;
let selectedId = null;
let selectedTool = 'Select';
let currentCategory = 'All';
let currentPage = 'Templates';
let dragging = null;
let cameraZoom = 1;
let cameraPan = { x: 0, y: 0 };
let cameraYaw = 0;
let cameraPitch = 0;
let gridSnap = true;
let studioSession = loadStudioSession();
let toastTimer;
let introTimer;
let audioContext;
let testMode = false;
let aiConfig = loadAIConfig();
let aiMode = 'chat';
let aiMessages = [];

function makeId() {
  return crypto.randomUUID();
}

function defaultProject() {
  return makeProject(templates[0]);
}

function makeProject(template) {
  return {
    id: makeId(),
    name: template.name === 'Baseplate' ? 'Untitled Project' : template.name,
    template: template.name,
    updatedAt: new Date().toISOString(),
    objects: template.objects.map((item, index) => ({
      id: makeId(),
      name: item.name,
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
      rotation: 0,
      color: item.color,
      kind: item.kind || 'Part',
      material: item.material || 'Plastic',
      locked: false,
      script: ''
    }))
  };
}

function normalizeProject(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.objects)) {
    throw new Error('The selected file is not a Studio Dio project.');
  }
  if (value.objects.length > MAX_OBJECTS) {
    throw new Error(`A project can contain up to ${MAX_OBJECTS} objects.`);
  }
  const objects = value.objects.map((item, index) => {
    if (!item || typeof item !== 'object') throw new Error(`Object ${index + 1} is invalid.`);
    const number = key => {
      const result = Number(item[key]);
      return Number.isFinite(result) ? result : 0;
    };
    const color = /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : '#60a5fa';
    return {
      id: typeof item.id === 'string' && item.id ? item.id : makeId(),
      name: typeof item.name === 'string' ? item.name.slice(0, 80) : `Object ${index + 1}`,
      x: Math.min(100, Math.max(0, number('x'))),
      y: Math.min(100, Math.max(0, number('y'))),
      width: Math.min(100, Math.max(2, number('width') || 16)),
      height: Math.min(100, Math.max(2, number('height') || 16)),
      rotation: Math.max(-3600, Math.min(3600, number('rotation'))),
      color,
      kind: typeof item.kind === 'string' ? item.kind.slice(0, 32) : 'Part',
      material: typeof item.material === 'string' ? item.material.slice(0, 32) : 'Plastic',
      locked: Boolean(item.locked),
      grouped: Boolean(item.grouped),
      script: typeof item.script === 'string' ? item.script.slice(0, 100000) : ''
    };
  });
  return {
    id: typeof value.id === 'string' && value.id ? value.id : makeId(),
    name: typeof value.name === 'string' && value.name.trim() ? value.name.trim().slice(0, 80) : 'Untitled Project',
    template: typeof value.template === 'string' ? value.template : 'Custom',
    updatedAt: new Date().toISOString(),
    objects
  };
}

function readProjectList() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PROJECTS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.map(normalizeProject) : [];
  } catch (error) {
    console.error('Could not read saved Studio Dio projects:', error);
    return [];
  }
}

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return { sounds: saved.sounds !== false, volume: Math.min(1, Math.max(0, Number(saved.volume ?? 0.35))) };
  } catch (error) {
    console.error('Could not read Studio Dio settings:', error);
    return { sounds: true, volume: 0.35 };
  }
}

function loadAIConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(AI_CONFIG_KEY) || 'null');
    if (!saved || typeof saved.backendUrl !== 'string') return null;
    return {
      backendUrl: saved.backendUrl,
      token: '',
      expiresAt: 0,
      model: typeof saved.model === 'string' ? saved.model : ''
    };
  } catch (error) {
    console.error('Could not read AI connection settings:', error);
    return null;
  }
}

function loadStudioSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(STUDIO_SESSION_KEY) || 'null');
    return saved && typeof saved.id === 'string' ? saved : null;
  } catch {
    return null;
  }
}

function persistAIConfig() {
  if (!aiConfig) {
    localStorage.removeItem(AI_CONFIG_KEY);
    return;
  }
  localStorage.setItem(AI_CONFIG_KEY, JSON.stringify({
    backendUrl: aiConfig.backendUrl,
    model: aiConfig.model
  }));
}

function randomToken(length = 32) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function persistStudioSession() {
  if (studioSession) localStorage.setItem(STUDIO_SESSION_KEY, JSON.stringify(studioSession));
  else localStorage.removeItem(STUDIO_SESSION_KEY);
  renderStudioSession();
}

function renderStudioSession() {
  const link = $('#studioLink');
  const code = $('#touchCode');
  const status = $('#studioSessionStatus');
  link.value = studioSession?.link || '';
  code.value = studioSession?.touchCode || '';
  $('#copyStudioLink').disabled = !studioSession?.link;
  $('#copyTouchCode').disabled = !studioSession?.touchCode;
  $('#openStudioConnection').disabled = !studioSession?.link;
  status.textContent = studioSession
    ? `Authorized to project "${project?.name || 'Untitled Project'}" · ${studioSession.touchCode}`
    : 'No authorized project session.';
}

async function generateStudioSession(touchOnly = false) {
  if (!project) return;
  const id = crypto.randomUUID();
  const touchCode = `${Math.floor(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000)}`;
  const backend = aiConfig?.backendUrl?.replace(/\/$/, '');
  let link;
  if (backend) {
    try {
      const response = await fetch(`${backend}/api/session/create`, {
        method: 'POST',
        headers: aiConfig.token ? { 'Content-Type': 'application/json', Authorization: `Bearer ${aiConfig.token}` } : { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: project.id, projectName: project.name, project })
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.link) {
        link = result.link;
      }
    } catch (error) {
      console.warn('Studio session backend unavailable:', error);
    }
  }
  if (!link) {
    const origin = window.location.origin === 'null' ? 'https://studio-dio.local' : window.location.origin;
    link = `${origin}/connect/${encodeURIComponent(id)}`;
  }
  studioSession = { id, link, touchCode, projectId: project.id, createdAt: Date.now() };
  persistStudioSession();
  showToast(touchOnly ? 'Touch code generated' : 'Studio Link generated');
  log(`Authorized Studio session created for "${project.name}".`);
}

async function copyText(value, label) {
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    showToast(`${label} copied`);
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.append(textarea);
    textarea.select();
    document.execCommand('copy');
    textarea.remove();
    showToast(`${label} copied`);
  }
}

async function joinStudioSession(sessionId = '', touchCode = '') {
  if (!aiConfig?.backendUrl) {
    showToast('Configure the Studio Dio backend before joining a session', 'error');
    return;
  }
  try {
    const response = await fetch(`${aiConfig.backendUrl.replace(/\/$/, '')}/api/session/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, touchCode })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Could not join the Studio session.');
    studioSession = {
      id: result.id,
      link: `${window.location.origin}/connect/${encodeURIComponent(result.id)}`,
      touchCode: result.touchCode,
      projectId: result.projectId,
      createdAt: Date.now()
    };
    persistStudioSession();
    openProject(normalizeProject(result.project), false);
    showToast('Connected to the authorized Studio session');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function backendOrigin(value) {
  const url = new URL(value.trim());
  const localDevelopment = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(localDevelopment && url.protocol === 'http:')) {
    throw new Error('The AI backend must use HTTPS.');
  }
  return url.origin;
}

function setAIStatus(message, connected = Boolean(aiConfig?.token)) {
  $('#aiConnectionStatus').textContent = message;
  $('#assistantStatus').textContent = message;
  $('#aiTestButton').disabled = !connected;
  $('#aiDisconnectButton').disabled = !Boolean(aiConfig?.token);
  $('#aiModelSelect').disabled = !connected;
  $('#assistantDisconnected').hidden = connected;
  $('#assistantConnected').hidden = !connected;
}

async function aiRequest(path, options = {}, config = aiConfig) {
  if (!config?.backendUrl || !config.token) throw new Error('Connect OpenAI in Settings first.');
  let response;
  try {
    response = await fetch(`${config.backendUrl}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.token}`,
        ...options.headers
      }
    });
  } catch (error) {
    console.error('AI backend request failed:', error);
    throw new Error('Could not reach the AI backend. Check its HTTPS URL and deployment.');
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `AI backend returned ${response.status}.`);
  return result;
}

async function loadAIModels() {
  const result = await aiRequest('/api/models', { method: 'GET' });
  const select = $('#aiModelSelect');
  const available = Array.isArray(result.models) ? result.models : [];
  select.replaceChildren();
  for (const model of available) {
    const option = document.createElement('option');
    option.value = model;
    option.textContent = model;
    select.append(option);
  }
  if (!available.length) {
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = 'No models returned by this API account';
    select.append(empty);
    aiConfig.model = '';
  } else if (!available.includes(aiConfig.model)) {
    aiConfig.model = available.includes('gpt-4o-mini') ? 'gpt-4o-mini' : available[0];
  }
  select.value = aiConfig.model;
  persistAIConfig();
  return available.length;
}

async function connectAI() {
  let origin;
  let apiKey = $('#aiApiKey').value.trim();
  try {
    origin = backendOrigin($('#aiBackendUrl').value);
    if (!apiKey) throw new Error('Enter your OpenAI API key.');
    $('#aiConnectButton').disabled = true;
    $('#aiConnectionStatus').textContent = 'Connecting securely...';
    const response = await fetch(`${origin}/api/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.token) {
      throw new Error(result.error || `Backend returned ${response.status}.`);
    }
    aiConfig = { backendUrl: origin, token: result.token, expiresAt: result.expiresAt, model: '' };
    persistAIConfig();
    const count = await loadAIModels();
    setAIStatus(`Connected · ${count} models available`, true);
    log('OpenAI connection verified by the configured backend.');
    showToast('OpenAI connected');
    playSound('confirm');
  } catch (error) {
    console.error('Could not connect the AI assistant:', error);
    $('#aiConnectionStatus').textContent = error.message;
    if (aiConfig) setAIStatus(error.message, false);
    showToast(error.message || 'Could not connect OpenAI', 'error');
  } finally {
    apiKey = '';
    $('#aiApiKey').value = '';
    $('#aiConnectButton').disabled = false;
  }
}

async function testAIConnection() {
  try {
    $('#aiConnectionStatus').textContent = 'Testing connection...';
    const result = await aiRequest('/api/test', { method: 'POST', body: '{}' });
    await loadAIModels();
    const message = `Connected · ${result.modelCount} models available`;
    setAIStatus(message, true);
    showToast('OpenAI connection test passed');
  } catch (error) {
    console.error('AI connection test failed:', error);
    setAIStatus(error.message, false);
    showToast(error.message, 'error');
  }
}

async function disconnectAI() {
  if (!aiConfig?.token) return;
  $('#aiDisconnectButton').disabled = true;
  $('#aiConnectionStatus').textContent = 'Disconnecting...';
  try {
    await aiRequest('/api/disconnect', { method: 'POST', body: '{}' });
    aiConfig.token = '';
    aiConfig.expiresAt = 0;
    persistAIConfig();
    aiMessages = [];
    $('#assistantMessages').replaceChildren();
    setAIStatus('Disconnected. The backend credential was revoked.', false);
    showToast('OpenAI disconnected');
  } catch (error) {
    console.error('Could not disconnect AI backend:', error);
    setAIStatus(`${error.message} Revoke the connection when the backend is reachable.`, true);
    $('#aiDisconnectButton').disabled = false;
  }
}

function appendAssistantMessage(role, text) {
  const message = document.createElement('p');
  message.className = `assistant-message assistant-message--${role}`;
  message.textContent = text;
  $('#assistantMessages').append(message);
  $('#assistantMessages').scrollTop = $('#assistantMessages').scrollHeight;
}

function projectContext() {
  return JSON.stringify({
    name: project.name,
    objects: project.objects.map(({ id, name, kind, x, y, width, height, rotation, color }) =>
      ({ id, name, kind, x, y, width, height, rotation, color }))
  });
}

function normalizeAIAction(action) {
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') return null;
  if (action.type === 'add_part') {
    return {
      type: 'add_part',
      name: typeof action.name === 'string' ? action.name.slice(0, 80) : 'AI Part',
      x: clampNumber(action.x, 0, 100, 50),
      y: clampNumber(action.y, 0, 100, 50),
      width: clampNumber(action.width, 2, 100, 16),
      height: clampNumber(action.height, 2, 100, 16),
      color: /^#[0-9a-f]{6}$/i.test(action.color) ? action.color : '#8b72d6'
    };
  }
  if (action.type === 'create_script') {
    return {
      type: 'create_script',
      name: typeof action.name === 'string' ? action.name.slice(0, 80) : 'AI Script',
      source: typeof action.source === 'string' ? action.source.slice(0, 100000) : ''
    };
  }
  if (action.type === 'rename_project') {
    return { type: 'rename_project', name: typeof action.name === 'string' ? action.name.trim().slice(0, 80) : '' };
  }
  if (['update_object', 'delete_object'].includes(action.type) && typeof action.id === 'string') {
    const current = project.objects.find(object => object.id === action.id);
    if (!current) return null;
    if (action.type === 'delete_object') return { type: action.type, id: action.id };
    const allowed = ['name', 'x', 'y', 'width', 'height', 'rotation', 'color'];
    const fields = {};
    for (const key of allowed) {
      if (!(key in (action.fields || {}))) continue;
      const value = action.fields[key];
      if (key === 'color') {
        if (/^#[0-9a-f]{6}$/i.test(value)) fields.color = value;
      } else if (key === 'name') {
        if (typeof value === 'string') fields.name = value.slice(0, 80);
      } else if (Number.isFinite(Number(value))) {
        fields[key] = key === 'rotation'
          ? clampNumber(value, -3600, 3600, current[key])
          : clampNumber(value, key === 'width' || key === 'height' ? 2 : 0, 100, current[key]);
      }
    }
    return { type: action.type, id: action.id, fields };
  }
  return null;
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

async function applyAIEdit(responseText) {
  let result;
  try {
    result = JSON.parse(responseText);
  } catch {
    appendAssistantMessage('assistant', 'The model returned an invalid edit plan. No project changes were made.');
    return;
  }
  const actions = Array.isArray(result.actions) ? result.actions.slice(0, 20).map(normalizeAIAction).filter(Boolean) : [];
  if (!actions.length) {
    appendAssistantMessage('assistant', result.message || 'No supported workspace changes were proposed.');
    return;
  }
  const deletes = actions.filter(action => action.type === 'delete_object');
  if (deletes.length && !window.confirm(`Dio wants to delete ${deletes.length} object${deletes.length === 1 ? '' : 's'}. Allow those deletions?`)) {
    for (let index = actions.length - 1; index >= 0; index--) {
      if (actions[index].type === 'delete_object') actions.splice(index, 1);
    }
  }
  for (const action of actions) {
    if (action.type === 'add_part' && project.objects.length < MAX_OBJECTS) {
      project.objects.push({
        id: makeId(), ...action, kind: 'Part', material: 'Plastic', rotation: 0, locked: false, grouped: false, script: ''
      });
    } else if (action.type === 'create_script' && project.objects.length < MAX_OBJECTS) {
      project.objects.push({
        id: makeId(), name: action.name, x: 50, y: 50, width: 16, height: 16, rotation: 0,
        color: '#b07ad8', kind: 'Script', material: 'Plastic', locked: false, grouped: false, script: action.source
      });
    } else if (action.type === 'update_object') {
      const object = project.objects.find(item => item.id === action.id);
      if (object) Object.assign(object, action.fields);
    } else if (action.type === 'delete_object') {
      project.objects = project.objects.filter(item => item.id !== action.id);
      if (selectedId === action.id) selectedId = null;
    } else if (action.type === 'rename_project' && action.name) {
      project.name = action.name;
    }
  }
  render();
  persist();
  log(`AI Edit applied ${actions.length} workspace action${actions.length === 1 ? '' : 's'}.`);
  appendAssistantMessage('assistant', result.message || `${actions.length} workspace changes applied.`);
  showToast('AI changes applied');
}

async function sendAssistantMessage(message) {
  if (!message.trim() || !aiConfig?.token) return;
  aiMessages.push({ role: 'user', content: message.trim() });
  appendAssistantMessage('user', message.trim());
  $('#assistantInput').value = '';
  $('#assistantSend').disabled = true;
  $('#assistantStatus').textContent = 'Thinking...';
  const requestMessages = aiMessages.slice(-20);
  try {
    const result = await aiRequest('/api/chat', {
      method: 'POST',
      body: JSON.stringify({
        messages: requestMessages,
        mode: aiMode,
        model: aiConfig.model,
        ...(aiMode === 'edit' ? { workspace: projectContext() } : {})
      })
    });
    if (aiMode === 'edit') {
      await applyAIEdit(result.text || '');
      aiMessages.push({ role: 'assistant', content: result.text || '' });
    } else {
      const answer = result.text || 'The AI backend returned an empty response.';
      aiMessages.push({ role: 'assistant', content: answer });
      appendAssistantMessage('assistant', answer);
    }
    $('#assistantStatus').textContent = `Connected · ${aiConfig.model}`;
  } catch (error) {
    console.error('AI assistant request failed:', error);
    appendAssistantMessage('assistant', `Request failed: ${error.message}`);
    $('#assistantStatus').textContent = 'Connection error';
    showToast(error.message, 'error');
  } finally {
    $('#assistantSend').disabled = false;
  }
}

function showToast(message, sound = 'confirm') {
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 2400);
  playSound(sound);
}

function log(message) {
  const entry = document.createElement('div');
  entry.className = 'output-entry';
  entry.textContent = `${new Date().toLocaleTimeString()}  ${message}`;
  outputLog.append(entry);
  outputLog.scrollTop = outputLog.scrollHeight;
}

function persist() {
  if (!project) return false;
  project.updatedAt = new Date().toISOString();
  try {
    localStorage.setItem(PROJECT_KEY, JSON.stringify(project));
    const projects = readProjectList().filter(item => item.id !== project.id);
    projects.unshift(normalizeProject(project));
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects.slice(0, 30)));
    if (studioSession && aiConfig?.backendUrl && aiConfig?.token) {
      fetch(`${aiConfig.backendUrl.replace(/\/$/, '')}/api/session/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aiConfig.token}` },
        body: JSON.stringify({ sessionId: studioSession.id, project })
      }).catch(() => {});
    }
    return true;
  } catch (error) {
    console.error('Could not save the project:', error);
    log(`Save failed: ${error.message}`);
    showToast('Could not save project on this device', 'error');
    return false;
  }
}

function readCurrentProject() {
  try {
    const value = localStorage.getItem(PROJECT_KEY);
    return value ? normalizeProject(JSON.parse(value)) : null;
  } catch (error) {
    console.error('Could not load the last Studio Dio project:', error);
    return null;
  }
}

function playSound(type = 'click') {
  if (!settings.sounds || settings.volume === 0) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    audioContext ||= new AudioCtx();
    if (audioContext.state === 'suspended') audioContext.resume();
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const tones = { click: 640, open: 500, select: 740, confirm: 820, error: 220, place: 590 };
    const start = audioContext.currentTime;
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(tones[type] || tones.click, start);
    oscillator.frequency.exponentialRampToValueAtTime((tones[type] || tones.click) * 0.72, start + 0.055);
    gain.gain.setValueAtTime(Math.max(0.001, settings.volume * 0.08), start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.065);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.07);
  } catch (error) {
    console.warn('Interface sound could not be played:', error);
  }
}

function renderHome() {
  const search = $('#homeSearch').value.trim().toLowerCase();
  const visibleTemplates = templates.filter(item => {
    const matchesCategory = currentCategory === 'All' || item.category === currentCategory;
    const matchesSearch = `${item.name} ${item.description} ${item.category}`.toLowerCase().includes(search);
    return matchesCategory && matchesSearch;
  });
  const templateGrid = $('#templateGrid');
  templateGrid.replaceChildren();
  for (const template of visibleTemplates) {
    const card = document.createElement('button');
    card.className = 'template-card';
    card.innerHTML = `<span class="template-art template-art--${template.art}" aria-hidden="true"><span class="art-horizon"></span><span class="art-platform"></span><span class="art-part art-part-one"></span><span class="art-part art-part-two"></span></span>`;
    const title = document.createElement('strong');
    title.textContent = template.name;
    const detail = document.createElement('span');
    detail.className = 'template-detail';
    detail.textContent = `${template.category} · ${template.description}`;
    card.append(title, detail);
    card.addEventListener('click', () => openProject(makeProject(template), true));
    templateGrid.append(card);
  }
  if (!visibleTemplates.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = 'No templates match that search.';
    templateGrid.append(empty);
  }
  renderSavedProjects();
}

function renderSavedProjects() {
  const list = $('#projectList');
  list.replaceChildren();
  for (const saved of readProjectList()) {
    const row = document.createElement('article');
    row.className = 'project-row';
    const open = document.createElement('button');
    open.className = 'project-open';
    open.textContent = saved.name;
    open.addEventListener('click', () => openProject(saved, true));
    const date = document.createElement('span');
    date.className = 'project-date';
    date.textContent = `Saved ${new Date(saved.updatedAt).toLocaleDateString()}`;
    const exportButton = document.createElement('button');
    exportButton.className = 'small-tool';
    exportButton.textContent = 'Export';
    exportButton.addEventListener('click', () => exportProject(saved));
    const deleteButton = document.createElement('button');
    deleteButton.className = 'small-tool danger-tool';
    deleteButton.textContent = 'Remove';
    deleteButton.addEventListener('click', () => removeProject(saved.id));
    row.append(open, date, exportButton, deleteButton);
    list.append(row);
  }
  if (!list.children.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = 'No saved projects yet. Choose a template to get started.';
    list.append(empty);
  }
}

function switchHomePage(page) {
  currentPage = page;
  const showFiles = page === 'Files';
  const showCloud = page === 'Cloud';
  $('#templatesSection').hidden = showFiles || showCloud;
  $('#filesSection').hidden = !showFiles;
  $('#cloudSection').hidden = !showCloud;
  $('#homeCategories').hidden = showFiles || showCloud;
  document.querySelectorAll('.nav-item').forEach(button => {
    button.classList.toggle('active', button.dataset.page === page);
  });
  if (page === 'Files') renderSavedProjects();
  playSound('select');
}

function openHome(page = 'Templates') {
  clearTimeout(introTimer);
  $('#introOverlay').hidden = true;
  editorView.hidden = true;
  homeView.hidden = false;
  switchHomePage(page);
}

function openProject(nextProject, showIntro) {
  project = normalizeProject(nextProject);
  selectedId = project.objects[0]?.id || null;
  cameraZoom = 1;
  cameraPan = { x: 0, y: 0 };
  cameraYaw = 0;
  cameraPitch = 0;
  $('#editorView').classList.remove('ui-hidden');
  testMode = false;
  homeView.hidden = true;
  editorView.hidden = false;
  $('#explorerPanel').classList.remove('mobile-open');
  render();
  renderStudioSession();
  persist();
  log(`Opened "${project.name}".`);
  if (showIntro) startIntro();
  else $('#introOverlay').hidden = true;
  resizeCanvas();
  playSound('open');
}

function startIntro() {
  const overlay = $('#introOverlay');
  overlay.hidden = false;
  clearTimeout(introTimer);
  introTimer = setTimeout(() => {
    overlay.hidden = true;
    playSound('confirm');
  }, 2800);
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  renderScene();
}

function scenePoint(object) {
  const rect = canvas.getBoundingClientRect();
  const baseX = (object.x - 50) / 100 * rect.width;
  const baseY = (object.y - 50) / 100 * rect.height;
  const cos = Math.cos(cameraYaw);
  const sin = Math.sin(cameraYaw);
  const x = baseX * cos - baseY * sin;
  const y = baseX * sin + baseY * cos;
  const pitch = cameraPitch * 0.42;
  const projectedY = y * (1 - pitch) + baseY * pitch;
  return {
    x: rect.width / 2 + x * cameraZoom + cameraPan.x,
    y: rect.height * 0.58 + projectedY * 0.82 * cameraZoom + cameraPan.y
  };
}

function renderScene() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height || !project) return;
  const width = rect.width;
  const height = rect.height;
  const horizon = height * 0.32;
  ctx.clearRect(0, 0, width, height);

  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#77b8d5');
  sky.addColorStop(1, '#bad9e1');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, horizon);

  const ground = ctx.createLinearGradient(0, horizon, 0, height);
  ground.addColorStop(0, '#69737f');
  ground.addColorStop(1, '#343941');
  ctx.fillStyle = ground;
  ctx.fillRect(0, horizon, width, height - horizon);

  ctx.save();
  ctx.translate(width / 2 + cameraPan.x, height * 0.58 + cameraPan.y);
  ctx.rotate(cameraYaw);
  ctx.scale(cameraZoom, cameraZoom * (1 - cameraPitch * 0.18));
  ctx.strokeStyle = 'rgba(220,230,238,.13)';
  ctx.lineWidth = 1;
  const gridSize = width / 12;
  for (let index = -12; index <= 12; index++) {
    const x = index * gridSize;
    ctx.beginPath();
    ctx.moveTo(x, -height * 0.22);
    ctx.lineTo(x, height * 0.58);
    ctx.stroke();
  }
  for (let index = -8; index <= 8; index++) {
    const y = index * gridSize;
    ctx.beginPath();
    ctx.moveTo(-width * 0.65, y);
    ctx.lineTo(width * 0.65, y);
    ctx.stroke();
  }
  ctx.restore();

  for (const object of project.objects) drawObject(object, width, height);
}

function drawObject(object, width, height) {
  const point = scenePoint(object);
  const w = object.width / 100 * width * cameraZoom;
  const h = object.height / 100 * height * cameraZoom;
  const depth = Math.max(5, Math.min(17, h * 0.28));
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.rotate(object.rotation * Math.PI / 180);
  ctx.globalAlpha = testMode ? 0.86 : 1;
  ctx.fillStyle = 'rgba(0,0,0,.2)';
  ctx.fillRect(-w / 2 + 4, -h / 2 + depth + 5, w, h);
  ctx.fillStyle = shadeColor(object.color, -28);
  ctx.beginPath();
  ctx.moveTo(-w / 2, -h / 2);
  ctx.lineTo(-w / 2, h / 2);
  ctx.lineTo(w / 2, h / 2);
  ctx.lineTo(w / 2, -h / 2);
  ctx.lineTo(w / 2, -h / 2 + depth);
  ctx.lineTo(-w / 2, -h / 2 + depth);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = object.color;
  ctx.fillRect(-w / 2, -h / 2 - depth, w, h);
  ctx.fillStyle = 'rgba(255,255,255,.2)';
  ctx.fillRect(-w / 2 + 3, -h / 2 - depth + 3, Math.max(0, w - 6), Math.max(2, depth * 0.35));
  if (object.id === selectedId) {
    ctx.strokeStyle = '#f3f5f7';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(-w / 2 - 5, -h / 2 - depth - 5, w + 10, h + depth + 10);
  }
  ctx.restore();
}

function shadeColor(hex, amount) {
  const number = Number.parseInt(hex.slice(1), 16);
  const red = Math.max(0, Math.min(255, (number >> 16) + amount));
  const green = Math.max(0, Math.min(255, ((number >> 8) & 255) + amount));
  const blue = Math.max(0, Math.min(255, (number & 255) + amount));
  return `rgb(${red},${green},${blue})`;
}

function render() {
  if (!project) return;
  $('#projectName').textContent = project.name;
  $('#menuProjectName').textContent = project.name;
  renderScene();
  renderObjectList();
  renderProperties();
}

function renderObjectList() {
  const search = $('#explorerSearch').value.trim().toLowerCase();
  objectList.replaceChildren();
  const workspace = document.createElement('div');
  workspace.className = 'explorer-service';
  workspace.textContent = '▾  Workspace';
  objectList.append(workspace);
  const camera = document.createElement('div');
  camera.className = 'explorer-service explorer-child';
  camera.textContent = '◈  Camera';
  objectList.append(camera);
  for (const object of project.objects) {
    if (!`${object.name} ${object.kind}`.toLowerCase().includes(search)) continue;
    const item = document.createElement('button');
    item.className = `object-item${object.id === selectedId ? ' selected' : ''}`;
    item.setAttribute('aria-pressed', String(object.id === selectedId));
    const icon = document.createElement('span');
    icon.className = 'object-kind-icon';
    icon.textContent = object.kind === 'Script' ? '{ }' : object.kind === 'Terrain' ? '▲' : '▰';
    const label = document.createElement('span');
    label.textContent = object.name;
    const locked = document.createElement('span');
    locked.className = 'object-lock';
    locked.textContent = object.locked ? '⌑' : '';
    item.append(icon, label, locked);
    item.addEventListener('click', () => {
      selectedId = object.id;
      render();
      playSound('select');
    });
    objectList.append(item);
  }
  for (const service of ['Players', 'Lighting', 'ReplicatedStorage', 'ServerScriptService']) {
    if (search && !service.toLowerCase().includes(search)) continue;
    const row = document.createElement('div');
    row.className = 'explorer-service';
    row.textContent = `▸  ${service}`;
    objectList.append(row);
  }
}

function renderProperties() {
  const object = project.objects.find(item => item.id === selectedId);
  properties.replaceChildren();
  if (!object) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'Select an object';
    properties.append(empty);
    return;
  }
  const fields = [
    ['Name', 'name', 'text'],
    ['X', 'x', 'number'],
    ['Y', 'y', 'number'],
    ['Width', 'width', 'number'],
    ['Height', 'height', 'number'],
    ['Rotation', 'rotation', 'number'],
    ['Material', 'material', 'text']
  ];
  const filter = $('#propertySearch').value.trim().toLowerCase();
  const grid = document.createElement('div');
  grid.className = 'property-grid';
  for (const [title, key, type] of fields) {
    if (filter && !title.toLowerCase().includes(filter)) continue;
    const label = document.createElement('label');
    label.className = 'property-field';
    label.textContent = title;
    const input = document.createElement('input');
    input.type = type;
    input.value = object[key];
    if (type === 'number') {
      input.step = '1';
      input.min = key === 'width' || key === 'height' ? '2' : key === 'rotation' ? '-360' : '0';
      input.max = key === 'rotation' ? '360' : '100';
    }
    input.addEventListener('input', () => {
      object[key] = type === 'number' ? Number(input.value) : input.value;
      if (key === 'name') $('#projectName').textContent = project.name;
      persist();
      renderScene();
      if (key === 'name' || key === 'material') renderObjectList();
    });
    label.append(input);
    grid.append(label);
  }
  const colorLabel = document.createElement('label');
  colorLabel.className = 'property-field';
  colorLabel.textContent = 'Color';
  const color = document.createElement('input');
  color.type = 'color';
  color.value = object.color;
  color.addEventListener('input', () => {
    object.color = color.value;
    persist();
    renderScene();
    renderObjectList();
  });
  colorLabel.append(color);
  grid.append(colorLabel);
  properties.append(grid);
  if (object.kind === 'Script') {
    const edit = document.createElement('button');
    edit.className = 'secondary-button full-width';
    edit.textContent = 'Edit source';
    edit.addEventListener('click', () => editScript(object));
    properties.append(edit);
  }
}

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  const screenX = event.clientX - rect.left;
  const screenY = event.clientY - rect.top;
  const relativeX = (screenX - rect.width / 2 - cameraPan.x) / cameraZoom;
  const relativeY = (screenY - rect.height * 0.58 - cameraPan.y) / (cameraZoom * 0.82);
  const cos = Math.cos(-cameraYaw);
  const sin = Math.sin(-cameraYaw);
  const baseX = relativeX * cos - relativeY * sin;
  const baseY = relativeX * sin + relativeY * cos;
  return {
    x: Math.max(0, Math.min(100, 50 + baseX / rect.width * 100)),
    y: Math.max(0, Math.min(100, 50 + baseY / rect.height * 100))
  };
}

function selectedObjectAt(point) {
  return [...project.objects].reverse().find(object => {
    const angle = -object.rotation * Math.PI / 180;
    const dx = point.x - object.x;
    const dy = point.y - object.y;
    const localX = dx * Math.cos(angle) - dy * Math.sin(angle);
    const localY = dx * Math.sin(angle) + dy * Math.cos(angle);
    return Math.abs(localX) <= object.width / 2 && Math.abs(localY) <= object.height / 2;
  });
}

function addObject(kind = 'Part') {
  if (project.objects.length >= MAX_OBJECTS) {
    showToast(`A project can contain up to ${MAX_OBJECTS} objects`, 'error');
    return;
  }
  const object = {
    id: makeId(),
    name: `${kind} ${project.objects.filter(item => item.kind === kind).length + 1}`,
    x: 50, y: 50, width: kind === 'Terrain' ? 38 : 16, height: kind === 'Terrain' ? 18 : 16,
    rotation: 0,
    color: kind === 'Terrain' ? '#57965b' : kind === 'Character' ? '#f0b44c' : kind === 'GUI' ? '#cf5070' : '#8b72d6',
    kind,
    material: kind === 'Terrain' ? 'Grass' : 'Plastic',
    locked: false,
    script: kind === 'Script' ? '-- Write Luau source here' : ''
  };
  project.objects.push(object);
  selectedId = object.id;
  render();
  persist();
  log(`${kind} "${object.name}" added.`);
  showToast(`${kind} added`, 'place');
  if (kind === 'Script') editScript(object);
}

function removeSelected() {
  if (!selectedId) return showToast('Select an object first', 'error');
  project.objects = project.objects.filter(item => item.id !== selectedId);
  selectedId = null;
  render();
  persist();
  log('Selected object deleted.');
  showToast('Object deleted');
}

function duplicateSelected() {
  const object = project.objects.find(item => item.id === selectedId);
  if (!object) return showToast('Select an object first', 'error');
  const duplicate = { ...object, id: makeId(), name: `${object.name} Copy`, x: Math.min(100, object.x + 5), y: Math.min(100, object.y + 5) };
  project.objects.push(duplicate);
  selectedId = duplicate.id;
  render();
  persist();
  log(`Duplicated "${object.name}".`);
  showToast('Object duplicated');
}

function exportProject(target = project) {
  const blob = new Blob([JSON.stringify(target, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${target.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'studio-dio-project'}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Project exported');
}

function removeProject(id) {
  const remaining = readProjectList().filter(item => item.id !== id);
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(remaining));
    if (project?.id === id) localStorage.removeItem(PROJECT_KEY);
    renderSavedProjects();
    showToast('Project removed from this device');
  } catch (error) {
    console.error('Could not remove saved project:', error);
    showToast('Could not remove project', 'error');
  }
}

function beginImport() {
  $('#projectFile').click();
}

async function importProject(file) {
  try {
    const imported = normalizeProject(JSON.parse(await file.text()));
    openProject(imported, false);
    showToast('Project imported');
  } catch (error) {
    console.error('Could not import project:', error);
    log(`Import failed: ${error.message}`);
    showToast(error.message || 'Could not import project', 'error');
  }
}

function editScript(object) {
  $('#scriptText').value = object.script;
  const dialog = $('#scriptDialog');
  dialog.showModal();
  $('#saveScript').onclick = event => {
    event.preventDefault();
    object.script = $('#scriptText').value.slice(0, 100000);
    persist();
    dialog.close();
    log(`Script source saved on "${object.name}".`);
    showToast('Script source saved');
  };
  playSound('open');
}

function setTool(tool) {
  selectedTool = tool;
  document.querySelectorAll('[data-tool]').forEach(button => {
    button.classList.toggle('active', button.dataset.tool === tool);
    button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
  });
  log(`${tool} tool selected.`);
  playSound('select');
}

function setTestMode() {
  testMode = !testMode;
  $('#playButton').textContent = testMode ? '■ Stop' : '▶ Test';
  $('#playButton').classList.toggle('test-active', testMode);
  renderScene();
  log(testMode ? 'Test preview started.' : 'Test preview stopped.');
  showToast(testMode ? 'Test preview started' : 'Test preview stopped');
}

function hideEditorUi() {
  $('#editorView').classList.add('ui-hidden');
  $('#showUiButton').hidden = false;
  resizeCanvas();
  showToast('Editing UI hidden');
}

function showEditorUi() {
  $('#editorView').classList.remove('ui-hidden');
  $('#showUiButton').hidden = true;
  resizeCanvas();
  showToast('Editing UI restored');
}

async function toggleWorkspaceFullscreen() {
  try {
    if (!document.fullscreenElement) await $('#editorView').requestFullscreen();
    else await document.exitFullscreen();
  } catch {
    showToast('Fullscreen is not available on this device', 'error');
  }
}

function openMenu(name, trigger) {
  const menu = $('#menuPopup');
  if (!menu.hidden && menu.dataset.menu === name) {
    menu.hidden = true;
    playSound('click');
    return;
  }
  const choices = {
    File: [['New project', () => openHome('Templates')], ['Save', () => saveCurrent()], ['Import project', beginImport], ['Export project', () => exportProject()]],
    Edit: [['Duplicate selected', duplicateSelected], ['Delete selected', removeSelected]],
    View: [
      ['Toggle Explorer', () => togglePanel('explorerPanel')],
      ['Toggle Properties', () => togglePanel('propertiesPanel')],
      ['Hide UI', hideEditorUi],
      ['Show UI', showEditorUi],
      ['Fullscreen workspace', toggleWorkspaceFullscreen]
    ],
    Plugins: [['No plugins installed', () => showToast('Plugin support is not configured yet', 'error')]],
    Test: [[testMode ? 'Stop test preview' : 'Start test preview', setTestMode]],
    Window: [['Show Output', () => selectDock('outputPanel')], ['Show Assets', () => selectDock('assetsPanel')]],
    Help: [['Keyboard shortcuts', () => showToast('Ctrl+S saves · Delete removes · Esc closes menus')]]
  };
  menu.replaceChildren();
  menu.dataset.menu = name;
  for (const [label, action] of choices[name] || []) {
    const button = document.createElement('button');
    button.className = 'menu-option';
    button.textContent = label;
    button.addEventListener('click', () => {
      menu.hidden = true;
      action();
    });
    menu.append(button);
  }
  menu.hidden = false;
  const rect = trigger.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 210))}px`;
  playSound('open');
}

function saveCurrent() {
  if (persist()) {
    log('Project saved on this device.');
    showToast('Project saved');
  }
}

function togglePanel(id) {
  const panel = $(`#${id}`);
  if (window.matchMedia('(max-width: 680px)').matches) {
    panel.classList.toggle('mobile-open');
  } else {
    panel.hidden = !panel.hidden;
  }
  resizeCanvas();
}

function selectDock(id) {
  document.querySelectorAll('.dock-content').forEach(panel => { panel.hidden = panel.id !== id; });
  document.querySelectorAll('.dock-tab').forEach(button => button.classList.toggle('active', button.dataset.dock === id));
  playSound('select');
}

function act(action) {
  const object = project?.objects.find(item => item.id === selectedId);
  switch (action) {
    case 'add-part': addObject('Part'); break;
    case 'add-terrain': addObject('Terrain'); break;
    case 'add-character': addObject('Character'); break;
    case 'add-gui': addObject('GUI'); break;
    case 'add-script': addObject('Script'); break;
    case 'import': beginImport(); break;
    case 'color':
      if (!object) return showToast('Select an object first', 'error');
      $('#colorPicker').value = object.color;
      $('#colorPicker').click();
      break;
    case 'group':
      if (!object) return showToast('Select an object first', 'error');
      object.grouped = !object.grouped;
      render();
      persist();
      showToast(object.grouped ? 'Object added to the current group' : 'Object removed from the group');
      break;
    case 'lock':
      if (!object) return showToast('Select an object first', 'error');
      object.locked = !object.locked;
      render();
      persist();
      showToast(object.locked ? 'Object locked' : 'Object unlocked');
      break;
    case 'profile': showToast('Sign-in is not configured in this build', 'error'); break;
    case 'home': openHome('Templates'); break;
    case 'material':
      if (!object) return showToast('Select an object first', 'error');
      object.material = ({ Plastic: 'Metal', Metal: 'Wood', Wood: 'Neon', Neon: 'Plastic' })[object.material] || 'Plastic';
      render();
      persist();
      showToast(`Material changed to ${object.material}`);
      break;
    default: break;
  }
}

function startWorkspacePointer(event) {
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  const point = canvasPoint(event);
  if (event.button === 1 || event.shiftKey || event.button === 2) {
    if (event.button === 2) {
      dragging = { type: 'orbit', startX: event.clientX, startY: event.clientY, yaw: cameraYaw, pitch: cameraPitch };
      return;
    }
    dragging = { type: 'pan', startX: event.clientX, startY: event.clientY, panX: cameraPan.x, panY: cameraPan.y };
    return;
  }
  const object = selectedObjectAt(point);
  selectedId = object?.id || null;
  if (object && !object.locked) {
    dragging = {
      type: 'object',
      id: object.id,
      tool: selectedTool,
      start: point,
      x: object.x,
      y: object.y,
      width: object.width,
      height: object.height,
      rotation: object.rotation
    };
  } else {
    dragging = object ? null : { type: 'pan', startX: event.clientX, startY: event.clientY, panX: cameraPan.x, panY: cameraPan.y };
  }
  render();
  playSound(object ? 'select' : 'click');
}

function moveWorkspacePointer(event) {
  if (!dragging) return;
  if (dragging.type === 'orbit') {
    cameraYaw = dragging.yaw + (event.clientX - dragging.startX) * 0.008;
    cameraPitch = Math.max(-0.8, Math.min(0.8, dragging.pitch + (event.clientY - dragging.startY) * 0.004));
    renderScene();
    return;
  }
  if (dragging.type === 'pan') {
    cameraPan = { x: dragging.panX + event.clientX - dragging.startX, y: dragging.panY + event.clientY - dragging.startY };
    renderScene();
    return;
  }
  const object = project.objects.find(item => item.id === dragging.id);
  if (!object) return;
  const point = canvasPoint(event);
  const dx = point.x - dragging.start.x;
  const dy = point.y - dragging.start.y;
  if (dragging.tool === 'Scale') {
    object.width = Math.max(2, Math.min(100, dragging.width + dx));
    object.height = Math.max(2, Math.min(100, dragging.height + dy));
  } else if (dragging.tool === 'Rotate') {
    object.rotation = dragging.rotation + dx * 3;
  } else {
    let nextX = Math.max(0, Math.min(100, dragging.x + dx));
    let nextY = Math.max(0, Math.min(100, dragging.y + dy));
    if (gridSnap) {
      nextX = Math.round(nextX);
      nextY = Math.round(nextY);
    }
    object.x = nextX;
    object.y = nextY;
  }
  renderScene();
}

function finishWorkspacePointer() {
  if (dragging?.type === 'object') {
    persist();
    renderProperties();
  }
  dragging = null;
}

document.querySelectorAll('.nav-item').forEach(button => button.addEventListener('click', () => switchHomePage(button.dataset.page)));
document.querySelectorAll('.category').forEach(button => button.addEventListener('click', () => {
  currentCategory = button.dataset.category;
  document.querySelectorAll('.category').forEach(item => item.classList.toggle('active', item === button));
  renderHome();
  playSound('select');
}));
$('#homeSearch').addEventListener('input', renderHome);
$('#settingsButton').addEventListener('click', () => {
  $('#soundEnabled').checked = settings.sounds;
  $('#soundVolume').value = settings.volume;
  $('#aiBackendUrl').value = aiConfig?.backendUrl || '';
  setAIStatus(aiConfig?.token
    ? 'Connected for this session'
    : aiConfig ? 'Backend saved. Enter your key to connect.' : 'Backend not connected. Deploy the Cloudflare Worker first.',
  Boolean(aiConfig?.token));
  $('#settingsDialog').showModal();
  playSound('open');
});
$('#soundEnabled').addEventListener('change', event => {
  settings.sounds = event.target.checked;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (error) {
    console.error('Could not save sound settings:', error);
    showToast('Could not save sound settings', 'error');
  }
  playSound('click');
});
$('#soundVolume').addEventListener('input', event => {
  settings.volume = Number(event.target.value);
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (error) {
    console.error('Could not save sound settings:', error);
    showToast('Could not save sound settings', 'error');
  }
});
$('#settingsDialog').addEventListener('close', () => { $('#aiApiKey').value = ''; });
$('#aiConnectButton').addEventListener('click', connectAI);
$('#aiTestButton').addEventListener('click', testAIConnection);
$('#aiDisconnectButton').addEventListener('click', disconnectAI);
$('#aiModelSelect').addEventListener('change', () => {
  if (!aiConfig) return;
  aiConfig.model = $('#aiModelSelect').value;
  persistAIConfig();
});
$('#assistantToggle').addEventListener('click', async () => {
  const panel = $('#assistantPanel');
  panel.hidden = !panel.hidden;
  if (panel.hidden) {
    playSound('click');
    return;
  }
  playSound('open');
  if (!aiConfig?.token) {
    setAIStatus(aiConfig ? 'Enter your OpenAI key in AI Connections to start.' : 'Connect OpenAI in AI Connections to start.', false);
    return;
  }
  setAIStatus('Checking secure backend...', true);
  try {
    const count = await loadAIModels();
    setAIStatus(`Connected · ${count} models available`, true);
    if (!$('#assistantMessages').children.length) {
      appendAssistantMessage('assistant', 'Hi! I can answer questions in Chat mode or propose supported project edits in Edit mode.');
    }
  } catch (error) {
    setAIStatus(error.message, false);
    console.error('Could not restore the AI connection:', error);
  }
});
$('#assistantClose').addEventListener('click', () => { $('#assistantPanel').hidden = true; playSound('click'); });
$('#assistantSettings').addEventListener('click', () => $('#settingsButton').click());
document.querySelectorAll('[data-ai-mode]').forEach(button => button.addEventListener('click', () => {
  aiMode = button.dataset.aiMode;
  document.querySelectorAll('[data-ai-mode]').forEach(tab => tab.classList.toggle('active', tab === button));
  $('#assistantInput').placeholder = aiMode === 'edit' ? 'Describe a change to make in this project...' : 'Ask Dio about your project...';
  playSound('select');
}));
$('#assistantForm').addEventListener('submit', event => {
  event.preventDefault();
  sendAssistantMessage($('#assistantInput').value);
});
$('#assistantInput').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    $('#assistantForm').requestSubmit();
  }
});
$('#importFromHome').addEventListener('click', beginImport);
$('#cloudExport').addEventListener('click', () => {
  const backup = new Blob([JSON.stringify(readProjectList(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(backup);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'studio-dio-backup.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Local project backup exported');
});
$('#projectFile').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (file) await importProject(file);
  event.target.value = '';
});
$('#homeButton').addEventListener('click', () => openHome('Files'));
$('#saveButton').addEventListener('click', saveCurrent);
$('#menuButton').addEventListener('click', () => $('#explorerPanel').classList.toggle('mobile-open'));
$('#propertiesButton').addEventListener('click', () => togglePanel('propertiesPanel'));
$('#deleteObject').addEventListener('click', removeSelected);
$('#playButton').addEventListener('click', setTestMode);
$('#explorerSearch').addEventListener('input', renderObjectList);
$('#propertySearch').addEventListener('input', renderProperties);
$('#zoomIn').addEventListener('click', () => { cameraZoom = Math.min(2.5, cameraZoom + 0.15); renderScene(); playSound('click'); });
$('#zoomOut').addEventListener('click', () => { cameraZoom = Math.max(0.6, cameraZoom - 0.15); renderScene(); playSound('click'); });
$('#resetCamera').addEventListener('click', () => { cameraZoom = 1; cameraPan = { x: 0, y: 0 }; cameraYaw = 0; cameraPitch = 0; renderScene(); });
$('#hideUiButton').addEventListener('click', hideEditorUi);
$('#showUiButton').addEventListener('click', showEditorUi);
$('#fullscreenWorkspace').addEventListener('click', toggleWorkspaceFullscreen);
$('#gridSnapButton').addEventListener('click', () => {
  gridSnap = !gridSnap;
  $('#gridSnapButton').textContent = `Snap: ${gridSnap ? 'On' : 'Off'}`;
  showToast(`Grid snapping ${gridSnap ? 'enabled' : 'disabled'}`);
});
$('#generateStudioLink').addEventListener('click', () => generateStudioSession(false));
$('#generateTouchCode').addEventListener('click', () => generateStudioSession(true));
$('#copyStudioLink').addEventListener('click', () => copyText($('#studioLink').value, 'Studio Link'));
$('#copyTouchCode').addEventListener('click', () => copyText($('#touchCode').value, 'Touch Code'));
$('#openStudioConnection').addEventListener('click', () => {
  if (!studioSession?.link) return;
  window.open(studioSession.link, '_blank', 'noopener,noreferrer');
});
$('#joinStudioSession').addEventListener('click', () => joinStudioSession('', $('#joinTouchCode').value));
$('#skipIntro').addEventListener('click', () => {
  clearTimeout(introTimer);
  $('#introOverlay').hidden = true;
  playSound('click');
});
canvas.addEventListener('pointerdown', startWorkspacePointer);
canvas.addEventListener('pointermove', moveWorkspacePointer);
canvas.addEventListener('pointerup', finishWorkspacePointer);
canvas.addEventListener('pointercancel', finishWorkspacePointer);
canvas.addEventListener('wheel', event => {
  event.preventDefault();
  cameraZoom = Math.max(0.6, Math.min(2.5, cameraZoom + (event.deltaY < 0 ? 0.08 : -0.08)));
  renderScene();
}, { passive: false });
document.querySelectorAll('[data-tool]').forEach(button => button.addEventListener('click', () => setTool(button.dataset.tool)));
document.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => act(button.dataset.action)));
document.querySelectorAll('[data-menu]').forEach(button => button.addEventListener('click', () => openMenu(button.dataset.menu, button)));
document.querySelectorAll('.ribbon-tab').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('.ribbon-tab').forEach(tab => tab.classList.toggle('active', tab === button));
  log(`${button.dataset.ribbon} tools selected.`);
  if (button.dataset.ribbon === 'Avatar') addObject('Character');
  else if (button.dataset.ribbon === 'UI') addObject('GUI');
  else if (button.dataset.ribbon === 'Script') {
    const selected = project.objects.find(item => item.id === selectedId);
    if (selected?.kind === 'Script') editScript(selected);
    else addObject('Script');
  } else if (button.dataset.ribbon === 'Plugins') showToast('Plugin support is not configured yet', 'error');
  else playSound('select');
}));
document.querySelectorAll('[data-panel]').forEach(button => button.addEventListener('click', () => togglePanel(button.dataset.panel)));
document.querySelectorAll('[data-dock]').forEach(button => button.addEventListener('click', () => selectDock(button.dataset.dock)));
$('#colorPicker').addEventListener('input', event => {
  const object = project.objects.find(item => item.id === selectedId);
  if (!object) return;
  object.color = event.target.value;
  render();
  persist();
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.menu-popup, .menu-trigger')) $('#menuPopup').hidden = true;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') $('#menuPopup').hidden = true;
  if (project && editorView && !editorView.hidden) {
    if (event.key.toLowerCase() === 'q') cameraYaw -= 0.08;
    if (event.key.toLowerCase() === 'e') cameraYaw += 0.08;
    if (event.key === 'ArrowLeft') cameraPan.x -= 12;
    if (event.key === 'ArrowRight') cameraPan.x += 12;
    if (event.key === 'ArrowUp') cameraPan.y -= 12;
    if (event.key === 'ArrowDown') cameraPan.y += 12;
    if (['q', 'e', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key.toLowerCase()) ||
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) renderScene();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    if (project) saveCurrent();
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) && project) {
    removeSelected();
  }
});
window.addEventListener('resize', resizeCanvas);

$('#soundEnabled').checked = settings.sounds;
$('#soundVolume').value = settings.volume;
$('#aiBackendUrl').value = aiConfig?.backendUrl || '';
if (aiConfig) persistAIConfig();
setAIStatus(aiConfig?.token
  ? 'Connected for this session'
  : aiConfig ? 'Backend saved. Enter your key to connect.' : 'Backend not connected. Deploy the Cloudflare Worker first.',
Boolean(aiConfig?.token));
renderStudioSession();
renderHome();
const studioLinkMatch = window.location.pathname.match(/^\/connect\/([^/]+)\/?$/);
if (studioLinkMatch) joinStudioSession(decodeURIComponent(studioLinkMatch[1]), '');
const previousProject = readCurrentProject();
if (previousProject) {
  project = previousProject;
  persist();
}
