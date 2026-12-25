import { randomUUID } from 'node:crypto';
import { closeSync, lstatSync, openSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

const config = resolve(import.meta.dirname, '..', '.env.sms.local');

function snapshot() {
  const file = lstatSync(config, { throwIfNoEntry: false });
  if (!file) return null;
  if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1) {
    throw new Error('配置路径不是独立的普通文件。');
  }
  return [file.dev, file.ino, file.size, file.ctimeMs, file.mtimeMs].join('/');
}

function save(id, secret, initial) {
  const contents = `ALIBABA_CLOUD_ACCESS_KEY_ID=${id}\nALIBABA_CLOUD_ACCESS_KEY_SECRET=${secret}\n`;
  if (!initial) {
    writeFileSync(config, contents, { flag: 'wx', mode: 0o600 });
    return;
  }
  // 先写完临时文件，确认配置未被其他进程更改后再替换。
  const temp = `${config}.${randomUUID()}.tmp`;
  const fd = openSync(temp, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, contents);
    } finally {
      closeSync(fd);
    }
    if (snapshot() !== initial) throw new Error('配置文件已变化。');
    renameSync(temp, config);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

async function configure() {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY) {
    console.error('请在本机交互式终端运行配置向导。');
    process.exitCode = 1;
    return;
  }
  const initial = snapshot();
  // 禁止回显和输入历史，提示文字单独输出到控制台。
  const hidden = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const rl = createInterface({ input: stdin, output: hidden, terminal: true, historySize: 0 });
  const controller = new AbortController();
  rl.on('SIGINT', () => controller.abort());
  rl.on('close', () => controller.abort());
  const ask = async (label) => {
    stdout.write(label);
    const value = await rl.question('', { signal: controller.signal });
    stdout.write('\n');
    return value.trim();
  };
  const askChecked = async (label, valid, hint) => {
    let value = await ask(label);
    while (!valid(value)) {
      console.log(hint);
      value = await ask(label);
    }
    return value;
  };
  try {
    console.log('竞迹 · 阿里云短信登录配置\n');
    console.log('请使用仅授予 dysms:SendSms 的 RAM 用户密钥，勿使用主账号密钥或临时凭证。');
    console.log('凭据将保存在本机项目的 .env.sms.local 文件，请勿分享该文件。');
    console.log('输入内容不会显示。每项输入完成后按回车，按 Ctrl+C 取消。');
    if (
      initial &&
      (await ask('已存在 .env.sms.local，输入 YES 确认替换整个文件，直接回车取消：')) !== 'YES'
    ) {
      console.log('已取消，原配置保持不变。');
      return;
    }
    const id = await askChecked(
      'AccessKey ID：',
      (value) => /^LTAI[A-Za-z0-9]{12,28}$/.test(value),
      '请检查 AccessKey ID，应为 LTAI 开头的长期密钥标识。'
    );
    const secret = await askChecked(
      'AccessKey Secret：',
      (value) => /^[A-Za-z0-9+/_=-]{24,64}$/.test(value) && value !== id,
      '请检查 AccessKey Secret 是否完整。'
    );
    save(id, secret, initial);
    console.log('\n已在本机保存配置，尚未联网验证或发送短信。');
    console.log('请刷新已运行的 http://127.0.0.1:8787 ，用密码登录后在“账号安全”中绑定手机号。');
  } finally {
    rl.close();
  }
}

await configure().catch((error) => {
  if (error.name === 'AbortError') {
    console.log('\n已取消，未保存。');
    return;
  }
  console.error('\n配置未完成，请检查 .env.sms.local 的类型、写入权限或是否正被其他程序修改。');
  process.exitCode = 1;
});

// Windows 控制台可能仍有一次输入等待，输出完成后直接交还给启动脚本。
if (process.stdout.isTTY) process.stdout.write('', () => process.exit(process.exitCode ?? 0));
