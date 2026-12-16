import React, { useMemo } from 'react';
import { Line } from 'react-chartjs-2';
import './chartSetup';
import ChartShell from './ChartShell';
import { COLORES, periodoLegible } from './guia';
import useProfitData from './useProfitData';
import { formatCurrency, formatPercent } from './format';

export default function MarginByMonth({ from, to, filters }) {
  const groupBy = 'month';
  const { data, loading, error, retry } = useProfitData({ ...filters, from, to, groupBy });

  const rows = useMemo(() => (Array.isArray(data?.rows) ? data.rows : []), [data]);
  const displayRows = rows;
  const labels = useMemo(() => displayRows.map((r) => periodoLegible(r.period)), [displayRows]);
  const utilidad = useMemo(
    () => displayRows.map((r) => (r.income > 0 ? (r.profit / r.income) * 100 : 0)),
    [displayRows],
  );
  const markup = useMemo(
    () => displayRows.map((r) => (r.cost > 0 ? (r.profit / r.cost) * 100 : 0)),
    [displayRows],
  );

  const chartData = useMemo(
    () => ({
      labels,
      datasets: [
        {
          label: 'Margen',
          data: utilidad,
          borderColor: COLORES.compras,
          backgroundColor: COLORES.compras,
          tension: 0.3,
          pointRadius: 3,
        },
        {
          label: 'Markup',
          data: markup,
          borderColor: COLORES.ventas,
          backgroundColor: COLORES.ventas,
          tension: 0.3,
          pointRadius: 3,
        },
      ],
    }),
    [labels, utilidad, markup],
  );

  const options = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: true, position: 'bottom' },
        tooltip: {
          callbacks: {
            title: (items) => items[0]?.label || '',
            label: (ctx) => {
              const row = displayRows[ctx.dataIndex];
              if (!row) return '';
              const util = row.income > 0 ? (row.profit / row.income) * 100 : 0;
              const mark = row.cost > 0 ? (row.profit / row.cost) * 100 : 0;
              return [
                `Ingresos: ${formatCurrency(row.income)}`,
                `Costos: ${formatCurrency(row.cost)}`,
                `Ganancia: ${formatCurrency(row.profit)}`,
                `Margen: ${formatPercent(util)}`,
                `Markup: ${formatPercent(mark)}`,
              ];
            },
          },
        },
      },
      scales: {
        y: {
          ticks: {
            callback: (v) => formatPercent(v),
          },
          suggestedMin: 0,
        },
      },
    }),
    [displayRows],
  );

  return (
    <ChartShell
      title="Margen y markup por mes"
      loading={loading}
      error={error}
      empty={!loading && !error && displayRows.length === 0}
      onRetry={retry}
    >
      <div className="h-64">
        <Line data={chartData} options={options} />
      </div>
    </ChartShell>
  );
}



