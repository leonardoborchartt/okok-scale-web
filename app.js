import { formatHex, parseScaleBytes } from './parser.js?v=8';

const STORAGE_KEY = 'okok_web_weight_records_v1';

// Serviços BLE comuns em balanças corporais (UUIDs 128-bit sem duplicatas para compatibilidade com Bluefy)
const OPTIONAL_SERVICES = [
  '0000181d-0000-1000-8000-00805f9b34fb', // Weight Scale
  '0000181b-0000-1000-8000-00805f9b34fb', // Body Composition
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ffb0-0000-1000-8000-00805f9b34fb',
];

const statusEl = document.getElementById('ble-status');
const labelEl = document.getElementById('reading-label');
const weightEl = document.getElementById('weight-display');
const deviceNameEl = document.getElementById('device-name');
const btnConnect = document.getElementById('btn-connect');
const btnWatchAdv = document.getElementById('btn-watch-adv');
const btnSaveBle = document.getElementById('btn-save-ble');
const btnManual = document.getElementById('btn-manual');
const btnLeScan = document.getElementById('btn-lescan');
const btnCopyLogs = document.getElementById('btn-copy-logs');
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

function addRecord({ weightKg, source, deviceName = null, rawHex = null }) {
  const records = loadRecords();
  records.unshift({
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    weightKg,
    recordedAt: new Date().toISOString(),
    source,
    deviceName,
    rawHex,
  });
  saveRecords(records);
  renderHistory();
  if (!liveReading) {
    weightEl.textContent = `${weightKg.toFixed(2)} kg`;
  }
}

function deleteRecord(id) {
  const records = loadRecords().filter((r) => r.id !== id);
  saveRecords(records);
  renderHistory();
}

function renderHistory() {
  const records = loadRecords();
  historyCountEl.textContent = String(records.length);

  if (!liveReading) {
    weightEl.textContent =
      records.length > 0 ? `${records[0].weightKg.toFixed(2)} kg` : '--.-- kg';
  }

  if (records.length === 0) {
    historyListEl.innerHTML =
      '<p class="empty-msg">Nenhum peso registrado ainda.</p>';
    return;
  }

  historyListEl.innerHTML = '';
  for (const r of records) {
    const item = document.createElement('div');
    item.className = 'history-item';

    const dateStr = new Date(r.recordedAt).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const info = document.createElement('div');
    info.innerHTML = `
      <div class="history-weight">${r.weightKg.toFixed(2)} kg</div>
      <div class="history-meta">${dateStr} • ${r.source === 'ble' ? (r.deviceName || 'BLE') : 'Manual'}</div>
    `;

    const delBtn = document.createElement('button');
    delBtn.className = 'btn-delete';
    delBtn.textContent = 'Excluir';
    delBtn.addEventListener('click', () => deleteRecord(r.id));

    item.append(info, delBtn);
    historyListEl.appendChild(item);
  }
}

function handleReading(parsed, deviceName) {
  if (!parsed) return;
  liveReading = parsed;
  connectedDeviceName = deviceName;
  labelEl.textContent = parsed.protocol;
  weightEl.textContent = `${parsed.weightKg.toFixed(2)} kg`;
  deviceNameEl.textContent = `Balança: ${deviceName}`;
  btnSaveBle.hidden = false;
  btnSaveBle.textContent = parsed.isStabilized
    ? `Registrar ${parsed.weightKg.toFixed(2)} kg`
    : 'Registrar Peso';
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

async function watchScaleAdvertisementsOnly() {
  if (!navigator.bluetooth) {
    alert('Web Bluetooth não disponível. Use o Bluefy no iPhone.');
    return;
  }
  try {
    statusEl.textContent = 'Buscando (Adv)...';
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
    });
    const name = device.name || 'Dispositivo BLE';
    appendLog(`Selecionado (Adv): ${name} (${device.id || 'sem id'})`);

    if (typeof device.watchAdvertisements !== 'function') {
      appendLog('watchAdvertisements não disponível neste navegador.');
      return;
    }

    device.addEventListener('advertisementreceived', (ev) =>
      handleAdvertisementEvent(ev, name)
    );
    navigator.bluetooth.addEventListener('advertisementreceived', (ev) =>
      handleAdvertisementEvent(ev, name)
    );

    await device.watchAdvertisements();
    statusEl.textContent = `Escutando: ${name}`;
    appendLog('Escutando anúncios sem GATT! Fique em cima da balança por 5s...');
  } catch (err) {
    statusEl.textContent = 'Desconectado';
    appendLog(`Erro [Adv]: ${formatError(err)}`);
  }
}

btnConnect.addEventListener('click', connectScale);
btnWatchAdv.addEventListener('click', watchScaleAdvertisementsOnly);
btnLeScan.addEventListener('click', startPassiveLeScan);

btnSaveBle.addEventListener('click', () => {
  if (!liveReading) return;
  addRecord({
    weightKg: liveReading.weightKg,
    source: 'ble',
    deviceName: connectedDeviceName,
    rawHex: liveReading.rawHex,
  });
  appendLog(`Peso ${liveReading.weightKg.toFixed(2)} kg salvo no histórico.`);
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

renderHistory();
