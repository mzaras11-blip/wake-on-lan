// popup.js — Wake on LAN Chrome extension popup.
//
// A Chrome extension cannot send UDP packets itself, so Wake goes
// through the native messaging host "com.swishgame.wakeonlan"
// (extension/native-host/wol_host.py on this PC). The popup sends
// {mac, broadcast, port} via chrome.runtime.sendNativeMessage and the
// helper builds the 102-byte magic packet and broadcasts it, replying
// {ok:true, sent:<bytes>} or {ok:false, error:"..."}.
//
// If the helper is not installed or does not answer, Wake shows a
// clear "helper not found — run the installer" state instead of
// failing silently.
//
// Devices and the wake log live in chrome.storage.local.
(function () {
  'use strict';

  var HOST_NAME = 'com.swishgame.wakeonlan';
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

  var HELPER_MISSING_TEXT =
    'Helper not found — run the installer: in the extension folder, ' +
    'open native-host and run install-host.ps1 (see INSTALL.md).';

  // ---------- storage (chrome.storage.local, promise-wrapped) ----------

  function storageGet(key) {
    return new Promise(function (resolve) {
      chrome.storage.local.get(key, function (items) {
        resolve(items ? items[key] : undefined);
      });
    });
  }

  function storageSet(key, value) {
    return new Promise(function (resolve) {
      var items = {};
      items[key] = value;
      chrome.storage.local.set(items, function () { resolve(); });
    });
  }

  function saveDevices() { return storageSet(DEVICES_KEY, devices); }
  function saveLog() { return storageSet(LOG_KEY, wakeLog.slice(0, MAX_LOG)); }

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

  // ---------- native helper ----------

  // Resolves {ok:true, response} when the helper answers, or
  // {ok:false, missing:true} when Chrome cannot reach it at all.
  function callHelper(message) {
    return new Promise(function (resolve) {
      try {
        chrome.runtime.sendNativeMessage(HOST_NAME, message, function (response) {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, missing: true, error: chrome.runtime.lastError.message });
            return;
          }
          if (!response) {
            resolve({ ok: false, missing: true, error: 'Helper gave no reply.' });
            return;
          }
          resolve({ ok: !!response.ok, response: response, error: response.error });
        });
      } catch (e) {
        resolve({ ok: false, missing: true, error: String(e) });
      }
    });
  }

  function checkHelper() {
    var banner = $('helperStatus');
    banner.className = 'helper-status checking';
    banner.textContent = 'Checking for the Wake on LAN helper\u2026';
    callHelper({ ping: true }).then(function (result) {
      if (result.ok) {
        banner.className = 'helper-status ok';
        banner.textContent = 'Helper connected — Wake buttons send for real.';
      } else {
        banner.className = 'helper-status missing';
        banner.textContent = HELPER_MISSING_TEXT;
      }
    });
  }

  // ---------- rendering: devices ----------

  var devices = [];
  var wakeLog = [];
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
    meta.appendChild(el('span', 'mono', device.mac));
    meta.appendChild(document.createElement('br'));
    meta.appendChild(document.createTextNode('Broadcast '));
    meta.appendChild(el('span', 'mono', device.broadcast + ':' + device.port));
    info.appendChild(meta);
    top.appendChild(info);

    var status = el('div', 'status-line info');

    var wakeBtn = document.createElement('button');
    wakeBtn.type = 'button';
    wakeBtn.className = 'wake-btn';
    wakeBtn.setAttribute('aria-label', 'Wake ' + device.name);
    wakeBtn.innerHTML = POWER_SVG;
    wakeBtn.addEventListener('click', function () { wake(device, wakeBtn, status); });
    top.appendChild(wakeBtn);
    card.appendChild(top);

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
        saveDevices();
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
      statusEl.className = 'status-line error';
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
      status: 'failed'
    };

    wakeBtn.disabled = true;
    statusEl.className = 'status-line info';
    statusEl.textContent = 'Asking the helper to send\u2026';

    callHelper({ mac: device.mac, broadcast: device.broadcast, port: device.port })
      .then(function (result) {
        wakeBtn.disabled = false;
        if (result.ok) {
          entry.status = 'sent';
          wakeBtn.classList.add('sent');
          wakeBtn.classList.remove('failed');
          statusEl.className = 'status-line ok';
          statusEl.textContent =
            'Wake signal sent to ' + device.broadcast + ':' + device.port +
            ' (' + (result.response.sent || packet.length) + ' bytes).';
          setTimeout(function () { wakeBtn.classList.remove('sent'); }, 4000);
        } else if (result.missing) {
          entry.status = 'failed';
          entry.note = 'Helper not found';
          wakeBtn.classList.add('failed');
          statusEl.className = 'status-line error';
          statusEl.textContent = HELPER_MISSING_TEXT;
          checkHelper();
        } else {
          entry.status = 'failed';
          entry.note = result.error || 'Helper error';
          wakeBtn.classList.add('failed');
          statusEl.className = 'status-line error';
          statusEl.textContent = 'Helper could not send: ' + (result.error || 'unknown error');
        }
        wakeLog.unshift(entry);
        saveLog();
        renderLog();
      });
  }

  // ---------- rendering: log ----------

  function statusLabel(status) {
    if (status === 'sent') return 'Sent by helper';
    if (status === 'failed') return 'Send failed';
    return 'Packet built';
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
    saveDevices();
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
      saveDevices();
    }
    renderDevices();
  }

  // ---------- wiring ----------

  document.addEventListener('DOMContentLoaded', function () {
    Promise.all([storageGet(DEVICES_KEY), storageGet(LOG_KEY)]).then(function (values) {
      devices = Array.isArray(values[0]) ? values[0] : [];
      wakeLog = Array.isArray(values[1]) ? values[1] : [];
      renderDevices();
      renderLog();
    });

    checkHelper();

    $('prefillBtn').addEventListener('click', addMichaelsPc);
    $('emptyAddBtn').addEventListener('click', function () { openForm(null); });
    $('addToggleBtn').addEventListener('click', function () {
      if ($('formSection').hidden) openForm(null); else closeForm();
    });
    $('formCancelBtn').addEventListener('click', closeForm);
    $('deviceForm').addEventListener('submit', submitForm);
    $('clearLogBtn').addEventListener('click', function () {
      wakeLog = [];
      saveLog();
      renderLog();
    });
  });
})();
