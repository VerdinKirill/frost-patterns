import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SnowPatterns, type SnowPatternsController, type FrostQuality } from '../src/index.js';
import './style.css';

function Demo() {
  const [thickness, setThickness] = useState(200);
  const [density, setDensity] = useState(1.5);
  const [curl, setCurl] = useState(1);
  const [lineWidth, setLineWidth] = useState(6.8);
  const [glass, setGlass] = useState(0.9);
  const [backdropBlur, setBackdropBlur] = useState(1.2);
  const [snow, setSnow] = useState(true);
  const [fog, setFog] = useState(0.6);
  const [duration, setDuration] = useState(10);
  const [seed, setSeed] = useState(19);
  const [paused, setPaused] = useState(false);
  const [theme, setTheme] = useState('dawn');
  const [coverage, setCoverage] = useState<'border' | 'pane'>('pane');
  const [renderer, setRenderer] = useState<'auto' | 'canvas'>('auto');
  const [quality, setQuality] = useState<FrostQuality>('standard');
  const [engine, setEngine] = useState('');
  const [photo, setPhoto] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [ready, setReady] = useState(false);
  const frame = useRef<SnowPatternsController>(null);

  useEffect(() => {
    if (!file) { setPhoto(''); return; }
    const url = URL.createObjectURL(file);
    setPhoto(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => { setReady(false); }, [thickness, density, curl, lineWidth, glass, backdropBlur, snow, fog, duration, seed, coverage, renderer, quality]);

  const replay = () => { setReady(false); setPaused(false); frame.current?.replay(); };
  const newPattern = () => { setSeed(value => value + 1); replay(); };

  return <main>
    <header>
      <div><h1>Frost Patterns</h1><p>Перья, игольчатые пучки и ледяные розетки на стекле.</p></div>
      <a href="https://github.com/VerdinKirill/frost-patterns">GitHub ↗</a>
    </header>

    <section className="pane" data-theme={theme} data-coverage={coverage} data-ready={ready} aria-label="Предпросмотр ледяной рамки">
      <div className="landscape" aria-hidden="true" style={photo ? { backgroundImage: `url(${photo})` } : undefined}>
        {!photo && <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice">
          <circle className="moon" cx="1090" cy="200" r="34" />
          <path className="far-hill" d="M0 620 Q160 420 340 550 T690 500 T1030 530 T1400 460 L1600 560 V900 H0Z" />
          <path className="near-hill" d="M0 730 Q230 550 490 660 T980 650 T1600 610 V900 H0Z" />
          {Array.from({ length: 46 }, (_, i) => {
            const x = i * 39 - 20;
            const h = 70 + Math.sin(i * 7.3) * 35 + (i % 4) * 12;
            const y = 735 + Math.sin(i * 0.18) * 55;
            return <path key={i} className="tree" d={`M${x} ${y} l${h * 0.22} ${-h * 0.48} h${-h * 0.11} l${h * 0.12} ${-h * 0.32} h${-h * 0.08} l${h * 0.12} ${-h * 0.4} l${h * 0.12} ${h * 0.4} h${-h * 0.08} l${h * 0.12} ${h * 0.32} h${-h * 0.11} l${h * 0.22} ${h * 0.48} Z`} />;
          })}
        </svg>}
      </div>
      <div className="pane-caption"><span>Узоры на стекле</span><p>{coverage === 'border' ? <>Открытый центр.<br />Лёд по краям.</> : <>Морозное утро.</>}</p><button onClick={replay}>Повторить рост</button></div>
      <SnowPatterns quality={quality} coverage={coverage} renderer={renderer} ref={frame} thickness={thickness} density={density} curl={curl} lineWidth={lineWidth} glass={glass} backdropBlur={backdropBlur} snow={snow} fog={fog} duration={duration * 1000} seed={seed} paused={paused} onComplete={() => { setReady(true); setEngine(document.querySelector<HTMLCanvasElement>('.pane canvas[data-renderer]')?.dataset.renderer ?? 'canvas'); }} />
    </section>

    <form className="controls" onSubmit={event => event.preventDefault()} aria-label="Настройки рамки">
      <label>Расположение<select aria-label="Расположение" value={coverage} onChange={event => setCoverage(event.target.value as typeof coverage)}><option value="pane">Всё стекло</option><option value="border">По краям</option></select></label>
      <label>Рендерер<select aria-label="Рендерер" value={renderer} onChange={event => setRenderer(event.target.value as typeof renderer)}><option value="auto">Авто · WebGPU</option><option value="canvas">Canvas 2D</option></select></label>
      <label>Качество<select aria-label="Качество" value={quality} onChange={event => setQuality(event.target.value as FrostQuality)}><option value="standard">Обычное</option><option value="economy">Экономичное</option></select></label>
      <label>Размер кристаллов <output>{thickness} px</output><input aria-label="Ширина" type="range" min="50" max="300" step="10" value={thickness} onChange={event => setThickness(+event.target.value)} /></label>
      <label>Плотность <output>{density.toFixed(1)}</output><input aria-label="Плотность" type="range" min="0.3" max="2" step="0.1" value={density} onChange={event => setDensity(+event.target.value)} /></label>
      <label>Изгиб <output>{curl.toFixed(1)}</output><input aria-label="Завиток" type="range" min="0" max="2.5" step="0.1" value={curl} onChange={event => setCurl(+event.target.value)} /></label>
      <label>Толщина льда <output>×{lineWidth.toFixed(1)}</output><input aria-label="Толщина льда" type="range" min="0.5" max="12" step="0.1" value={lineWidth} onChange={event => setLineWidth(+event.target.value)} /></label>
      <label>Стеклянность <output>{Math.round(glass * 100)}%</output><input aria-label="Стеклянность" type="range" min="0" max="1" step="0.05" value={glass} onChange={event => setGlass(+event.target.value)} /></label>
      <label>Размытие фона <output>{backdropBlur} px</output><input aria-label="Размытие фона" type="range" min="0" max="8" step="0.5" value={backdropBlur} onChange={event => setBackdropBlur(+event.target.value)} /></label>
      <label>Помутнение стекла <output>{Math.round(fog * 100)}%</output><input aria-label="Помутнение стекла" type="range" min="0" max="1" step="0.05" value={fog} onChange={event => setFog(+event.target.value)} /></label>
      <label>Падающий снег<input aria-label="Падающий снег" type="checkbox" checked={snow} onChange={event => setSnow(event.target.checked)} /></label>
      <label>Время роста <output>{duration} с</output><input aria-label="Время роста" type="range" min="2" max="20" value={duration} onChange={event => setDuration(+event.target.value)} /></label>
      <label>Фон<select aria-label="Фон" value={theme} onChange={event => { setTheme(event.target.value); setFile(null); }}><option value="dawn">Зимнее утро</option><option value="night">Зимний вечер</option><option value="day">Светлое стекло</option><option value="checker">Прозрачность</option></select></label>
      <div className="actions"><button type="button" onClick={newPattern}>Новый узор</button><button type="button" aria-pressed={paused} onClick={() => setPaused(value => !value)}>{paused ? 'Продолжить' : 'Пауза'}</button></div>
      <label className="upload">Своё фото<input aria-label="Своё фото" type="file" accept="image/*" onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
    </form>

    <footer><code>{`<SnowPatterns quality="${quality}" coverage="${coverage}" thickness={${thickness}} curl={${curl.toFixed(1)}} lineWidth={${lineWidth.toFixed(1)}} glass={${glass.toFixed(2)}} backdropBlur={${backdropBlur}} snow={${snow}} fog={${fog}} seed={${seed}} />`}</code><p>{engine === 'webgpu' ? 'TypeGPU · WebGPU' : 'Canvas 2D · резервный рендерер'} · процедурная геометрия, без фотографий инея</p></footer>
  </main>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Demo /></StrictMode>);
