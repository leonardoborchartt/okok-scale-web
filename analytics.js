// Módulo de análise, IMC, composição corporal e gráfico SVG com eixo temporal

export function computeBmi(weightKg, heightCm = 188) {
  if (!weightKg || !heightCm) return null;
  const h = heightCm / 100;
  return Math.round((weightKg / (h * h)) * 10) / 10;
}

/**
 * Fórmula da Marinha dos EUA (US Navy Body Fat %) em centímetros.
 * Homens: cintura + pescoço + altura
 * Mulheres: cintura + quadril + pescoço + altura
 */
export function computeUsNavyBodyFat({
  sex = 'M',
  heightCm = 188,
  waistCm,
  neckCm,
  hipCm = null,
}) {
  if (!heightCm || !waistCm || !neckCm) return null;

  let bf;
  if (sex === 'F') {
    if (!hipCm || waistCm + hipCm <= neckCm) return null;
    bf =
      495 /
        (1.29579 -
          0.35004 * Math.log10(waistCm + hipCm - neckCm) +
          0.221 * Math.log10(heightCm)) -
      450;
  } else {
    if (waistCm <= neckCm) return null;
    bf =
      495 /
        (1.0324 -
          0.19077 * Math.log10(waistCm - neckCm) +
          0.15456 * Math.log10(heightCm)) -
      450;
  }

  if (!Number.isFinite(bf) || bf < 2 || bf > 65) return null;
  return Math.round(bf * 10) / 10;
}

export function bmiCategory(bmi) {
  if (bmi == null) return '';
  if (bmi < 18.5) return 'Abaixo do peso';
  if (bmi < 25) return 'Peso normal';
  if (bmi < 30) return 'Sobrepeso';
  return 'Obesidade';
}

function formatDelta(delta, unit = 'kg') {
  if (delta === null || delta === undefined || Number.isNaN(delta)) return '--';
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toFixed(2)} ${unit}`.trim();
}

function deltaClass(delta) {
  if (delta === null || delta === undefined || Math.abs(delta) < 0.005) return '';
  return delta < 0 ? 'delta-down' : 'delta-up';
}

export function filterByDays(records, days) {
  if (!days || days <= 0) return [...records];
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  return records.filter((r) => Date.parse(r.recordedAt) >= cutoff);
}

const METRIC_META = {
  weightKg: { label: 'Peso', unit: 'kg', decimals: 2 },
  bmi: { label: 'IMC', unit: '', decimals: 1 },
  bodyFatPct: { label: 'Gordura', unit: '%', decimals: 1 },
};

function getMetricValue(record, metric, heightCm) {
  if (metric === 'weightKg') return Number(record.weightKg);
  if (metric === 'bmi') return record.bmi ?? computeBmi(record.weightKg, heightCm);
  if (metric === 'bodyFatPct')
    return record.bodyFatPct ?? record.navyBodyFatPct ?? null;
  return null;
}

export function renderAnalytics({
  records,
  days,
  metric = 'weightKg',
  goalKg = null,
  heightCm = 188,
}) {
  const statCurrent = document.getElementById('stat-current');
  const statDeltaPrev = document.getElementById('stat-delta-prev');
  const statDeltaPeriod = document.getElementById('stat-delta-period');
  const statAvg = document.getElementById('stat-avg');
  const statMin = document.getElementById('stat-min');
  const statMax = document.getElementById('stat-max');
  const chartSelected = document.getElementById('chart-selected');
  const chartContainer = document.getElementById('chart-container');
  const analysisCount = document.getElementById('analysis-count');
  const analysisTbody = document.getElementById('analysis-tbody');
  const bodyCompGrid = document.getElementById('body-comp-grid');

  const filteredDesc = filterByDays(records, days).sort(
    (a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt)
  );
  const filteredAsc = [...filteredDesc].reverse();
  const meta = METRIC_META[metric] || METRIC_META.weightKg;

  const metricAsc = filteredAsc
    .map((r) => ({ record: r, value: getMetricValue(r, metric, heightCm) }))
    .filter((item) => item.value !== null && Number.isFinite(item.value));
  const metricDesc = [...metricAsc].reverse();

  analysisCount.textContent = String(filteredDesc.length);
  renderBodyComp(bodyCompGrid, records, heightCm);

  if (metricDesc.length === 0) {
    statCurrent.textContent = '--';
    statDeltaPrev.textContent = '--';
    statDeltaPrev.className = 'stat-val';
    statDeltaPeriod.textContent = '--';
    statDeltaPeriod.className = 'stat-val';
    statAvg.textContent = '--';
    statMin.textContent = '--';
    statMax.textContent = '--';
    chartSelected.textContent = `Sem dados de ${meta.label} neste período.`;
    chartContainer.innerHTML = '';
  } else {
    const vals = metricAsc.map((x) => x.value);
    const current = metricDesc[0].value;
    const prev = metricDesc.length > 1 ? metricDesc[1].value : null;
    const first = metricAsc[0].value;

    const deltaPrev = prev !== null ? current - prev : null;
    const deltaPeriod = metricAsc.length > 1 ? current - first : null;
    const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const suffix = meta.unit ? ` ${meta.unit}` : '';

    statCurrent.textContent = `${current.toFixed(meta.decimals)}${suffix}`;
    statDeltaPrev.textContent = formatDelta(deltaPrev, meta.unit);
    statDeltaPrev.className = `stat-val ${deltaClass(deltaPrev)}`;
    statDeltaPeriod.textContent = formatDelta(deltaPeriod, meta.unit);
    statDeltaPeriod.className = `stat-val ${deltaClass(deltaPeriod)}`;
    statAvg.textContent = `${avg.toFixed(meta.decimals)}${suffix}`;
    statMin.textContent = `${min.toFixed(meta.decimals)}${suffix}`;
    statMax.textContent = `${max.toFixed(meta.decimals)}${suffix}`;

    renderSvgChart({
      container: chartContainer,
      selectedEl: chartSelected,
      items: metricAsc,
      minVal: min,
      maxVal: max,
      meta,
      goalVal: metric === 'weightKg' && goalKg ? goalKg : null,
    });
  }

  renderAnalysisTable(analysisTbody, filteredDesc, heightCm);
}

function renderBodyComp(gridEl, records, heightCm) {
  if (!gridEl) return;
  const sorted = [...records].sort(
    (a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt)
  );
  const latest = sorted[0];
  const latestWithComp = sorted.find((r) => r.bodyFatPct != null) || latest;
  const latestWithTape =
    sorted.find((r) => r.navyBodyFatPct != null || r.waistCm != null) || null;

  const bmi = latest ? latest.bmi ?? computeBmi(latest.weightKg, heightCm) : null;
  const fatVal = latest?.bodyFatPct ?? latest?.navyBodyFatPct ?? latestWithComp?.bodyFatPct;
  const whtr =
    latestWithTape?.waistCm && heightCm
      ? (latestWithTape.waistCm / heightCm).toFixed(2)
      : null;

  const items = [
    {
      label: 'IMC Atual',
      val: bmi != null ? `${bmi.toFixed(1)} (${bmiCategory(bmi)})` : '--',
    },
    {
      label: 'Gordura %',
      val: fatVal != null ? `${fatVal.toFixed(1)}%` : '--',
    },
    {
      label: 'Gordura (US Navy)',
      val:
        latestWithTape?.navyBodyFatPct != null
          ? `${latestWithTape.navyBodyFatPct.toFixed(1)}%`
          : '--',
    },
    {
      label: 'Cintura / Altura',
      val:
        latestWithTape?.waistCm != null
          ? `${latestWithTape.waistCm.toFixed(1)} cm (${whtr})`
          : '--',
    },
    {
      label: 'Músculo %',
      val: latestWithComp?.musclePct != null ? `${latestWithComp.musclePct.toFixed(1)}%` : '--',
    },
    {
      label: 'Idade Metab.',
      val: latestWithComp?.metabolicAge != null ? `${latestWithComp.metabolicAge} anos` : '--',
    },
  ];

  gridEl.innerHTML = items
    .map(
      (it) => `
      <div class="stat-box">
        <span class="stat-label">${it.label}</span>
        <strong class="stat-val">${it.val}</strong>
      </div>`
    )
    .join('');
}

function renderSvgChart({
  container,
  selectedEl,
  items,
  minVal,
  maxVal,
  meta,
  goalVal,
}) {
  const width = 560;
  const height = 220;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const effectiveMin = goalVal ? Math.min(minVal, goalVal) : minVal;
  const effectiveMax = goalVal ? Math.max(maxVal, goalVal) : maxVal;
  const range = Math.max(effectiveMax - effectiveMin, 1.0);
  const yMin = effectiveMin - range * 0.14;
  const yMax = effectiveMax + range * 0.14;
  const ySpan = yMax - yMin;

  const tMin = Date.parse(items[0].record.recordedAt);
  const tMax = Date.parse(items[items.length - 1].record.recordedAt);
  const tSpan = Math.max(tMax - tMin, 1);

  const points = items.map((item) => {
    const t = Date.parse(item.record.recordedAt);
    const x =
      items.length === 1 || tMax === tMin
        ? padL + plotW / 2
        : padL + ((t - tMin) / tSpan) * plotW;
    const y = padT + ((yMax - item.value) / ySpan) * plotH;
    return { x, y, value: item.value, record: item.record };
  });

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    points.length > 1
      ? `${linePath} L${points[points.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${points[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : '';

  const gridLines = [0, 0.5, 1].map((t) => {
    const y = padT + t * plotH;
    const val = yMax - t * ySpan;
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="var(--grid-line)" stroke-dasharray="3,3" />
      <text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${val.toFixed(1)}</text>
    `;
  });

  let goalLine = '';
  if (goalVal != null) {
    const gy = padT + ((yMax - goalVal) / ySpan) * plotH;
    goalLine = `
      <line x1="${padL}" y1="${gy.toFixed(1)}" x2="${width - padR}" y2="${gy.toFixed(1)}" stroke="#ff9800" stroke-width="1.5" stroke-dasharray="5,4" />
      <text x="${width - padR}" y="${(gy - 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#ff9800">Meta ${goalVal} kg</text>
    `;
  }

  const firstDate = new Date(tMin).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
  const lastDate = new Date(tMax).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });

  const circles = points
    .map(
      (p, idx) => `
      <circle
        class="chart-point"
        data-idx="${idx}"
        cx="${p.x.toFixed(1)}"
        cy="${p.y.toFixed(1)}"
        r="${items.length > 40 ? 3.5 : 4.5}"
        fill="var(--primary)"
        stroke="var(--card)"
        stroke-width="1.8"
      />`
    )
    .join('');

  container.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Gráfico de evolução">
      <defs>
        <linearGradient id="weightAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#00897b" stop-opacity="0.3" />
          <stop offset="100%" stop-color="#00897b" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      ${gridLines.join('')}
      ${goalLine}
      ${areaPath ? `<path d="${areaPath}" fill="url(#weightAreaGrad)" />` : ''}
      ${points.length > 1 ? `<path d="${linePath}" fill="none" stroke="var(--primary)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />` : ''}
      ${circles}
      <text x="${padL}" y="${height - 6}" font-size="10" fill="var(--muted)">${firstDate}</text>
      ${points.length > 1 ? `<text x="${width - padR}" y="${height - 6}" text-anchor="end" font-size="10" fill="var(--muted)">${lastDate}</text>` : ''}
    </svg>
  `;

  const suffix = meta.unit ? ` ${meta.unit}` : '';
  const latest = points[points.length - 1];
  const showPoint = (pt) => {
    const dt = new Date(pt.record.recordedAt).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    selectedEl.textContent = `${dt} — ${pt.value.toFixed(meta.decimals)}${suffix}`;
  };
  showPoint(latest);

  container.querySelectorAll('.chart-point').forEach((el) => {
    const idx = Number(el.getAttribute('data-idx'));
    const handler = () => {
      const baseR = items.length > 40 ? '3.5' : '4.5';
      container.querySelectorAll('.chart-point').forEach((c) => c.setAttribute('r', baseR));
      el.setAttribute('r', '7');
      showPoint(points[idx]);
    };
    el.addEventListener('click', handler);
    el.addEventListener('mouseenter', handler);
  });
}

function renderAnalysisTable(tbody, descRecords, heightCm) {
  tbody.innerHTML = '';
  if (descRecords.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="5" class="empty-msg">Nenhum registro no período.</td></tr>';
    return;
  }

  for (let i = 0; i < descRecords.length; i++) {
    const r = descRecords[i];
    const prev = i + 1 < descRecords.length ? descRecords[i + 1] : null;
    const delta = prev ? r.weightKg - prev.weightKg : null;
    const bmi = r.bmi ?? computeBmi(r.weightKg, heightCm);
    const fat = r.bodyFatPct ?? r.navyBodyFatPct;

    const dt = new Date(r.recordedAt).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${dt}</td>
      <td><strong>${r.weightKg.toFixed(2)} kg</strong></td>
      <td class="${deltaClass(delta)}">${formatDelta(delta, 'kg')}</td>
      <td>${bmi != null ? bmi.toFixed(1) : '--'}</td>
      <td>${fat != null ? `${fat.toFixed(1)}%` : '--'}</td>
    `;
    tbody.appendChild(tr);
  }
}
