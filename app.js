import { formatHex, parseScaleBytes } from './parser.js?v=16';
import {
  deleteCloudRecord,
  fetchCloudRecords,
  upsertCloudRecord,
} from './supabase_sync.js?v=16';
import {
  bmiCategory,
  computeBmi,
  computeUsNavyBodyFat,
  formatTagLabel,
  renderAnalytics,
} from './analytics.js?v=16';

const STORAGE_KEY = 'okok_web_weight_records_v1';
const SAVED_SCALE_KEY = 'okok_saved_scale_v1';
const AUTO_SAVE_KEY = 'okok_auto_save_v1';
const HEIGHT_KEY = 'okok_height_cm_v1';
const GOAL_KEY = 'okok_goal_kg_v1';
const SEX_KEY = 'okok_sex_v1';

// Serviços BLE comuns em balanças corporais (UUIDs 128-bit sem duplicatas para compatibilidade com Bluefy)
const OPTIONAL_SERVICES = [
  '0000181d-0000-1000-8000-00805f9b34fb', // Weight Scale
  '0000181b-0000-1000-8000-00805f9b34fb', // Body Composition
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ffb0-0000-1000-8000-00805f9b34fb',
];

const statusEl = document.getElementById('ble-status');
const cloudStatusEl = document.getElementById('cloud-status');
const livePillEl = document.getElementById('live-pill');
const labelEl = document.getElementById('reading-label');
const weightEl = document.getElementById('weight-display');
const bmiLiveChipEl = document.getElementById('bmi-live-chip');
const deviceNameEl = document.getElementById('device-name');
const btnConnect = document.getElementById('btn-connect');
const btnWatchAdv = document.getElementById('btn-watch-adv');
const btnChangeScale = document.getElementById('btn-change-scale');
const btnSaveBle = document.getElementById('btn-save-ble');
const btnManual = document.getElementById('btn-manual');
const btnLeScan = document.getElementById('btn-lescan');
const btnCopyLogs = document.getElementById('btn-copy-logs');
const btnGotoAnalytics = document.getElementById('btn-goto-analytics');
const chkAutoSave = document.getElementById('chk-auto-save');
const inputHeight = document.getElementById('input-height');
const inputGoal = document.getElementById('input-goal');
const selectSex = document.getElementById('select-sex');
const inputWaist = document.getElementById('input-waist');
const inputNeck = document.getElementById('input-neck');
const inputHip = document.getElementById('input-hip');
const navyPreviewEl = document.getElementById('navy-preview');
const tapeBadgeEl = document.getElementById('tape-badge');
const btnClearTape = document.getElementById('btn-clear-tape');
const logsEl = document.getElementById('ble-logs');
const historyListEl = document.getElementById('history-list');
const historyCountEl = document.getElementById('history-count');

const manualDialog = document.getElementById('manual-dialog');
const manualForm = document.getElementById('manual-form');
const manualInput = document.getElementById('manual-input');
const btnCancelManual = document.getElementById('btn-cancel-manual');

let liveReading = null;
let connectedDeviceName = null;
let activeDevice = null;
let currentPeriodDays = 30;
let currentMetric = 'weightKg';
let currentFilterTag = 'all';
let selectedContextTag = null;
let heightCm = Number(localStorage.getItem(HEIGHT_KEY)) || 188;
let goalKg = Number(localStorage.getItem(GOAL_KEY)) || null;
let userSex = localStorage.getItem(SEX_KEY) || 'M';
let lastAutoSavedWeight = null;
let lastAutoSavedAt = 0;

function appendLog(msg) {
  const time = new Date().toLocaleTimeString('pt-BR');
  if (logsEl.textContent === 'Aguardando conexão Bluetooth...') {
    logsEl.textContent = '';
  }
  logsEl.textContent = `[${time}] ${msg}\n` + logsEl.textContent;
}

function loadRecords() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveRecords(records) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
}

function setCloudStatus(text, ok = true) {
  if (!cloudStatusEl) return;
  cloudStatusEl.textContent = text;
  cloudStatusEl.style.background = ok ? '#e8f5e9' : '#ffebee';
  cloudStatusEl.style.color = ok ? '#2e7d32' : '#c62828';
}

function readTapeInputs() {
  const waist = parseFloat(String(inputWaist?.value || '').replace(',', '.'));
  const neck = parseFloat(String(inputNeck?.value || '').replace(',', '.'));
  const hip = parseFloat(String(inputHip?.value || '').replace(',', '.'));

  const waistCm = Number.isFinite(waist) && waist >= 40 ? waist : null;
  const neckCm = Number.isFinite(neck) && neck >= 20 ? neck : null;
  const hipCm = Number.isFinite(hip) && hip >= 50 ? hip : null;

  const navyBodyFatPct = computeUsNavyBodyFat({
    sex: userSex,
    heightCm,
    waistCm,
    neckCm,
    hipCm,
  });

  return { waistCm, neckCm, hipCm, navyBodyFatPct };
}

function updateNavyPreview() {
  if (!navyPreviewEl) return;
  const { waistCm, navyBodyFatPct } = readTapeInputs();
  if (navyBodyFatPct != null) {
    const whtr = waistCm && heightCm ? ` · RCA ${(waistCm / heightCm).toFixed(2)}` : '';
    navyPreviewEl.textContent = `Gordura US Navy: ${navyBodyFatPct.toFixed(1)}%${whtr}`;
    if (tapeBadgeEl) tapeBadgeEl.textContent = `${navyBodyFatPct.toFixed(1)}%`;
  } else {
    navyPreviewEl.textContent =
      userSex === 'F'
        ? 'Informe cintura, pescoço e quadril para prévia.'
        : 'Informe cintura e pescoço para prévia.';
    if (tapeBadgeEl) tapeBadgeEl.textContent = 'Opcional';
  }
}

function clearTapeInputs() {
  if (inputWaist) inputWaist.value = '';
  if (inputNeck) inputNeck.value = '';
  if (inputHip) inputHip.value = '';
  updateNavyPreview();
}

async function addRecord({
  weightKg,
  impedanceOhm = null,
  source,
  deviceName = null,
  rawHex = null,
}) {
  const tape = readTapeInputs();
  const newRecord = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    weightKg,
    impedanceOhm,
    bmi: computeBmi(weightKg, heightCm),
    waistCm: tape.waistCm,
    neckCm: tape.neckCm,
    hipCm: tape.hipCm,
    navyBodyFatPct: tape.navyBodyFatPct,
    contextTag: selectedContextTag,
    recordedAt: new Date().toISOString(),
    source,
    deviceName,
    rawHex,
    synced: false,
  };

  if (tape.waistCm != null || tape.neckCm != null || tape.hipCm != null) {
    clearTapeInputs();
  }

  const records = loadRecords();
  records.unshift(newRecord);
  saveRecords(records);
  renderHistory();

  if (!liveReading) {
    weightEl.textContent = `${weightKg.toFixed(2)} kg`;
  }

  try {
    setCloudStatus('Nuvem: Salvando...');
    await upsertCloudRecord(newRecord);
    newRecord.synced = true;
    saveRecords(loadRecords().map((r) => (r.id === newRecord.id ? newRecord : r)));
    setCloudStatus('Nuvem: OK');
  } catch (err) {
    setCloudStatus('Nuvem: Offline', false);
    appendLog(`Falha ao sincronizar com Supabase: ${formatError(err)}`);
  }
}

async function deleteRecord(id) {
  const records = loadRecords().filter((r) => r.id !== id);
  saveRecords(records);
  renderHistory();

  try {
    await deleteCloudRecord(id);
    setCloudStatus('Nuvem: OK');
  } catch (err) {
    setCloudStatus('Nuvem: Erro', false);
    appendLog(`Falha ao excluir no Supabase: ${formatError(err)}`);
  }
}

async function syncWithSupabase() {
  try {
    setCloudStatus('Nuvem: Sync...');
    const local = loadRecords();
    for (const r of local) {
      if (!r.synced) {
        await upsertCloudRecord(r);
      }
    }
    const cloud = await fetchCloudRecords(500);
    saveRecords(cloud);
    renderHistory();
    setCloudStatus('Nuvem: OK');
  } catch (err) {
    setCloudStatus('Nuvem: Offline', false);
    appendLog(`Erro ao sincronizar Supabase: ${formatError(err)}`);
  }
}

function refreshAnalytics() {
  renderAnalytics({
    records: loadRecords(),
    days: currentPeriodDays,
    metric: currentMetric,
    goalKg,
    heightCm,
    filterTag: currentFilterTag,
  });
}

function updateLiveBmi(weightKg) {
  if (!bmiLiveChipEl) return;
  const bmi = computeBmi(weightKg, heightCm);
  bmiLiveChipEl.textContent = bmi != null ? `IMC ${bmi.toFixed(1)} · ${bmiCategory(bmi)}` : '';
}

function renderHistory() {
  const records = loadRecords();
  historyCountEl.textContent = String(records.length);

  if (!liveReading) {
    if (records.length > 0) {
      weightEl.textContent = `${records[0].weightKg.toFixed(2)} kg`;
      updateLiveBmi(records[0].weightKg);
    } else {
      weightEl.textContent = '--.-- kg';
      bmiLiveChipEl.textContent = '';
    }
  }

  if (records.length === 0) {
    historyListEl.innerHTML =
      '<p class="empty-msg">Nenhum peso registrado ainda.</p>';
    refreshAnalytics();
    return;
  }

  historyListEl.innerHTML = '';
  for (const r of records.slice(0, 5)) {
    const item = document.createElement('div');
    item.className = 'history-item';

    const dateStr = new Date(r.recordedAt).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const tagBadge = r.contextTag
      ? `<span class="tag-badge">${formatTagLabel(r.contextTag)}</span>`
      : '';
    const info = document.createElement('div');
    info.innerHTML = `
      <div class="history-weight">${r.weightKg.toFixed(2)} kg${tagBadge}</div>
      <div class="history-meta">${dateStr} • ${r.source === 'ble' ? (r.deviceName || 'BLE') : 'Manual'}</div>
    `;

    const delBtn = document.createElement('button');
    delBtn.className = 'btn-delete';
    delBtn.textContent = 'Excluir';
    delBtn.addEventListener('click', () => deleteRecord(r.id));

    item.append(info, delBtn);
    historyListEl.appendChild(item);
  }

  refreshAnalytics();
}

function handleReading(parsed, deviceName) {
  if (!parsed) return;
  liveReading = parsed;
  connectedDeviceName = deviceName;
  labelEl.textContent = parsed.protocol;
  weightEl.textContent = `${parsed.weightKg.toFixed(2)} kg`;
  updateLiveBmi(parsed.weightKg);
  deviceNameEl.textContent = `Balança: ${deviceName}`;
  btnSaveBle.hidden = false;
  btnSaveBle.textContent = parsed.isStabilized
    ? `Registrar ${parsed.weightKg.toFixed(2)} kg`
    : 'Registrar Peso';

  if (livePillEl) {
    livePillEl.textContent = parsed.isStabilized ? 'Estabilizado ✓' : 'Medindo...';
    livePillEl.className = `live-pill ${parsed.isStabilized ? 'stabilized' : 'measuring'}`;
  }

  if (parsed.isStabilized && chkAutoSave?.checked) {
    const now = Date.now();
    const isDuplicate =
      lastAutoSavedWeight === parsed.weightKg && now - lastAutoSavedAt < 15000;
    if (!isDuplicate) {
      lastAutoSavedWeight = parsed.weightKg;
      lastAutoSavedAt = now;
      if (navigator.vibrate) navigator.vibrate(40);
      addRecord({
        weightKg: parsed.weightKg,
        impedanceOhm: parsed.impedanceOhm ?? null,
        source: 'ble',
        deviceName,
        rawHex: parsed.rawHex,
      });
      appendLog(`Auto-registrado: ${parsed.weightKg.toFixed(2)} kg`);
    }
  }
}

function formatError(err) {
  if (!err) return 'Erro desconhecido (vazio)';
  if (typeof err === 'string') return err;
  if (err.message) return err.message;
  if (err.name) return err.name;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

async function connectScale() {
  if (!navigator.bluetooth) {
    appendLog('Web Bluetooth indisponível. No iPhone, abra este site pelo app Bluefy.');
    alert('Web Bluetooth não disponível neste navegador. No iPhone, use o app Bluefy (App Store).');
    return;
  }

  let step = 'requestDevice';
  try {
    statusEl.textContent = 'Buscando...';
    let device;
    try {
      device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: OPTIONAL_SERVICES,
      });
    } catch (firstErr) {
      appendLog(`Tentativa com optionalServices falhou (${formatError(firstErr)}), tentando modo simples...`);
      device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
      });
    }

    activeDevice = device;
    const name = device.name || 'Dispositivo BLE';
    connectedDeviceName = name;
    appendLog(`Selecionado: ${name} (${device.id || 'sem id'})`);
    appendLog(
      `Suporte Bluefy: watchAdv=${typeof device.watchAdvertisements === 'function'}, requestLEScan=${typeof navigator.bluetooth.requestLEScan === 'function'}`
    );

    if (typeof device.watchAdvertisements === 'function') {
      try {
        device.addEventListener('advertisementreceived', (event) => {
          const parts = [];
          if (event.manufacturerData) {
            for (const [id, dv] of event.manufacturerData.entries()) {
              const hex = formatHex(dv);
              parts.push(`Mfr 0x${id.toString(16)}: ${hex}`);
              const parsed = parseScaleBytes(dv);
              if (parsed) handleReading(parsed, name);
            }
          }
          if (event.serviceData) {
            for (const [uuid, dv] of event.serviceData.entries()) {
              const hex = formatHex(dv);
              parts.push(`Svc ${uuid}: ${hex}`);
              const parsed = parseScaleBytes(dv, uuid);
              if (parsed) handleReading(parsed, name);
            }
          }
          appendLog(`Adv [${name}]: ${parts.length ? parts.join(' | ') : 'sem payload'}`);
        });
        await device.watchAdvertisements();
        appendLog('Escutando advertisements do dispositivo...');
      } catch (advErr) {
        appendLog(`watchAdvertisements falhou: ${formatError(advErr)}`);
      }
    }

    device.addEventListener('gattserverdisconnected', () => {
      statusEl.textContent = 'Desconectado';
      appendLog(`Desconectado de ${name}`);
    });

    step = 'gatt.connect';
    statusEl.textContent = 'Conectando...';
    const server = await device.gatt.connect();
    statusEl.textContent = `Conectado: ${name}`;
    appendLog(`GATT conectado em ${name}`);

    step = 'getPrimaryServices';
    const services = await server.getPrimaryServices();
    appendLog(`Serviços encontrados: ${services.map((s) => s.uuid).join(', ')}`);

    step = 'characteristics';
    for (const service of services) {
      const chars = await service.getCharacteristics();
      for (const char of chars) {
        appendLog(
          `Char ${char.uuid} [read=${char.properties.read}, notify=${char.properties.notify}, indicate=${char.properties.indicate}]`
        );

        if (char.properties.notify || char.properties.indicate) {
          await char.startNotifications();
          char.addEventListener('characteristicvaluechanged', (event) => {
            const dv = event.target.value;
            const hex = formatHex(dv);
            appendLog(`Notify (${char.uuid}): ${hex}`);
            const parsed = parseScaleBytes(dv, char.uuid);
            if (parsed) {
              handleReading(parsed, name);
            }
          });
        }

        if (char.properties.read) {
          try {
            const dv = await char.readValue();
            const hex = formatHex(dv);
            appendLog(`Read (${char.uuid}): ${hex}`);
            const parsed = parseScaleBytes(dv, char.uuid);
            if (parsed) {
              handleReading(parsed, name);
            }
          } catch (readErr) {
            appendLog(`Falha ao ler ${char.uuid}: ${formatError(readErr)}`);
          }
        }
      }
    }
  } catch (err) {
    statusEl.textContent = 'Desconectado';
    appendLog(`Erro [${step}]: ${formatError(err)}`);
  }
}

async function startPassiveLeScan() {
  if (!navigator.bluetooth?.requestLEScan) {
    appendLog('requestLEScan não suportado neste navegador.');
    return;
  }

  try {
    statusEl.textContent = 'Escaneando BLE...';
    const scan = await navigator.bluetooth.requestLEScan({
      acceptAllAdvertisements: true,
    });

    navigator.bluetooth.addEventListener('advertisementreceived', (event) => {
      const name = event.device?.name || 'Sem nome';
      const parts = [];
      if (event.manufacturerData) {
        for (const [id, dv] of event.manufacturerData.entries()) {
          const hex = formatHex(dv);
          parts.push(`Mfr 0x${id.toString(16)}: ${hex}`);
          const parsed = parseScaleBytes(dv);
          if (parsed) handleReading(parsed, name);
        }
      }
      if (event.serviceData) {
        for (const [uuid, dv] of event.serviceData.entries()) {
          const hex = formatHex(dv);
          parts.push(`Svc ${uuid}: ${hex}`);
          const parsed = parseScaleBytes(dv, uuid);
          if (parsed) handleReading(parsed, name);
        }
      }
      if (parts.length > 0) {
        appendLog(`Adv [${name} | ${event.rssi}dBm]: ${parts.join(' | ')}`);
      }
    });

    setTimeout(() => {
      scan.stop();
      statusEl.textContent = activeDevice?.gatt?.connected ? 'Conectado' : 'Desconectado';
      appendLog('Scan passivo finalizado.');
    }, 20000);
  } catch (err) {
    statusEl.textContent = 'Desconectado';
    appendLog(`Erro no scan passivo: ${err.message}`);
  }
}

if (navigator.bluetooth?.requestLEScan) {
  btnLeScan.hidden = false;
}

function describeField(val) {
  if (val === null || val === undefined) return 'null';
  if (val instanceof Map) {
    const out = [];
    for (const [k, v] of val.entries()) {
      out.push(`${k}=>${formatHex(v)}`);
    }
    return `Map(${out.join(',')})`;
  }
  if (val instanceof ArrayBuffer || ArrayBuffer.isView(val)) {
    return `Bytes(${formatHex(val)})`;
  }
  if (typeof val === 'object') {
    try {
      return `Obj(${JSON.stringify(val)})`;
    } catch {
      return `Obj(${Object.keys(val).join(',')})`;
    }
  }
  return String(val);
}

function handleAdvertisementEvent(event, fallbackName) {
  const name = event.device?.name || event.name || fallbackName || 'BLE';
  const parts = [];
  if (event.manufacturerData && typeof event.manufacturerData.entries === 'function') {
    for (const [id, dv] of event.manufacturerData.entries()) {
      const hex = formatHex(dv);
      parts.push(`Mfr 0x${id.toString(16)}: ${hex}`);
      const parsed = parseScaleBytes(dv);
      if (parsed) handleReading(parsed, name);
    }
  } else if (event.manufacturerData) {
    parts.push(`MfrRaw=${describeField(event.manufacturerData)}`);
    if (event.manufacturerData instanceof ArrayBuffer || ArrayBuffer.isView(event.manufacturerData)) {
      const arr = new Uint8Array(
        event.manufacturerData.buffer || event.manufacturerData,
        event.manufacturerData.byteOffset || 0,
        event.manufacturerData.byteLength
      );
      if (arr.length >= 15 && arr[0] === 0xc0 && arr[2] === 0 && arr[3] === 0) {
        labelEl.textContent = 'Balança pronta (0.00 kg) — pode subir!';
      }
      const parsed = parseScaleBytes(event.manufacturerData);
      if (parsed) handleReading(parsed, name);
    }
  }

  if (event.serviceData && typeof event.serviceData.entries === 'function') {
    for (const [uuid, dv] of event.serviceData.entries()) {
      const hex = formatHex(dv);
      parts.push(`Svc ${uuid}: ${hex}`);
      const parsed = parseScaleBytes(dv, uuid);
      if (parsed) handleReading(parsed, name);
    }
  } else if (event.serviceData) {
    parts.push(`SvcRaw=${describeField(event.serviceData)}`);
    if (event.serviceData instanceof ArrayBuffer || ArrayBuffer.isView(event.serviceData)) {
      const parsed = parseScaleBytes(event.serviceData);
      if (parsed) handleReading(parsed, name);
    }
  }

  const uuids = Array.isArray(event.uuids) && event.uuids.length ? ` uuids=${event.uuids.join(',')}` : '';
  appendLog(`Adv [${name}] (rssi=${event.rssi ?? '?'}${uuids}): ${parts.length ? parts.join(' | ') : 'sem payload'}`);
}

let watchingDevices = new Set();

function getSavedScale() {
  try {
    const raw = localStorage.getItem(SAVED_SCALE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveScaleInfo(device) {
  if (!device?.id) return;
  localStorage.setItem(
    SAVED_SCALE_KEY,
    JSON.stringify({ id: device.id, name: device.name || 'Balança OKOK' })
  );
  btnChangeScale.hidden = false;
}

async function startWatchingDevice(device, { forceRestart = false } = {}) {
  const name = device.name || 'Balança OKOK';
  const key = device.id || name;
  saveScaleInfo(device);

  if (typeof device.watchAdvertisements !== 'function') {
    appendLog('watchAdvertisements não disponível neste navegador.');
    return;
  }

  if (watchingDevices.has(key) && !forceRestart) {
    statusEl.textContent = `Escutando: ${name}`;
    return;
  }

  if (!watchingDevices.has(key)) {
    watchingDevices.add(key);
    device.addEventListener('advertisementreceived', (ev) =>
      handleAdvertisementEvent(ev, name)
    );
  }

  await device.watchAdvertisements();
  statusEl.textContent = `Escutando: ${name}`;
  appendLog(`Escutando balança (${key})! Pode subir na balança.`);
}

async function tryReconnectSavedScale({ silent = false } = {}) {
  const saved = getSavedScale();
  if (saved) btnChangeScale.hidden = false;

  if (!navigator.bluetooth || typeof navigator.bluetooth.getDevices !== 'function') {
    if (!silent) {
      appendLog('getDevices() não suportado no Bluefy; abrindo seletor...');
    }
    return false;
  }

  try {
    const devices = await navigator.bluetooth.getDevices();
    if (!devices || devices.length === 0) {
      if (!silent) appendLog('Nenhum dispositivo salvo encontrado no navegador.');
      return false;
    }

    const target = saved
      ? devices.find((d) => d.id === saved.id) || devices[0]
      : devices[0];

    appendLog(`Reconectando direto na balança salva: ${target.id || target.name}`);
    await startWatchingDevice(target);
    return true;
  } catch (err) {
    if (!silent) appendLog(`Reconectar falhou: ${formatError(err)}`);
    return false;
  }
}

async function watchScaleAdvertisementsOnly(forcePicker = false) {
  if (!navigator.bluetooth) {
    alert('Web Bluetooth não disponível. Use o Bluefy no iPhone.');
    return;
  }
  try {
    if (!forcePicker) {
      const reconnected = await tryReconnectSavedScale();
      if (reconnected) return;
    }

    statusEl.textContent = 'Buscando...';
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
    });
    appendLog(`Selecionado: ${device.name || 'Balança'} (${device.id || 'sem id'})`);
    await startWatchingDevice(device);
  } catch (err) {
    statusEl.textContent = 'Desconectado';
    appendLog(`Erro [Adv]: ${formatError(err)}`);
  }
}

btnConnect.addEventListener('click', connectScale);
btnWatchAdv.addEventListener('click', () => watchScaleAdvertisementsOnly(false));
btnChangeScale.addEventListener('click', () => watchScaleAdvertisementsOnly(true));
btnLeScan.addEventListener('click', startPassiveLeScan);

// Tenta reconectar automaticamente ao abrir a página
tryReconnectSavedScale({ silent: true });

btnSaveBle.addEventListener('click', () => {
  if (!liveReading) return;
  addRecord({
    weightKg: liveReading.weightKg,
    impedanceOhm: liveReading.impedanceOhm ?? null,
    source: 'ble',
    deviceName: connectedDeviceName,
    rawHex: liveReading.rawHex,
  });
  appendLog(`Peso ${liveReading.weightKg.toFixed(2)} kg salvo localmente e na nuvem.`);
});

btnManual.addEventListener('click', () => {
  manualInput.value = liveReading ? liveReading.weightKg.toFixed(2) : '';
  manualDialog.showModal();
});

btnCancelManual.addEventListener('click', () => manualDialog.close());

manualForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const val = parseFloat(String(manualInput.value).replace(',', '.'));
  if (Number.isFinite(val) && val >= 10 && val <= 250) {
    addRecord({ weightKg: Math.round(val * 100) / 100, source: 'manual' });
    manualDialog.close();
  }
});

btnCopyLogs.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(logsEl.textContent);
    btnCopyLogs.textContent = 'Copiado!';
    setTimeout(() => (btnCopyLogs.textContent = 'Copiar Logs'), 1500);
  } catch {
    appendLog('Não foi possível copiar automaticamente; selecione o texto acima.');
  }
});

function switchTab(target) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const active = b.getAttribute('data-tab') === target;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    const match = panel.id === `tab-${target}`;
    panel.hidden = !match;
    panel.classList.toggle('active', match);
  });
  if (target === 'analytics') {
    refreshAnalytics();
  }
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
});

btnGotoAnalytics?.addEventListener('click', () => switchTab('analytics'));

document.querySelectorAll('.period-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    currentPeriodDays = Number(btn.getAttribute('data-days'));
    document
      .querySelectorAll('.period-btn')
      .forEach((b) => b.classList.toggle('active', b === btn));
    refreshAnalytics();
  });
});

document.querySelectorAll('.metric-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    currentMetric = btn.getAttribute('data-metric');
    document
      .querySelectorAll('.metric-btn')
      .forEach((b) => b.classList.toggle('active', b === btn));
    refreshAnalytics();
  });
});

document.querySelectorAll('.tag-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tag = btn.getAttribute('data-tag');
    selectedContextTag = selectedContextTag === tag ? null : tag;
    document.querySelectorAll('.tag-chip').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-tag') === selectedContextTag);
    });
  });
});

document.querySelectorAll('.tag-filter-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    currentFilterTag = btn.getAttribute('data-filter-tag') || 'all';
    document
      .querySelectorAll('.tag-filter-btn')
      .forEach((b) => b.classList.toggle('active', b === btn));
    refreshAnalytics();
  });
});

if (chkAutoSave) {
  chkAutoSave.checked = localStorage.getItem(AUTO_SAVE_KEY) === 'true';
  chkAutoSave.addEventListener('change', () => {
    localStorage.setItem(AUTO_SAVE_KEY, String(chkAutoSave.checked));
  });
}

if (inputHeight) {
  inputHeight.value = String(heightCm);
  inputHeight.addEventListener('change', () => {
    const v = Number(inputHeight.value);
    if (v >= 100 && v <= 230) {
      heightCm = v;
      localStorage.setItem(HEIGHT_KEY, String(v));
      renderHistory();
    }
  });
}

if (inputGoal) {
  inputGoal.value = goalKg ? String(goalKg) : '';
  const updateGoal = () => {
    const v = Number(inputGoal.value);
    goalKg = v >= 30 && v <= 200 ? v : null;
    if (goalKg) localStorage.setItem(GOAL_KEY, String(goalKg));
    else localStorage.removeItem(GOAL_KEY);
    refreshAnalytics();
  };
  inputGoal.addEventListener('change', updateGoal);
  inputGoal.addEventListener('input', updateGoal);
}

if (selectSex) {
  selectSex.value = userSex;
  selectSex.addEventListener('change', () => {
    userSex = selectSex.value === 'F' ? 'F' : 'M';
    localStorage.setItem(SEX_KEY, userSex);
    updateNavyPreview();
  });
}

[inputWaist, inputNeck, inputHip].forEach((el) => {
  el?.addEventListener('input', updateNavyPreview);
});
btnClearTape?.addEventListener('click', clearTapeInputs);
updateNavyPreview();

renderHistory();
syncWithSupabase();
