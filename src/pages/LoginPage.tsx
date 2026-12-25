import { COACH_CATEGORIES, isCoachCategory, type CoachCategory } from '../../shared/coach-categories';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  LockKeyhole,
  Plus,
  UserRound,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LOGIN_ERROR_MESSAGES, loginFailureMessage } from '../../shared/login-errors';
import { PROJECTS, projectLabel } from '../../shared/projects';
import { PROVINCES, PROVINCE_CITIES } from '../../shared/regions';
import { ApiRequestError, api } from '../api';
import { BrandLogo } from '../components/BrandLogo';
import { IcpFooter } from '../components/IcpFooter';
import { LoginMethodSwitch, SmsForm } from '../components/SmsForm';
import type { ProjectTeam, User } from '../types';

import {
  REGISTRATION_GENDERS,
  validateRegistrationDemographics,
} from '../../shared/registration-demographics';

type Mode = 'login' | 'register';

const OLYMPIC_DISCIPLINES = [
  { label: '射箭', english: 'Archery', gif: '/assets/olympic-sports-login-v1/archery.gif' },
  {
    label: '花样游泳',
    english: 'Artistic Swimming',
    gif: '/assets/olympic-sports-login-v1/artistic swimming.gif',
    col: 1,
    row: 0,
  },
  {
    label: '田径',
    english: 'Athletics',
    gif: '/assets/olympic-sports-login-v1/athletics.gif',
    col: 2,
    row: 0,
  },
  {
    label: '羽毛球',
    english: 'Badminton',
    gif: '/assets/olympic-sports-login-v1/badminton.gif',
    col: 3,
    row: 0,
  },
  {
    label: '棒球',
    english: 'Baseball',
    gif: '/assets/olympic-sports-login-v1/baseball.gif',
    col: 4,
    row: 0,
  },
  {
    label: '垒球',
    english: 'Softball',
    gif: '/assets/olympic-sports-login-v1/softball.gif',
    col: 5,
    row: 0,
  },
  {
    label: '篮球',
    english: 'Basketball',
    gif: '/assets/olympic-sports-login-v1/basketball.gif',
    col: 6,
    row: 0,
  },
  {
    label: '三人篮球',
    english: 'Basketball 3X3',
    gif: '/assets/olympic-sports-login-v1/3x3 basketball.gif',
    col: 0,
    row: 1,
  },
  {
    label: '沙滩排球',
    english: 'Beach Volleyball',
    gif: '/assets/olympic-sports-login-v1/beach volleyball.gif',
    col: 1,
    row: 1,
  },
  {
    label: '拳击',
    english: 'Boxing',
    gif: '/assets/olympic-sports-login-v1/boxing.gif',
    col: 2,
    row: 1,
  },
  {
    label: '激流回旋',
    english: 'Canoe Slalom',
    gif: '/assets/olympic-sports-login-v1/canoe slalom.gif',
    col: 3,
    row: 1,
  },
  {
    label: '静水皮划艇',
    english: 'Canoe Sprint',
    gif: '/assets/olympic-sports-login-v1/canoe sprint.gif',
    col: 4,
    row: 1,
  },
  {
    label: '自由式小轮车',
    english: 'Cycling BMX Freestyle',
    gif: '/assets/olympic-sports-login-v1/cycling BMX freestyle.gif',
    col: 5,
    row: 1,
  },
  {
    label: '竞速小轮车',
    english: 'Cycling BMX Racing',
    gif: '/assets/olympic-sports-login-v1/cycling BMX racing.gif',
    col: 6,
    row: 1,
  },
  {
    label: '山地自行车',
    english: 'Cycling Mountain Bike',
    gif: '/assets/olympic-sports-login-v1/cycling mountain bike.gif',
    col: 0,
    row: 2,
  },
  {
    label: '公路自行车',
    english: 'Cycling Road',
    gif: '/assets/olympic-sports-login-v1/cycling road.gif',
    col: 1,
    row: 2,
  },
  {
    label: '场地自行车',
    english: 'Cycling Track',
    gif: '/assets/olympic-sports-login-v1/cycling track.gif',
    col: 2,
    row: 2,
  },
  {
    label: '跳水',
    english: 'Diving',
    gif: '/assets/olympic-sports-login-v1/diving.gif',
    col: 3,
    row: 2,
  },
  {
    label: '盛装舞步',
    english: 'Equestrian Dressage',
    gif: '/assets/olympic-sports-login-v1/equestrian dressage.gif',
    col: 4,
    row: 2,
  },
  {
    label: '马术三项',
    english: 'Equestrian Eventing',
    gif: '/assets/olympic-sports-login-v1/equestrian eventing.gif',
    col: 5,
    row: 2,
  },
  {
    label: '场地障碍',
    english: 'Equestrian Jumping',
    gif: '/assets/olympic-sports-login-v1/equestrian jumping.gif',
    col: 6,
    row: 2,
  },
  {
    label: '击剑',
    english: 'Fencing',
    gif: '/assets/olympic-sports-login-v1/fencing.gif',
    col: 0,
    row: 3,
  },
  {
    label: '足球',
    english: 'Football',
    gif: '/assets/olympic-sports-login-v1/football.gif',
    col: 1,
    row: 3,
  },
  {
    label: '高尔夫',
    english: 'Golf',
    gif: '/assets/olympic-sports-login-v1/golf.gif',
    col: 2,
    row: 3,
  },
  {
    label: '竞技体操',
    english: 'Artistic Gymnastics',
    gif: '/assets/olympic-sports-login-v1/artistic gymnastics.gif',
    col: 3,
    row: 3,
  },
  {
    label: '艺术体操',
    english: 'Rhythmic Gymnastics',
    gif: '/assets/olympic-sports-login-v1/rhythmic gymnastics.gif',
    col: 4,
    row: 3,
  },
  {
    label: '手球',
    english: 'Handball',
    gif: '/assets/olympic-sports-login-v1/handball.gif',
    col: 5,
    row: 3,
  },
  {
    label: '曲棍球',
    english: 'Hockey',
    gif: '/assets/olympic-sports-login-v1/hockey.gif',
    col: 6,
    row: 3,
  },
  {
    label: '柔道',
    english: 'Judo',
    gif: '/assets/olympic-sports-login-v1/judo.gif',
    col: 0,
    row: 4,
  },
  {
    label: '空手道·型',
    english: 'Karate Kata',
    gif: '/assets/olympic-sports-login-v1/karate kata.gif',
    col: 1,
    row: 4,
  },
  {
    label: '空手道·组手',
    english: 'Karate Kumite',
    gif: '/assets/olympic-sports-login-v1/karate kumite.gif',
    col: 2,
    row: 4,
  },
  {
    label: '马拉松游泳',
    english: 'Marathon Swimming',
    gif: '/assets/olympic-sports-login-v1/marathon swimming.gif',
    col: 3,
    row: 4,
  },
  {
    label: '现代五项',
    english: 'Modern Pentathlon',
    gif: '/assets/olympic-sports-login-v1/modern pentathlon.gif',
    col: 4,
    row: 4,
  },
  {
    label: '赛艇',
    english: 'Rowing',
    gif: '/assets/olympic-sports-login-v1/rowing.gif',
    col: 5,
    row: 4,
  },
  {
    label: '七人制橄榄球',
    english: 'Rugby',
    gif: '/assets/olympic-sports-login-v1/rugby.gif',
    col: 6,
    row: 4,
  },
  {
    label: '帆船',
    english: 'Sailing',
    gif: '/assets/olympic-sports-login-v1/sailing.gif',
    col: 0,
    row: 5,
  },
  {
    label: '射击',
    english: 'Shooting',
    gif: '/assets/olympic-sports-login-v1/shooting.gif',
    col: 1,
    row: 5,
  },
  {
    label: '滑板',
    english: 'Skateboarding',
    gif: '/assets/olympic-sports-login-v1/skateboarding.gif',
    col: 2,
    row: 5,
  },
  {
    label: '运动攀岩',
    english: 'Sport Climbing',
    gif: '/assets/olympic-sports-login-v1/sport climbing.gif',
    col: 3,
    row: 5,
  },
  {
    label: '冲浪',
    english: 'Surfing',
    gif: '/assets/olympic-sports-login-v1/surfing.gif',
    col: 4,
    row: 5,
  },
  {
    label: '游泳',
    english: 'Swimming',
    gif: '/assets/olympic-sports-login-v1/swimming.gif',
    col: 5,
    row: 5,
  },
  {
    label: '乒乓球',
    english: 'Table Tennis',
    gif: '/assets/olympic-sports-login-v1/table tennis.gif',
    col: 6,
    row: 5,
  },
  {
    label: '跆拳道',
    english: 'Taekwondo',
    gif: '/assets/olympic-sports-login-v1/taekwondo.gif',
    col: 0,
    row: 6,
  },
  {
    label: '网球',
    english: 'Tennis',
    gif: '/assets/olympic-sports-login-v1/tennis.gif',
    col: 1,
    row: 6,
  },
  {
    label: '蹦床',
    english: 'Trampoline Gymnastics',
    gif: '/assets/olympic-sports-login-v1/trampoline gymnastics.gif',
    col: 2,
    row: 6,
  },
  {
    label: '铁人三项',
    english: 'Triathlon',
    gif: '/assets/olympic-sports-login-v1/triathlon.gif',
    col: 3,
    row: 6,
  },
  {
    label: '排球',
    english: 'Volleyball',
    gif: '/assets/olympic-sports-login-v1/volleyball.gif',
    col: 4,
    row: 6,
  },
  {
    label: '水球',
    english: 'Water Polo',
    gif: '/assets/olympic-sports-login-v1/water polo.gif',
    col: 5,
    row: 6,
  },
  {
    label: '举重',
    english: 'Weightlifting',
    gif: '/assets/olympic-sports-login-v1/weightlifting.gif',
    col: 6,
    row: 6,
  },
  {
    label: '摔跤',
    english: 'Wrestling',
    gif: '/assets/olympic-sports-login-v1/wrestling.gif',
    col: 0,
    row: 7,
  },
] as const;

const OLYMPIC_SPRITE_ROW_Y = [-16, -73, -131, -186, -246, -300, -358, -408] as const;

export function LoginPage({ onLogin }: { onLogin: (token: string, user: User) => void }) {
  const [mode, setMode] = useState<Mode>('login');
  const [smsLogin, setSmsLogin] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [savedUsername, setSavedUsername] = useState('');
  const [rememberPassword, setRememberPassword] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const loginEdited = useRef(false);
  const savedAccount = !!savedUsername && savedUsername === username.trim().toLowerCase();
  const useSavedPassword = mode === 'login' && savedAccount && rememberPassword && !password;
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [project, setProject] = useState('');
  const [team, setTeam] = useState('');
  const [customTeam, setCustomTeam] = useState<{ project: string; name: string } | null>(null);
  const [addingTeam, setAddingTeam] = useState(false);
  const [teamName, setTeamName] = useState('');
  const [teams, setTeams] = useState<ProjectTeam[]>([]);
  const [gender, setGender] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [identity, setIdentity] = useState<'ATL' | CoachCategory>('ATL');
  const role = identity === 'ATL' ? 'ATL' : 'SCC';
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'gender' | 'birthDate', string>>>(
    {}
  );
  const registerFormRef = useRef<HTMLFormElement>(null);
  const teamSelectRef = useRef<HTMLSelectElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const successHeadingRef = useRef<HTMLHeadingElement>(null);
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [phone, setPhone] = useState('');
  const [nativePlaceProvince, setNativePlaceProvince] = useState('');
  const [nativePlaceCity, setNativePlaceCity] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const projectTeams = teams.filter((item) => item.project === project);

  useEffect(() => {
    // 旧选项只允许记住账号，不据此开启密码保存。手动输入后不再覆盖表单。
    localStorage.removeItem('jingji.rememberedUsername');
    let active = true;
    api
      .rememberedUsername()
      .then((saved) => {
        if (!active || !saved) return;
        setSavedUsername(saved);
        if (loginEdited.current) return;
        setUsername(saved);
        setRememberPassword(true);
      })
      .catch(() => {
        // 读取失败时仍可输入密码登录。
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    api
      .registrationTeams()
      .then((result) => setTeams(result.teams))
      .catch(() => setTeams([]));
  }, []);

  useEffect(() => {
    if (
      !projectTeams.some((item) => item.name === team) &&
      !(role === 'SCC' && customTeam?.project === project && customTeam.name === team)
    ) {
      setTeam(projectTeams[0]?.name || '');
    }
  }, [project, teams, role, customTeam, team]);

  const confirmTeam = () => {
    const name = teamName.trim();
    if (name.length < 2 || name.length > 30) {
      reportRegistrationError('队伍名称须为2—30个字符。');
      return;
    }
    setCustomTeam(projectTeams.some((item) => item.name === name) ? null : { project, name });
    setTeam(name);
    setAddingTeam(false);
    setTeamName('');
    setError('');
    requestAnimationFrame(() => teamSelectRef.current?.focus());
  };

  const switchMode = (next: Mode) => {
    loginEdited.current = next === 'register' || !!success;
    setMode(next);
    setSmsLogin(false);
    if (next === 'register') setUsername(phone);
    if (next === 'login' && !success && savedUsername) setUsername(savedUsername);
    setRememberPassword(next === 'login' && !success && !!savedUsername);
    setError('');
    setSuccess('');
    setFieldErrors({});
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    requestAnimationFrame(() => headingRef.current?.focus());
  };

  const changeRememberPassword = async (checked: boolean) => {
    setError('');
    setRememberPassword(checked);
    if (checked || !savedAccount) return;
    setForgetting(true);
    try {
      await api.forgetPassword();
      setSavedUsername('');
    } catch {
      setRememberPassword(true);
      setError('未能清除本机保存的登录信息，请重试。');
    } finally {
      setForgetting(false);
    }
  };

  const login = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || forgetting) return;
    loginEdited.current = true;
    setError('');
    if (!username.trim() || (!password && !useSavedPassword)) {
      setError(LOGIN_ERROR_MESSAGES.MISSING_CREDENTIALS);
      return;
    }
    setSubmitting(true);
    try {
      const result = useSavedPassword
        ? await api.loginWithSavedPassword(username)
        : await api.login(username, password, rememberPassword);
      onLogin(result.token, result.user);
    } catch (requestError) {
      if (useSavedPassword && requestError instanceof ApiRequestError && requestError.status === 401) {
        setSavedUsername('');
        setRememberPassword(false);
        setError('登录信息已失效，请重新输入密码。');
        return;
      }
      // 按服务端错误码映射提示；5xx 与内部错误不向用户展示原始内容。
      setError(
        requestError instanceof ApiRequestError
          ? loginFailureMessage({
              code: requestError.code,
              status: requestError.status,
              serverMessage: requestError.serverMessage,
              timedOut: requestError.timedOut,
              networkError: requestError.networkError,
            })
          : (requestError instanceof Error && requestError.message) ||
              LOGIN_ERROR_MESSAGES.LOGIN_FAILED
      );
    } finally {
      setSubmitting(false);
    }
  };

  const reportRegistrationError = (message: string) => {
    setError(message);
    requestAnimationFrame(() => {
      const form = registerFormRef.current;
      (
        form?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
        form?.querySelector<HTMLElement>('[role="alert"]')
      )?.focus();
    });
  };

  const register = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setError('');
    if (password !== confirmPassword) {
      reportRegistrationError('两次输入的密码不一致。');
      return;
    }
    const demographicErrors = validateRegistrationDemographics({ gender, birthDate }, today);
    setFieldErrors(demographicErrors);
    if (Object.keys(demographicErrors).length) {
      reportRegistrationError('请检查性别和出生日期。');
      return;
    }
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      reportRegistrationError('手机号须为11位大陆手机号。');
      return;
    }
    if (!project) {
      reportRegistrationError('请选择运动项目。');
      return;
    }
    if (role === 'SCC' && addingTeam) {
      reportRegistrationError('请先确认新增队伍，或取消新增后选择已有队伍。');
      return;
    }
    if (!team) {
      reportRegistrationError('请选择所属队伍。');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.register({
        username,
        password,
        displayName,
        role,
        coachCategory: identity === 'ATL' ? undefined : identity,
        project,
        team,
        createTeam: role === 'SCC' && customTeam?.project === project && customTeam.name === team,
        gender,
        birthDate,
        phone,
        nativePlace: role === 'ATL' ? `${nativePlaceProvince}/${nativePlaceCity}` : '',
      });
      setSuccess(result.message);
      requestAnimationFrame(() => successHeadingRef.current?.focus());
      setPassword('');
      setConfirmPassword('');
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && requestError.status === 400) {
        setFieldErrors(requestError.fieldErrors ?? {});
      }
      reportRegistrationError(
        requestError instanceof Error ? requestError.message : '注册申请提交失败。'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className={`login-page login-page-${mode}`}>
      <section className="login-story olympic-story">
        <div className="login-brand">
          <BrandLogo className="large" variant="full" />
        </div>

        <div className="olympic-story-heading">
          <div>
            <p>
              <span /> OLYMPIC DISCIPLINES
            </p>
            <h1>
              让每一次训练，
              <br />
              <em>都成为突破的依据</em>
            </h1>
          </div>
        </div>
        <div className="olympic-pictogram-panel">
          <div className="olympic-sports-grid" role="list" aria-label="奥运运动项目图标总览">
            {OLYMPIC_DISCIPLINES.map((discipline) => (
              <article
                className="olympic-sport"
                key={discipline.english}
                role="listitem"
                title={`${discipline.label} / ${discipline.english}`}
              >
                <span className="olympic-sport-icon" aria-hidden="true">
                  <img src={discipline.gif} alt="" loading="lazy" decoding="async" fetchPriority="low" />
                </span>

                <span>{discipline.label}</span>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="login-panel">
        <div className={`login-box login-box-${mode}`}>
          <div className="login-heading">
            <p>{mode === 'login' ? '竞技表现管理平台' : '账号准入'}</p>
            <h2 ref={headingRef} tabIndex={-1}>
              {mode === 'login' ? '欢迎回来' : '账号注册'}
            </h2>
            <span>
              {mode === 'register'
                ? '提交资料，审核通过后即可登录'
                : smsLogin
                  ? '请输入已绑定的手机号和短信验证码'
                  : useSavedPassword
                    ? '已记住密码，点击「登录系统」即可进入'
                    : rememberPassword
                      ? '本机记住密码 30 天，公用设备请勿勾选'
                      : '请输入账号和密码进入系统'}
            </span>
          </div>

          {mode === 'login' && (
            <LoginMethodSwitch
              sms={smsLogin}
              disabled={submitting || forgetting}
              onChange={(sms) => {
                setSmsLogin(sms);
                setShowPassword(false);
                setPassword('');
                setError('');
              }}
            />
          )}

          {smsLogin ? (
            <SmsForm
              purpose="login"
              busy={submitting}
              setBusy={setSubmitting}
              onLogin={onLogin}
              onRegister={() => switchMode('register')}
            />
          ) : mode === 'login' ? (
            <form
              onSubmit={login}
              onChangeCapture={() => {
                loginEdited.current = true;
              }}
            >
              {success && (
                <p className="form-success">
                  <CheckCircle2 size={17} />
                  {success}
                </p>
              )}
              <label className="login-field">
                <span>账号</span>
                <div className="auth-input">
                  <UserRound size={18} />
                  <input
                    value={username}
                    disabled={submitting || forgetting}
                    onChange={(event) => {
                      const next = event.target.value;
                      const matches = !!savedUsername && next.trim().toLowerCase() === savedUsername;
                      if (matches !== savedAccount) {
                        setPassword('');
                        setShowPassword(false);
                        setRememberPassword(matches);
                      }
                      setUsername(next);
                      setError('');
                    }}
                    autoComplete="username"
                    placeholder="请输入账号"
                    aria-required="true"
                  />
                </div>
              </label>
              <label className="login-field">
                <span>密码</span>
                <div className="auth-input password-auth-input">
                  <LockKeyhole size={18} />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    disabled={submitting || forgetting}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      if (!event.target.value) setShowPassword(false);
                      setError('');
                    }}
                    autoComplete="current-password"
                    placeholder={useSavedPassword ? '••••••••' : '请输入密码'}
                    aria-required={!useSavedPassword}
                  />
                  {useSavedPassword ? (
                    <span className="saved-password-mark" role="img" aria-label="密码已记住">
                      <CheckCircle2 size={18} aria-hidden="true" />
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="password-visibility"
                      onClick={() => setShowPassword((visible) => !visible)}
                      aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  )}
                </div>
              </label>
              <div className="auth-preferences">
                <label className="remember-control">
                  <input
                    type="checkbox"
                    checked={rememberPassword}
                    disabled={submitting || forgetting}
                    onChange={(event) => void changeRememberPassword(event.target.checked)}
                  />
                  <span>记住密码</span>
                </label>
                <button
                  type="button"
                  className="forgot-password"
                  onClick={() => setError('暂未开通在线找回，请联系系统管理员重置密码。')}
                >
                  忘记密码
                </button>
              </div>
              {error && (
                <p className="form-error" role="alert">
                  <AlertCircle size={16} />
                  {error}
                </p>
              )}
              <div className="login-submit-stack">
                <button className="primary-button login-button" disabled={submitting || forgetting}>
                  {submitting ? '登录中…' : '登录系统'} <ArrowRight size={18} />
                </button>
                <button
                  type="button"
                  className="secondary-button register-entry"
                  disabled={submitting || forgetting}
                  onClick={() => switchMode('register')}
                >
                  账号注册
                </button>
              </div>
            </form>
          ) : success ? (
            <div className="registration-complete" role="status" aria-live="polite">
              <CheckCircle2 size={42} />
              <h3 ref={successHeadingRef} tabIndex={-1}>
                申请已提交
              </h3>
              <p>{success}</p>
              <button data-action="neutral" className="primary-button" onClick={() => switchMode('login')}>
                <ArrowLeft size={17} />
                返回登录
              </button>
            </div>
          ) : (
            <form ref={registerFormRef} onSubmit={register} className="registration-form">
              <section className="register-section">
                <div className="register-section-title">
                  <b>01</b>
                  <strong>基本资料</strong>
                </div>
                <div className="form-grid profile-grid">
                  <label>
                    <span>姓名</span>
                    <input
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                      required
                    />
                  </label>
                  <label>
                    <span>注册身份</span>
                    <select
                      value={identity}
                      onChange={(event) => {
                        const selected = event.target.value;
                        setIdentity(isCoachCategory(selected) ? selected : 'ATL');
                        setCustomTeam(null);
                        setAddingTeam(false);
                        setTeamName('');
                      }}
                      required
                    >
                      <option value="ATL">运动员</option>
                      {COACH_CATEGORIES.map((category) => (
                        <option key={category} value={category}>{category}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>手机号</span>
                    <input
                      value={phone}
                      onChange={(event) => {
                        const nextPhone = event.target.value.replace(/\s/g, '');
                        if (!username || username === phone) setUsername(nextPhone);
                        setPhone(nextPhone);
                      }}
                      maxLength={11}
                      pattern="1[3-9][0-9]{9}"
                      title="请输入11位大陆手机号"
                      placeholder="11位手机号"
                      autoComplete="tel"
                      required
                    />
                  </label>
                  <label>
                    <span>项目</span>
                    <select
                      value={project}
                      onChange={(event) => {
                        setProject(event.target.value);
                        setCustomTeam(null);
                        setAddingTeam(false);
                        setTeamName('');
                      }}
                      required
                    >
                      <option value="">请选择项目</option>
                      {PROJECTS.map((item) => (
                        <option key={item} value={item}>
                          {projectLabel(item)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="register-team-field">
                    <label htmlFor="register-team">
                      <span>队伍</span>
                    </label>
                    <div className="register-team-select">
                      <select
                        id="register-team"
                        ref={teamSelectRef}
                        value={team}
                        onChange={(event) => setTeam(event.target.value)}
                        disabled={
                          !project ||
                          (!projectTeams.length &&
                            !(role === 'SCC' && customTeam?.project === project))
                        }
                        required
                      >
                        <option value="">
                          {!project
                            ? '请先选择项目'
                            : projectTeams.length
                              ? '请选择队伍'
                              : '暂无队伍'}
                        </option>
                        {projectTeams.map((item) => (
                          <option key={item.id} value={item.name}>
                            {item.name}
                          </option>
                        ))}
                        {role === 'SCC' &&
                          customTeam?.project === project &&
                          !projectTeams.some((item) => item.name === customTeam.name) && (
                            <option value={customTeam.name}>{customTeam.name}（随注册新增）</option>
                          )}
                      </select>
                      {role === 'SCC' && !addingTeam && (
                        <button data-action="edit"
                          type="button"
                          className="secondary-button register-team-add"
                          disabled={!project || submitting}
                          onClick={() => {
                            setAddingTeam(true);
                            setTeamName('');
                          }}
                        >
                          <Plus size={16} aria-hidden="true" />
                          新增队伍
                        </button>
                      )}
                    </div>
                    {role === 'SCC' && addingTeam && (
                      <div className="register-team-create">
                        <label>
                          <span>新队伍名称（示例：江西（女子）赛艇）</span>
                          <input
                            value={teamName}
                            maxLength={30}
                            autoFocus
                            disabled={submitting}
                            placeholder="请输入2—30个字符"
                            onChange={(event) => setTeamName(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                confirmTeam();
                              }
                            }}
                          />
                        </label>
                        <div className="register-team-actions">
                          <button
                            type="button"
                            className="primary-button"
                            disabled={submitting}
                            onClick={confirmTeam}
                          >
                            确认队伍
                          </button>
                          <button
                            type="button"
                            className="secondary-button"
                            disabled={submitting}
                            onClick={() => {
                              setAddingTeam(false);
                              requestAnimationFrame(() => teamSelectRef.current?.focus());
                            }}
                          >
                            取消
                          </button>
                        </div>
                        <p className="muted">队伍随注册提交，账号开通时正式创建。</p>
                      </div>
                    )}
                  </div>
                  <label>
                    <span>性别（必填）</span>
                    <select
                      value={gender}
                      onChange={(event) => {
                        setGender(event.target.value);
                        setFieldErrors((current) => ({ ...current, gender: undefined }));
                      }}
                      aria-required="true"
                      aria-invalid={Boolean(fieldErrors.gender)}
                      aria-describedby={fieldErrors.gender ? 'register-gender-error' : undefined}
                    >
                      <option value="">请选择性别</option>
                      {REGISTRATION_GENDERS.map((item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ))}
                    </select>
                    {fieldErrors.gender && (
                      <span className="form-error" id="register-gender-error">
                        {fieldErrors.gender}
                      </span>
                    )}
                  </label>
                  <label>
                    <span>出生日期（必填）</span>
                    <input
                      type="date"
                      value={birthDate}
                      max={today}
                      onChange={(event) => {
                        setBirthDate(event.target.value);
                        setFieldErrors((current) => ({ ...current, birthDate: undefined }));
                      }}
                      autoComplete="bday"
                      aria-required="true"
                      aria-invalid={Boolean(fieldErrors.birthDate)}
                      aria-describedby={
                        fieldErrors.birthDate ? 'register-birth-date-error' : undefined
                      }
                    />
                    {fieldErrors.birthDate && (
                      <span className="form-error" id="register-birth-date-error">
                        {fieldErrors.birthDate}
                      </span>
                    )}
                  </label>
                  {role === 'ATL' && (
                    <>
                      <label>
                        <span>籍贯省份</span>
                        <select
                          value={nativePlaceProvince}
                          onChange={(event) => {
                            setNativePlaceProvince(event.target.value);
                            setNativePlaceCity('');
                          }}
                          required
                        >
                          <option value="">请选择省份</option>
                          {PROVINCES.map((province) => (
                            <option key={province}>{province}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>籍贯城市</span>
                        <select
                          value={nativePlaceCity}
                          onChange={(event) => setNativePlaceCity(event.target.value)}
                          disabled={!nativePlaceProvince}
                          required
                        >
                          <option value="">
                            {nativePlaceProvince ? '请选择城市' : '请先选择省份'}
                          </option>
                          {(PROVINCE_CITIES[nativePlaceProvince] || []).map((cityName) => (
                            <option key={cityName}>{cityName}</option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                </div>
              </section>

              <section className="register-section">
                <div className="register-section-title">
                  <b>02</b>
                  <strong>账号设置</strong>
                </div>
                <div className="form-grid account-grid">
                  <label className="field-wide">
                    <span>账号</span>
                    <input
                      value={username}
                      onChange={(event) => setUsername(event.target.value.toLowerCase())}
                      autoComplete="username"
                      placeholder="字母、数字或下划线"
                      required
                    />
                  </label>
                  <label>
                    <span>密码</span>
                    <input
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      autoComplete="new-password"
                      placeholder="至少8位，含字母和数字"
                      required
                    />
                  </label>
                  <label>
                    <span>确认密码</span>
                    <input
                      type="password"
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      autoComplete="new-password"
                      required
                    />
                  </label>
                </div>
              </section>

              {error && (
                <p className="form-error" role="alert" tabIndex={-1}>
                  <AlertCircle size={16} />
                  {error}
                </p>
              )}
              <div className="auth-actions register-actions">
                <button data-action="neutral" type="button" className="form-link" onClick={() => switchMode('login')}>
                  <ArrowLeft size={14} />
                  返回登录
                </button>
                <button data-action="save" className="primary-button login-button" disabled={submitting}>
                  {submitting ? '提交中…' : '提交申请'} <ArrowRight size={18} />
                </button>
              </div>
            </form>
          )}
        </div>
      </section>
      <IcpFooter />
    </main>
  );
}
