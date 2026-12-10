(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const input = $('input'), output = $('output');
  const tabH2C = $('tab-h2c'), tabC2H = $('tab-c2h');
  const inLabel = $('inLabel'), outLabel = $('outLabel'), inHint = $('inHint'), outHint = $('outHint');
  const copyBtn = $('copyBtn'), copyText = $('copyText'), copyIcon = $('copyIcon');
  const stats = $('stats'), stWords = $('stWords'), stSyl = $('stSyl'), stRatio = $('stRatio');
  const toast = $('toast');

  let mode = 'h2c';

  /* ---------- horizontal scrolling + the filling progress line ---------- */
  const scroller = $('scroller');
  const fill = $('progressFill');

  function updateProgress() {
    const max = scroller.scrollWidth - scroller.clientWidth;
    const progress = max > 0 ? Math.max(0, Math.min(1, scroller.scrollLeft / max)) : 0;
    fill.style.transform = 'scaleX(' + progress + ')';
  }
  scroller.addEventListener('scroll', updateProgress, { passive: true });
  window.addEventListener('resize', updateProgress);
  updateProgress();

  // Wheel and trackpad movement always navigate the horizontal page.
  scroller.addEventListener('wheel', e => {
    if (e.ctrlKey) return;
    const editable = e.target.closest('textarea');
    if (editable && editable.scrollHeight > editable.clientHeight &&
        ((e.deltaY > 0 && editable.scrollTop + editable.clientHeight < editable.scrollHeight - 1) ||
         (e.deltaY < 0 && editable.scrollTop > 0))) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? scroller.clientWidth : 1;
    scroller.scrollLeft += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
  }, { passive: false });

  // Drag any non-interactive area with a mouse; touch swipes remain native.
  let dragging = false, startX = 0, startScroll = 0;
  scroller.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0 ||
        e.target.closest('button,textarea,input,a,[contenteditable]')) return;
    dragging = true;
    startX = e.clientX;
    startScroll = scroller.scrollLeft;
    scroller.setPointerCapture(e.pointerId);
    scroller.style.cursor = 'grabbing';
    e.preventDefault();
  });
  scroller.addEventListener('pointermove', e => {
    if (dragging) scroller.scrollLeft = startScroll + startX - e.clientX;
  });
  function endDrag() { dragging = false; scroller.style.cursor = ''; }
  scroller.addEventListener('pointerup', endDrag);
  scroller.addEventListener('pointercancel', endDrag);
  scroller.addEventListener('lostpointercapture', endDrag);
  scroller.addEventListener('dragstart', e => e.preventDefault());
  document.addEventListener('keydown', e => {
    if (e.target.closest('textarea,input,button,[contenteditable]')) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      scroller.scrollLeft += (e.key === 'ArrowRight' ? 1 : -1) * scroller.clientWidth * 0.75;
    }
  });

  const COPY = {
    h2c: {
      inLabel: 'Your message', outLabel: 'Cat translation',
      inHint: 'Type your message', outHint: '',
      placeholder: 'Type here…',
      empty: ''
    },
    c2h: {
      inLabel: 'Cat message', outLabel: 'Decoded English',
      inHint: 'Paste the message', outHint: '',
      placeholder: 'Paste here…',
      empty: ''
    }
  };

  $('dictSize').textContent = Psp.DICT_SIZE.toLocaleString('en-US');

  function translate() {
    const raw = input.value;
    const text = mode === 'h2c' ? Psp.encode(raw) : Psp.decode(raw);

    if (!text) {
      output.classList.add('empty');
      output.textContent = '';
      output.appendChild(Object.assign(document.createElement('span'), {
        className: 'placeholder', textContent: COPY[mode].empty
      }));
      stats.hidden = true;
      copyBtn.disabled = true;
      copyBtn.style.opacity = '.55';
      copyBtn.style.cursor = 'not-allowed';
      return;
    }

    copyBtn.disabled = false;
    copyBtn.style.opacity = '';
    copyBtn.style.cursor = '';
    output.classList.remove('empty');
    output.textContent = text;

    if (mode === 'h2c') {
      const s = Psp.stats(raw);
      stats.hidden = false;
      stWords.textContent = s.words.toLocaleString('en-US');
      stSyl.textContent = s.syllables.toLocaleString('en-US');
      stRatio.textContent = s.ratio.toFixed(1);
    } else {
      const words = text.trim() ? text.trim().split(/\s+/).length : 0;
      stats.hidden = false;
      stWords.textContent = words.toLocaleString('en-US');
      stSyl.textContent = Psp.syllableCount(raw).toLocaleString('en-US');
      stRatio.textContent = raw.length ? (text.length / raw.length).toFixed(1) : '0';
    }
  }

  function setMode(next) {
    if (next === mode) return;
    mode = next;
    const on = mode === 'h2c' ? tabH2C : tabC2H;
    const off = mode === 'h2c' ? tabC2H : tabH2C;
    on.setAttribute('aria-selected', 'true');
    off.setAttribute('aria-selected', 'false');

    const c = COPY[mode];
    inLabel.textContent = c.inLabel;
    outLabel.textContent = c.outLabel;
    inHint.textContent = c.inHint;
    outHint.textContent = c.outHint;
    input.placeholder = c.placeholder;
    translate();
    input.focus();
  }

  tabH2C.addEventListener('click', () => setMode('h2c'));
  tabC2H.addEventListener('click', () => setMode('c2h'));

  /* Arrow-key support for the tablist, per the ARIA authoring practices. */
  [tabH2C, tabC2H].forEach(tab => {
    tab.addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const next = tab === tabH2C ? 'c2h' : 'h2c';
      setMode(next);
      (next === 'h2c' ? tabH2C : tabC2H).focus();
    });
  });

  let raf = 0;
  input.addEventListener('input', () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(translate);
  });

  $('clearBtn').addEventListener('click', () => {
    input.value = '';
    translate();
    input.focus();
  });

  $('swapBtn').addEventListener('click', () => {
    const text = output.classList.contains('empty') ? '' : output.textContent;
    if (!text) { showToast('Nothing to swap yet'); return; }
    input.value = text;
    setMode(mode === 'h2c' ? 'c2h' : 'h2c');
    input.value = text;
    translate();
    showToast('Direction swapped');
  });

  let toastTimer = 0;
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
  }

  function flashCopied() {
    copyBtn.classList.add('copied');
    copyIcon.textContent = '[x]';
    copyText.textContent = 'Copied!';
    setTimeout(() => {
      copyBtn.classList.remove('copied');
      copyIcon.textContent = '[ ]';
      copyText.textContent = 'Copy';
    }, 1800);
  }

  /* Fallback for browsers without the async Clipboard API (and for the
     sandboxed previews, where navigator.clipboard is unavailable). */
  function legacyCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  copyBtn.addEventListener('click', async () => {
    if (output.classList.contains('empty')) return;
    const text = output.textContent;
    let ok = false;
    if (navigator.clipboard && window.isSecureContext) {
      try { await navigator.clipboard.writeText(text); ok = true; }
      catch (err) { ok = legacyCopy(text); }
    } else {
      ok = legacyCopy(text);
    }
    if (ok) { flashCopied(); showToast('Copied!'); }
    else { showToast('Copy blocked — select the text to copy manually'); }
  });

  /* Ctrl/Cmd+Enter copies without reaching for the button. */
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      copyBtn.click();
    }
  });

  translate();
})();
