// Sincronização leve com Supabase Data API (PostgREST) usando Publishable Key

const SUPABASE_URL = 'https://lkaeciibiqugslrutybb.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_7wqexjQEjdNYGtAtKwZmxQ_e9lyUhjv';
const TABLE_ENDPOINT = `${SUPABASE_URL}/rest/v1/weight_records`;

function baseHeaders(extra = {}) {
  return {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    'Content-Type': 'application/json',
    ...extra,
  };
}

export async function fetchCloudRecords(limit = 500) {
  const cols = [
    'client_id',
    'weight_kg',
    'impedance_ohm',
    'bmi',
    'body_fat_pct',
    'muscle_pct',
    'visceral_fat',
    'water_pct',
    'bmr_kcal',
    'metabolic_age',
    'waist_cm',
    'neck_cm',
    'hip_cm',
    'navy_body_fat_pct',
    'context_tag',
    'source',
    'device_name',
    'raw_hex',
    'recorded_at',
  ].join(',');

  const url = `${TABLE_ENDPOINT}?select=${cols}&order=recorded_at.desc&limit=${limit}`;
  const res = await fetch(url, { headers: baseHeaders() });
  if (!res.ok) {
    throw new Error(`Supabase GET ${res.status}: ${await res.text()}`);
  }
  const rows = await res.json();
  return rows.map((row) => ({
    id: row.client_id || `${Date.parse(row.recorded_at)}`,
    weightKg: Number(row.weight_kg),
    impedanceOhm: row.impedance_ohm ?? null,
    bmi: row.bmi != null ? Number(row.bmi) : null,
    bodyFatPct: row.body_fat_pct != null ? Number(row.body_fat_pct) : null,
    musclePct: row.muscle_pct != null ? Number(row.muscle_pct) : null,
    visceralFat: row.visceral_fat != null ? Number(row.visceral_fat) : null,
    waterPct: row.water_pct != null ? Number(row.water_pct) : null,
    bmrKcal: row.bmr_kcal != null ? Number(row.bmr_kcal) : null,
    metabolicAge: row.metabolic_age ?? null,
    waistCm: row.waist_cm != null ? Number(row.waist_cm) : null,
    neckCm: row.neck_cm != null ? Number(row.neck_cm) : null,
    hipCm: row.hip_cm != null ? Number(row.hip_cm) : null,
    navyBodyFatPct:
      row.navy_body_fat_pct != null ? Number(row.navy_body_fat_pct) : null,
    contextTag: row.context_tag || null,
    source: row.source || 'ble',
    deviceName: row.device_name || null,
    rawHex: row.raw_hex || null,
    recordedAt: row.recorded_at,
    synced: true,
  }));
}

export async function upsertCloudRecord(record) {
  const payload = {
    client_id: record.id,
    weight_kg: record.weightKg,
    impedance_ohm: record.impedanceOhm ?? null,
    bmi: record.bmi ?? null,
    waist_cm: record.waistCm ?? null,
    neck_cm: record.neckCm ?? null,
    hip_cm: record.hipCm ?? null,
    navy_body_fat_pct: record.navyBodyFatPct ?? null,
    context_tag: record.contextTag ?? null,
    source: record.source || 'ble',
    device_name: record.deviceName ?? null,
    raw_hex: record.rawHex ?? null,
    recorded_at: record.recordedAt,
  };

  const res = await fetch(`${TABLE_ENDPOINT}?on_conflict=client_id`, {
    method: 'POST',
    headers: baseHeaders({
      Prefer: 'resolution=merge-duplicates,return=representation',
    }),
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`Supabase POST ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

export async function deleteCloudRecord(clientId) {
  const url = `${TABLE_ENDPOINT}?client_id=eq.${encodeURIComponent(clientId)}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: baseHeaders(),
  });
  if (!res.ok) {
    throw new Error(`Supabase DELETE ${res.status}: ${await res.text()}`);
  }
}
