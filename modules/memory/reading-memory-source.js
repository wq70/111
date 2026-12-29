/* 阅读位置始终是页内原文偏移。只有用户确认补读时才允许扩展到尚无显示记录的页。 */
(function () {
  'use strict';

  const count = ranges => ranges.reduce((n, { start, end }) => n + end - start, 0);
  function clip(text, ranges, start = 0, end = text.length) {
    const result = [];
    for (const span of ranges) {
      let left = Math.max(start, span.start), right = Math.min(end, span.end);
      while (left < right && /\s/.test(text[left])) left++;
      while (left < right && /\s/.test(text[right - 1])) right--;
      if (left < right && left >= 0 && right <= text.length) result.push({ start: left, end: right });
    }
    return result;
  }

  // 两组有序区间相减。同一页重读和滚动产生的重叠不重复计数。
  function subtract(text, ranges, covered) {
    const result = [];
    for (const { start, end } of ranges) {
      let cursor = start;
      for (const done of covered) {
        if (done.start >= end) break;
        if (done.end <= cursor) continue;
        if (cursor < done.start) result.push({ start: cursor, end: done.start });
        cursor = done.end;
      }
      if (cursor < end) result.push({ start: cursor, end });
    }
    return clip(text, result);
  }

  function include(target, page, ranges) {
    const previous = target[page.number];
    const before = previous?.key === page.key ? previous.ranges : [];
    if (!ranges.length || !subtract(page.text, ranges, before).length) return false;
    target[page.number] = { key: page.key, ranges: ReadingPage.mergeRanges(page.text, [...before, ...ranges]) };
    return true;
  }

  function source(book, chatId) {
    const layout = window.readingBookPages(book);
    const cache = new Map();
    const cutoff = book.readingAnnotationsByChat?.[chatId]?.cutoff;
    const page = index => {
      if (!cache.has(index)) cache.set(index, layout.page(index));
      return cache.get(index);
    };
    const limit = p => cutoff?.page === p.number && cutoff.key === p.key ? cutoff.offset : p.text.length;
    const available = entry => (entry.references || []).every(ref => {
      const p = page(ref.page);
      return p.key === ref.key && ref.end <= limit(p);
    }) && Object.entries(entry.coverage || {}).every(([i, record]) => {
      const p = page(Number(i));
      return p.key === record.key && record.ranges.every(r => r.end <= limit(p));
    });
    return { page, limit, available, layout, totalPages: layout.totalPages };
  }

  function stats(src, memory) {
    const seen = {}, pending = {}, covered = {};
    let seenChars = 0, pendingChars = 0, completePages = 0;
    for (const entry of memory.retired ? [...memory.entries, memory.retired] : memory.entries) {
      if (entry.mergedInto) continue;
      for (const [i, record] of Object.entries(entry.coverage || {})) {
        const p = src.page(Number(i));
        if (p.key === record.key) include(covered, p, record.ranges);
      }
    }
    for (const [i, record] of Object.entries(memory.marks)) {
      const p = src.page(Number(i));
      if (record.key !== p.key) continue;
      const spans = clip(p.text, record.ranges, 0, src.limit(p));
      if (!spans.length) continue;
      include(seen, p, spans);
      seenChars += count(spans);
      const fresh = subtract(p.text, spans, covered[i]?.ranges || []);
      if (!fresh.length) continue;
      pendingChars += count(fresh);
      include(pending, p, fresh);
      if (!subtract(p.text, [{ start: 0, end: p.text.length }], spans).length) completePages++;
    }
    return { seen, pending, seenChars, pendingChars, completePages, seenPages: Object.keys(seen).length };
  }

  function chapterStarts(src) {
    const { layout } = src;
    const starts = [];
    if (layout.isStructuredStory) {
      layout.structuredPages.forEach((units, i) => {
        if (units[0]?.type === 'title') starts.push({ i, offset: 0 });
      });
    } else {
      const header = /^(?:[=*_—-]+\s*)?(?:第\s*[0-9零〇一二三四五六七八九十百千万两]+\s*[章回卷节部篇]|chapter\s+\d+\b|序章|终章|尾声)/i;
      layout.contentLines.forEach((line, j) => {
        if (!header.test(line.trim())) return;
        const i = Math.floor(j / layout.linesPerPage);
        starts.push({ i, offset: src.page(i).sources[j % layout.linesPerPage].start });
      });
    }
    return starts;
  }

  function completeChapter(src, progress) {
    const starts = chapterStarts(src);
    for (let k = 0; k < starts.length; k++) {
      const first = starts[k], next = starts[k + 1] || { i: src.totalPages, offset: 0 };
      const batch = {};
      let complete = true;
      for (let i = first.i; i <= next.i && i < src.totalPages; i++) {
        if (i === next.i && !next.offset) break;
        const p = src.page(i);
        const start = i === first.i ? first.offset : 0;
        const end = i === next.i ? next.offset : p.text.length;
        if (subtract(p.text, [{ start, end }], progress.seen[i]?.ranges || []).length) {
          complete = false;
          break;
        }
        include(batch, p, clip(p.text, progress.pending[i]?.ranges || [], start, end));
      }
      if (complete && Object.keys(batch).length) return batch;
    }
    return null;
  }

  function autoBatch(src, progress, config) {
    if (!progress.pendingChars) return null;
    if (config.auto === 'chapter') return completeChapter(src, progress);
    if (config.auto === 'pages' && progress.completePages >= config.threshold) {
      // 即使同时翻开下一页，也不把下一页未读完的开头算进这批。
      const batch = {};
      for (const [i, span] of Object.entries(progress.pending)) {
        const p = src.page(Number(i));
        if (!subtract(p.text, [{ start: 0, end: p.text.length }], progress.seen[i].ranges).length) batch[i] = span;
        if (Object.keys(batch).length >= config.threshold) break;
      }
      return batch;
    }
    if (config.auto === 'chars' && progress.pendingChars >= config.threshold) return progress.pending;
    return null;
  }

  function textParts(src, coverage, label) {
    return Object.entries(coverage).map(([i, record]) => {
      const p = src.page(Number(i));
      const excerpt = record.ranges.map(r => p.text.slice(r.start, r.end)).join('\n…\n');
      return '【第 ' + (p.number + 1) + ' 页 · ' + label + '】\n' + excerpt;
    });
  }

  function pageNumber(value) {
    if (/^\d+$/.test(value)) return Number(value);
    const digits = '零一二三四五六七八九';
    const units = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
    let result = 0, digit = 0;
    for (const ch of value.replace(/两/g, '二').replace(/〇/g, '零')) {
      if (ch === '万') { result = (result + digit || 1) * 10000; digit = 0; }
      else if (units[ch]) { result += (digit || 1) * units[ch]; digit = 0; }
      else if (digits.includes(ch)) digit = digit * 10 + digits.indexOf(ch);
      else return NaN;
    }
    return result + digit;
  }

  // 只建议一个明确范围，最终以用户确认的两个页码为准。
  function parseRange(instruction, totalPages) {
    const value = String(instruction).normalize('NFKC').replace(/\s+/g, '');
    const n = '([0-9零〇一二三四五六七八九十百千万两]+)';
    const interval = value.match(new RegExp('第?' + n + '页?(?:开始|起)?(?:到|至|[-—~])第?' + n + '页'));
    const prefix = value.match(new RegExp('(?:前|开头|截至第?|到第?)' + n + '页'));
    const single = value.match(new RegExp('第' + n + '页'));
    if (!interval && !prefix && !single) return null;
    // 多个不连续的范围不能猜成连续阅读，也不能擅自只取第一段。
    const rest = value.replace((interval || prefix || single)[0], '');
    if (new RegExp(n + '页|第' + n + '(?:、|和|及|,|，)').test(rest)) return null;
    const from = interval ? pageNumber(interval[1]) : prefix ? 1 : pageNumber(single[1]);
    const to = interval ? pageNumber(interval[2]) : prefix ? pageNumber(prefix[1]) : from;
    return from >= 1 && from <= to && to <= totalPages ? { from, to } : null;
  }

  window.ReadingMemorySource = { source, stats, chapterStarts, autoBatch, textParts, include, clip, subtract, parseRange };
})();
