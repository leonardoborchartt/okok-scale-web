// Módulo de análise de pesagens e gráfico SVG responsivo

function formatDelta(delta) {
  if (delta === null || delta === undefined || Number.isNaN(delta)) return '--';
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toFixed(2)} kg`;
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

export function renderAnalytics({ records, days }) {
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

  const filteredDesc = filterByDays(records, days).sort(
    (a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt)
  );
  const filteredAsc = [...filteredDesc].reverse();

  analysisCount.textContent = String(filteredDesc.length);

  if (filteredDesc.length === 0) {
    statCurrent.textContent = '--';
    statDeltaPrev.textContent = '--';
    statDeltaPrev.className = 'stat-val';
    statDeltaPeriod.textContent = '--';
    statDeltaPeriod.className = 'stat-val';
    statAvg.textContent = '--';
    statMin.textContent = '--';
    statMax.textContent = '--';
    chartSelected.textContent = 'Sem pesagens neste período.';
    chartContainer.innerHTML = '';
    analysisTbody.innerHTML =
      '<tr><td colspan="4" class="empty-msg">Nenhum registro no período.</td></tr>';
    return;
  }

  const weights = filteredAsc.map((r) => Number(r.weightKg));
  const current = filteredDesc[0].weightKg;
  const prev = filteredDesc.length > 1 ? filteredDesc[1].weightKg : null;
  const first = filteredAsc[0].weightKg;

  const deltaPrev = prev !== null ? current - prev : null;
  const deltaPeriod = filteredAsc.length > 1 ? current - first : null;
  const avg = weights.reduce((sum, w) => sum + w, 0) / weights.length;
  const min = Math.min(...weights);
  const max = Math.max(...weights);

  statCurrent.textContent = `${current.toFixed(2)} kg`;
  statDeltaPrev.textContent = formatDelta(deltaPrev);
  statDeltaPrev.className = `stat-val ${deltaClass(deltaPrev)}`;
  statDeltaPeriod.textContent = formatDelta(deltaPeriod);
  statDeltaPeriod.className = `stat-val ${deltaClass(deltaPeriod)}`;
  statAvg.textContent = `${avg.toFixed(2)} kg`;
  statMin.textContent = `${min.toFixed(2)} kg`;
  statMax.textContent = `${max.toFixed(2)} kg`;

  renderSvgChart(chartContainer, chartSelected, filteredAsc, min, max);
  renderAnalysisTable(analysisTbody, filteredDesc);
}

function renderSvgChart(container, selectedEl, ascRecords, minW, maxW) {
  const width = 560;
  const height = 220;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const range = Math.max(maxW - minW, 1.0);
  const yMin = minW - range * 0.15;
  const yMax = maxW + range * 0.15;
  const ySpan = yMax - yMin;

  const points = ascRecords.map((r, i) => {
    const x =
      ascRecords.length === 1
        ? padL + plotW / 2
        : padL + (i / (ascRecords.length - 1)) * plotW;
    const y = padT + ((yMax - r.weightKg) / ySpan) * plotH;
    return { x, y, record: r };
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
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="#e3ecea" stroke-dasharray="3,3" />
      <text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#60706e">${val.toFixed(1)}</text>
    `;
  });

  const firstDate = new Date(ascRecords[0].recordedAt).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
  });
  const lastDate = new Date(
    ascRecords[ascRecords.length - 1].recordedAt
  ).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

  const circles = points
    .map(
      (p, idx) => `
      <circle
        class="chart-point"
        data-idx="${idx}"
        cx="${p.x.toFixed(1)}"
        cy="${p.y.toFixed(1)}"
        r="5"
        fill="#00897b"
        stroke="#ffffff"
        stroke-width="2"
      />`
    )
    .join('');

  container.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Gráfico de evolução do peso">
      <defs>
        <linearGradient id="weightAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#00897b" stop-opacity="0.28" />
          <stop offset="100%" stop-color="#00897b" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      ${gridLines.join('')}
      ${areaPath ? `<path d="${areaPath}" fill="url(#weightAreaGrad)" />` : ''}
      ${points.length > 1 ? `<path d="${linePath}" fill="none" stroke="#00897b" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />` : ''}
      ${circles}
      <text x="${padL}" y="${height - 6}" font-size="10" fill="#60706e">${firstDate}</text>
      ${points.length > 1 ? `<text x="${width - padR}" y="${height - 6}" text-anchor="end" font-size="10" fill="#60706e">${lastDate}</text>` : ''}
    </svg>
  `;

  const latest = points[points.length - 1];
  const showPoint = (pt) => {
    const dt = new Date(pt.record.recordedAt).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    const imp = pt.record.impedanceOhm ? ` • Imp: ${pt.record.impedanceOhm}` : '';
    selectedEl.textContent = `${dt} — ${pt.record.weightKg.toFixed(2)} kg${imp}`;
  };
  showPoint(latest);

  container.querySelectorAll('.chart-point').forEach((el) => {
    const idx = Number(el.getAttribute('data-idx'));
    const handler = () => {
      container.querySelectorAll('.chart-point').forEach((c) => c.setAttribute('r', '5'));
      el.setAttribute('r', '7');
      showPoint(points[idx]);
    };
    el.addEventListener('click', handler);
    el.addEventListener('mouseenter', handler);
  });
}

function renderAnalysisTable(tbody, descRecords) {
  tbody.innerHTML = '';
  for (let i = 0; i < descRecords.length; i++) {
    const r = descRecords[i];
    const prev = i + 1 < descRecords.length ? descRecords[i + 1] : null;
    const delta = prev ? r.weightKg - prev.weightKg : null;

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
      <td class="${deltaClass(delta)}">${formatDelta(delta)}</td>
      <td>${r.impedanceOhm ?? '--'}</td>
    `;
    tbody.appendChild(tr);
  }
}
