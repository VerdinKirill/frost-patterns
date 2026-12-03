import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { median } from './stats.mjs';

const number = (value, digits = 1) => Number.isFinite(value) ? value.toFixed(digits) : '—';
const med = (runs, get) => median(runs.map(get));

export async function writeReport(data, output) {
  const grouped = Map.groupBy ? Map.groupBy(data.cases, row => row.id) : data.cases.reduce((map, row) => map.set(row.id, [...(map.get(row.id) ?? []), row]), new Map());
  const lines = [
    '# Frost Patterns — benchmark', '',
    `Начало: ${data.startedAt}; окончание: ${data.finishedAt ?? 'выполняется'}.`, '',
    `Исходный commit: \`${data.commit ?? 'unknown'}\`. Режим: **${data.config.quick ? 'quick / smoke, сокращённые интервалы' : 'полный'}**.`, '',
    `Хост: ${data.host.cpu}, ${data.host.logicalCpus} логических CPU, ${number(data.host.ramGiB, 0)} GiB RAM; ${data.host.os}; Node ${data.host.node}.`, '',
  ];
  if (data.browser) lines.push(`Chrome ${data.browser.version}, headless, CPU throttle ×${data.config.cpuThrottle}. WebGPU: ${data.browser.webgpu ? JSON.stringify(data.browser.adapter) : 'недоступен, auto использует fallback'}.`, '');
  if (data.bundle) lines.push(`Пакет dist/index.js: ${number(data.bundle.bytes / 1024)} KiB, gzip ${number(data.bundle.gzipBytes / 1024)} KiB. SHA-256: \`${data.bundle.sha256}\`.`, '');
  lines.push('## Методика', '',
    `- Генерация геометрии: число измерений — ${data.config.geometrySamples}, после двух прогревов, одинаковый seed \`aurum-window\`. Время не включает принудительный GC; память — retained JS heap после GC при живом результате, не peak.`,
    `- Браузер: реальный React-компонент из production-сборки без StrictMode; повторов каждого профиля — ${data.config.samples}, свежая страница для каждого повтора. Драйвер прогревается отдельно; порядок профилей разворачивается через повтор.`,
    '- Фон — статичная синтетическая панель из 180 карточек, без сети и приложения aurum-ui. Размер мобильного viewport не эмулирует процессор телефона.',
    `- Статический старт включает генерацию и полную отрисовку без анимации роста. Growth использует ${data.config.growthMs / 1000} с роста, затем ${data.config.steadyMs / 1000} с устойчивой работы и 2,6 с таяния.`,
    '- Таяние — синтетическое изменение CSS-маски, opacity и blur с той же длительностью и кривой, что у aurum-ui; сам idle-адаптер приложения не импортируется.',
    '- rAF FPS и интервалы отражают частоту вызова браузерного rAF, а не аппаратно подтверждённые показы кадров. Они сопоставляются с baseline без компонента. GPU-время отдельно не измеряется.',
    '- Callback CPU — синхронное время instrumented rAF движка. Занятость главного потока вычисляется из CDP TaskDuration/Timestamp; это не общая загрузка CPU компьютера и не загрузка GPU.',
    '- Completion — вызов onComplete, не GPU fence. First canvas write — первый fill/drawImage в публичный canvas, включая потенциально прозрачное представление, а не гарантированно первый видимый кристалл.',
    '- JS heap не включает память Canvas/GPU. После удаления компонента отдельно измеряются heap, обработчики, оставшиеся DOM-слои и запланированные rAF.',
    '- В таблицах — медианы по повторам; p95 интервалов и callback — медиана p95 отдельных прогонов. Raw samples лежат в results.json.', '',
    'API измерений: [rAF](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame), [Long Tasks](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongTaskTiming), [Chrome Performance metrics](https://chromedevtools.github.io/devtools-protocol/tot/Performance/).', '',
    '## Геометрия (Node)', '',
    '| CSS размер | Density | Сегменты | Медиана, мс | p95, мс | Retained JS, MiB |',
    '| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const row of data.geometry) lines.push(`| ${row.width}×${row.height} | ${row.density} | ${row.segments} | ${number(row.elapsedMs.median)} | ${number(row.elapsedMs.p95)} | ${number(row.retainedMB.median)} |`);
  lines.push('', '## Полная отрисовка и работа после роста', '',
    '| Профиль | Реальный renderer | n | Backing pixels | Completion, мс | Baseline rAF FPS | Steady rAF FPS | Steady p95 gap, мс | Baseline main, % | Steady main, % | Engine rAF/с | JS retained, MiB |',
    '| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const [id, runs] of grouped) {
    if (runs[0].mode !== 'static') continue;
    const renderers = [...new Set(runs.map(r => r.render.value.actualRenderer))].join('/');
    const frame = runs[0].render.value;
    lines.push(`| ${id} | ${renderers} | ${runs.length} | ${frame.backingWidth}×${frame.backingHeight} | ${number(med(runs, r => r.render.value.completionMs))} | ${number(med(runs, r => r.baseline.rafFps))} | ${number(med(runs, r => r.steady.rafFps))} | ${number(med(runs, r => r.steady.frameGapP95Ms))} | ${number(med(runs, r => r.baseline.mainThreadBusyPct))} | ${number(med(runs, r => r.steady.mainThreadBusyPct))} | ${number(med(runs, r => r.steady.engineCallbacks / r.steady.elapsedMs * 1000))} | ${number(med(runs, r => r.retainedJsHeapMB))} |`);
  }
  lines.push('', '## Рост в профиле aurum-ui', '',
    '| Backend | n | Completion, мс | Growth rAF FPS | Growth p95 gap, мс | Интервалы >33мс | Growth main, % | Max callback, мс | Long tasks | Steady main, % | Melt p95 gap, мс |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const [id, runs] of grouped) {
    if (runs[0].mode !== 'growth') continue;
    lines.push(`| ${id} | ${runs.length} | ${number(med(runs, r => r.render.value.completionMs))} | ${number(med(runs, r => r.render.rafFps))} | ${number(med(runs, r => r.render.frameGapP95Ms))} | ${number(med(runs, r => r.render.frameGapsOver33ms), 0)} | ${number(med(runs, r => r.render.mainThreadBusyPct))} | ${number(med(runs, r => r.render.engineCallbackMaxMs))} | ${number(med(runs, r => r.render.longTasks.length), 0)} | ${number(med(runs, r => r.steady.mainThreadBusyPct))} | ${number(med(runs, r => r.melt?.frameGapP95Ms))} |`);
  }
  lines.push('', '## CPU процессов и RSS', '',
    'SystemInfo.getProcessInfo: сумма CPU time renderer-процессов изолированного Chrome за фазу / wall time. 100% соответствует одному полностью занятому логическому CPU. Это среднее за фазу, не пик. GPU process CPU не является загрузкой GPU. RSS — сумма ps RSS renderer-процессов в конце фазы, не peak и не private memory.', '',
    '| Профиль | Render CPU, % | Steady CPU, % | Steady GPU process CPU, % | Render RSS, MiB | Steady RSS, MiB |',
    '| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const [id, runs] of grouped) lines.push(`| ${id} | ${number(med(runs, r => r.render.rendererCpuPct))} | ${number(med(runs, r => r.steady.rendererCpuPct))} | ${number(med(runs, r => r.steady.gpuProcessCpuPct))} | ${number(med(runs, r => r.render.rendererRssMB))} | ${number(med(runs, r => r.steady.rendererRssMB))} |`);
  lines.push('', '## Очистка', '',
    '| Профиль | Engine rAF после unmount | Осталось DOM-слоёв | Pending rAF | JS delta после GC, MiB | Delta обработчиков |',
    '| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const [id, runs] of grouped) lines.push(`| ${id} | ${Math.max(...runs.map(r => r.cleanup.engineCallbacks))} | ${Math.max(...runs.map(r => r.diagnostics.overlayNodes))} | ${Math.max(...runs.map(r => r.diagnostics.pendingEngineFrames))} | ${number(med(runs, r => r.afterCleanupJsHeapDeltaMB))} | ${number(med(runs, r => r.afterCleanupListenerDelta), 0)} |`);
  lines.push('', 'Ненулевой JS heap delta сам по себе не доказывает утечку: сюда входят JIT, кэши библиотеки и браузера. rAF/DOM-проверка также не заменяет длительный heap/GPU profiling.', '', '## Ошибки', '', data.errors.length ? '```json\n' + JSON.stringify(data.errors, null, 2) + '\n```' : 'Ошибок сценариев и остаточных DOM/rAF не обнаружено.', '');
  await writeFile(join(output, 'report.md'), lines.join('\n'));
  const columns = ['id','sample','renderer','completionMs','growthOrStaticRafFps','growthOrStaticP95GapMs','growthOrStaticMainPct','steadyRafFps','steadyP95GapMs','steadyMainPct','retainedJsHeapMB','cleanupHeapDeltaMB','cleanupEngineFrames','remainingLayers','renderRendererCpuPct','steadyRendererCpuPct','steadyRendererRssMB'];
  const csv = [columns.join(','), ...data.cases.map(r => [r.id,r.sample,r.render.value.actualRenderer,r.render.value.completionMs,r.render.rafFps,r.render.frameGapP95Ms,r.render.mainThreadBusyPct,r.steady.rafFps,r.steady.frameGapP95Ms,r.steady.mainThreadBusyPct,r.retainedJsHeapMB,r.afterCleanupJsHeapDeltaMB,r.cleanup.engineCallbacks,r.diagnostics.overlayNodes,r.render.rendererCpuPct,r.steady.rendererCpuPct,r.steady.rendererRssMB].map(v => JSON.stringify(v ?? '')).join(','))];
  await writeFile(join(output, 'samples.csv'), csv.join('\n') + '\n');
}
