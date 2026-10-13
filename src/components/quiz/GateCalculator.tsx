import { useRef, useState } from 'react';
import { X, GripHorizontal } from 'lucide-react';

// ── Expression evaluation ─────────────────────────────────────────
// Binary operators (+ - × ÷ ^) and parentheses need real precedence
// handling, which a simple "accumulator + pending operator" calculator
// model can't do correctly — that's why this exists as a small
// recursive-descent parser over a flat token list, rather than
// evaluating button-by-button. Unary functions (sin, √, 1/x, etc.) are
// NOT part of this grammar — they apply immediately to whatever's on
// screen when pressed, exactly like a real calculator, and never
// themselves become tokens.
type Token = string; // a decimal number as a string, one of + - × ÷ ^, or ( )

function evaluateTokens(tokens: Token[]): number {
  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpression(): number {
    let value = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const rhs = parseTerm();
      value = op === '+' ? value + rhs : value - rhs;
    }
    return value;
  }

  function parseTerm(): number {
    let value = parsePower();
    while (peek() === '×' || peek() === '÷') {
      const op = consume();
      const rhs = parsePower();
      if (op === '÷') {
        if (rhs === 0) throw new Error('div0');
        value = value / rhs;
      } else {
        value = value * rhs;
      }
    }
    return value;
  }

  function parsePower(): number {
    const base = parseFactor();
    if (peek() === '^') {
      consume();
      return Math.pow(base, parsePower()); // right-associative
    }
    return base;
  }

  function parseFactor(): number {
    const tok = peek();
    if (tok === '(') {
      consume();
      const value = parseExpression();
      if (peek() === ')') consume();
      return value;
    }
    if (tok === '-') {
      consume();
      return -parseFactor();
    }
    const num = consume();
    const parsed = parseFloat(num);
    if (num === undefined || Number.isNaN(parsed)) throw new Error('bad expression');
    return parsed;
  }

  if (tokens.length === 0) return 0;
  const result = parseExpression();
  if (pos < tokens.length) throw new Error('bad expression'); // leftover tokens = malformed input
  return result;
}

// Trims floating-point noise (0.1 + 0.2 → 0.3, not 0.30000000000000004)
// without hiding genuine precision for larger numbers.
function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return 'Error';
  if (Number.isInteger(n)) return n.toString();
  return Number(n.toPrecision(12)).toString();
}

const DEG = Math.PI / 180;

export default function GateCalculator({ onClose }: { onClose: () => void }) {
  const [tokens, setTokens] = useState<Token[]>([]);
  // Empty string, not '0' — this has to distinguish "nothing typed yet"
  // from "the user typed 0", or pressing an operator/paren as the very
  // first action would wrongly inject a spurious leading 0 token. The
  // display below falls back to showing '0' whenever entry is empty, so
  // visually there's no difference.
  const [entry, setEntry] = useState('');
  const [isDegree, setIsDegree] = useState(true);
  const [isInverse, setIsInverse] = useState(false);
  const [memory, setMemory] = useState(0);
  const [hasError, setHasError] = useState(false);

  // Initial position: upper-right, clear of the Navbar. Dragging updates
  // this directly rather than using a CSS anchor, so the drag math stays
  // simple (plain top/left, no right-edge arithmetic mid-drag).
  const [pos, setPos] = useState(() => ({
    x: Math.max(16, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 336),
    y: 96,
  }));
  const dragRef = useRef<{ offsetX: number; offsetY: number } | null>(null);

  function startDrag(e: React.PointerEvent) {
    dragRef.current = { offsetX: e.clientX - pos.x, offsetY: e.clientY - pos.y };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onDrag(e: React.PointerEvent) {
    if (!dragRef.current) return;
    setPos({ x: e.clientX - dragRef.current.offsetX, y: e.clientY - dragRef.current.offsetY });
  }
  function endDrag() {
    dragRef.current = null;
  }

  function reset() {
    setTokens([]);
    setEntry('');
    setHasError(false);
  }

  function pressDigit(d: string) {
    if (hasError) return;
    if (d === '.' && entry.includes('.')) return;
    setEntry((e) => e + d);
  }

  function pressBackspace() {
    if (hasError) return reset();
    setEntry((e) => e.slice(0, -1));
  }

  // Binary operators defer evaluation — push the current entry + the
  // operator onto the token list, then start a fresh entry for the
  // right-hand side.
  function pressBinaryOp(op: string) {
    if (hasError) return;
    setTokens((t) => [...t, entry, op]);
    setEntry('');
  }

  function pressOpenParen() {
    if (hasError) return;
    setTokens((t) => (entry ? [...t, entry, '('] : [...t, '(']));
    setEntry('');
  }
  function pressCloseParen() {
    if (hasError) return;
    setTokens((t) => [...t, entry || '0', ')']);
    setEntry('');
  }

  function pressEquals() {
    if (hasError) return;
    try {
      const full = entry !== '' ? [...tokens, entry] : tokens;
      const result = evaluateTokens(full);
      setEntry(formatNumber(result));
      setTokens([]);
    } catch {
      setEntry('Error');
      setHasError(true);
    }
  }

  // Unary functions apply immediately to whatever's currently displayed
  // — they never get deferred into the token list, matching how a real
  // calculator's function keys behave.
  function applyUnary(fn: (n: number) => number) {
    if (hasError) return;
    try {
      const result = fn(parseFloat(entry || '0'));
      if (!Number.isFinite(result)) throw new Error('bad result');
      setEntry(formatNumber(result));
    } catch {
      setEntry('Error');
      setHasError(true);
    }
  }

  const trig = (fn: (n: number) => number) => (n: number) => fn(isDegree ? n * DEG : n);
  const invTrig = (fn: (n: number) => number) => (n: number) => {
    const r = fn(n);
    return isDegree ? r / DEG : r;
  };

  const sinFn = isInverse ? invTrig(Math.asin) : trig(Math.sin);
  const cosFn = isInverse ? invTrig(Math.acos) : trig(Math.cos);
  const tanFn = isInverse ? invTrig(Math.atan) : trig(Math.tan);
  const logFn = isInverse ? (n: number) => Math.pow(10, n) : Math.log10;
  const lnFn = isInverse ? Math.exp : Math.log;

  const expressionPreview = [...tokens, entry].join(' ');

  const btn = (label: string, onClick: () => void, extra = '') => (
    <button
      type="button"
      onClick={onClick}
      className={`h-9 rounded-lg text-xs font-semibold bg-surface-100 dark:bg-surface-800 text-surface-700 dark:text-surface-200 hover:bg-surface-200 dark:hover:bg-surface-700 transition-colors ${extra}`}
    >
      {label}
    </button>
  );

  return (
    <div
      className="fixed z-[100] w-80 bg-white dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-2xl shadow-2xl select-none"
      style={{ left: pos.x, top: pos.y }}
    >
      {/* Drag handle + explicit close — this is the ONLY way to close it.
          There is deliberately no backdrop or outside-click handler, so
          interacting with the quiz underneath never dismisses it. */}
      <div
        onPointerDown={startDrag}
        onPointerMove={onDrag}
        onPointerUp={endDrag}
        className="flex items-center justify-between px-3 py-2 border-b border-surface-100 dark:border-surface-800 cursor-move touch-none"
      >
        <span className="flex items-center gap-1.5 text-xs font-bold text-surface-500">
          <GripHorizontal className="w-3.5 h-3.5" /> Calculator
        </span>
        <button type="button" onClick={onClose} aria-label="Close calculator" className="p-1 rounded hover:bg-surface-100 dark:hover:bg-surface-800">
          <X className="w-4 h-4 text-surface-500" />
        </button>
      </div>

      <div className="p-3 space-y-3">
        <div className="bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 rounded-xl px-3 py-2 text-right">
          <p className="text-[10px] text-surface-400 h-4 overflow-x-auto whitespace-nowrap">{expressionPreview !== entry ? expressionPreview : '\u00A0'}</p>
          <p className="text-xl font-mono font-bold text-surface-900 dark:text-white overflow-x-auto whitespace-nowrap">{entry || '0'}</p>
        </div>

        <div className="grid grid-cols-5 gap-1.5">
          {btn(isDegree ? 'Deg' : 'Rad', () => setIsDegree((d) => !d), 'text-[10px]')}
          {btn('Inv', () => setIsInverse((v) => !v), isInverse ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300' : '')}
          {btn('MC', () => setMemory(0))}
          {btn('MR', () => setEntry(formatNumber(memory)))}
          {btn('M+', () => setMemory((m) => m + parseFloat(entry || '0')))}

          {btn('M-', () => setMemory((m) => m - parseFloat(entry || '0')))}
          {btn('(', pressOpenParen)}
          {btn(')', pressCloseParen)}
          {btn('%', () => applyUnary((n) => n / 100))}
          {btn('√', () => applyUnary(Math.sqrt))}

          {btn(isInverse ? 'sin⁻¹' : 'sin', () => applyUnary(sinFn))}
          {btn(isInverse ? 'cos⁻¹' : 'cos', () => applyUnary(cosFn))}
          {btn(isInverse ? 'tan⁻¹' : 'tan', () => applyUnary(tanFn))}
          {btn('xʸ', () => pressBinaryOp('^'))}
          {btn('1/x', () => applyUnary((n) => 1 / n))}

          {btn(isInverse ? '10ˣ' : 'log', () => applyUnary(logFn))}
          {btn(isInverse ? 'eˣ' : 'ln', () => applyUnary(lnFn))}
          {btn('π', () => setEntry(formatNumber(Math.PI)))}
          {btn('e', () => setEntry(formatNumber(Math.E)))}
          {btn('÷', () => pressBinaryOp('÷'))}

          {btn('7', () => pressDigit('7'))}
          {btn('8', () => pressDigit('8'))}
          {btn('9', () => pressDigit('9'))}
          {btn('C', reset, 'bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400')}
          {btn('⌫', pressBackspace)}

          {btn('4', () => pressDigit('4'))}
          {btn('5', () => pressDigit('5'))}
          {btn('6', () => pressDigit('6'))}
          {btn('×', () => pressBinaryOp('×'))}
          {btn('x²', () => applyUnary((n) => n * n))}

          {btn('1', () => pressDigit('1'))}
          {btn('2', () => pressDigit('2'))}
          {btn('3', () => pressDigit('3'))}
          {btn('-', () => pressBinaryOp('-'))}
          {btn('=', pressEquals, 'bg-[#1a63ef] text-white hover:bg-blue-600')}

          {btn('0', () => pressDigit('0'), 'col-span-2')}
          {btn('.', () => pressDigit('.'))}
          {btn('+/-', () => applyUnary((n) => -n))}
          {btn('+', () => pressBinaryOp('+'))}
        </div>
      </div>
    </div>
  );
}
