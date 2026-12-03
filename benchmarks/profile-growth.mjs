import { mkdir, readFile, writeFile, open, copyFile, unlink } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createReadStream, createWriteStream } from 'node:fs';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { SourceMap } from 'node:module';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import ts from 'typescript';
import { chromium } from 'playwright';
import { createFixture, winter } from './browser-fixture.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { channel: { type: 'string' }, output: { type: 'string' }, renderer: { type: 'string', default: 'both' } } });
if (!['both','auto','canvas'].includes(values.renderer)) throw new Error('renderer must be auto, canvas or both');
const output = resolve(values.output ?? `${root}/benchmark-results/profile-${new Date().toISOString().replaceAll(':','-')}`);
await mkdir(output, { recursive: true });
const fixture = await createFixture({ profile: root });
const bundle = await readFile(`${root}/dist/index.js`);
const summaries = { startedAt: new Date().toISOString(), cpu: cpus()[0]?.model, bundleSha256: createHash('sha256').update(bundle).digest('hex'), profiles: [] };
let browser;

function symbolize(profile, payload) {
  const map = new SourceMap(payload);
  const files = new Map();
  for (let i=0;i<payload.sources.length;i++) if (payload.sourcesContent[i] != null) {
    const source = payload.sources[i];
    const text = payload.sourcesContent[i];
    const ast = ts.createSourceFile(source,text,ts.ScriptTarget.Latest,true,source.endsWith('tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const scopes=[];
    function walk(node) {
      if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node)) {
        let name = node.name?.getText(ast);
        if (!name && (ts.isVariableDeclaration(node.parent) || ts.isPropertyAssignment(node.parent))) name=node.parent.name.getText(ast);
        if (name) scopes.push({start:node.getStart(ast),end:node.end,name});
      }
      ts.forEachChild(node,walk);
    }
    if (source.includes('/src/core/')) walk(ast);
    files.set(source,{ast,scopes});
  }
  const mapped = structuredClone(profile);
  for(const node of mapped.nodes) {
    const cf = node.callFrame;
    if(!cf.url.endsWith('/profile.js') || cf.lineNumber<0) continue;
    const found = map.findEntry(cf.lineNumber,cf.columnNumber);
    if(!found.originalSource) continue;
    const source=found.originalSource;
    const file=files.get(source);
    let name;
    if(file) {
      const pos=file.ast.getPositionOfLineAndCharacter(found.originalLine,found.originalColumn);
      name=file.scopes.filter(s=>s.start<=pos && pos<=s.end).sort((a,b)=>(a.end-a.start)-(b.end-b.start))[0]?.name;
    }
    cf.url=source;
    cf.lineNumber=found.originalLine;
    cf.columnNumber=found.originalColumn;
    cf.functionName=name ?? found.name ?? cf.functionName;
  }
  return mapped;
}
function summarize(profile) {
  const nodes=new Map(profile.nodes.map(n=>[n.id,n]));
  const parents=new Map();
  for(const n of profile.nodes) for(const child of n.children??[])parents.set(child,n.id);
  const totals=new Map(), files=new Map();
  let all=0,idle=0,gc=0;
  function record(map,key,weight,node) {
    if(!map.has(key))map.set(key,{name:key,selfUs:0,inclusiveUs:0,node});
    map.get(key).inclusiveUs+=weight;
  }
  for(let i=0;i<(profile.samples??[]).length;i++) {
    const id=profile.samples[i], weight=profile.timeDeltas[i]??0;
    const leaf=nodes.get(id), name=leaf.callFrame.functionName;
    all+=weight;
    if(name==='(idle)')idle+=weight;
    if(name==='(garbage collector)')gc+=weight;
    const visited=new Set(), visitedFiles=new Set();
    let cursor=id;
    while(cursor!=null) {
      const n=nodes.get(cursor),f=n.callFrame;
      const source=f.url.includes('/src/') ? f.url.slice(f.url.lastIndexOf('/src/')+1) : f.url.includes('node_modules') ? f.url.slice(f.url.lastIndexOf('node_modules')) : f.url || '(VM)';
      const key=`${f.functionName||'(anonymous)'} — ${source}:${f.lineNumber+1}`;
      if(!visited.has(key)) { record(totals,key,weight,n);visited.add(key); }
      if(!visitedFiles.has(source)){record(files,source,weight,n);visitedFiles.add(source);}
      if(cursor===id) {totals.get(key).selfUs+=weight;files.get(source).selfUs+=weight;}
      cursor=parents.get(cursor);
    }
  }
  const normalize=rows=>[...rows.values()].map(({name,selfUs,inclusiveUs})=>({name,selfMs:selfUs/1000,inclusiveMs:inclusiveUs/1000,selfActivePct:all-idle>0?selfUs/(all-idle)*100:0,inclusiveActivePct:all-idle>0?inclusiveUs/(all-idle)*100:0}));
  const functions=normalize(totals),sources=normalize(files);
  return {sampledWallMs:all/1000,idleMs:idle/1000,activeSampledMs:(all-idle)/1000,gcMs:gc/1000,
    topSelf:functions.filter(r=>!r.name.startsWith('(root)')&&!r.name.startsWith('(idle)')).sort((a,b)=>b.selfMs-a.selfMs).slice(0,30),
    coreInclusive:functions.filter(r=>r.name.includes('src/core/')).sort((a,b)=>b.inclusiveMs-a.inclusiveMs).slice(0,35),
    sourceInclusive:sources.filter(r=>r.name.startsWith('src/core/')).sort((a,b)=>b.inclusiveMs-a.inclusiveMs)};
}
async function saveTrace(cdp,stream,file) {
  const handle=await open(file,'w');
  try {while(true){const chunk=await cdp.send('IO.read',{handle:stream});await handle.write(Buffer.from(chunk.data,chunk.base64Encoded?'base64':'utf8'));if(chunk.eof)break;}}
  finally {await handle.close();await cdp.send('IO.close',{handle:stream});}
}
function traceSummary(trace) {
  const names=new Map(),threads=new Map();
  for(const e of trace.traceEvents)if(e.ph==='M'&&e.name==='thread_name')threads.set(`${e.pid}:${e.tid}`,e.args.name);
  for(const e of trace.traceEvents)if(e.ph==='X'&&e.dur>0) {
    const key=`${threads.get(`${e.pid}:${e.tid}`)??e.tid}: ${e.name}`;
    if(!names.has(key))names.set(key,{name:key,count:0,wallMs:0,maxMs:0});
    const row=names.get(key);row.count++;row.wallMs+=e.dur/1000;row.maxMs=Math.max(row.maxMs,e.dur/1000);
  }
  return [...names.values()].sort((a,b)=>b.wallMs-a.wallMs).slice(0,60);
}
function nativeSummary(trace) {
  const pngs = new Set(), events = new Map();
  let pngRequests = 0;
  for (const e of trace.traceEvents) {
    const url = e.name === 'ResourceSendRequest' ? e.args?.data?.url : null;
    if (url?.startsWith('data:image/png;base64,')) { pngRequests++; pngs.add(url); }
    if (e.ph === 'X' && /(ReadbackImagePixels|DoReadbackARGBImagePixelsINTERNAL|UpdateLayoutTree)/.test(e.name)) {
      if (!events.has(e.name)) events.set(e.name, { name: e.name, count: 0, wallMs: 0, maxMs: 0 });
      const row = events.get(e.name); row.count++; row.wallMs += e.dur / 1000; row.maxMs = Math.max(row.maxMs, e.dur / 1000);
    }
  }
  return { pngRequests, uniquePngUrls: pngs.size, uniquePngUrlChars: [...pngs].reduce((sum, url) => sum + url.length, 0), nativeEvents: [...events.values()] };
}
async function report() {
  await writeFile(`${output}/summary.json`,JSON.stringify(summaries,null,2));
  const lines=['# CPU-профиль роста frost-patterns','',
    `${summaries.cpu}; Chrome ${summaries.browser}; production React, 1440×900/DPR 1.5, плотность 1.8, 20 с роста. Профилируется текущая production-сборка; параметры совпадают с профилем aurum-ui.`, '',
    'Профили снимаются отдельными запусками от сравнительного бенчмарка. V8 Profiler с интервалом 1 мс измеряет выборку стека главного потока, включая idle; это не CPU всего renderer-процесса. Время native-операций может относиться к вызывающей JS-функции или (program). Асинхронная растеризация/работа GPU не полностью представлена в V8-профиле. Трасса Chrome дополняет профиль событиями renderer/raster/GPU-процесса; суммарные длительности вложенных событий перекрываются и не равны CPU time. Накладные расходы профайлера и trace не включаются в сравнение производительности.', '',
    'Имена и координаты symbolicated.cpuprofile восстановлены через source map production-сборки. Сырые профили, карта исходников и trace (.json.gz) сохранены рядом. Для обычного JSON распакуйте trace через gunzip -k. Inclusive включает дочерние вызовы: проценты разных строк нельзя складывать. Active — все выборки, кроме (idle); это оценка по семплам, не точное время функций.',''];
  for(const row of summaries.profiles) {
    lines.push(`## ${row.renderer} → ${row.actualRenderer}`,'',
      `Семплы: wall ${row.sampledWallMs.toFixed(0)} мс; idle ${row.idleMs.toFixed(0)} мс; active ${row.activeSampledMs.toFixed(0)} мс; GC ${row.gcMs.toFixed(0)} мс.`, '',
      '| Функция/источник | Self, мс | Inclusive, мс | Inclusive от active, % |','| --- | ---: | ---: | ---: |');
    for(const f of row.coreInclusive.slice(0,18))lines.push(`| ${f.name.replaceAll('|','/')} | ${f.selfMs.toFixed(1)} | ${f.inclusiveMs.toFixed(1)} | ${f.inclusiveActivePct.toFixed(1)} |`);
    lines.push('','Наибольшее self-время, включая native/VM и зависимости:','','| Стек | Self, мс | Self от active, % |','| --- | ---: | ---: |');
    for(const f of row.topSelf.slice(0,15))lines.push(`| ${f.name.replaceAll('|','/')} | ${f.selfMs.toFixed(1)} | ${f.selfActivePct.toFixed(1)} |`);
    lines.push('','Самые длинные группы trace-событий (с перекрытием):','','| Поток: событие | Вызовы | Суммарно wall, мс | Max, мс |','| --- | ---: | ---: | ---: |');
    for(const t of row.trace.slice(0,18))lines.push(`| ${t.name} | ${t.count} | ${t.wallMs.toFixed(1)} | ${t.maxMs.toFixed(1)} |`);
    if (row.maskAssets) lines.push('', `PNG Blob создано: ${row.maskAssets.created}, всего ${(row.maskAssets.bytes/1024/1024).toFixed(2)} MiB, пик живых URL: ${row.maskAssets.peakLive}, после unmount: ${row.maskAssetsAfterUnmount?.live ?? '…'}. Суммарный объём за профиль не равен живой RAM.`, '');
    if (row.nativeDetails) {
      lines.push('', `PNG data URL запросов: ${row.nativeDetails.pngRequests}, уникальных масок: ${row.nativeDetails.uniquePngUrls}. Общая длина уникальных URL ${(row.nativeDetails.uniquePngUrlChars/1024/1024).toFixed(1)} MiB — объём строк в трассе, не RAM.`, '');
      for (const e of row.nativeDetails.nativeEvents) lines.push(`- ${e.name}: ${e.count} событий, ${e.wallMs.toFixed(1)} мс wall суммарно, максимум ${e.maxMs.toFixed(1)} мс.`);
    }
    lines.push('',`[CPU-профиль с исходными именами](${row.renderer}.symbolicated.cpuprofile), [сырой профиль](${row.renderer}.cpuprofile), [Chrome trace](${row.renderer}.trace.json.gz).`,'');
  }
  await writeFile(`${output}/report.md`,lines.join('\n'));
}
try {
  browser=await chromium.launch({headless:true,...values.channel?{channel:values.channel}:{}});
  summaries.browser=browser.version();
  const cdpBrowser=await browser.newBrowserCDPSession();
  await copyFile(`${fixture.scratch}/profile.js`,`${output}/harness.js`);
  await copyFile(`${fixture.scratch}/profile.js.map`,`${output}/harness.js.map`);
  const payload=JSON.parse(await readFile(`${fixture.scratch}/profile.js.map`,'utf8'));
  for(const renderer of values.renderer==='both'?['auto','canvas']:[values.renderer]) {
    const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1.5});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    let tracing=false;
    try {
      await page.goto(`${fixture.origin}/profile`);await page.waitForFunction(()=>!!window.bench);await page.bringToFront();
      const cdp=await page.context().newCDPSession(page);
      await cdp.send('HeapProfiler.collectGarbage');
      await page.evaluate(() => {
        const nativeCreate = URL.createObjectURL, nativeRevoke = URL.revokeObjectURL;
        const urls = new Set();
        const stats = { created: 0, bytes: 0, peakLive: 0 };
        URL.createObjectURL = function (blob) {
          const url = nativeCreate(blob);
          if (blob instanceof Blob && blob.type === 'image/png') { stats.created++; stats.bytes += blob.size; urls.add(url); stats.peakLive = Math.max(stats.peakLive, urls.size); }
          return url;
        };
        URL.revokeObjectURL = function (url) { urls.delete(url); nativeRevoke(url); };
        window.maskAssetStats = () => ({ ...stats, live: urls.size });
      });
      await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:1000});
      await cdpBrowser.send('Tracing.start',{categories:'devtools.timeline,disabled-by-default-devtools.timeline,v8,toplevel,blink.user_timing,cc,gpu',options:'record-as-much-as-possible',transferMode:'ReturnAsStream'});tracing=true;
      await cdp.send('Profiler.start');
      const result=await page.evaluate(async options=>{performance.mark('frost-growth-start');const result=await window.bench.mount(options);performance.mark('frost-growth-complete');return result;},{...winter,renderer});
      const {profile}=await cdp.send('Profiler.stop');
      const completed=new Promise(ok=>cdpBrowser.once('Tracing.tracingComplete',ok));
      await cdpBrowser.send('Tracing.end');const event=await completed;tracing=false;
      await saveTrace(cdpBrowser,event.stream,`${output}/${renderer}.trace.json`);
      await writeFile(`${output}/${renderer}.cpuprofile`,JSON.stringify(profile));
      const mapped=symbolize(profile,payload);
      await writeFile(`${output}/${renderer}.symbolicated.cpuprofile`,JSON.stringify(mapped));
      let traceData=JSON.parse(await readFile(`${output}/${renderer}.trace.json`,'utf8'));
      const trace=traceSummary(traceData), nativeDetails=nativeSummary(traceData);
      traceData=null;
      summaries.profiles.push({renderer,actualRenderer:result.actualRenderer,completionMs:result.completionMs,...summarize(mapped),trace,nativeDetails,maskAssets:await page.evaluate(()=>window.maskAssetStats()),errors});
      await pipeline(createReadStream(`${output}/${renderer}.trace.json`), createGzip(), createWriteStream(`${output}/${renderer}.trace.json.gz`));
      await unlink(`${output}/${renderer}.trace.json`);
      await page.evaluate(()=>window.bench.unmount());
      const diagnostics=await page.evaluate(()=>window.bench.diagnostics());
      summaries.profiles.at(-1).maskAssetsAfterUnmount = await page.evaluate(()=>window.maskAssetStats());
      if(errors.length||diagnostics.overlayNodes||diagnostics.pendingEngineFrames)throw new Error(JSON.stringify({errors,diagnostics}));
      await report();
      console.log(`${renderer}: ${result.actualRenderer}, complete ${result.completionMs.toFixed(0)} ms; profile and trace saved`);
    } finally {if(tracing)await cdpBrowser.send('Tracing.end').catch(()=>{});await page.close();}
  }
  summaries.finishedAt=new Date().toISOString();await report();console.log(`${output}/report.md`);
} finally {await browser?.close();await fixture.close();}
