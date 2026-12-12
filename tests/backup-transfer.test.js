const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { gzipSync, gunzipSync } = require('node:zlib');
require('fake-indexeddb/auto');
const Dexie = require('dexie');

function backupApp() {
  const storage = new Map();
  const context = vm.createContext({
    Dexie, Blob, TextEncoder, Uint32Array, WritableStream, crypto: webcrypto, btoa, atob, AbortController, setTimeout, clearTimeout,
    console: { log() {}, warn() {}, error() {} },
    localStorage: {
      get length() { return storage.size; },
      key(index) { return [...storage.keys()][index]; },
      getItem(key) { return storage.get(key) ?? null; },
      setItem(key, value) { storage.set(key, String(value)); },
      removeItem(key) { storage.delete(key); }
    },
    state: { apiConfig: { githubEnable: true, githubUsername: 'sample', githubRepo: 'backup', githubToken: 'test' } },
    showToast: () => ({ classList: { remove() {} }, remove() {} }),
    showCustomAlert: () => Promise.resolve(),
    showCustomConfirm: () => Promise.resolve(true),
    showChoiceModal: () => Promise.resolve('keep'),
    escapeHTML: String
  });
  context.window = context;
  const files = [
    'modules/init-db-schema.js', 'modules/data/backup/couple-space-storage.js',
    'modules/data/backup/import-export.js', 'modules/data/backup/export-handlers.js',
    'modules/data/backup/advanced-transfer.js', 'modules/data/backup/github-backup.js',
    'modules/data/backup/github-large-data.js', 'modules/data/backup/automatic-backup.js'
  ];
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context, { filename: file });
  }
  const inspector = new Dexie('BackupTestInspector');
  inspector.version(1).stores({ calls: '&id', rules: '&scope', settings: '&id' });
  context.ApiCallInspector = {
    backupTables(includeHistory) {
      return {
        apiInspectorRules: inspector.rules,
        apiInspectorSettings: inspector.settings,
        ...(includeHistory ? { apiInspectorCalls: inspector.calls } : {})
      };
    }
  };
  return { app: context, inspector };
}

test('complete backup round trips recent data and old backups respect the restore choice', async () => {
  const { app, inspector } = backupApp();
  const store = app.localStorage;
  const { db } = app;
  let data;
  app.EPhoneMobileFiles = { async saveBlob(file) { data = JSON.parse(await file.text()).data; } };
  try {
    store.setItem('coupleDiaries_a', '[{"text":"纪念日"}]');
    store.setItem('reading-display-settings', '{"fontSize":22}');
    await db.chats.put({ id: 'a', apiHistory: [{ text: '请求记录' }], history: [{ attachment: { data: 'AQI=' } }] });
    await db.imageReferences.put({ chatId: 'a', role: 'character', image: 'data:image/png;base64,AA==' });
    await db.keepAliveAssets.put({ id: 'custom-audio', blob: new Blob(['audio'], { type: 'audio/wav' }) });
    await db.modelDiscussionEntries.put({ chatId: 'a', id: 'first', title: '新讨论' });
    await inspector.calls.put({ id: 'call1', prompt: '调用内容' });
    await inspector.rules.put({ scope: 'sample', edits: { head: '已保存的提示词' } });

    assert.equal(await app.exportDataAsBlob(), true);
    assert.equal(data.browserSettings['reading-display-settings'], '{"fontSize":22}');
    assert.equal(data.apiInspectorCalls[0].prompt, '调用内容');
    assert.equal(data.chats[0].apiHistory[0].text, '请求记录');

    const chunks = [];
    app.EPhoneMobileBackupFiles = {
      createWriteStream() { return new WritableStream({ write: chunk => chunks.push(Buffer.from(chunk)) }); }
    };
    assert.equal(await app.exportDataAsStream(), true);
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')).data, data);

    store.removeItem('coupleDiaries_a');
    store.removeItem('reading-display-settings');
    await db.chats.clear();
    await db.imageReferences.clear();
    await db.keepAliveAssets.clear();
    await inspector.calls.clear();
    await inspector.rules.clear();
    await app.restoreBackupData(data, 'replace');

    assert.equal(store.getItem('coupleDiaries_a'), '[{"text":"纪念日"}]');
    assert.equal(store.getItem('reading-display-settings'), '{"fontSize":22}');
    assert.equal((await db.chats.get('a')).history[0].attachment.data, 'AQI=');
    assert.equal((await db.imageReferences.get(['a', 'character'])).image, 'data:image/png;base64,AA==');
    assert.equal(await (await db.keepAliveAssets.get('custom-audio')).blob.text(), 'audio');
    assert.equal((await db.modelDiscussionEntries.get(['a', 'first'])).title, '新讨论');
    assert.equal((await inspector.rules.get('sample')).edits.head, '已保存的提示词');

    const old = { chats: [{ id: 'a', name: '旧备份里的名字' }] };
    assert.equal(await app.chooseBackupMissingData(old), 'keep');
    await app.restoreBackupData(old, 'keep');
    assert.equal((await db.chats.get('a')).apiHistory[0].text, '请求记录');
    assert.ok(await db.imageReferences.get(['a', 'character']));
    assert.ok(await inspector.calls.get('call1'));
    assert.ok(store.getItem('coupleDiaries_a'));

    await app.restoreBackupData(old, 'clear');
    assert.equal((await db.chats.get('a')).name, '旧备份里的名字');
    assert.equal(await db.imageReferences.get(['a', 'character']), undefined);
    assert.equal(await inspector.calls.get('call1'), undefined);
    assert.equal(store.getItem('coupleDiaries_a'), null);
    assert.equal(store.getItem('reading-display-settings'), null);
  } finally {
    await db.delete();
    await inspector.delete();
  }
});

test('historical split files and role-filtered Couple Space merge into the existing spaces', async () => {
  const { app, inspector } = backupApp();
  const store = app.localStorage;
  try {
    const oldFile = new Blob([JSON.stringify({ type: 'localStorage', data: { coupleDiaries_a: '[1]' } })]);
    let selection;
    app.openSelectiveImportModal = data => { selection = data; };
    await app.handleSmartImport(oldFile);
    assert.equal(selection.localStorage.coupleDiaries_a, '[1]');
    store.setItem('coupleDiaries_b', '[2]');
    await app.restoreBackupData(selection);
    assert.equal(store.getItem('coupleDiaries_a'), '[1]');
    assert.equal(store.getItem('coupleDiaries_b'), '[2]');

    store.setItem('coupleSpaces', '[{"charId":"a"},{"charId":"b"}]');
    store.setItem('coupleSignatures', '{"a":{"user":"first"},"b":{"user":"second"}}');
    store.setItem('coupleGardenRewardLedger', '{"one":{"charId":"a"},"two":{"charId":"b"}}');
    store.setItem('coupleSleepAuto_sleep_a_status', '{"state":"success"}');
    let filtered;
    app.EPhoneMobileFiles = { async saveBlob(file) { filtered = JSON.parse(await file.text()).data; } };
    assert.equal(await app.exportSelectedTables(['localStorage'], ['情侣空间'], ['a']), true);
    assert.deepEqual(JSON.parse(filtered.localStorage.coupleSpaces), [{ charId: 'a' }]);
    assert.deepEqual(JSON.parse(filtered.localStorage.coupleSignatures), { a: { user: 'first' } });
    assert.deepEqual(JSON.parse(filtered.localStorage.coupleGardenRewardLedger), { one: { charId: 'a' } });
    assert.equal(filtered.localStorage.coupleDiaries_b, undefined);
    assert.equal(filtered.localStorage.coupleSleepAuto_sleep_a_status, '{"state":"success"}');

    await app.restoreBackupData(filtered);
    assert.deepEqual(JSON.parse(store.getItem('coupleSpaces')), [{ charId: 'a' }, { charId: 'b' }]);
    assert.equal(JSON.parse(store.getItem('coupleSignatures')).b.user, 'second');
  } finally {
    await app.db.delete();
    await inspector.delete();
  }
});

test('GitHub restore lists same-name formats separately and downloads numbered parts in order', async () => {
  const { app, inspector } = backupApp();
  const folder = 'backups/2026-12-11';
  const files = new Map([
    ['sample_part2.json', { type: 'slice', backupId: 'a', part: 2, lastPart: true, data: { chats: [{ id: 'second' }] } }],
    ['sample_part1.json', { type: 'slice', backupId: 'a', part: 1, lastPart: false, data: { chats: [{ id: 'first' }] } }],
    ['sample_part2.json.gz', { type: 'text_stream_slice', data: '"large"}]}}' }],
    ['sample_part1.json.gz', { type: 'text_stream_slice', data: '{"data":{"chats":[{"id":' }],
    ['legacy.json', { data: { chats: [{ id: 'legacy' }] } }]
  ]);
  const downloads = [];
  app.pako = { ungzip: bytes => gunzipSync(bytes).toString('utf8') };
  app.location = { reload() {} };
  app.fetch = async url => {
    const path = url.split('/contents/')[1];
    if (path === 'backups') return Response.json([{ type: 'dir', name: '2026-12-11', path: folder }]);
    if (path === folder) return Response.json([...files.keys()].map(name => ({ name, path: folder + '/' + name })));
    const name = path.slice(folder.length + 1);
    downloads.push(name);
    const json = JSON.stringify(files.get(name));
    return new Response(name.endsWith('.gz') ? gzipSync(json) : json);
  };
  try {
    for (const [selection, expectedFiles, expectedIds] of [
      ['parts:sample.json', ['sample_part1.json', 'sample_part2.json'], ['first', 'second']],
      ['parts:sample.json.gz', ['sample_part1.json.gz', 'sample_part2.json.gz'], ['large']],
      ['legacy.json', ['legacy.json'], ['legacy']]
    ]) {
      downloads.length = 0;
      const alerts = [];
      app.showCustomAlert = async (title, message) => alerts.push({ title, message });
      const choices = [folder, selection, 'keep'];
      app.showChoiceModal = async (_, options) => {
        const value = choices.shift();
        return options.find(option => option.value === value)?.value;
      };
      await app.restoreFromGitHub();
      assert.equal(alerts[0]?.title, '恢复成功', alerts[0]?.message);
      assert.deepEqual(downloads, expectedFiles);
      assert.deepEqual(await app.db.chats.toCollection().primaryKeys(), expectedIds);
    }
  } finally {
    await app.db.delete();
    await inspector.delete();
  }
});

test('ordinary cloud backup respects the settings choice and reassembles only the current batch', async () => {
  const { app, inspector } = backupApp();
  const store = app.localStorage;
  try {
    await app.db.chats.put({ id: 'a', apiHistory: ['private chat API history'] });
    await inspector.calls.put({ id: 'call1', prompt: 'private request' });
    await inspector.rules.put({ scope: 'sample', edits: { head: 'saved rule' } });
    store.setItem('coupleDiaries_a', '[1]');
    const sent = [];
    app.fetch = async (_url, options) => {
      if (options.method === 'GET') return { ok: false };
      sent.push(JSON.parse(Buffer.from(JSON.parse(options.body).content, 'base64').toString('utf8')));
      return { ok: true };
    };

    for (const setting of ['', 'no', 'yes']) {
      store.setItem('ephone-cloud-backup-call-history', setting);
      sent.length = 0;
      await app.uploadToGitHub(true);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].lastPart, true);
      const set = { type: 'multipart', parts: [{ num: 1, path: 'part1' }, { num: 2, path: 'old-tail' }] };
      const data = await app.readCloudBackup(set, async filename => {
        assert.equal(filename, 'part1');
        return sent[0];
      });
      assert.equal(data.localStorage.coupleDiaries_a, '[1]');
      assert.equal(data.apiInspectorRules[0].edits.head, 'saved rule');
      assert.equal(Object.hasOwn(data, 'apiInspectorCalls'), setting === 'yes');
      assert.equal(Object.hasOwn(data.chats[0], 'apiHistory'), setting === 'yes');
    }
    await assert.rejects(app.readCloudBackup({ type: 'multipart', parts: [{ num: 1, path: 'part1' }] },
      async () => ({ ...sent[0], lastPart: false })), /最后一个分片/);
  } finally {
    await app.db.delete();
    await inspector.delete();
  }
});

test('large cloud backup restores its split text and honors the same history choice', async () => {
  const { app, inspector } = backupApp();
  try {
    app.pako = { gzip: value => gzipSync(value) };
    app.localStorage.setItem('coupleDiaries_a', '[1]');
    app.localStorage.setItem('reading-display-settings', '{"fontSize":22}');
    await app.db.chats.put({ id: 'a', apiHistory: ['chat call'] });
    await inspector.calls.put({ id: 'call-1', prompt: 'recorded request' });
    await inspector.rules.put({ scope: 'rule-1', edits: { head: 'saved rule' } });
    const blobs = new Map();
    let files;
    const response = data => ({ ok: true, json: async () => data });
    app.fetch = async (url, options) => {
      const request = options.body && JSON.parse(options.body);
      if (url.endsWith('/git/blobs')) {
        const sha = 'blob-' + blobs.size;
        blobs.set(sha, JSON.parse(gunzipSync(Buffer.from(request.content, 'base64')).toString('utf8')));
        return response({ sha });
      }
      if (url.endsWith('/git/ref/heads/main')) return response({ object: { sha: 'old-commit' } });
      if (url.endsWith('/git/commits/old-commit')) return response({ tree: { sha: 'old-tree' } });
      if (url.endsWith('/git/trees')) {
        files = request.tree;
        return response({ sha: 'new-tree' });
      }
      if (url.endsWith('/git/commits')) return response({ sha: 'new-commit' });
      if (url.endsWith('/git/refs/heads/main')) return response({});
      throw new Error('Unexpected cloud test request');
    };
    for (const [setting, enabled] of [['no', false], ['yes', true]]) {
      app.localStorage.setItem('ephone-cloud-backup-call-history', setting);
      await app.uploadToGitHubLargeData(true);
      const parts = files.map(file => ({ num: blobs.get(file.sha).part, path: file.sha }));
      const restored = await app.readCloudBackup({ type: 'multipart', parts }, async sha => blobs.get(sha));
      assert.equal(restored.localStorage.coupleDiaries_a, '[1]');
      assert.equal(restored.browserSettings['reading-display-settings'], '{"fontSize":22}');
      assert.equal(restored.apiInspectorRules[0].edits.head, 'saved rule');
      assert.equal(Object.hasOwn(restored, 'apiInspectorCalls'), enabled);
      assert.equal(Object.hasOwn(restored.chats[0], 'apiHistory'), enabled);
    }
  } finally {
    await app.db.delete();
    await inspector.delete();
  }
});
