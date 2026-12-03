import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFrameLoop } from '../src/core/frame-loop.js';

function clock() {
  let time = 0;
  let sequence = 0;
  const frames = new Map<number, (now: number) => void>();
  const timers = new Map<number, { at: number; callback: () => void }>();
  const host = {
    performance: { now: () => time },
    requestAnimationFrame(callback: (now: number) => void) { const id = ++sequence; frames.set(id, callback); return id; },
    cancelAnimationFrame(id: number) { frames.delete(id); },
    setTimeout(callback: () => void, delay: number) { const id = ++sequence; timers.set(id, { at: time + delay, callback }); return id; },
    clearTimeout(id: number | undefined) { if (id !== undefined) timers.delete(id); },
  };
  return { host, get pending() { return frames.size + timers.size; },
    frame(at: number) {
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= at).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]); time = due[1].at; due[1].callback();
      }
      time = at;
      const callbacks = [...frames.values()]; frames.clear();
      callbacks.forEach(callback => callback(time));
    },
  };
}

test('30 Hz visual work skips intermediate refreshes and preserves wall timestamps', () => {
  const c = clock(), rendered: number[] = [];
  const loop = createFrameLoop(c.host, () => true, () => 1000 / 30, now => { rendered.push(now); loop.request(); });
  loop.request(); loop.request();
  assert.equal(c.pending, 1);
  for (const t of [0, 1000 / 60, 1000 / 30, 50, 2000 / 30]) c.frame(t);
  assert.deepEqual(rendered, [0, 1000 / 30, 2000 / 30]);
  loop.cancel(); assert.equal(c.pending, 0);
});

test('a fast display cannot cause visual work before the deadline', () => {
  const c = clock(), rendered: number[] = [];
  const loop = createFrameLoop(c.host, () => true, () => 1000 / 30, now => { rendered.push(now); loop.request(); });
  loop.request();
  for (const t of [0, 8, 16, 24, 28, 1000 / 30]) c.frame(t);
  assert.deepEqual(rendered, [0, 1000 / 30]);
  loop.cancel();
});

test('cancel releases both wake timers and frames; resume can draw immediately', () => {
  const c = clock(), rendered: number[] = [];
  const loop = createFrameLoop(c.host, () => true, () => 1000 / 30, now => { rendered.push(now); loop.request(); });
  loop.request(); c.frame(0); loop.cancel();
  assert.equal(c.pending, 0);
  c.frame(16); assert.deepEqual(rendered, [0]);
  loop.request(); loop.cancel(); assert.equal(c.pending, 0);
  loop.request(); c.frame(20); assert.deepEqual(rendered, [0,20]);
  loop.cancel();
});

test('static drawing is uncapped and hidden surfaces do not schedule work', () => {
  const c = clock(), rendered: number[] = [];
  let visible = true;
  const loop = createFrameLoop(c.host, () => visible, () => 0, now => { rendered.push(now); loop.request(); });
  loop.request(); c.frame(0); c.frame(8); c.frame(16);
  assert.deepEqual(rendered, [0,8,16]);
  visible = false; c.frame(24); loop.request();
  assert.equal(c.pending, 0);
  loop.cancel();
});
