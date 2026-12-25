import { AlertCircle, ArrowRight, KeyRound, MessageSquareText, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiRequestError, api } from '../api';
import type { User } from '../types';

type Status = { enabled: boolean; maskedPhone?: string | null };
type Props = {
  busy: boolean;
  setBusy: (busy: boolean) => void;
} & (
  | {
      purpose: 'login';
      onLogin: (token: string, user: User) => void;
      onRegister: () => void;
    }
  | { purpose: 'bind' }
);

function resendLabel(seconds: number) {
  if (!seconds) return '获取验证码';
  return seconds > 60 ? `${Math.ceil(seconds / 60)} 分钟后重发` : `${seconds} 秒后重发`;
}

function failureMessage(error: unknown) {
  if (error instanceof ApiRequestError) {
    if (error.timedOut || error.networkError) return error.message;
    if (error.status && error.status < 500 && error.serverMessage) return error.serverMessage;
  }
  return '服务暂时不可用，请稍后重试。';
}

function statusMessage(status: Status | null, login: boolean) {
  if (!status) return '正在检查短信服务…';
  if (status.maskedPhone) return '解绑后，该号码将无法再登录此账号。';
  if (!status.enabled) {
    return login ? '短信服务尚未配置，请使用密码登录。' : '短信服务尚未配置，暂时无法绑定手机号。';
  }
  return login ? '' : '绑定后可使用该手机号接收验证码登录。';
}

export function LoginMethodSwitch({
  settings = false,
  sms,
  disabled,
  onChange,
}: {
  settings?: boolean;
  sms: boolean;
  disabled: boolean;
  onChange: (sms: boolean) => void;
}) {
  return (
    <div className="login-methods" role="group" aria-label={settings ? '账号安全设置' : '登录方式'}>
      <button
        type="button"
        aria-pressed={!sms}
        disabled={disabled}
        onClick={() => sms && onChange(false)}
      >
        <KeyRound size={16} aria-hidden="true" />
        {settings ? '修改密码' : '密码登录'}
      </button>
      <button
        type="button"
        aria-pressed={sms}
        disabled={disabled}
        onClick={() => !sms && onChange(true)}
      >
        <Smartphone size={16} aria-hidden="true" />
        {settings ? '登录手机号' : '验证码登录'}
      </button>
    </div>
  );
}

export function SmsForm(props: Props) {
  const { purpose, busy, setBusy } = props;
  const login = purpose === 'login';
  const [status, setStatus] = useState<Status | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState<{ phone: string; until: number } | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const codeInput = useRef<HTMLInputElement>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const cooling = remaining > 0 && phone === cooldown?.phone;
  const bound = !login && !!status?.maskedPhone;
  const message = notice || statusMessage(status, login);
  const disabled = busy || (!status?.enabled && !bound);

  useEffect(() => {
    let active = true;
    const request = login ? api.smsStatus() : api.loginPhone();
    request
      .then((result) => {
        if (active) setStatus(result);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [login, attempt]);

  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((cooldown.until - Date.now()) / 1000));
      setRemaining(seconds);
      if (!seconds) setCooldown(null);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const waitToResend = (seconds: number) => {
    setCooldown({ phone, until: Date.now() + seconds * 1000 });
    setRemaining(seconds);
  };

  const validPhone = () => {
    if (/^1[3-9]\d{9}$/.test(phone)) return true;
    setError('请输入 11 位大陆手机号。');
    phoneInput.current?.focus();
    return false;
  };

  const send = async () => {
    if (disabled || bound || cooling || !validPhone()) return;
    setError('');
    setNotice('');
    setSending(true);
    setBusy(true);
    try {
      const result = await api.sendSmsCode(phone, purpose);
      waitToResend(result.retryAfter);
      setCode('');
      setNotice(result.message);
      requestAnimationFrame(() => codeInput.current?.focus());
    } catch (requestError) {
      if (
        requestError instanceof ApiRequestError &&
        requestError.status === 429 &&
        requestError.retryAfter
      ) {
        waitToResend(requestError.retryAfter);
      }
      setError(failureMessage(requestError));
    } finally {
      setBusy(false);
      setSending(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (disabled || (!bound && !validPhone())) return;
    if (!bound && !/^\d{6}$/.test(code)) {
      setError('请输入 6 位短信验证码。');
      codeInput.current?.focus();
      return;
    }
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (props.purpose === 'login') {
        const result = await api.smsLogin(phone, code);
        props.onLogin(result.token, result.user);
        return;
      }
      if (bound) {
        const result = await api.unbindLoginPhone(password);
        setStatus({ enabled: !!status?.enabled, maskedPhone: null });
        setNotice(result.message);
      } else {
        const result = await api.bindLoginPhone(phone, code, password);
        setStatus({ enabled: true, maskedPhone: result.maskedPhone });
        setNotice(result.message);
      }
      setPhone('');
      setCode('');
      setPassword('');
      setCooldown(null);
    } catch (requestError) {
      setError(failureMessage(requestError));
    } finally {
      setBusy(false);
    }
  };

  if (loadFailed) {
    return (
      <div className="sms-status">
        <p role="alert">无法获取短信服务状态，请检查网络后重试。</p>
        <button
          type="button"
          className="secondary-button"
          onClick={() => {
            setLoadFailed(false);
            setAttempt((value) => value + 1);
          }}
        >
          重试
        </button>
      </div>
    );
  }

  return (
    <form className="sms-form" onSubmit={submit} onChange={() => setError('')}>
      {bound ? (
        <p className="modal-message">
          已绑定登录手机号 <strong>{status?.maskedPhone}</strong>
        </p>
      ) : (
        <>
          <label>
            <span>手机号</span>
            <div className="auth-input">
              <Smartphone size={18} aria-hidden="true" />
              <input
                ref={phoneInput}
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                placeholder={login ? '请输入已绑定的手机号' : '请输入要绑定的手机号'}
                value={phone}
                disabled={disabled}
                aria-required="true"
                maxLength={24}
                onChange={(event) => {
                  const digits = event.target.value
                    .replace(/\D/g, '')
                    .replace(/^86(?=1\d{10}$)/, '');
                  setPhone(digits);
                  setCode('');
                  setNotice('');
                }}
              />
            </div>
          </label>
          <div className="sms-code-row">
            <label>
              <span>短信验证码</span>
              <div className="auth-input">
                <MessageSquareText size={18} aria-hidden="true" />
                <input
                  ref={codeInput}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="6 位验证码"
                  value={code}
                  disabled={disabled}
                  aria-required="true"
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                />
              </div>
            </label>
            <button
              type="button"
              className="secondary-button sms-send"
              disabled={disabled || cooling}
              onClick={send}
            >
              {sending ? '发送中…' : resendLabel(cooling ? remaining : 0)}
            </button>
          </div>
        </>
      )}
      {!login && (
        <label>
          <span>当前密码</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            disabled={disabled}
            required
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
      )}
      {error ? (
        <p className="form-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          {error}
        </p>
      ) : message ? (
        <p className="sms-status" role="status">
          {message}
          {status && !status.enabled && !bound && (
            <button
              type="button"
              className="form-link"
              onClick={() => {
                setStatus(null);
                setNotice('');
                setAttempt((value) => value + 1);
              }}
            >
              刷新
            </button>
          )}
        </p>
      ) : null}
      {props.purpose === 'login' ? (
        <div className="login-submit-stack">
          <button type="submit" className="primary-button login-button" disabled={disabled}>
            {busy && !sending ? '登录中…' : '登录系统'} <ArrowRight size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="secondary-button register-entry"
            disabled={busy}
            onClick={props.onRegister}
          >
            账号注册
          </button>
        </div>
      ) : (
        <button
          type="submit"
          className={bound ? 'secondary-button danger-button' : 'primary-button'}
          disabled={disabled}
        >
          {busy && !sending ? '处理中…' : bound ? '解除绑定' : '绑定手机号'}
        </button>
      )}
    </form>
  );
}
