// 只调整页面当前使用的样式表。保留声明原有的顺序、优先级和浅色值，
// 已有的深色规则继续参与正常层叠，不对整个页面或图片使用反色滤镜。
(() => {
  const userSheets = new Set(['global-custom-style', 'custom-bubble-style', 'preview-bubble-style']);
  const saved = new WeakMap();
  const inlineSelector = '[style*="color"],[style*="background"],#chat-messages,#settings-preview-area';
  const protectedArea = 'svg,canvas,video,iframe,[contenteditable=true],.rendered-html,.reading-content,[data-no-night]';
  let active = false;
  let options = {};

  function parse(value) {
    const rgb = value.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/);
    if (rgb) return [+rgb[1], +rgb[2], +rgb[3], +(rgb[4] ?? 1)];
    if (/^#[a-f\d]{3,8}$/i.test(value)) {
      const hex = value.length <= 5 ? value.slice(1).replace(/./g, '$&$&') : value.slice(1);
      if (hex.length === 6 || hex.length === 8) {
        const [r,g,b,a = 255] = hex.match(/../g).map(n => parseInt(n, 16));
        return [r,g,b,a / 255];
      }
    }
    if (value === 'yellow') return [255,255,0,1];
    return value === 'white' ? [255,255,255,1] : value === 'black' ? [0,0,0,1] : null;
  }

  function shade(value, role, bubble = false) {
    const parts = parse(value);
    if (!parts) return value;
    const [r,g,b,a] = parts;
    const y = .213*r + .715*g + .072*b;
    const spread = Math.max(r,g,b) - Math.min(r,g,b);
    let level, tint;
    if (role === 'surface') {
      if (y < (bubble ? 110 : 172) || (!bubble && y < 215 && spread > 115) || a < .12) return value;
      level = bubble ? 50 : y > 251 ? 30 : y > 235 ? 38 : 51;
      tint = .40;
    } else if (role === 'line') {
      if (y < 150 || spread > 80) return value;
      level = 66;
      tint = .25;
    } else {
      if (y >= 168 || a < .18) return value;
      level = 243 - y * .39;
      tint = spread > 60 ? .68 : .54;
    }
    const channels = [r,g,b].map((v,i) =>
      Math.max(0, Math.min(255, Math.round(level + (v-y)*tint + (i === 2 ? 3 : 0)))));
    return 'rgba(' + channels.join(',') + ',' + a + ')';
  }

  function roleOf(name) {
    if (name === 'background-color' || name === 'background-image') return 'surface';
    if (name === 'color' || name === '-webkit-text-fill-color' || name === 'caret-color') return 'ink';
    if (/^border-.*-color$/.test(name)) return 'line';
    if (!name.startsWith('--')) return;
    if (/border|divider|separator|line$/.test(name)) return 'line';
    if (/bg|background|surface|panel|card|paper|canvas|fill/.test(name)) return 'surface';
    if (/text|ink|label|muted|secondary|subtitle|caption|foreground|(-fg)$/.test(name)) return 'ink';
  }

  function adapt(style, selector, custom, originals) {
    if (/dark-mode|ephone-night|night-|\.dark\b|data-theme=["']dark|reading-theme-|slider::?before|slider-thumb|range-thumb/.test(selector)) return;
    const bubble = /message-bubble|voice-message-body/.test(selector);
    if (!custom && /data-theme\^=.*custom_/.test(selector)) return;
    for (const name of style) {
      const role = roleOf(name);
      if (!role) continue;
      if (custom) {
        const key = bubble && role !== 'line' ? (role === 'ink' ? 'text' : 'bubble') : 'styles';
        if (!options[key]) continue;
      }
      const value = style.getPropertyValue(name).trim();
      let result = shade(value, role, bubble);
      if (custom && bubble && role === 'ink' && !options.bubble && style.backgroundColor) {
        const rgb = parse(style.backgroundColor);
        if (rgb) result = contrastInk(rgb);
      }
      if (name === 'background-image' && value.includes('gradient(') && !value.includes('url(')) {
        result = value.replace(/rgba?\([^)]+\)|#[\da-f]{3,8}\b/gi, c => shade(c, role));
      }
      if (value === result) continue;
      const priority = style.getPropertyPriority(name);
      style.setProperty(name, result, priority);
      if (!originals.has(style)) originals.set(style, []);
      originals.get(style).push([name, value, priority]);
    }
  }

  function visit(rules, custom, originals) {
    for (const rule of rules) {
      if (rule.selectorText && rule.style) adapt(rule.style, rule.selectorText, custom, originals);
      else if (rule.cssRules && !/prefers-color-scheme/.test(rule.conditionText || '')) visit(rule.cssRules, custom, originals);
    }
  }

  function sheet(node) {
    if (!node.sheet || saved.has(node.sheet) || node.sheet.disabled || node.href?.includes('night-mode.css')) return;
    const custom = userSheets.has(node.id);
    if (custom && !options.styles && !options.text && !options.bubble) return;
    let rules;
    try { rules = node.sheet.cssRules; } catch { return; }
    const originals = new Map();
    saved.set(node.sheet, originals);
    visit(rules, custom, originals);
  }

  // 动态列表和弹窗可能带行内颜色。只标记需要补色的元素，不重写原有行内值。
  function contrastInk(rgb) {
    const [r,g,b] = rgb.map(v => v <= 10 ? v / 3294 : ((v / 255 + .055) / 1.055) ** 2.4);
    return .2126*r + .7152*g + .0722*b > .18 ? '#111113' : '#ffffff';
  }

  function customInk(el) {
    for (const role of ['user', 'ai']) {
      const raw = el.style.getPropertyValue('--custom-' + role + '-bg').trim();
      const rgb = parse(raw);
      if (!rgb) continue;
      const ink = contrastInk(rgb);
      const name = '--night-' + role + '-ink';
      if (el.style.getPropertyValue(name) !== ink) el.style.setProperty(name, ink);
    }
  }

  function inline(el) {
    const style = el.style;
    if (!style || el.closest(protectedArea)) return;
    if (el.id === 'chat-messages' || el.id === 'settings-preview-area') customInk(el);
    const ink = style.color;
    const bg = style.backgroundColor;
    const light = !!bg && shade(bg, 'surface') !== bg;
    const dim = !!ink && shade(ink, 'ink') !== ink;
    el.toggleAttribute('data-night-ink', dim);
    el.toggleAttribute('data-night-surface', light && !/url\(|gradient\(/.test(style.backgroundImage));
  }

  function scan(node) {
    if (node.nodeType !== 1) return;
    if (node.matches('style,link[rel=stylesheet]')) sheet(node);
    if (node.matches(inlineSelector)) inline(node);
    for (const child of node.querySelectorAll(inlineSelector + ',style')) {
      if (child.localName === 'style') sheet(child);
      else inline(child);
    }
  }

  const observer = new MutationObserver(records => {
    const changed = new Set();
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target.matches(inlineSelector + ',[data-night-ink],[data-night-surface]')) changed.add(record.target);
      } else if (record.target.localName === 'style') sheet(record.target);
      else for (const node of record.addedNodes) scan(node);
    }
    for (const el of changed) inline(el);
  });

  function set(dark, flags) {
    const onlyCustom = active && dark;
    if (!onlyCustom) observer.disconnect();
    const sheets = onlyCustom
      ? [...userSheets].map(id => document.getElementById(id)).filter(Boolean)
      : document.querySelectorAll('link[rel=stylesheet],style');
    if (active) {
      for (const node of sheets) {
        const originals = saved.get(node.sheet);
        if (!originals) continue;
        for (const [style, entries] of originals) {
          for (const [name, value, priority] of entries) style.setProperty(name, value, priority);
        }
        saved.delete(node.sheet);
      }
    }
    active = dark;
    options = flags;
    if (!active) return;
    for (const node of sheets) sheet(node);
    if (onlyCustom) return;
    for (const el of document.querySelectorAll(inlineSelector + ',[data-night-ink],[data-night-surface]')) inline(el);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributeFilter: ['style'] });
  }
  document.addEventListener('load', e => {
    if (active && e.target.localName === 'link' && e.target.rel === 'stylesheet') sheet(e.target);
  }, true);
  function stylePreview(doc) {
    if (!active) return;
    for (const node of doc.querySelectorAll('link[rel=stylesheet],style')) sheet(node);
    for (const el of doc.querySelectorAll(inlineSelector)) inline(el);
  }
  window.EPhonePalette = { set, stylePreview };

  // 教程、联机说明和更新日志可嵌在应用内，也能独立打开。
  const docType = document.currentScript?.dataset.documentTheme;
  if (docType) {
    const media = matchMedia('(prefers-color-scheme: dark)');
    let app;
    try {
      if (parent !== window && parent.location.origin === location.origin) app = parent;
    } catch {}
    function syncDocument() {
      const mode = localStorage.getItem('ephone-theme');
      const dark = app?.EPhoneNight
        ? app.document.documentElement.classList.contains('ephone-night')
        : mode === 'dark' || (mode !== 'light' && media.matches);
      document.documentElement.classList.toggle('dark', dark);
      document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
      const bar = document.querySelector('meta[name="theme-color"]');
      if (bar) bar.content = dark ? '#1c1c1e' : '#ffffff';
      if (docType !== 'log') set(dark, {});
    }
    syncDocument();
    media.addEventListener?.('change', syncDocument);
    window.addEventListener('storage', syncDocument);
    app?.addEventListener('ephone-theme-change', syncDocument);
    window.addEventListener('pagehide', () => app?.removeEventListener('ephone-theme-change', syncDocument));
  }
})();
