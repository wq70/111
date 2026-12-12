// 明暗偏好和实际显示分开保存。系统变色时不改用户选择。
(() => {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const keys = ['bubble', 'text', 'wallpaper', 'styles'];
  const normalize = mode => ['dark', 'light'].includes(mode) ? mode : 'system';
  let mode = normalize(localStorage.getItem('ephone-theme'));
  let options = {};
  try { options = JSON.parse(localStorage.getItem('ephone-night-options')) || {}; } catch {}
  let initialized = false;
  let lastAppearance = '';

  function settings() {
    const result = { theme: mode };
    if (keys.some(key => options[key])) result.nightOptions = { ...options };
    return result;
  }

  function refresh() {
    const phone = document.getElementById('phone-screen');
    if (!phone) return;
    const systemDark = window.EPhoneAndroidDark ?? media.matches;
    const dark = mode === 'system' ? systemDark : mode === 'dark';
    const enabled = keys.filter(key => options[key]);
    const select = document.getElementById('theme-mode');
    if (select) select.value = mode;
    for (const input of document.querySelectorAll('[data-night]')) {
      if (input.dataset.night === 'all') {
        input.checked = enabled.length === keys.length;
        input.indeterminate = enabled.length > 0 && !input.checked;
        document.getElementById('night-summary').textContent =
          input.indeterminate ? '部分开启（' + enabled.length + '/4）' : input.checked ? '全部开启' : '全部关闭';
      } else input.checked = enabled.includes(input.dataset.night);
    }
    const signature = [dark, ...enabled].join('/');
    if (signature === lastAppearance) return;
    lastAppearance = signature;
    phone.classList.toggle('dark-mode', dark);
    document.documentElement.classList.toggle('ephone-night', dark);
    for (const key of keys) phone.classList.toggle('night-' + key, dark && enabled.includes(key));
    window.EPhonePalette.set(dark, options);
    window.dispatchEvent(new CustomEvent('ephone-theme-change', { detail: dark }));
  }

  function apply(value, flags) {
    mode = normalize(value);
    localStorage.setItem('ephone-theme', mode);
    if (flags !== undefined) {
      options = Object.fromEntries(keys.map(key => [key, flags?.[key] === true]));
      localStorage.setItem('ephone-night-options', JSON.stringify(options));
    }
    refresh();
  }

  function init() {
    if (initialized) return;
    initialized = true;
    document.getElementById('theme-mode').addEventListener('change', e => apply(e.target.value));
    for (const input of document.querySelectorAll('[data-night]')) {
      input.addEventListener('change', () => {
        const flags = { ...options };
        const key = input.dataset.night;
        for (const part of key === 'all' ? keys : [key]) flags[part] = input.checked;
        apply(mode, flags);
      });
    }
    if (media.addEventListener) media.addEventListener('change', refresh);
    else media.addListener(refresh);
    window.addEventListener('ephone-android-theme', refresh);
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    apply(mode);
  }
  window.EPhoneNight = { init, apply, settings };
  if (document.getElementById('theme-mode')) init();
})();
