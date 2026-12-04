/* Teleprompter video recorder - plain JS, no dependencies. */
(function () {
  'use strict';

  // ---------- Settings (persisted in localStorage) ----------
  var KEYS = { script: 'tp.script', speed: 'tp.speed', size: 'tp.size', facing: 'tp.facing' };
  var DEFAULT_SCRIPT =
    'Welcome! Paste your own script on the first screen.\n\n' +
    'Tap the red button. After a 3-2-1 countdown, recording starts and this text begins to scroll.\n\n' +
    'Tap the text to pause or resume scrolling. Recording keeps going.\n\n' +
    'Tap Stop when you are done, then Save video.';

  function load(key, fallback) {
    try { var v = localStorage.getItem(key); return v === null ? fallback : v; } catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, String(value)); } catch (e) { /* private mode / full */ }
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

  var state = {
    speed: clamp(parseInt(load(KEYS.speed, '4'), 10) || 4, 1, 20),
    size: clamp(parseInt(load(KEYS.size, '40'), 10) || 40, 20, 72),
    facing: load(KEYS.facing, 'user') === 'environment' ? 'environment' : 'user'
  };

  // ---------- Elements ----------
  function $(id) { return document.getElementById(id); }
  var screens = { script: $('screen-script'), record: $('screen-record'), result: $('screen-result') };
  var el = {
    script: $('script'), stats: $('script-stats'),
    speed: $('speed'), speedVal: $('speed-val'), size: $('size'), sizeVal: $('size-val'),
    segBtns: document.querySelectorAll('.seg-btn'),
    goRecord: $('go-record'),
    preview: $('preview'), prompter: $('prompter'), prompterText: $('prompter-text'),
    paused: $('paused-badge'), countdown: $('countdown'),
    recStatus: $('rec-status'), recTime: $('rec-time'),
    camMsg: $('cam-message'), camMsgText: $('cam-message-text'), camRetry: $('cam-retry'), camBack: $('cam-back'),
    btnBack: $('btn-back'), btnRecord: $('btn-record'), btnStop: $('btn-stop'), btnSwitch: $('btn-switch'),
    speedDown: $('speed-down'), speedUp: $('speed-up'), speedLive: $('speed-live'),
    playback: $('playback'), resultInfo: $('result-info'),
    btnSave: $('btn-save'), download: $('download-link'), btnAgain: $('btn-again'), btnEdit: $('btn-edit'),
    saveMsg: $('save-msg')
  };

  // ---------- Script screen ----------
  el.script.value = load(KEYS.script, DEFAULT_SCRIPT);
  function updateStats() {
    var words = el.script.value.trim() ? el.script.value.trim().split(/\s+/).length : 0;
    el.stats.textContent = words + (words === 1 ? ' word' : ' words');
  }
  updateStats();
  var saveTimer = null;
  el.script.addEventListener('input', function () {
    updateStats();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { save(KEYS.script, el.script.value); }, 300);
  });
  el.script.addEventListener('blur', function () { save(KEYS.script, el.script.value); });

  function renderSettings() {
    el.speed.value = state.speed;
    el.speedVal.textContent = state.speed;
    el.speedLive.textContent = 'Speed ' + state.speed;
    el.size.value = state.size;
    el.sizeVal.textContent = state.size + 'px';
    el.prompterText.style.fontSize = state.size + 'px';
    for (var i = 0; i < el.segBtns.length; i++) {
      var b = el.segBtns[i];
      var on = b.getAttribute('data-facing') === state.facing;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }
  function setSpeed(v) { state.speed = clamp(v, 1, 20); save(KEYS.speed, state.speed); renderSettings(); }
  el.speed.addEventListener('input', function () { setSpeed(parseInt(el.speed.value, 10)); });
  el.size.addEventListener('input', function () {
    state.size = clamp(parseInt(el.size.value, 10), 20, 72); save(KEYS.size, state.size); renderSettings();
  });
  for (var i = 0; i < el.segBtns.length; i++) {
    el.segBtns[i].addEventListener('click', function (e) {
      state.facing = e.currentTarget.getAttribute('data-facing'); save(KEYS.facing, state.facing); renderSettings();
    });
  }
  renderSettings();

  function show(name) {
    Object.keys(screens).forEach(function (k) { screens[k].classList.toggle('active', k === name); });
  }

  // ---------- Camera ----------
  var stream = null;
  var cameraBusy = false;

  function stopStream() {
    if (stream) {
      stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
    }
    stream = null;
    el.preview.srcObject = null;
  }

  function showCamError(text) {
    el.camMsgText.textContent = text;
    el.camMsg.classList.remove('hidden');
    el.btnRecord.disabled = true;
  }
  function hideCamError() { el.camMsg.classList.add('hidden'); }

  function explainError(err) {
    var name = err && err.name;
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      return 'Camera or microphone access was blocked.\n\n' +
        'On iPhone: open the Settings app > Safari > Camera and Microphone, choose "Ask" or "Allow". ' +
        'Or in Safari tap "aA" in the address bar > Website Settings and allow Camera and Microphone. ' +
        'Then come back and tap Try again.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No camera or microphone was found on this device.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
      return 'The camera is busy. Close other apps that use the camera (for example FaceTime or the Camera app), then tap Try again.';
    }
    return 'Could not start the camera' + (err && err.message ? ': ' + err.message : '.') + '\n\nTap Try again.';
  }

  function insecureMessage() {
    if (!window.isSecureContext) {
      return 'The camera only works on a secure (https://) page.\n\n' +
        'This page was opened over plain http. Open it from your https:// address (for example your GitHub Pages link).';
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return 'This browser cannot use the camera. On iPhone, please use Safari (iOS 14.3 or newer).';
    }
    return null;
  }

  function videoConstraints(facing, detailed) {
    var v = { facingMode: { ideal: facing } };
    if (detailed) {
      var portrait = window.innerHeight >= window.innerWidth;
      v.width = { ideal: portrait ? 1080 : 1920 };
      v.height = { ideal: portrait ? 1920 : 1080 };
      v.frameRate = { ideal: 30 };
    }
    return v;
  }

  function getMedia(facing) {
    var md = navigator.mediaDevices;
    // Try progressively simpler requests so we never fail just because a resolution is unavailable.
    return md.getUserMedia({ video: videoConstraints(facing, true), audio: true })
      .catch(function (err) {
        if (err && (err.name === 'OverconstrainedError' || err.name === 'ConstraintNotSatisfiedError' || err.name === 'TypeError')) {
          return md.getUserMedia({ video: videoConstraints(facing, false), audio: true });
        }
        throw err;
      });
  }

  function startCamera() {
    if (cameraBusy) return Promise.resolve();
    hideCamError();
    var bad = insecureMessage();
    if (bad) { showCamError(bad); return Promise.resolve(); }
    cameraBusy = true;
    el.btnRecord.disabled = true;
    el.btnSwitch.disabled = true;
    stopStream();
    return getMedia(state.facing).then(function (s) {
      // User may have left the record screen while we were waiting for permission.
      if (!screens.record.classList.contains('active')) {
        s.getTracks().forEach(function (t) { t.stop(); });
        return;
      }
      stream = s;
      var vt = s.getVideoTracks()[0];
      var settings = vt && vt.getSettings ? vt.getSettings() : {};
      var actualFacing = settings.facingMode || state.facing;
      // Mirror the PREVIEW only for the front camera. The recorded stream is never mirrored.
      el.preview.classList.toggle('mirrored', actualFacing === 'user');
      el.preview.srcObject = s;
      var p = el.preview.play();
      if (p && p.catch) p.catch(function () {});
      el.btnRecord.disabled = false;
      if (!s.getAudioTracks().length) {
        el.speedLive.textContent = 'No microphone';
      }
    }).catch(function (err) {
      console.warn('getUserMedia failed', err);
      showCamError(explainError(err));
    }).then(function () {
      cameraBusy = false;
      el.btnSwitch.disabled = isRecording() || counting;
    });
  }

  // ---------- Prompter scrolling ----------
  var scroll = { pos: 0, running: false, paused: false, last: 0, raf: 0 };

  function pxPerSecond() { return state.speed * state.size * 0.25; }

  function setPos(p) {
    scroll.pos = p;
    el.prompterText.style.transform = 'translate3d(0,' + (-p).toFixed(2) + 'px,0)';
  }

  function maxPos() {
    var textH = el.prompterText.scrollHeight - parseFloat(getComputedStyle(el.prompterText).paddingBottom || 0);
    return Math.max(0, textH - el.prompter.clientHeight * 0.3);
  }

  function frame(now) {
    if (!scroll.running) return;
    var dt = scroll.last ? Math.min(0.1, (now - scroll.last) / 1000) : 0;
    scroll.last = now;
    if (!scroll.paused) {
      var mp = maxPos();
      if (scroll.pos < mp) setPos(Math.min(mp, scroll.pos + pxPerSecond() * dt));
    }
    if (isRecording()) updateTimer();
    scroll.raf = requestAnimationFrame(frame);
  }
  function startScroll() {
    scroll.running = true; scroll.paused = false; scroll.last = 0;
    el.paused.classList.add('hidden');
    cancelAnimationFrame(scroll.raf);
    scroll.raf = requestAnimationFrame(frame);
  }
  function stopScroll() {
    scroll.running = false;
    cancelAnimationFrame(scroll.raf);
  }
  function togglePause() {
    if (!scroll.running) return;
    scroll.paused = !scroll.paused;
    scroll.last = 0;
    el.paused.classList.toggle('hidden', !scroll.paused);
  }
  el.prompter.addEventListener('click', togglePause);

  el.speedDown.addEventListener('click', function () { setSpeed(state.speed - 1); });
  el.speedUp.addEventListener('click', function () { setSpeed(state.speed + 1); });

  // ---------- Recording ----------
  var recorder = null;
  var chunks = [];
  var recMime = '';
  var recStart = 0;
  var counting = false;
  var countTimer = null;
  var wakeLock = null;
  var result = { url: '', file: null };

  function isRecording() { return !!recorder && recorder.state !== 'inactive'; }

  function pickMime() {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
    var list = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1,mp4a',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ];
    for (var i = 0; i < list.length; i++) {
      try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) {}
    }
    return '';
  }

  function fmtTime(ms) {
    var s = Math.floor(ms / 1000);
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }
  function updateTimer() { el.recTime.textContent = fmtTime(performance.now() - recStart); }

  function setRecordingUI(mode) {
    // mode: 'idle' | 'counting' | 'recording'
    el.btnRecord.classList.toggle('hidden', mode !== 'idle');
    el.btnStop.classList.toggle('hidden', mode === 'idle');
    el.btnStop.disabled = false;
    el.recStatus.classList.toggle('hidden', mode !== 'recording');
    el.btnSwitch.disabled = mode !== 'idle';
    el.btnBack.disabled = mode !== 'idle';
    el.btnSwitch.style.visibility = mode === 'idle' ? 'visible' : 'hidden';
    el.btnBack.style.visibility = mode === 'idle' ? 'visible' : 'hidden';
  }

  function requestWakeLock() {
    try {
      if (navigator.wakeLock && navigator.wakeLock.request) {
        navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; }).catch(function () {});
      }
    } catch (e) {}
  }
  function releaseWakeLock() {
    try { if (wakeLock) wakeLock.release(); } catch (e) {}
    wakeLock = null;
  }

  function beginCountdown() {
    if (!stream || counting || isRecording()) return;
    if (!window.MediaRecorder) {
      showCamError('Video recording is not supported in this browser. On iPhone, please update to iOS 14.3 or newer and use Safari.');
      return;
    }
    counting = true;
    setPos(0);
    setRecordingUI('counting');
    requestWakeLock();
    var n = 3;
    el.countdown.textContent = n;
    el.countdown.classList.remove('hidden');
    countTimer = setInterval(function () {
      n -= 1;
      if (n > 0) { el.countdown.textContent = n; return; }
      clearInterval(countTimer); countTimer = null;
      el.countdown.classList.add('hidden');
      counting = false;
      startRecording();
    }, 1000);
  }

  function cancelCountdown() {
    if (countTimer) clearInterval(countTimer);
    countTimer = null;
    counting = false;
    el.countdown.classList.add('hidden');
  }

  function startRecording() {
    if (!stream) { setRecordingUI('idle'); return; }
    chunks = [];
    var mime = pickMime();
    try {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch (e) {
      try { recorder = new MediaRecorder(stream); mime = ''; } catch (e2) {
        console.error(e2);
        setRecordingUI('idle');
        showCamError('Could not start recording: ' + (e2.message || e2.name || 'unknown error'));
        return;
      }
    }
    recMime = recorder.mimeType || mime || 'video/mp4';
    recorder.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onstop = onRecorderStop;
    recorder.onerror = function (e) { console.warn('MediaRecorder error', e.error || e); };
    try {
      recorder.start(1000);
    } catch (e) {
      console.error(e);
      recorder = null;
      setRecordingUI('idle');
      showCamError('Could not start recording: ' + (e.message || e.name || 'unknown error'));
      return;
    }
    recStart = performance.now();
    el.recTime.textContent = '0:00';
    setRecordingUI('recording');
    startScroll();
  }

  function stopRecording() {
    if (counting) { cancelCountdown(); setRecordingUI('idle'); releaseWakeLock(); return; }
    if (!isRecording()) return;
    el.btnStop.disabled = true;
    stopScroll();
    try { recorder.stop(); } catch (e) { onRecorderStop(); }
  }

  function extFor(mime) { return /mp4/i.test(mime) ? 'mp4' : (/quicktime/i.test(mime) ? 'mov' : 'webm'); }

  function onRecorderStop() {
    var rec = recorder;
    recorder = null;
    releaseWakeLock();
    setRecordingUI('idle');
    var baseType = (recMime || (rec && rec.mimeType) || 'video/mp4').split(';')[0];
    var blob = new Blob(chunks, { type: baseType });
    chunks = [];
    stopStream(); // release camera while reviewing
    if (!blob.size) {
      show('record');
      startCamera().then(function () {
        showCamError('The recording came out empty. Please try again.');
      });
      return;
    }
    var d = new Date();
    function p2(n) { return ('0' + n).slice(-2); }
    var name = 'teleprompter-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' +
      p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds()) + '.' + extFor(baseType);
    if (result.url) URL.revokeObjectURL(result.url);
    result.url = URL.createObjectURL(blob);
    try { result.file = new File([blob], name, { type: baseType }); }
    catch (e) { result.file = blob; result.file.name = name; }
    result.blob = blob;
    result.name = name;

    el.playback.src = result.url;
    el.download.href = result.url;
    el.download.setAttribute('download', name);
    el.resultInfo.textContent = name + ' - ' + (blob.size / 1048576).toFixed(1) + ' MB';
    el.saveMsg.textContent = '';
    el.btnSave.classList.toggle('hidden', !canShareFile());
    show('result');
    // Expose for automated tests / debugging.
    window.__lastRecording = { size: blob.size, type: baseType, name: name };
  }

  function canShareFile() {
    try {
      return !!(result.file && navigator.canShare && navigator.share && navigator.canShare({ files: [result.file] }));
    } catch (e) { return false; }
  }

  // ---------- Result actions ----------
  el.btnSave.addEventListener('click', function () {
    if (!result.file) return;
    if (!canShareFile()) { el.download.click(); return; }
    // Call share() directly in the tap handler (no awaits before it) so iOS accepts the gesture.
    navigator.share({ files: [result.file] }).then(function () {
      el.saveMsg.textContent = 'Done. If you chose "Save Video", it is in your Photos app.';
    }).catch(function (err) {
      if (err && err.name === 'AbortError') { el.saveMsg.textContent = ''; return; }
      el.saveMsg.textContent = 'Sharing failed. Use "Download file" instead.';
    });
  });

  function cleanupResult() {
    el.playback.pause();
    el.playback.removeAttribute('src');
    el.playback.load();
  }

  el.btnAgain.addEventListener('click', function () { cleanupResult(); openRecord(); });
  el.btnEdit.addEventListener('click', function () { cleanupResult(); show('script'); });

  // ---------- Navigation ----------
  function openRecord() {
    save(KEYS.script, el.script.value);
    var text = el.script.value.trim() ? el.script.value : DEFAULT_SCRIPT;
    el.prompterText.textContent = text;
    setPos(0);
    el.paused.classList.add('hidden');
    setRecordingUI('idle');
    el.btnRecord.disabled = true;
    show('record');
    startCamera();
  }
  function leaveRecord() {
    if (isRecording() || counting) return;
    stopScroll();
    stopStream();
    hideCamError();
    show('script');
  }

  el.goRecord.addEventListener('click', openRecord);
  el.btnBack.addEventListener('click', leaveRecord);
  el.camBack.addEventListener('click', function () { cancelCountdown(); leaveRecord(); });
  el.camRetry.addEventListener('click', function () { startCamera(); });
  el.btnRecord.addEventListener('click', beginCountdown);
  el.btnStop.addEventListener('click', stopRecording);
  el.btnSwitch.addEventListener('click', function () {
    if (isRecording() || counting || cameraBusy) return;
    state.facing = state.facing === 'user' ? 'environment' : 'user';
    save(KEYS.facing, state.facing);
    renderSettings();
    startCamera();
  });

  // If the app goes to the background, iOS cuts off the camera. Finish the recording cleanly.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (isRecording()) stopRecording();
      else if (counting) { cancelCountdown(); setRecordingUI('idle'); }
      if (!isRecording() && screens.record.classList.contains('active')) stopStream();
    } else if (screens.record.classList.contains('active') && !stream && !isRecording()) {
      startCamera();
    }
  });
  window.addEventListener('pagehide', function () { if (!isRecording()) stopStream(); });

  // ---------- Service worker ----------
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('SW registration failed', e); });
    });
  }
})();
