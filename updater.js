'use strict';

/**
 * Автообновление Клевера через GitHub Releases.
 * Проверяет последний релиз, сравнивает версии, скачивает Klever-win64.zip,
 * распаковывает его и по команде запускает скрипт замены файлов после выхода.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const { execFile, spawn } = require('node:child_process');

const OWNER = 'swagraver-max';
const REPO = 'klever';
const API_URL = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`;
const ASSET_NAME = 'Klever-win64.zip';
const MAX_REDIRECTS = 5;

function normalizeVersion(value) {
  return String(value || '').trim().replace(/^v/i, '');
}

function parseVersion(value) {
  const clean = normalizeVersion(value);
  const m = clean.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1]) || 0, Number(m[2]) || 0, Number(m[3]) || 0];
}

function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va && !vb) return 0;
  if (!va) return -1;
  if (!vb) return 1;
  for (let i = 0; i < 3; i++) {
    if (va[i] !== vb[i]) return va[i] > vb[i] ? 1 : -1;
  }
  return 0;
}

function requestJson(url, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'KleverBrowser-UpdateChecker/1.0',
        Accept: 'application/vnd.github+json',
        'Cache-Control': 'no-cache'
      },
      timeout: 15000
    }, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirectsLeft > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        requestJson(next, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (status < 200 || status >= 300) {
          reject(new Error(`GitHub ответил кодом ${status}`));
          return;
        }
        try { resolve(JSON.parse(data)); }
        catch { reject(new Error('Не удалось разобрать ответ GitHub')); }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('GitHub не ответил вовремя')); });
    req.on('error', (err) => reject(err));
  });
}

function downloadFile(url, dest, onProgress, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const req = https.get(url, {
      headers: {
        'User-Agent': 'KleverBrowser-Updater/1.0',
        Accept: 'application/octet-stream',
        'Cache-Control': 'no-cache'
      },
      timeout: 30000
    }, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirectsLeft > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        downloadFile(next, dest, onProgress, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      if (status !== 200) {
        res.resume();
        reject(new Error(`Не удалось скачать обновление: код ${status}`));
        return;
      }
      const total = Number(res.headers['content-length']) || 0;
      let got = 0;
      let lastEmit = 0;
      const out = fs.createWriteStream(dest);
      let finished = false;
      const fail = (err) => {
        if (finished) return;
        finished = true;
        try { out.destroy(); } catch { /* ignore */ }
        try { fs.rmSync(dest, { force: true }); } catch { /* ignore */ }
        reject(err);
      };
      res.on('data', (chunk) => {
        got += chunk.length;
        const now = Date.now();
        if (onProgress && (now - lastEmit > 120 || (total > 0 && got >= total))) {
          lastEmit = now;
          try { onProgress(got, total); } catch { /* ignore */ }
        }
      });
      res.on('error', fail);
      res.on('aborted', () => fail(new Error('Соединение прервано при загрузке обновления')));
      out.on('error', fail);
      res.pipe(out);
      out.on('finish', () => {
        if (finished) return;
        finished = true;
        try { out.close(); } catch { /* ignore */ }
        if (got <= 0) reject(new Error('Скачано 0 байт'));
        else resolve({ bytes: got, total });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('Сервер обновлений не ответил вовремя')); });
    req.on('error', (err) => reject(err));
  });
}

function runProcess(exe, args) {
  return new Promise((resolve) => {
    execFile(exe, args, { windowsHide: true }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

async function extractZip(zipPath, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const tarExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  const res = await runProcess(tarExe, ['-xf', zipPath, '-C', outDir]);
  if (res.code !== 0) throw new Error('Не удалось распаковать архив обновления');
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch { return null; }
}

function quotePs(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

class UpdateController {
  constructor(options) {
    const opts = options || {};
    this.currentVersion = normalizeVersion(opts.currentVersion) || '0.0.0';
    this.isPackaged = !!opts.isPackaged;
    this.execPath = opts.execPath || process.execPath;
    this.appPath = opts.appPath || '';
    this.onState = typeof opts.onState === 'function' ? opts.onState : () => {};
    this.tempRoot = path.join(os.tmpdir(), 'KleverUpdate');
    this.release = null;
    this.preparedDir = '';
    this._checkPromise = null;
    this._preparePromise = null;
    this.state = {
      status: 'idle',
      currentVersion: this.currentVersion,
      latestVersion: '',
      releaseUrl: '',
      notes: '',
      publishedAt: '',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      error: '',
      assetName: '',
      checkedAt: 0,
      canInstall: this.isPackaged
    };
  }

  getState() {
    return { ...this.state };
  }

  setState(patch) {
    this.state = { ...this.state, ...patch };
    try { this.onState(this.getState()); } catch { /* ignore */ }
  }

  async check(options) {
    const auto = !!(options && options.auto);
    if (this._checkPromise) return this._checkPromise;
    if (this.state.status === 'downloading' || this.state.status === 'installing') return this.getState();
    if (this.state.status === 'ready' && this.release && compareVersions(this.release.latestVersion, this.currentVersion) > 0) {
      return this.getState();
    }

    this._checkPromise = (async () => {
      this.setState({
        status: 'checking',
        error: '',
        currentVersion: this.currentVersion,
        checkedAt: Date.now()
      });
      try {
        const release = await requestJson(API_URL);
        /** @type {any} */
        const json = release || {};
        const latest = normalizeVersion(json.tag_name || json.name || '');
        if (!parseVersion(latest)) throw new Error('В релизе GitHub не указана версия');
        const assets = Array.isArray(json.assets) ? json.assets : [];
        const asset = assets.find((a) => a && a.name === ASSET_NAME) ||
          assets.find((a) => a && /^Klever-win64.*\.zip$/i.test(String(a.name || '')));
        const hasUpdate = compareVersions(latest, this.currentVersion) > 0;
        this.release = {
          latestVersion: latest,
          currentVersion: this.currentVersion,
          releaseUrl: String(json.html_url || `https://github.com/${OWNER}/${REPO}/releases/latest`),
          assetUrl: asset ? String(asset.browser_download_url || '') : '',
          assetName: asset ? String(asset.name || ASSET_NAME) : '',
          assetSize: asset ? Number(asset.size) || 0 : 0,
          notes: String(json.body || '').slice(0, 4000),
          publishedAt: String(json.published_at || '')
        };
        if (!hasUpdate) {
          this.setState({
            status: 'up-to-date',
            latestVersion: latest,
            releaseUrl: this.release.releaseUrl,
            notes: this.release.notes,
            publishedAt: this.release.publishedAt,
            progress: 0,
            error: ''
          });
          return this.getState();
        }
        if (!this.release.assetUrl) {
          this.setState({
            status: 'error',
            latestVersion: latest,
            releaseUrl: this.release.releaseUrl,
            notes: this.release.notes,
            error: 'В релизе GitHub не найден архив Klever-win64.zip'
          });
          return this.getState();
        }
        this.setState({
          status: 'available',
          latestVersion: latest,
          releaseUrl: this.release.releaseUrl,
          notes: this.release.notes,
          publishedAt: this.release.publishedAt,
          assetName: this.release.assetName,
          progress: 0,
          downloadedBytes: 0,
          totalBytes: this.release.assetSize || 0,
          error: ''
        });
        if (!auto || true) {
          // Скачиваем обновление сразу после обнаружения, чтобы установка заняла один клик.
          await this.downloadAndPrepare();
        }
        return this.getState();
      } catch (err) {
        this.setState({
          status: 'error',
          error: String((err && err.message) || err || 'Ошибка проверки обновлений')
        });
        return this.getState();
      } finally {
        this._checkPromise = null;
      }
    })();
    return this._checkPromise;
  }

  async downloadAndPrepare() {
    if (this._preparePromise) return this._preparePromise;
    if (!this.release || !this.release.assetUrl) {
      this.setState({ status: 'error', error: 'Не указана ссылка на обновление' });
      return this.getState();
    }
    this._preparePromise = (async () => {
      const version = this.release.latestVersion;
      const dir = path.join(this.tempRoot, version);
      const zipPath = path.join(dir, 'Klever-win64.zip');
      const unpackDir = path.join(dir, 'unpack');
      const preparedDir = path.join(unpackDir, 'Klever');
      try {
        fs.mkdirSync(dir, { recursive: true });
        // Если обновление уже было скачано ранее — переиспользуем его.
        const existingPkg = readJson(path.join(preparedDir, 'resources', 'app', 'package.json'));
        if (existingPkg && normalizeVersion(existingPkg.version) === version &&
            fs.existsSync(path.join(preparedDir, 'Klever.exe')) &&
            fs.existsSync(path.join(preparedDir, 'resources', 'app', 'main.js'))) {
          this.preparedDir = preparedDir;
          this.setState({
            status: 'ready',
            latestVersion: version,
            progress: 100,
            downloadedBytes: fs.existsSync(zipPath) ? fs.statSync(zipPath).size : 0,
            totalBytes: this.release.assetSize || 0,
            error: ''
          });
          return this.getState();
        }

        // Чистим только свою временную папку версии.
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
        fs.mkdirSync(dir, { recursive: true });
        this.setState({
          status: 'downloading',
          latestVersion: version,
          progress: 0,
          downloadedBytes: 0,
          totalBytes: this.release.assetSize || 0,
          error: ''
        });
        await downloadFile(this.release.assetUrl, zipPath, (got, total) => {
          const totalBytes = total || this.release.assetSize || 0;
          const pct = totalBytes > 0 ? Math.min(99, Math.round((got / totalBytes) * 100)) : 0;
          this.setState({
            status: 'downloading',
            progress: pct,
            downloadedBytes: got,
            totalBytes
          });
        });
        this.setState({ progress: 99, status: 'downloading' });
        await extractZip(zipPath, unpackDir);
        const pkg = readJson(path.join(preparedDir, 'resources', 'app', 'package.json'));
        if (!pkg || normalizeVersion(pkg.version) !== version) {
          throw new Error('Архив обновления не совпадает с версией релиза');
        }
        if (!fs.existsSync(path.join(preparedDir, 'Klever.exe'))) {
          throw new Error('В архиве обновления нет Klever.exe');
        }
        this.preparedDir = preparedDir;
        this.setState({
          status: 'ready',
          progress: 100,
          downloadedBytes: fs.existsSync(zipPath) ? fs.statSync(zipPath).size : 0,
          totalBytes: this.release.assetSize || 0,
          error: ''
        });
        return this.getState();
      } catch (err) {
        this.setState({
          status: 'error',
          error: String((err && err.message) || err || 'Ошибка загрузки обновления')
        });
        return this.getState();
      } finally {
        this._preparePromise = null;
      }
    })();
    return this._preparePromise;
  }

  async install() {
    if (!this.isPackaged) {
      return { ok: false, error: 'Автоустановка доступна в установленной версии Клевера' };
    }
    if (this.state.status !== 'ready' || !this.preparedDir || !fs.existsSync(path.join(this.preparedDir, 'Klever.exe'))) {
      return { ok: false, error: 'Обновление ещё не готово к установке' };
    }
    const targetDir = path.dirname(this.execPath);
    const targetApp = path.join(targetDir, 'resources', 'app', 'package.json');
    if (!fs.existsSync(targetApp)) {
      return { ok: false, error: 'Не удалось найти папку установленного Клевера' };
    }
    try {
      const scriptPath = path.join(this.tempRoot, 'apply-update.ps1');
      const logPath = path.join(this.tempRoot, 'apply-update.log');
      const script = `$ErrorActionPreference = 'Continue'
$waitPid = ${process.pid}
$src = ${quotePs(this.preparedDir)}
$dst = ${quotePs(targetDir)}
$log = ${quotePs(logPath)}
$deadline = (Get-Date).AddSeconds(60)
while ((Get-Process -Id $waitPid -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) { Start-Sleep -Milliseconds 300 }
Start-Sleep -Milliseconds 800
$rc = Start-Process -FilePath "$env:SystemRoot\\System32\\robocopy.exe" -ArgumentList @($src, $dst, '/E', '/R:5', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP') -Wait -PassThru -WindowStyle Hidden
"robocopy exit: $($rc.ExitCode)" | Add-Content -Path $log -Encoding UTF8
$exe = Join-Path $dst 'Klever.exe'
if ($rc.ExitCode -ge 8) {
  if (Test-Path $exe) { Start-Process -FilePath $exe -WorkingDirectory $dst }
  exit 1
}
if (Test-Path $exe) { Start-Process -FilePath $exe -WorkingDirectory $dst }
`;
      fs.mkdirSync(this.tempRoot, { recursive: true });
      fs.writeFileSync(scriptPath, script, 'utf8');
      const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const child = spawn(fs.existsSync(ps) ? ps : 'powershell.exe', [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath
      ], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
      this.setState({ status: 'installing', progress: 100 });
      return { ok: true, targetDir };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err || 'Не удалось запустить установку') };
    }
  }
}

module.exports = {
  OWNER,
  REPO,
  API_URL,
  ASSET_NAME,
  parseVersion,
  compareVersions,
  normalizeVersion,
  UpdateController
};
