// app.js — Wake on LAN web core UI.
//
// Works in two modes:
//  - Inside the iOS app: the native shell registers
//    window.webkit.messageHandlers.wol. Tapping Wake posts
//    {mac, broadcast, port} to it, and the shell sends the UDP magic
//    packet for real. The shell reports back through
//    window.onWolResult(mac, ok, message).
//  - In a plain browser: a web page cannot send UDP, so tapping Wake
//    builds the packet and shows the device's settings with copy
//    buttons for use in any Wake-on-LAN sender app. Nothing pretends
//    the signal was sent.
(function () {
  'use strict';

  var DEVICES_KEY = 'wol.devices.v1';
  var LOG_KEY = 'wol.log.v1';
  var MAX_LOG = 50;

  var MICHAELS_PC = {
    name: "Michael's PC",
    mac: '08:BF:B8:3F:B9:A8',
    broadcast: '192.168.1.255',
    port: 9
  };

  var POWER_SVG =
    '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" ' +
    'stroke-width="2.2" stroke-linecap="round" aria-hidden="true">' +
    '<path d="M12 2.5v7.5"/><path d="M6.2 5.8a8 8 0 1 0 11.6 0"/></svg>';

  // ---------- storage ----------

  function loadDevices() {
    try {
      var raw = localStorage.getItem(DEVICES_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }

  function saveDevices(list) {
    try { localStorage.setItem(DEVICES_KEY, JSON.stringify(list)); } catch (e) {}
  }

  function loadLog() {
    try {
      var raw = localStorage.getItem(LOG_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }

  function saveLog(list) {
    try { localStorage.setItem(LOG_KEY, JSON.stringify(list.slice(0, MAX_LOG))); } catch (e) {}
  }

  function newId() {
    return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  // ---------- helpers ----------

  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function isValidIpv4(s) {
    var parts = String(s).split('.');
    if (parts.length !== 4) return false;
    return parts.every(function (p) {
      return /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255;
    });
  }

  function nativeBridge() {
    try {
      if (window.webkit && window.webkit.messageHandlers &&
          window.webkit.messageHandlers.wol) {
        return window.webkit.messageHandlers.wol;
      }
    } catch (e) {}
    return null;
  }

  function copyText(text, btn) {
    function done() {
      var old = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(function () { btn.textContent = old; }, 1400);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, done);
    } else {
      var ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      done();
    }
  }

  function copyRow(label, value) {
    var row = el('div', 'copy-row');
    row.appendChild(el('span', 'copy-label', label));
    row.appendChild(el('span', 'copy-value mono', value));
    var btn = el('button', 'btn', 'Copy');
    btn.type = 'button';
    btn.addEventListener('click', function () { copyText(value, btn); });
    row.appendChild(btn);
    return row;
  }

  // ---------- rendering: devices ----------

  var devices = loadDevices();
  var wakeLog = loadLog();
  var pendingDeleteId = null;

  function renderDevices() {
    var list = $('deviceList');
    list.innerHTML = '';
    $('emptyState').hidden = devices.length > 0;
    devices.forEach(function (device) {
      list.appendChild(deviceCard(device));
    });
  }

  function deviceCard(device) {
    var card = el('div', 'device-card');

    var top = el('div', 'device-top');
    var info = el('div', 'device-info');
    info.appendChild(el('p', 'device-name', device.name));
    var meta = el('div', 'device-meta');
    meta.appendChild(document.createTextNode('MAC '));
    var macSpan = el('span', 'mono', device.mac);
    meta.appendChild(macSpan);
    meta.appendChild(document.createElement('br'));
    meta.appendChild(document.createTextNode('Broadcast '));
    meta.appendChild(el('span', 'mono', device.broadcast + ':' + device.port));
    info.appendChild(meta);
    top.appendChild(info);

    var wakeBtn = document.createElement('button');
    wakeBtn.type = 'button';
    wakeBtn.className = 'wake-btn';
    wakeBtn.setAttribute('aria-label', 'Wake ' + device.name);
    wakeBtn.innerHTML = POWER_SVG;
    wakeBtn.addEventListener('click', function () { wake(device, wakeBtn, status); });
    top.appendChild(wakeBtn);
    card.appendChild(top);

    var status = el('div', 'status-line info');
    card.appendChild(status);

    var actions = el('div', 'device-actions');
    var editBtn = el('button', 'btn btn-small', 'Edit');
    editBtn.type = 'button';
    editBtn.addEventListener('click', function () { openForm(device); });
    actions.appendChild(editBtn);

    var delBtn = el('button', 'btn btn-small btn-danger',
      pendingDeleteId === device.id ? 'Tap again to delete' : 'Delete');
    if (pendingDeleteId === device.id) delBtn.classList.add('confirm');
    delBtn.type = 'button';
    delBtn.addEventListener('click', function () {
      if (pendingDeleteId === device.id) {
        devices = devices.filter(function (d) { return d.id !== device.id; });
        pendingDeleteId = null;
        saveDevices(devices);
        renderDevices();
      } else {
        pendingDeleteId = device.id;
        renderDevices();
      }
    });
    actions.appendChild(delBtn);
    card.appendChild(actions);

    var copies = el('div');
    copies.appendChild(copyRow('MAC', device.mac));
    copies.appendChild(copyRow('Broadcast', device.broadcast));
    copies.appendChild(copyRow('Port', String(device.port)));
    card.appendChild(copies);

    return card;
  }

  // ---------- wake ----------

  function wake(device, wakeBtn, statusEl) {
    var packet;
    try {
      packet = WolPacket.buildMagicPacket(device.mac);
    } catch (e) {
      statusEl.className = 'status-line';
      statusEl.style.color = 'var(--danger)';
      statusEl.textContent = 'Bad MAC address: ' + e.message;
      return;
    }
    var hex = WolPacket.packetToSpacedHex(packet);
    var entry = {
      id: newId(),
      time: new Date().toISOString(),
      deviceName: device.name,
      mac: device.mac,
      broadcast: device.broadcast,
      port: device.port,
      packetHex: hex,
      status: 'built'
    };

    var bridge = nativeBridge();
    if (bridge) {
      bridge.postMessage({
        mac: device.mac,
        broadcast: device.broadcast,
        port: device.port
      });
      entry.status = 'sent';
      wakeLog.unshift(entry);
      saveLog(wakeLog);
      renderLog();
      wakeBtn.classList.add('sent');
      statusEl.className = 'status-line ok';
      statusEl.textContent = 'Wake signal sent to ' + device.broadcast + ':' + device.port;
      setTimeout(function () { wakeBtn.classList.remove('sent'); }, 4000);
    } else {
      entry.status = 'built';
      wakeLog.unshift(entry);
      saveLog(wakeLog);
      renderLog();
      statusEl.className = 'status-line info';
      statusEl.textContent = 'Packet built — a browser can\u2019t send it. Settings are below.';
      showFallback(device, hex);
    }
  }

  // Called by the native shell after it tries to send.
  window.onWolResult = function (mac, ok, message) {
    if (!ok && wakeLog.length > 0) {
      wakeLog[0].status = 'failed';
      if (message) wakeLog[0].note = String(message);
      saveLog(wakeLog);
      renderLog();
    }
  };

  function showFallback(device, hex) {
    var section = $('fallbackSection');
    var details = $('fallbackDetails');
    details.innerHTML = '';
    details.appendChild(copyRow('MAC', device.mac));
    details.appendChild(copyRow('Broadcast', device.broadcast));
    details.appendChild(copyRow('Port', String(device.port)));
    var packetBox = el('div', 'log-packet mono', hex);
    packetBox.style.marginTop = '10px';
    details.appendChild(packetBox);
    section.hidden = false;
    section.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ---------- rendering: log ----------

  function statusLabel(status) {
    if (status === 'sent') return 'Sent from app';
    if (status === 'failed') return 'Send failed';
    return 'Packet built (browser)';
  }

  function renderLog() {
    var list = $('logList');
    list.innerHTML = '';
    $('emptyLog').hidden = wakeLog.length > 0;
    $('clearLogBtn').style.visibility = wakeLog.length > 0 ? 'visible' : 'hidden';
    wakeLog.forEach(function (entry) {
      var wrap = el('details', 'log-entry');
      var summary = document.createElement('summary');
      var when = new Date(entry.time);
      var timeStr = isNaN(when.getTime()) ? entry.time : when.toLocaleString();
      summary.appendChild(el('span', 'log-status ' + entry.status, statusLabel(entry.status)));
      summary.appendChild(document.createTextNode(' — ' + entry.deviceName));
      summary.appendChild(document.createElement('br'));
      var timeSpan = el('span', 'log-time',
        timeStr + ' · ' + entry.mac + ' → ' + entry.broadcast + ':' + entry.port +
        (entry.note ? ' · ' + entry.note : ''));
      summary.appendChild(timeSpan);
      wrap.appendChild(summary);
      wrap.appendChild(el('div', 'log-packet mono', entry.packetHex));
      list.appendChild(wrap);
    });
  }

  // ---------- form ----------

  function openForm(device) {
    $('formSection').hidden = false;
    $('formError').hidden = true;
    $('formTitle').textContent = device ? 'Edit computer' : 'Add a computer';
    $('fieldId').value = device ? device.id : '';
    $('fieldName').value = device ? device.name : '';
    $('fieldMac').value = device ? device.mac : '';
    $('fieldBroadcast').value = device ? device.broadcast : '';
    $('fieldPort').value = device ? device.port : 9;
    $('formSection').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    $('fieldName').focus();
  }

  function closeForm() {
    $('formSection').hidden = true;
  }

  function formError(msg) {
    var err = $('formError');
    err.textContent = msg;
    err.hidden = false;
  }

  function submitForm(ev) {
    ev.preventDefault();
    var id = $('fieldId').value;
    var name = $('fieldName').value.trim();
    var macRaw = $('fieldMac').value.trim();
    var broadcast = $('fieldBroadcast').value.trim();
    var port = Number($('fieldPort').value);

    if (!name) return formError('Give the computer a name.');
    var mac;
    try {
      mac = WolPacket.normalizeMac(macRaw);
    } catch (e) {
      return formError(e.message);
    }
    if (!isValidIpv4(broadcast)) {
      return formError('Broadcast address must look like 192.168.1.255');
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return formError('Port must be a whole number between 1 and 65535.');
    }

    if (id) {
      devices = devices.map(function (d) {
        return d.id === id ? { id: id, name: name, mac: mac, broadcast: broadcast, port: port } : d;
      });
    } else {
      devices.push({ id: newId(), name: name, mac: mac, broadcast: broadcast, port: port });
    }
    saveDevices(devices);
    renderDevices();
    closeForm();
  }

  function addMichaelsPc() {
    var exists = devices.some(function (d) {
      return d.mac === MICHAELS_PC.mac;
    });
    if (!exists) {
      devices.push({
        id: newId(),
        name: MICHAELS_PC.name,
        mac: MICHAELS_PC.mac,
        broadcast: MICHAELS_PC.broadcast,
        port: MICHAELS_PC.port
      });
      saveDevices(devices);
    }
    renderDevices();
  }

  // ---------- wiring ----------

  document.addEventListener('DOMContentLoaded', function () {
    if (nativeBridge()) {
      $('introText').textContent =
        'Tap a computer\u2019s power button to send its wake-up signal over your Wi-Fi.';
    }
    renderDevices();
    renderLog();

    $('prefillBtn').addEventListener('click', addMichaelsPc);
    $('emptyAddBtn').addEventListener('click', function () { openForm(null); });
    $('addToggleBtn').addEventListener('click', function () {
      if ($('formSection').hidden) openForm(null); else closeForm();
    });
    $('formCancelBtn').addEventListener('click', closeForm);
    $('deviceForm').addEventListener('submit', submitForm);
    $('clearLogBtn').addEventListener('click', function () {
      wakeLog = [];
      saveLog(wakeLog);
      renderLog();
    });
  });
})();
