/* Teleprompter video recorder - plain JS, no dependencies. */
(function () {
  'use strict';

  // ---------- Settings (persisted in localStorage) ----------
  var KEYS = { script: 'tp.script', speed: 'tp.speed', size: 'tp.size', facing: 'tp.facing', mirror: 'tp.mirror',
    forceCanvas: 'tp.forceCanvas', noCanvas: 'tp.noCanvas' };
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
    facing: load(KEYS.facing, 'user') === 'environment' ? 'environment' : 'user',
    mirror: load(KEYS.mirror, '1') !== '0'
  };

  // ---------- Elements ----------
  function $(id) { return document.getElementById(id); }
  var screens = { script: $('screen-script'), record: $('screen-record'), result: $('screen-result') };
  var el = {
    script: $('script'), stats: $('script-stats'),
    speed: $('speed'), speedVal: $('speed-val'), size: $('size'), sizeVal: $('size-val'),
    segBtns: document.querySelectorAll('[data-facing]'), mirBtns: document.querySelectorAll('[data-mirror]'),
    stage: $('stage'), canvas: $('rec-canvas'),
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
    for (var j = 0; j < el.mirBtns.length; j++) {
      var m = el.mirBtns[j];
      var mOn = (m.getAttribute('data-mirror') === '1') === state.mirror;
      m.classList.toggle('on', mOn);
      m.setAttribute('aria-pressed', mOn ? 'true' : 'false');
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
  for (var k = 0; k < el.mirBtns.length; k++) {
    el.mirBtns[k].addEventListener('click', function (e) {
      state.mirror = e.currentTarget.getAttribute('data-mirror') === '1'; save(KEYS.mirror, state.mirror ? '1' : '0'); renderSettings();
    });
  }
  renderSettings();

  function show(name) {
    Object.keys(screens).forEach(function (k) { screens[k].classList.toggle('active', k === name); });
  }

  // ---------- Camera ----------
  var stream = null;
  var cameraBusy = false;
  var camToken = 0;      // changes each time the camera is opened or closed
  var geo = null;        // shape of the saved video for the open camera

  function stopStream() {
    camToken++;
    if (stream) {
      stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
    }
    stream = null;
    geo = null;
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

  function screenPortrait() { return window.innerHeight >= window.innerWidth; }
  function stopTracks(s) { s.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); }
  function canvasOK() {
    return !!(el.canvas.captureStream && el.canvas.getContext) && load(KEYS.noCanvas, '0') !== '1';
  }

  function openStream(facing, dims) {
    var v = { facingMode: { ideal: facing } };
    if (dims) { v.width = { ideal: dims[0] }; v.height = { ideal: dims[1] }; v.frameRate = { ideal: 30 }; }
    return navigator.mediaDevices.getUserMedia({ video: v, audio: true });
  }

  // Show the stream in the preview and wait until the real picture size is known.
  // The size of the drawn picture is the only reliable value on iPhone.
  function attach(s) {
    return new Promise(function (resolve) {
      var v = el.preview, done = false, poll = 0, timer = 0;
      function fin() {
        if (done) return; done = true;
        clearInterval(poll); clearTimeout(timer);
        resolve({ w: v.videoWidth, h: v.videoHeight });
      }
      v.srcObject = s;
      var p = v.play();
      if (p && p.catch) p.catch(function () {});
      poll = setInterval(function () { if (v.videoWidth && v.videoHeight && v.readyState >= 2) fin(); }, 50);
      timer = setTimeout(fin, 4000);
    });
  }

  function fitsScreen(d) { return d.w === d.h || (d.h > d.w) === screenPortrait(); }

  // iPhone gives an upright portrait picture when the request uses landscape numbers (1920x1080),
  // and a wrong landscape picture when the request uses portrait numbers. Other browsers do the
  // opposite. So: try, look at the real picture, and try the other way if the shape is wrong.
  function acquire(facing, token) {
    var tries = [[1920, 1080], [1080, 1920], null];
    var i = 0;
    function attempt(dims) {
      return openStream(facing, dims).then(function (s) {
        if (token !== camToken) { stopTracks(s); return null; }
        return attach(s).then(function (d) {
          if (token !== camToken) { stopTracks(s); return null; }
          return { s: s, d: d };
        });
      });
    }
    function next() {
      var dims = tries[i++];
      var last = i >= tries.length;
      return attempt(dims).then(function (r) {
        if (!r) return null;
        var good = r.d.w > 0 && fitsScreen(r.d) && (dims || Math.max(r.d.w, r.d.h) >= 1280);
        if (good) return r;
        stopTracks(r.s);
        el.preview.srcObject = null;
        // Nothing fits: use the best quality request. The recorder then crops the picture.
        return last ? attempt(tries[0]) : next();
      }, function (err) {
        var soft = err && (err.name === 'OverconstrainedError' || err.name === 'ConstraintNotSatisfiedError' || err.name === 'TypeError');
        if (soft && !last) return next();
        throw err;
      });
    }
    return next();
  }

  function even(n) { return Math.max(2, Math.round(n / 2) * 2); }

  // Work out the shape of the saved video. The preview box gets the same shape.
  function computeGeo(d, facing) {
    var w = d.w || 1080, h = d.h || 1920;
    var portrait = screenPortrait();
    var match = fitsScreen({ w: w, h: h });
    var crop = { sx: 0, sy: 0, sw: w, sh: h };
    if (!match) {
      var ar = portrait ? 9 / 16 : 16 / 9;
      if (w / h > ar) { crop.sw = Math.round(h * ar); crop.sx = Math.round((w - crop.sw) / 2); }
      else { crop.sh = Math.round(w / ar); crop.sy = Math.round((h - crop.sh) / 2); }
    }
    var scale = Math.min(1, 1920 / Math.max(crop.sw, crop.sh));
    var ok = canvasOK();
    var mirror = ok && state.mirror && facing === 'user';
    return {
      crop: crop, outW: even(crop.sw * scale), outH: even(crop.sh * scale),
      portrait: portrait, match: match, mirror: mirror,
      useCanvas: ok && (mirror || !match || load(KEYS.forceCanvas, '0') === '1')
    };
  }

  function layoutStage() {
    var ar = geo ? geo.outW / geo.outH : (screenPortrait() ? 9 / 16 : 16 / 9);
    var W = window.innerWidth, H = window.innerHeight;
    var w = Math.min(W, H * ar);
    el.stage.style.width = Math.round(w) + 'px';
    el.stage.style.height = Math.round(w / ar) + 'px';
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
    var token = camToken;
    return acquire(state.facing, token).then(function (r) {
      if (!r) return;
      // User may have left the record screen while we were waiting for permission.
      if (!screens.record.classList.contains('active')) { stopTracks(r.s); return; }
      stream = r.s;
      var vt = stream.getVideoTracks()[0];
      var settings = vt && vt.getSettings ? vt.getSettings() : {};
      var actualFacing = settings.facingMode || state.facing;
      geo = computeGeo(r.d, actualFacing);
      // The saved video is mirrored exactly when the preview is mirrored.
      el.preview.classList.toggle('mirrored', geo.mirror);
      layoutStage();
      el.btnRecord.disabled = false;
      el.speedLive.textContent = stream.getAudioTracks().length ? 'Speed ' + state.speed : 'No microphone';
      window.__cam = { w: r.d.w, h: r.d.h, outW: geo.outW, outH: geo.outH, mirror: geo.mirror, useCanvas: geo.useCanvas, match: geo.match };
    }).catch(function (err) {
      console.warn('getUserMedia failed', err);
      showCamError(explainError(err));
    }).then(function () {
      cameraBusy = false;
      el.btnSwitch.disabled = isRecording() || counting;
    });
  }

  // Phone turned: open the camera again so that the picture shape is correct.
  window.addEventListener('resize', function () {
    if (!screens.record.classList.contains('active')) return;
    if (geo && geo.portrait !== screenPortrait() && stream && !isRecording() && !counting) { startCamera(); return; }
    layoutStage();
  });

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
    if (!scroll.paused && !drag.moved) {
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
  // Drag the text up or down to move it by hand. A tap (no movement) pauses or resumes.
  var drag = { active: false, moved: false, startY: 0, startPos: 0, justDragged: false };
  el.prompter.addEventListener('pointerdown', function (e) {
    drag.active = true; drag.moved = false; drag.justDragged = false;
    drag.startY = e.clientY; drag.startPos = scroll.pos;
    try { el.prompter.setPointerCapture(e.pointerId); } catch (err) {}
  });
  el.prompter.addEventListener('pointermove', function (e) {
    if (!drag.active) return;
    var dy = e.clientY - drag.startY;
    if (!drag.moved && Math.abs(dy) > 8) drag.moved = true;
    if (drag.moved) { setPos(clamp(drag.startPos - dy, 0, maxPos())); e.preventDefault(); }
  });
  function endDrag() {
    if (!drag.active) return;
    drag.active = false;
    drag.justDragged = drag.moved;
    drag.moved = false;
    scroll.last = 0; // automatic scrolling continues from the new position
  }
  el.prompter.addEventListener('pointerup', endDrag);
  el.prompter.addEventListener('pointercancel', endDrag);
  el.prompter.addEventListener('click', function () {
    if (drag.justDragged) { drag.justDragged = false; return; }
    togglePause();
  });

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
  var rec = { mode: 'direct', expW: 0, expH: 0, sawLight: false, drawing: false, track: null };

  function isLit(source) {
    // True if the picture is not fully black.
    try {
      var c = isLit.c || (isLit.c = document.createElement('canvas'));
      c.width = 16; c.height = 16;
      var x = c.getContext('2d');
      x.drawImage(source, 0, 0, 16, 16);
      var d = x.getImageData(0, 0, 16, 16).data;
      for (var i = 0; i < d.length; i += 4) { if (d[i] > 24 || d[i + 1] > 24 || d[i + 2] > 24) return true; }
      return false;
    } catch (e) { return true; }
  }

  // Draw the camera picture on a canvas (cropped, and mirrored if necessary) and record the canvas.
  // This makes the saved video the same as the preview.
  function startCanvasStream() {
    var c = el.canvas, v = el.preview, g = geo;
    c.width = g.outW; c.height = g.outH;
    var ctx = c.getContext('2d', { alpha: false });
    var lastDraw = 0, lastCheck = 0;
    function paint() {
      ctx.setTransform(g.mirror ? -1 : 1, 0, 0, 1, g.mirror ? c.width : 0, 0);
      ctx.drawImage(v, g.crop.sx, g.crop.sy, g.crop.sw, g.crop.sh, 0, 0, c.width, c.height);
    }
    function loop(now) {
      if (!rec.drawing) return;
      if (now - lastDraw >= 30 && v.readyState >= 2) {
        lastDraw = now;
        paint();
        if (!rec.sawLight && now - lastCheck > 700) { lastCheck = now; rec.sawLight = isLit(c); }
      }
      requestAnimationFrame(loop);
    }
    paint();
    rec.drawing = true;
    requestAnimationFrame(loop);
    var cs = c.captureStream(30);
    rec.track = cs.getVideoTracks()[0];
    var out = new MediaStream();
    out.addTrack(rec.track);
    stream.getAudioTracks().forEach(function (t) { out.addTrack(t); });
    return out;
  }
  function stopCanvasStream() {
    rec.drawing = false;
    if (rec.track) { try { rec.track.stop(); } catch (e) {} }
    rec.track = null;
  }

  function makeRecorder(src, mime) {
    var opts = { videoBitsPerSecond: 8000000, audioBitsPerSecond: 128000 };
    if (mime) opts.mimeType = mime;
    try { return new MediaRecorder(src, opts); } catch (e) {}
    try { if (mime) return new MediaRecorder(src, { mimeType: mime }); } catch (e2) {}
    return new MediaRecorder(src);
  }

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
    if (!stream || !geo) { setRecordingUI('idle'); return; }
    chunks = [];
    var mime = pickMime();
    var src = stream;
    rec.mode = 'direct'; rec.sawLight = false;
    rec.expW = geo.outW; rec.expH = geo.outH;
    if (geo.useCanvas) {
      try { src = startCanvasStream(); rec.mode = 'canvas'; }
      catch (e0) { console.warn('canvas recording not available', e0); stopCanvasStream(); src = stream; }
    }
    try {
      recorder = makeRecorder(src, mime);
    } catch (e2) {
      console.error(e2);
      stopCanvasStream();
      setRecordingUI('idle');
      showCamError('Could not start recording: ' + (e2.message || e2.name || 'unknown error'));
      return;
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
      stopCanvasStream();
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
    var oldRec = recorder;
    recorder = null;
    stopCanvasStream();
    releaseWakeLock();
    setRecordingUI('idle');
    var baseType = (recMime || (oldRec && oldRec.mimeType) || 'video/mp4').split(';')[0];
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
    window.__lastRecording = { size: blob.size, type: baseType, name: name, mode: rec.mode };
    checkResult(name, blob.size);
  }

  // Look at the finished video. If it has the wrong shape or is black, change the
  // recording method for the next time and tell the user.
  function checkResult(name, size) {
    var v = el.playback, url = result.url, mode = rec.mode, expW = rec.expW, expH = rec.expH, sawLight = rec.sawLight;
    var checked = false;
    function current() { return result.url === url && screens.result.classList.contains('active'); }
    function onMeta() {
      v.removeEventListener('loadedmetadata', onMeta);
      if (!current() || !v.videoWidth) return;
      var w = v.videoWidth, h = v.videoHeight;
      el.resultInfo.textContent = name + ' - ' + w + ' x ' + h + ' - ' + (size / 1048576).toFixed(1) + ' MB';
      window.__lastRecording.w = w; window.__lastRecording.h = h;
      if (w !== h && expW !== expH && (w > h) !== (expW > expH)) {
        if (mode === 'direct' && canvasOK()) {
          save(KEYS.forceCanvas, '1');
          el.saveMsg.textContent = 'This video came out turned the wrong way. The app has changed its recording method. Tap "Record again".';
        } else {
          el.saveMsg.textContent = 'This video came out turned the wrong way on this phone.';
        }
      }
    }
    function onFrame() {
      // Only look while the video plays: before that, the player can have no picture yet.
      if (checked || !current() || v.paused || v.readyState < 2 || v.currentTime < 0.4) return;
      checked = true;
      v.removeEventListener('timeupdate', onFrame);
      if (mode === 'canvas' && sawLight && !isLit(v)) {
        save(KEYS.noCanvas, '1');
        el.saveMsg.textContent = 'The mirrored video came out black on this phone. Mirror is now off. Tap "Record again".';
      }
    }
    v.addEventListener('loadedmetadata', onMeta);
    v.addEventListener('timeupdate', onFrame);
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
