#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');

// ── Config ────────────────────────────────────────────────────────────────────
const CONFIG = {
  work: 25 * 60,
  shortBreak: 5 * 60,
  longBreak: 15 * 60,
  longBreakAfter: 4,       // sessions before a long break
  logFile: path.join(__dirname, 'sessions.log'),
};

// ── ANSI helpers ──────────────────────────────────────────────────────────────
const A = {
  clear: '\x1b[2J\x1b[H',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  reset: '\x1b[0m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  white: '\x1b[97m',
  bgRed: '\x1b[41m',
  bgGreen: '\x1b[42m',
  bgBlue: '\x1b[44m',
  hideCursor: '\x1b[?25l',
  showCursor: '\x1b[?25h',
};

const W = 48;
const line = (char = '─') => char.repeat(W - 2);

function box(lines) {
  const top = `${A.dim}┌${line()}┐${A.reset}`;
  const bot = `${A.dim}└${line()}┘${A.reset}`;
  const mid = lines.map(l => {
    const visible = l.replace(/\x1b\[[0-9;]*m/g, '');
    const pad = W - 2 - visible.length;
    const lp = Math.floor(pad / 2);
    const rp = pad - lp;
    return `${A.dim}│${A.reset}${' '.repeat(lp)}${l}${' '.repeat(rp)}${A.dim}│${A.reset}`;
  });
  return [top, ...mid, bot].join('\n');
}

function progressBar(elapsed, total, width = W - 10) {
  const pct = Math.min(elapsed / total, 1);
  const filled = Math.round(pct * width);
  const bar = '█'.repeat(filled) + '░'.repeat(width - filled);
  return bar;
}

function fmt(seconds) {
  const m = String(Math.floor(seconds / 60)).padStart(2, '0');
  const s = String(seconds % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function bell() { process.stdout.write('\x07'); }

// ── State ─────────────────────────────────────────────────────────────────────
let sessionCount = 0;
let totalFocusSeconds = 0;
let phase = 'work';       // 'work' | 'shortBreak' | 'longBreak'
let remaining = CONFIG.work;
let paused = false;
let running = true;
let phaseStartTime = null;
let interval = null;

function phaseDuration() {
  if (phase === 'work') return CONFIG.work;
  if (phase === 'shortBreak') return CONFIG.shortBreak;
  return CONFIG.longBreak;
}

function phaseLabel() {
  if (phase === 'work') return `${A.bold}${A.cyan}FOCUS${A.reset}`;
  if (phase === 'shortBreak') return `${A.bold}${A.green}SHORT BREAK${A.reset}`;
  return `${A.bold}${A.yellow}LONG BREAK${A.reset}`;
}

function phaseColor() {
  if (phase === 'work') return A.cyan;
  if (phase === 'shortBreak') return A.green;
  return A.yellow;
}

// ── Logging ───────────────────────────────────────────────────────────────────
function logSession(type, durationSecs) {
  const ts = new Date().toISOString();
  const line = `[${ts}] ${type.padEnd(12)} ${fmt(durationSecs)}\n`;
  fs.appendFileSync(CONFIG.logFile, line);
}

// ── Render ────────────────────────────────────────────────────────────────────
function render() {
  const total = phaseDuration();
  const elapsed = total - remaining;
  const pct = Math.round((elapsed / total) * 100);
  const color = phaseColor();
  const bar = progressBar(elapsed, total);
  const pausedTag = paused ? `  ${A.dim}[PAUSED]${A.reset}` : '';

  const content = [
    '',
    `${A.bold}${A.white}FOCUS TIMER${A.reset}  ${A.dim}session ${sessionCount + 1}${A.reset}`,
    `${A.dim}${line('─')}${A.reset}`,
    '',
    phaseLabel() + pausedTag,
    '',
    `${color}${A.bold}  ${fmt(remaining)}  ${A.reset}`,
    '',
    `${color}${bar}${A.reset}  ${String(pct).padStart(3)}%`,
    '',
    `${A.dim}total focus today: ${fmt(totalFocusSeconds)}${A.reset}`,
    '',
    `${A.dim}[p] pause/resume  [s] skip  [q] quit${A.reset}`,
    '',
  ];

  process.stdout.write(A.clear + box(content));
}

function renderComplete(label) {
  const content = [
    '',
    `${A.bold}${A.green}  ${label} complete!  ${A.reset}`,
    '',
    `${A.dim}total focus today: ${fmt(totalFocusSeconds)}${A.reset}`,
    '',
    `${A.dim}[s] start next  [q] quit${A.reset}`,
    '',
  ];
  process.stdout.write(A.clear + box(content));
  bell();
}

// ── Phase transitions ─────────────────────────────────────────────────────────
function nextPhase() {
  clearInterval(interval);

  if (phase === 'work') {
    sessionCount++;
    // totalFocusSeconds is already accumulated second-by-second in the tick
    // loop, so we must not add CONFIG.work again here (would double-count).
    logSession('work', CONFIG.work);
    renderComplete('Focus session');
    phase = (sessionCount % CONFIG.longBreakAfter === 0) ? 'longBreak' : 'shortBreak';
    remaining = phaseDuration();
    waitForSkip();
  } else {
    logSession(phase, phaseDuration());
    renderComplete(phase === 'shortBreak' ? 'Short break' : 'Long break');
    phase = 'work';
    remaining = CONFIG.work;
    waitForSkip();
  }
}

function waitForSkip() {
  // User must press [s] or [q] to advance — we re-enter tick loop on skip
}

function startTick() {
  phaseStartTime = Date.now();
  interval = setInterval(() => {
    if (paused) return;
    remaining--;
    if (phase === 'work') totalFocusSeconds++;  // accrue while work runs
    // correct for drift
    render();
    if (remaining <= 0) nextPhase();
  }, 1000);
}

// ── Input ─────────────────────────────────────────────────────────────────────
function setupInput() {
  readline.emitKeypressEvents(process.stdin);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);

  process.stdin.on('keypress', (str, key) => {
    if (!key) return;
    const k = key.name;

    if (k === 'q' || (key.ctrl && k === 'c')) {
      shutdown();
    } else if (k === 'p') {
      if (!interval) return;   // waiting between phases, pause has no meaning
      paused = !paused;
      render();
    } else if (k === 's') {
      // skip current phase / start next
      clearInterval(interval);
      interval = null;
      if (phase === 'work') {
        // partial work session — only log what was done
        const done = CONFIG.work - remaining;
        if (done > 0) {
          // totalFocusSeconds already has the right value from the tick loop
          logSession('work(skip)', done);
        }
        sessionCount++;
        phase = (sessionCount % CONFIG.longBreakAfter === 0) ? 'longBreak' : 'shortBreak';
      } else {
        phase = 'work';
      }
      remaining = phaseDuration();
      paused = false;
      startTick();
      render();
    }
  });
}

function shutdown() {
  clearInterval(interval);
  process.stdout.write(A.showCursor);
  process.stdout.write('\n');
  console.log(`\nSession ended. Total focus: ${fmt(totalFocusSeconds)}`);
  console.log(`Log saved to: ${CONFIG.logFile}`);
  process.exit(0);
}

// ── Entry point ───────────────────────────────────────────────────────────────
function main() {
  process.stdout.write(A.hideCursor);
  process.on('exit', () => process.stdout.write(A.showCursor));
  process.on('SIGINT', shutdown);

  setupInput();

  // Show config intro before first tick
  const intro = [
    '',
    `${A.bold}${A.white}FOCUS TIMER${A.reset}`,
    '',
    `${A.dim}Work:        ${fmt(CONFIG.work)}${A.reset}`,
    `${A.dim}Short break: ${fmt(CONFIG.shortBreak)}${A.reset}`,
    `${A.dim}Long break:  ${fmt(CONFIG.longBreak)} (every ${CONFIG.longBreakAfter} sessions)${A.reset}`,
    '',
    `Press ${A.bold}[s]${A.reset} to start`,
    '',
  ];
  process.stdout.write(A.clear + box(intro));

  // Wait for first [s] press
  const onFirst = (str, key) => {
    if (!key) return;
    if (key.name === 'q' || (key.ctrl && key.name === 'c')) shutdown();
    if (key.name === 's') {
      process.stdin.removeListener('keypress', onFirst);
      startTick();
      render();
    }
  };
  process.stdin.on('keypress', onFirst);
}

main();
