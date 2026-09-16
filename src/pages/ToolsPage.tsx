import { useCallback, useEffect, useRef, useState } from 'react';
import Alert from '@arco-design/web-react/es/Alert';
import Button from '@arco-design/web-react/es/Button';
import { Icon } from '../components/Icon';
import { api, appError } from '../services/tauri';
import type { AppError } from '../types/account';

const WECHAT_VOICE_KEY = 'wechat-voice-keycode.v1';
const keyNames: Record<number, string> = { 36: 'Return', 48: 'Tab', 49: '空格', 51: 'Delete', 53: 'Esc', 55: 'Command', 56: 'Shift', 58: 'Option', 59: 'Control', 63: 'Fn', 123: '←', 124: '→', 125: '↓', 126: '↑' };
const macKeyCodes: Record<string, number> = {
  KeyA: 0, KeyS: 1, KeyD: 2, KeyF: 3, KeyH: 4, KeyG: 5, KeyZ: 6, KeyX: 7, KeyC: 8, KeyV: 9, KeyB: 11, KeyQ: 12, KeyW: 13, KeyE: 14, KeyR: 15, KeyY: 16, KeyT: 17,
  Digit1: 18, Digit2: 19, Digit3: 20, Digit4: 21, Digit6: 22, Digit5: 23, Equal: 24, Digit9: 25, Digit7: 26, Minus: 27, Digit8: 28, Digit0: 29, BracketRight: 30, KeyO: 31, KeyU: 32, BracketLeft: 33, KeyI: 34, KeyP: 35,
  Enter: 36, KeyL: 37, KeyJ: 38, Quote: 39, KeyK: 40, Semicolon: 41, Backslash: 42, Comma: 43, Slash: 44, KeyN: 45, KeyM: 46, Period: 47, Tab: 48, Space: 49, Backquote: 50, Backspace: 51, Escape: 53,
  MetaLeft: 55, ShiftLeft: 56, CapsLock: 57, AltLeft: 58, ControlLeft: 59, ShiftRight: 60, AltRight: 61, ControlRight: 62, MetaRight: 54, ArrowLeft: 123, ArrowRight: 124, ArrowDown: 125, ArrowUp: 126,
};

function savedKeyCode() {
  const stored = window.localStorage.getItem(WECHAT_VOICE_KEY);
  if (stored === null) return null;
  const value = Number(stored);
  return Number.isInteger(value) && value >= 0 && value <= 255 ? value : null;
}

export function ToolsPage() {
  const [keyCode, setKeyCode] = useState(savedKeyCode);
  const [detecting, setDetecting] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [notice, setNotice] = useState('');
  const pointerHeldRef = useRef(false);
  const nativeKeyDownRef = useRef(false);
  const keyLabel = keyCode == null ? '尚未识别' : `${keyNames[keyCode] ?? '键盘按键'}（键码 ${keyCode}）`;

  const detect = useCallback(() => {
    setError(null);
    setDetecting(true);
    setNotice('请按下要用于微信语音转录的键…');
  }, []);

  useEffect(() => {
    if (!detecting) return;
    const capture = (event: KeyboardEvent) => {
      const code = macKeyCodes[event.code];
      if (code == null) {
        setError({ code: 'UNSUPPORTED_KEY', message: '暂不支持识别这个按键，请使用常规键盘按键' });
        setDetecting(false);
        return;
      }
      event.preventDefault();
      window.localStorage.setItem(WECHAT_VOICE_KEY, String(code));
      setKeyCode(code);
      setNotice(`已识别 ${keyNames[code] ?? event.key}（键码 ${code}）`);
      setDetecting(false);
    };
    window.addEventListener('keydown', capture, { capture: true });
    return () => window.removeEventListener('keydown', capture, { capture: true });
  }, [detecting]);

  const selectFn = useCallback(() => {
    window.localStorage.setItem(WECHAT_VOICE_KEY, '63');
    setKeyCode(63);
    setError(null);
    setNotice('已选择 Fn 键（键码 63）');
  }, []);

  const releaseSimulatedKey = useCallback(async () => {
    pointerHeldRef.current = false;
    if (!nativeKeyDownRef.current || keyCode == null) return;
    nativeKeyDownRef.current = false;
    try {
      await api.simulateKeyUp(keyCode);
      setNotice('已松开模拟按键');
    } catch (value) {
      setError(appError(value));
    } finally {
      setSimulating(false);
    }
  }, [keyCode]);

  const pressSimulatedKey = useCallback(async () => {
    if (keyCode == null || pointerHeldRef.current) return;
    pointerHeldRef.current = true;
    setSimulating(true);
    setError(null);
    setNotice('正在模拟按下；松开鼠标时释放按键');
    try {
      await api.simulateKeyDown(keyCode);
      nativeKeyDownRef.current = true;
      if (!pointerHeldRef.current) await releaseSimulatedKey();
    } catch (value) {
      pointerHeldRef.current = false;
      nativeKeyDownRef.current = false;
      setSimulating(false);
      setError(appError(value));
    }
  }, [keyCode, releaseSimulatedKey]);

  useEffect(() => {
    const release = () => { void releaseSimulatedKey(); };
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('blur', release);
      release();
    };
  }, [releaseSimulatedKey]);

  return <section className="tools-page" aria-label="实用工具">
    <header className="page-header"><div><h1>实用工具</h1><p>微信语音转录快捷操作</p></div></header>
    <div className="tool-card">
      <div className="tool-card-heading"><span className="tool-icon"><Icon name="keyboard" size={21}/></span><div><h2>微信语音转录</h2><p>识别一个物理按键，再模拟长按以触发微信的语音转录。</p></div></div>
      <ol className="tool-steps"><li><b>识别按键</b><span>点击后按一下你在微信中配置的语音转录键。</span></li><li><b>模拟长按</b><span>按住按钮发送按下事件；松开鼠标时释放按键。</span></li></ol>
      <div className="detected-key"><span>当前按键</span><strong>{keyLabel}</strong></div>
      <div className="tool-actions"><Button type="default" loading={detecting} disabled={simulating} onClick={detect} icon={<Icon name="keyboard"/>}>识别按键</Button><Button type="default" disabled={detecting || simulating} onClick={selectFn} icon={<Icon name="keyboard"/>}>使用 Fn 键</Button><Button type="primary" className={simulating ? 'is-holding-key' : ''} disabled={detecting || keyCode == null} onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); void pressSimulatedKey(); }} onPointerUp={() => void releaseSimulatedKey()} onPointerCancel={() => void releaseSimulatedKey()} icon={<Icon name="voice"/>}>{simulating ? '按住中，松开释放' : '按住模拟按键'}</Button></div>
      <p className="tool-hint">Fn 是 macOS 的硬件修饰键，不能由网页可靠识别，可直接点击“使用 Fn 键”。按钮不会隐藏窗口或切换应用；鼠标按住多久，模拟键就保持多久。模拟前需允许 AI Pool 使用“辅助功能”。</p>
    </div>
    {notice ? <div className="tool-notice" role="status"><Icon name="check" size={15}/>{notice}</div> : null}
    {error ? <Alert className="page-alert" type="error" title={error.message} content={<code>{error.code}</code>} closable onClose={() => setError(null)}/> : null}
  </section>;
}
