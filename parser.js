// Decodificador de pacotes BLE para balanças corporais (GATT 0x181D / OKOK)

export function formatHex(dataViewOrBytes) {
  const bytes =
    dataViewOrBytes instanceof DataView
      ? new Uint8Array(
          dataViewOrBytes.buffer,
          dataViewOrBytes.byteOffset,
          dataViewOrBytes.byteLength
        )
      : new Uint8Array(dataViewOrBytes);

  return Array.from(bytes)
    .map((b) => b.toString(16).padLeft ? b.toString(16).padStart(2, '0').toUpperCase() : b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

function isPlausibleWeight(kg) {
  return Number.isFinite(kg) && kg >= 10 && kg <= 250;
}

function round2(val) {
  return Math.round(val * 100) / 100;
}

/**
 * Decodifica característica padrão GATT Weight Measurement (0x2A9D).
 */
export function parseGattWeightMeasurement(bytes) {
  if (!bytes || bytes.length < 3) return null;

  const flags = bytes[0];
  const isImperial = (flags & 0x01) !== 0;
  const raw = bytes[1] | (bytes[2] << 8); // Little-endian uint16
  const weightKg = isImperial ? raw * 0.01 * 0.45359237 : raw * 0.005;

  if (!isPlausibleWeight(weightKg)) return null;

  return {
    weightKg: round2(weightKg),
    isStabilized: true,
    protocol: 'GATT 0x2A9D',
    rawHex: formatHex(bytes),
  };
}

/**
 * Tenta decodificar pacotes proprietários comuns de balanças OKOK / Chipsea.
 */
export function parseScaleBytes(bytes, charUuid = '') {
  const arr =
    bytes instanceof DataView
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes);

  const uuidLower = String(charUuid).toLowerCase();
  const rawHex = formatHex(arr);

  if (uuidLower.includes('2a9d')) {
    const standard = parseGattWeightMeasurement(arr);
    if (standard) return standard;
  }

  // Padrão OKOK / SL0382 (15 bytes começando com 0xC0)
  // Ex: C0 1E 25 AD 17 70 0A 01 25 D0 3E 7D 40 E8 55
  // Bytes [2..3] big-endian = peso * 100 (kg); [4..5] = impedância; byte [8] bit 0 = estabilizado
  if (arr.length >= 15 && arr[0] === 0xc0) {
    const raw = (arr[2] << 8) | arr[3];
    const kg = raw / 100.0;
    if (isPlausibleWeight(kg)) {
      const impedanceRaw = (arr[4] << 8) | arr[5];
      const stabilized = (arr[8] & 0x01) !== 0;
      return {
        weightKg: round2(kg),
        impedanceOhm: impedanceRaw > 0 ? impedanceRaw : null,
        isStabilized: stabilized,
        protocol: stabilized ? 'OKOK SL0382 (Estabilizado)' : 'OKOK SL0382 (Medindo...)',
        rawHex,
      };
    }
  }

  // Padrão OKOK / Chipsea clássico (13+ bytes começando com 0x10, 0x11 ou 0x20)
  if (arr.length >= 13 && (arr[0] === 0x10 || arr[0] === 0x11 || arr[0] === 0x20)) {
    const raw = (arr[2] << 8) | arr[3];
    const kg = raw / 100.0;
    if (isPlausibleWeight(kg)) {
      const status = arr[4] ?? 0;
      return {
        weightKg: round2(kg),
        isStabilized: (status & 0x01) !== 0 || status === 0,
        protocol: `OKOK (0x${arr[0].toString(16).toUpperCase()})`,
        rawHex,
      };
    }
  }

  // Padrão comum Chipsea/OKOK GATT notify (ex: CA ... ou CF ... ou 0x02/0x10 com peso em big-endian)
  if (arr.length >= 6 && (arr[0] === 0xcf || arr[0] === 0xca)) {
    const rawBe = (arr[2] << 8) | arr[3];
    const kg = rawBe / 100.0;
    if (isPlausibleWeight(kg)) {
      return {
        weightKg: round2(kg),
        isStabilized: true,
        protocol: `OKOK-GATT (0x${arr[0].toString(16).toUpperCase()})`,
        rawHex,
      };
    }
  }

  return null;
}
