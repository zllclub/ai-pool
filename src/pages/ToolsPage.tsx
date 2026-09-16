import { useCallback, useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import Alert from '@arco-design/web-react/es/Alert';
import Button from '@arco-design/web-react/es/Button';
import { Icon } from '../components/Icon';
import { api, appError } from '../services/tauri';
import type { AppError } from '../types/account';

const WECHAT_VOICE_KEY = 'wechat-voice-keycode.v1';
const keyNames: Record<number, string> = { 36: 'Return', 48: 'Tab', 49: '空格', 51: 'Delete', 53: 'Esc', 55: 'Command', 56: 'Shift', 58: 'Option', 59: 'Control', 123: '←', 124: '→', 125: '↓', 126: '↑' };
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
  const keyLabel = keyCode == null ? '尚未识别' : `${keyNames[keyCode] ?? '键盘按键'}（键码 ${keyCode}）`;

  const detect = useCallback(() => {
    setError(null); setDetecting(true); setNotice('请按下要用于微信语音转录的键…');
  }, []);
  useEffect(() => {
    if (!detecting) return;
    const capture = (event: KeyboardEvent) => {
      const code = macKeyCodes[event.code];
      if (code == null) { setError({ code: 'UNSUPPORTED_KEY', message: '暂不支持识别这个按键，请使用常规键盘按键' }); setDetecting(false); return; }
      event.preventDefault();
      window.localStorage.setItem(WECHAT_VOICE_KEY, String(code));
      setKeyCode(code); setNotice(`已识别 ${keyNames[code] ?? event.key}（键码 ${code}）`); setDetecting(false);
    };
    window.addEventListener('keydown', capture, { capture: true });
    return () => window.removeEventListener('keydown', capture, { capture: true });
  }, [detecting]);

  const simulate = useCallback(async () => {
    if (keyCode == null) return;
    setSimulating(true); setError(null); setNotice('AI Pool 将隐藏；请保持微信输入框处于焦点。');
    try {
      await getCurrentWindow().hide();
      await new Promise(resolve => window.setTimeout(resolve, 500));
      await api.simulateKeyHold(keyCode, 900);
    } catch (value) { setError(appError(value)); }
    finally { setSimulating(false); }
  }, [keyCode]);

  return <section className="tools-page" aria-label="实用工具">
    <header className="page-header"><div><h1>实用工具</h1><p>微信语音转录快捷操作</p></div></header>
    <div className="tool-card">
      <div className="tool-card-heading"><span className="tool-icon"><Icon name="keyboard" size={21}/></span><div><h2>微信语音转录</h2><p>识别一个物理按键，再模拟长按以触发微信的语音转录。</p></div></div>
      <ol className="tool-steps"><li><b>识别按键</b><span>点击后按一下你在微信中配置的语音转录键。</span></li><li><b>模拟长按</b><span>切换至微信并聚焦输入框后，长按 0.9 秒该按键。</span></li></ol>
      <div className="detected-key"><span>当前按键</span><strong>{keyLabel}</strong></div>
      <div className="tool-actions"><Button type="default" loading={detecting} disabled={simulating} onClick={() => void detect()} icon={<Icon name="keyboard"/>}>识别按键</Button><Button type="primary" loading={simulating} disabled={detecting || keyCode == null} onClick={() => void simulate()} icon={<Icon name="voice"/>}>模拟长按并转录</Button></div>
      <p className="tool-hint">识别按键时请保持此窗口在前台；模拟长按前，请在 macOS「系统设置 → 隐私与安全性」中允许 AI Pool 使用“辅助功能”。执行时窗口会自动隐藏，避免占用微信焦点。</p>
    </div>
    {notice ? <div className="tool-notice" role="status"><Icon name="check" size={15}/>{notice}</div> : null}
    {error ? <Alert className="page-alert" type="error" title={error.message} content={<code>{error.code}</code>} closable onClose={() => setError(null)}/> : null}
  </section>;
}
