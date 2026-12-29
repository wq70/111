/* 只读取美化内容。文件名和压缩包内的路径不用于写文件。 */
(() => {
  'use strict';
  const extensions = ['css', 'txt', 'json', 'docx', 'md', 'html', 'htm', 'zip', 'rar', '7z', 'gz'];
  const ext = name => name.split('.').pop().toLowerCase();
  const stem = name => name.split(/[\\/]/).pop().replace(/\.[^.]+$/, '').trim();
  const MAX_BYTES = 32 * 1024 * 1024;
  const MAX_FILES = 500;
  const tooLarge = '文件过大或内容太多，请分批导入。';

  // 独立线程解压，按条目检查大小，超时或读取完成后整个线程释放。
  async function archiveWorker() {
    self.onmessage = async ({ data: { file, word, limit, count } }) => {
      try {
        const api = await libarchive({
          wasmBinary: Uint8Array.from(atob(binary), c => c.charCodeAt(0)),
          locateFile: name => name
        });
        const call = (name, result = 'number', params = ['number']) => api.cwrap(name, result, params);
        const open = call('archive_open', 'number', ['number', 'number', 'string', 'string']);
        const next = call('get_next_entry');
        const skip = call('archive_read_data_skip');
        const sizeOf = call('archive_entry_size');
        const pathOf = call('archive_entry_pathname', 'string');
        const encrypted = call('archive_entry_is_encrypted');
        const typeOf = call('archive_entry_filetype');
        const read = call('get_filedata', 'number', ['number', 'number']);
        const bytes = new Uint8Array(await file.arrayBuffer());
        const ptr = call('malloc')(bytes.length);
        if (!ptr) throw Error();
        api.HEAPU8.set(bytes, ptr);
        const archive = open(ptr, bytes.length, null, 'en_US.UTF-8');
        if (!archive) throw Error();
        const entries = [];
        let entry, total = 0, seen = 0;
        while ((entry = next(archive))) {
          const path = pathOf(entry) || '';
          const size = Number(sizeOf(entry));
          total += size;
          if (++seen > 2500 || !Number.isSafeInteger(size) || size < 0 || total > limit)
            throw Error('解压后的内容太大，请拆分压缩包。');
          const wanted = word ? path === 'word/document.xml'
            : /\.(css|txt|json|docx|md|html?|gz)$/i.test(path) && !/(^|\/)(__MACOSX\/|\._)/.test(path);
          if (typeOf(entry) !== 32768 || !wanted || !size) {
            skip(archive);
            continue;
          }
          if (entries.length >= count) throw Error('压缩包内的文件过多，请分批导入。');
          if (encrypted(entry) > 0) throw Error('请先在设备上解密压缩包。');
          const address = read(archive, size);
          if (address <= 0 || address + size > api.HEAPU8.length) throw Error();
          entries.push({ path, bytes: api.HEAPU8.slice(address, address + size) });
          api._free(address);
        }
        self.postMessage({ entries }, entries.map(item => item.bytes.buffer));
      } catch (error) {
        self.postMessage({ error: error.message || '压缩包已损坏、加密或格式不支持。' });
      }
    };
  }

  async function extract(file, word, budget) {
    const src = new Blob([...window.EPhoneArchiveSource(), '(', archiveWorker.toString(), ')()'], { type:'text/javascript' });
    const url = URL.createObjectURL(src);
    let worker, timer;
    try {
      return await new Promise((resolve, reject) => {
        worker = new Worker(url);
        timer = setTimeout(() => reject(Error('解压时间过长，请拆分压缩包。')), 20000);
        worker.onerror = () => reject(Error('无法启动解压工具。'));
        worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data.entries);
        worker.postMessage({ file, word, limit: budget.bytes, count: word ? 1 : budget.files });
      });
    } finally {
      clearTimeout(timer);
      worker?.terminate();
      URL.revokeObjectURL(url);
    }
  }

  function decode(bytes) {
    const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
      : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
    try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); }
    catch { return new TextDecoder('gb18030').decode(bytes); }
  }

  async function unzipGzip(file, limit) {
    const chunks = [];
    if (window.DecompressionStream) {
      const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if ((limit -= value.length) < 0) throw Error(tooLarge);
          chunks.push(value);
        }
      } finally { await reader.cancel(); }
    } else {
      if (!window.pako) throw Error('此浏览器无法读取 GZ 压缩文件。');
      const stream = new pako.Inflate();
      stream.onData = chunk => {
        if ((limit -= chunk.length) < 0) throw Error(tooLarge);
        chunks.push(chunk);
      };
      stream.push(new Uint8Array(await file.arrayBuffer()), true);
      if (stream.err) throw Error('压缩文件已损坏。');
    }
    return new Blob(chunks);
  }

  function wordText(bytes) {
    const xml = decode(bytes);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('文档格式不支持。');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    return Array.from(doc.getElementsByTagNameNS('*', 'p'), p =>
      Array.from(p.getElementsByTagNameNS('*', 't'), node => node.textContent).join('')
    ).join('\n');
  }

  // 使用浏览器的样式解析器检查，导入阶段不挂到页面上。
  function hasStyles(css) {
    if (typeof css !== 'string' || !css.trim()) return false;
    const sheet = new CSSStyleSheet();
    try { sheet.replaceSync(css); } catch { return false; }
    return Array.from(sheet.cssRules).some(rule =>
      (rule.style?.length || rule.cssRules?.length || rule.type === CSSRule.KEYFRAMES_RULE));
  }

  function htmlStyles(text) {
    const template = document.createElement('template');
    template.innerHTML = text;
    return Array.from(template.content.querySelectorAll('style'), el => el.textContent).join('\n');
  }

  function parse(text, name, kind, type, add) {
    text = text.trim();
    const chat = type === 'bubble_theme';
    const save = (title, css, base = 'default') => {
      if (!hasStyles(css)) return false;
      const presetName = typeof title === 'string' && title.trim() || name || '未命名美化';
      const theme = Array.from(document.getElementsByName('theme-select')).some(el => el.value === base) ? base : 'default';
      add({ type, name: presetName, value: chat ? { base: theme, custom: css.trim() } : css.trim() });
      return true;
    };
    if (kind === 'html' || kind === 'htm') return save(name, htmlStyles(text));
    if (kind === 'md' || kind === 'txt' || kind === 'docx') {
      const blocks = Array.from(text.matchAll(/^\s*~{3}css\s*\n([\s\S]*?)^~{3}|^\s*\x60{3}css\s*\n([\s\S]*?)^\s*\x60{3}/gim));
      if (blocks.length) text = blocks.map(block => block[1] || block[2]).join('\n');
      else if (/<style[\s>]/i.test(text)) return save(name, htmlStyles(text));
    }
    let data;
    if (kind === 'json' || /^[\[{]/.test(text)) {
      try { data = JSON.parse(text); }
      catch { if (kind === 'json') throw Error('配置文件格式有误。'); }
    }
    if (data === undefined) return save(name, text);
    const records = Array.isArray(data) ? data : data?.appearancePresets ?? data?.presets ?? [data];
    if (!Array.isArray(records)) return false;
    let found = false;
    for (const item of records) {
      if (item?.type === (chat ? 'global_css' : 'bubble_theme')) continue;
      const value = item?.value ?? item;
      const css = typeof value === 'string' ? value
        : value?.css ?? (chat ? value?.custom ?? value?.customCss : value?.globalCss);
      if (save(item?.name, css, value?.base ?? value?.theme)) found = true;
    }
    return found;
  }

  async function read(files, type) {
    const budget = { bytes: MAX_BYTES, files: MAX_FILES };
    const records = [], problems = [];
    let remaining = MAX_BYTES;
    function add(record) {
      remaining -= (record.value.custom ?? record.value).length;
      if (records.length >= MAX_FILES || remaining < 0) throw Error(tooLarge);
      records.push(record);
    }
    async function visit(file, name) {
      try {
        if (file.size > MAX_BYTES || budget.bytes <= 0 || budget.files <= 0) throw Error(tooLarge);
        let kind = ext(name);
        if (!extensions.includes(kind)) throw Error('暂不支持此文件格式。');
        if (['zip', 'rar', '7z'].includes(kind)) {
          const entries = await extract(file, false, budget);
          if (!entries.length) throw Error('没有可读取的美化文件，请检查压缩包是否加密或损坏。');
          for (const entry of entries) await visit(new Blob([entry.bytes]), name + '/' + entry.path);
          return;
        }
        if (kind === 'gz') {
          file = await unzipGzip(file, budget.bytes);
          name = name.slice(0, -3);
          kind = extensions.includes(ext(name)) ? ext(name) : 'txt';
          if (!extensions.includes(ext(name))) name += '.txt';
        }
        budget.files--;
        let text;
        if (kind === 'docx') {
          const [entry] = await extract(file, true, budget);
          if (!entry) throw Error('没有找到文档正文。');
          budget.bytes -= entry.bytes.length;
          text = wordText(entry.bytes);
        } else {
          if ((budget.bytes -= file.size) < 0) throw Error(tooLarge);
          text = decode(await file.arrayBuffer());
        }
        if (!parse(text, stem(name), kind, type, add)) throw Error('没有找到适用于这里的美化代码。');
      } catch (error) {
        problems.push(name + ' · ' + error.message);
      }
    }
    for (const file of files) await visit(file, file.name);
    return { records, problems };
  }

  window.BeautyImport = { read, accept: extensions.map(value => '.' + value).join(',') };
})();
