const backupBrowserKeys = new Set([
  'autoCallInterval', 'catbox-enabled', 'catbox-userhash', 'characterGeneratorHistory',
  'characterGeneratorUseSecondaryApi', 'custom_bubble_themes', 'customPrompts', 'ephone-api-inspector-disabled',
  'ephone-language', 'ephone-online-settings', 'ephone-rendering-rules-paused', 'ephone-theme', 'ephone-night-options',
  'ephone-time-awareness-global-default', 'ephone-memory-time-default', 'ephone:world-book-sort',
  'ephone.smartStickerMatchMode', 'ephone_feedback_draft_v1', 'ephone_feedback_threads_v1',
  'ephone_feedback_notice_ver', 'ephone_feedback_notice_ver_public', 'export-memory-btn-state',
  'ephone_mail_config', 'ephone_thought_chain_behavior', 'ephone_thought_chain_enabled',
  'ephone_thought_chain_items', 'floating-ball-state', 'focusCompanionId', 'focusDuration',
  'focusTimerSettings', 'forward_blocked_chats', 'forward_sort_preference',
  'helper_assistant_hidden', 'helper_assistant_position', 'image-token-optimize',
  'imgbb-api-key', 'imgbb-enabled', 'myNickname', 'online-app-settings', 'reading-display-settings',
  'shoppingCart', 'time-perception-enabled', 'watermarkConfig'
]);
const backupBrowserPrefixes = [
  'custom-time-', 'google-imagen-', 'minimax-', 'novelai-', 'openai-image-', 'pollinations-'
];
const cloudCallHistoryKey = 'ephone-cloud-backup-call-history';

function isCoupleBackupKey(key) {
  return key.startsWith('couple');
}

function isBrowserBackupKey(key) {
  const onlineData = /^online-app-.+-(?:chats|friends|friend-requests|role-settings|ai-characters)$/;
  return backupBrowserKeys.has(key) || onlineData.test(key) ||
    (key !== 'novelai-model-cache' && backupBrowserPrefixes.some(prefix => key.startsWith(prefix)));
}

function readBackupStorage(matches) {
  const values = Object.create(null);
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && matches(key)) values[key] = localStorage.getItem(key);
  }
  return values;
}

function writeBackupStorage(matches, values, replace = false) {
  const previous = readBackupStorage(matches);
  try {
    const entries = Object.entries(values).filter(([key, value]) => matches(key) && typeof value === 'string');
    if (replace) {
      const incoming = new Set(entries.map(([key]) => key));
      for (const key of Object.keys(previous)) if (!incoming.has(key)) localStorage.removeItem(key);
    }
    for (const [key, value] of entries) localStorage.setItem(key, value);
  } catch (error) {
    for (const key of Object.keys(readBackupStorage(matches))) localStorage.removeItem(key);
    for (const [key, value] of Object.entries(previous)) localStorage.setItem(key, value);
    throw error;
  }
}

function exportCoupleSpaceLocalStorage() {
  return readBackupStorage(isCoupleBackupKey);
}

function readCoupleBackupValue(values, key, fallback) {
  try { return JSON.parse(values[key]) ?? fallback; }
  catch (_) { return fallback; }
}

function filterCoupleSpaceBackup(values, chatIds) {
  const selected = new Set(chatIds);
  const filtered = Object.fromEntries(Object.entries(values).filter(([key]) =>
    chatIds.some(id => key.endsWith('_' + id) || key.endsWith('_' + id + '_status'))
  ));
  const spaces = readCoupleBackupValue(values, 'coupleSpaces', []);
  const signatures = readCoupleBackupValue(values, 'coupleSignatures', {});
  const ledger = readCoupleBackupValue(values, 'coupleGardenRewardLedger', {});
  filtered.coupleSpaces = JSON.stringify(spaces.filter(space => selected.has(space.charId)));
  filtered.coupleSignatures = JSON.stringify(Object.fromEntries(
    Object.entries(signatures).filter(([id]) => selected.has(id))
  ));
  filtered.coupleGardenRewardLedger = JSON.stringify(Object.fromEntries(
    Object.entries(ledger).filter(([, entry]) => selected.has(entry?.charId))
  ));
  if (selected.has(values.coupleSpaceLastId)) filtered.coupleSpaceLastId = values.coupleSpaceLastId;
  return filtered;
}

function mergeCoupleSpaceBackup(values) {
  const current = exportCoupleSpaceLocalStorage();
  const merged = { ...values };
  if (Object.hasOwn(values, 'coupleSpaces')) {
    const spaces = new Map(readCoupleBackupValue(current, 'coupleSpaces', []).map(space => [space.charId, space]));
    for (const space of readCoupleBackupValue(values, 'coupleSpaces', [])) spaces.set(space.charId, space);
    merged.coupleSpaces = JSON.stringify([...spaces.values()]);
  }
  for (const key of ['coupleSignatures', 'coupleGardenRewardLedger']) {
    if (Object.hasOwn(values, key)) {
      merged[key] = JSON.stringify({ ...readCoupleBackupValue(current, key, {}), ...readCoupleBackupValue(values, key, {}) });
    }
  }
  writeBackupStorage(isCoupleBackupKey, merged);
}

function exportBackupStorage(cloud = false) {
  const isCloudSetting = key => !/(?:api-key|userhash|group-id)$/.test(key) && !key.startsWith('ephone_feedback_');
  return {
    localStorage: exportCoupleSpaceLocalStorage(),
    browserSettings: readBackupStorage(key => isBrowserBackupKey(key) && (!cloud || isCloudSetting(key)))
  };
}

function cloudBackupIncludesCallHistory() {
  return localStorage.getItem(cloudCallHistoryKey) === 'yes';
}

function createCloudBackupId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16)).join('-');
}

function bindCloudBackupHistorySetting() {
  const field = document.getElementById('github-backup-call-history');
  if (!field) return;
  field.value = localStorage.getItem(cloudCallHistoryKey) || '';
  field.addEventListener('change', () => localStorage.setItem(cloudCallHistoryKey, field.value));
}

function getBackupTables(includeHistory = true) {
  const tables = Object.fromEntries(db.tables.filter(table => table.name !== 'mcpSecrets').map(table => [table.name, table]));
  Object.assign(tables, window.ApiCallInspector?.backupTables?.(includeHistory));
  return tables;
}

async function encodeBackupRow(tableName, row, includeHistory = true) {
  if (tableName === 'chats' && !includeHistory && Object.hasOwn(row, 'apiHistory')) {
    const { apiHistory, ...chat } = row;
    return chat;
  }
  if (tableName === 'mcpConnections') return sanitizeMcpConnectionsForBackup([row])[0];
  if (tableName !== 'keepAliveAssets' || !(row.blob instanceof Blob)) return row;

  const { blob, ...asset } = row;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return { ...asset, audioData: btoa(chunks.join('')), audioType: blob.type };
}

function decodeBackupRows(tableName, rows) {
  if (tableName === 'mcpConnections') return sanitizeMcpConnectionsForBackup(rows);
  if (tableName === 'smsJobs' || tableName === 'smsContacts') {
    return rows.map(row => ({ ...row, lease: null, summaryLease: null }));
  }
  if (tableName !== 'keepAliveAssets') return rows;
  return rows.filter(row => typeof row.audioData === 'string').map(row => {
    const { audioData, audioType, ...asset } = row;
    const bytes = Uint8Array.from(atob(audioData), char => char.charCodeAt(0));
    return { ...asset, blob: new Blob([bytes], { type: audioType || asset.type }) };
  });
}
