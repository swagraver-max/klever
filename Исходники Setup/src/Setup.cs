using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

namespace KleverSetup
{
    public class SetupForm : Form
    {
        private const string AppName = "Клевер";
        private const string DefaultInstallDir = "%LOCALAPPDATA%\\Klever";

        private readonly Color bgTop = Color.FromArgb(11, 7, 20);
        private readonly Color bgBottom = Color.FromArgb(27, 16, 48);
        private readonly Color accent = Color.FromArgb(169, 112, 255);
        private readonly Color accent2 = Color.FromArgb(124, 77, 255);
        private readonly Color textMain = Color.FromArgb(243, 236, 255);
        private readonly Color textDim = Color.FromArgb(168, 157, 204);

        private TextBox pathBox;
        private Button browseBtn;
        private Button installBtn;
        private Button closeBtn;
        private Button launchBtn;
        private CheckBox desktopChk;
        private CheckBox launchChk;
        private Label statusLbl;
        private Label percentLbl;
        private Panel trackPanel;
        private Panel fillPanel;
        private Thread worker;
        private volatile bool busy = false;
        private string installedExe = "";
        private int progressValue = 0;

        public SetupForm()
        {
            Text = "Установка Клевера";
            ClientSize = new Size(560, 430);
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = bgTop;
            DoubleBuffered = true;
            Font = new Font("Segoe UI", 9.5f);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            // Перетаскивание окна
            MouseDown += delegate(object s, MouseEventArgs e) { if (e.Button == MouseButtons.Left) { ReleaseCapture(); SendMessage(Handle, 0xA1, 0x2, 0); } };

            closeBtn = new Button();
            closeBtn.Text = "✕";
            closeBtn.FlatStyle = FlatStyle.Flat;
            closeBtn.FlatAppearance.BorderSize = 0;
            closeBtn.BackColor = Color.Transparent;
            closeBtn.ForeColor = textDim;
            closeBtn.Font = new Font("Segoe UI", 12f, FontStyle.Bold);
            closeBtn.Size = new Size(36, 32);
            closeBtn.Location = new Point(ClientSize.Width - 46, 10);
            closeBtn.Cursor = Cursors.Hand;
            closeBtn.Click += delegate { if (!busy) Close(); };
            Controls.Add(closeBtn);

            Label title = new Label();
            title.Text = "Клевер";
            title.Font = new Font("Segoe UI", 24f, FontStyle.Bold);
            title.ForeColor = textMain;
            title.AutoSize = true;
            title.BackColor = Color.Transparent;
            title.Location = new Point(112, 38);
            Controls.Add(title);

            Label sub = new Label();
            sub.Text = "Установка браузера на компьютер";
            sub.Font = new Font("Segoe UI", 10.5f);
            sub.ForeColor = textDim;
            sub.AutoSize = true;
            sub.BackColor = Color.Transparent;
            sub.Location = new Point(116, 86);
            Controls.Add(sub);

            Label pathLbl = new Label();
            pathLbl.Text = "Папка установки";
            pathLbl.ForeColor = textDim;
            pathLbl.AutoSize = true;
            pathLbl.BackColor = Color.Transparent;
            pathLbl.Location = new Point(32, 146);
            Controls.Add(pathLbl);

            pathBox = new TextBox();
            pathBox.Text = ExpandPath(DefaultInstallDir);
            pathBox.BackColor = Color.FromArgb(28, 19, 46);
            pathBox.ForeColor = textMain;
            pathBox.BorderStyle = BorderStyle.FixedSingle;
            pathBox.Font = new Font("Segoe UI", 10f);
            pathBox.Location = new Point(32, 170);
            pathBox.Size = new Size(400, 28);
            Controls.Add(pathBox);

            browseBtn = new Button();
            browseBtn.Text = "Обзор…";
            StyleButton(browseBtn, false);
            browseBtn.Location = new Point(442, 168);
            browseBtn.Size = new Size(86, 32);
            browseBtn.Click += delegate
            {
                using (FolderBrowserDialog dlg = new FolderBrowserDialog())
                {
                    dlg.Description = "Куда установить Клевер";
                    dlg.SelectedPath = pathBox.Text;
                    if (dlg.ShowDialog(this) == DialogResult.OK) pathBox.Text = dlg.SelectedPath;
                }
            };
            Controls.Add(browseBtn);

            desktopChk = new CheckBox();
            desktopChk.Text = "Создать ярлык на рабочем столе";
            desktopChk.ForeColor = textMain;
            desktopChk.BackColor = Color.Transparent;
            desktopChk.AutoSize = true;
            desktopChk.Checked = true;
            desktopChk.Location = new Point(32, 214);
            Controls.Add(desktopChk);

            launchChk = new CheckBox();
            launchChk.Text = "Запустить Клевер после установки";
            launchChk.ForeColor = textMain;
            launchChk.BackColor = Color.Transparent;
            launchChk.AutoSize = true;
            launchChk.Checked = true;
            launchChk.Location = new Point(32, 242);
            Controls.Add(launchChk);

            Label info = new Label();
            info.Text = "Установщик скачает готовый браузер Клевер (без исходников) и установит его.";
            info.ForeColor = textDim;
            info.AutoSize = true;
            info.BackColor = Color.Transparent;
            info.Location = new Point(32, 118);
            Controls.Add(info);

            trackPanel = new Panel();
            trackPanel.BackColor = Color.FromArgb(38, 27, 62);
            trackPanel.Location = new Point(32, 300);
            trackPanel.Size = new Size(496, 10);
            Controls.Add(trackPanel);
            fillPanel = new Panel();
            fillPanel.BackColor = accent;
            fillPanel.Location = new Point(0, 0);
            fillPanel.Size = new Size(0, 10);
            trackPanel.Controls.Add(fillPanel);

            statusLbl = new Label();
            statusLbl.Text = "Готов к установке";
            statusLbl.ForeColor = textDim;
            statusLbl.AutoSize = true;
            statusLbl.BackColor = Color.Transparent;
            statusLbl.Location = new Point(32, 318);
            Controls.Add(statusLbl);

            percentLbl = new Label();
            percentLbl.Text = "";
            percentLbl.ForeColor = accent;
            percentLbl.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            percentLbl.AutoSize = true;
            percentLbl.BackColor = Color.Transparent;
            percentLbl.Location = new Point(470, 318);
            Controls.Add(percentLbl);

            installBtn = new Button();
            installBtn.Text = "Установить Клевер";
            StyleButton(installBtn, true);
            installBtn.Location = new Point(32, 356);
            installBtn.Size = new Size(496, 46);
            installBtn.Click += delegate { StartInstall(); };
            Controls.Add(installBtn);

            launchBtn = new Button();
            launchBtn.Text = "Запустить Клевер";
            StyleButton(launchBtn, true);
            launchBtn.Location = new Point(32, 356);
            launchBtn.Size = new Size(496, 46);
            launchBtn.Visible = false;
            launchBtn.Click += delegate
            {
                try { if (installedExe != "" && File.Exists(installedExe)) System.Diagnostics.Process.Start(installedExe); }
                catch { }
                Close();
            };
            Controls.Add(launchBtn);
        }

        private void StyleButton(Button b, bool primary)
        {
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderSize = primary ? 0 : 1;
            b.FlatAppearance.BorderColor = Color.FromArgb(90, 66, 130);
            b.BackColor = primary ? accent2 : Color.FromArgb(28, 19, 46);
            b.ForeColor = Color.White;
            b.Font = new Font("Segoe UI", primary ? 11.5f : 9.5f, primary ? FontStyle.Bold : FontStyle.Regular);
            b.Cursor = Cursors.Hand;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            using (LinearGradientBrush br = new LinearGradientBrush(ClientRectangle, bgTop, bgBottom, 135f))
            {
                e.Graphics.FillRectangle(br, ClientRectangle);
            }
            // рамка
            using (Pen p = new Pen(Color.FromArgb(84, 60, 128), 1f))
            {
                e.Graphics.DrawRectangle(p, 0, 0, ClientSize.Width - 1, ClientSize.Height - 1);
            }
            // логотип-клевер
            DrawClover(e.Graphics, 42, 54, 58);
            base.OnPaint(e);
        }

        private void DrawClover(Graphics g, int x, int y, int size)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (SolidBrush shadow = new SolidBrush(Color.FromArgb(70, 138, 80, 255))) { g.FillEllipse(shadow, x - 6, y + 4, size, size); }
            float r = size * 0.24f;
            float cx = x + size / 2f;
            float cy = y + size / 2f;
            float off = size * 0.19f;
            using (SolidBrush b1 = new SolidBrush(Color.FromArgb(226, 214, 255)))
            using (SolidBrush b2 = new SolidBrush(accent))
            using (SolidBrush b3 = new SolidBrush(accent2))
            {
                g.FillEllipse(b1, cx - off - r, cy - off - r, r * 2, r * 2);
                g.FillEllipse(b2, cx + off - r, cy - off - r, r * 2, r * 2);
                g.FillEllipse(b2, cx - off - r, cy + off - r, r * 2, r * 2);
                g.FillEllipse(b3, cx + off - r, cy + off - r, r * 2, r * 2);
                using (Pen stem = new Pen(accent2, 5f)) { stem.StartCap = LineCap.Round; stem.EndCap = LineCap.Round; g.DrawLine(stem, cx, cy + off, cx, y + size + 2); }
            }
        }

        private static string ExpandPath(string p)
        {
            return Environment.ExpandEnvironmentVariables(p);
        }

        private string ReadConfigUrl()
        {
            try
            {
                string cfg = Path.Combine(Application.StartupPath, "config.txt");
                if (!File.Exists(cfg)) return "";
                foreach (string raw in File.ReadAllLines(cfg))
                {
                    string line = raw.Trim();
                    if (line.StartsWith("#") || line.StartsWith(";")) continue;
                    int eq = line.IndexOf('=');
                    if (eq <= 0) continue;
                    string key = line.Substring(0, eq).Trim().ToLowerInvariant();
                    if (key == "url" || key == "github_url" || key == "download_url")
                    {
                        string val = line.Substring(eq + 1).Trim();
                        if (val.StartsWith("http://") || val.StartsWith("https://")) return val;
                    }
                }
            }
            catch { }
            return "";
        }

        private void Report(string text, int progress)
        {
            if (IsDisposed) return;
            try
            {
                BeginInvoke((Action)delegate
                {
                    statusLbl.Text = text;
                    progressValue = Math.Max(0, Math.Min(100, progress));
                    fillPanel.Width = (int)(trackPanel.Width * (progressValue / 100.0));
                    percentLbl.Text = progressValue > 0 ? progressValue + " %" : "";
                });
            }
            catch { }
        }

        private void FinishWithError(string message)
        {
            try
            {
                BeginInvoke((Action)delegate
                {
                    busy = false;
                    installBtn.Enabled = true;
                    browseBtn.Enabled = true;
                    pathBox.Enabled = true;
                    statusLbl.Text = "Ошибка";
                    statusLbl.ForeColor = Color.FromArgb(255, 140, 140);
                    MessageBox.Show(this, message, "Установка Клевера", MessageBoxButtons.OK, MessageBoxIcon.Error);
                });
            }
            catch { }
        }

        private void StartInstall()
        {
            if (busy) return;
            string dir = pathBox.Text.Trim();
            if (dir == "")
            {
                MessageBox.Show(this, "Укажите папку установки.", "Установка Клевера", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            try
            {
                Directory.CreateDirectory(dir);
                string probe = Path.Combine(dir, ".klever_write_test");
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
            }
            catch (Exception ex)
            {
                MessageBox.Show(this, "Нет доступа к папке установки:\n" + ex.Message, "Установка Клевера", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            busy = true;
            installBtn.Enabled = false;
            browseBtn.Enabled = false;
            pathBox.Enabled = false;
            statusLbl.ForeColor = textDim;
            progressValue = 0;
            fillPanel.Width = 0;
            percentLbl.Text = "";
            worker = new Thread(delegate() { InstallWorker(dir); });
            worker.IsBackground = true;
            worker.Start();
        }

        private void InstallWorker(string dir)
        {
            string tempZip = "";
            try
            {
                Report("Подготовка…", 2);
                string url = ReadConfigUrl();
                string localZip = Path.Combine(Application.StartupPath, "Klever-win64.zip");
                string archive = "";

                if (url != "")
                {
                    tempZip = Path.Combine(Path.GetTempPath(), "KleverSetup-" + Guid.NewGuid().ToString("N") + ".zip");
                    try
                    {
                        DownloadFile(url, tempZip);
                        archive = tempZip;
                    }
                    catch (Exception dlEx)
                    {
                        if (File.Exists(localZip))
                        {
                            Report("Не удалось скачать с GitHub — беру локальный архив…", 55);
                            archive = localZip;
                        }
                        else
                        {
                            throw new Exception("Не удалось скачать Клевер по ссылке:\n" + url + "\n\n" + dlEx.Message);
                        }
                    }
                }
                else if (File.Exists(localZip))
                {
                    Report("Найдена готовая сборка Клевера…", 45);
                    archive = localZip;
                }
                else
                {
                    throw new Exception("Не настроена ссылка на скачивание (config.txt, параметр URL) и рядом с установщиком нет файла Klever-win64.zip.");
                }

                Report("Распаковка Клевера…", 62);
                ExtractKlever(archive, dir);
                Report("Создание ярлыков…", 96);
                string exe = Path.Combine(dir, "Klever.exe");
                if (!File.Exists(exe)) throw new Exception("В архиве не найден Klever.exe");
                installedExe = exe;
                try
                {
                    if (desktopChk.Checked) CreateShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Клевер.lnk"), exe, dir);
                    CreateShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Клевер.lnk"), exe, dir);
                }
                catch { }

                Report("Готово!", 100);
                bool launch = false;
                try { launch = launchChk.Checked; } catch { }
                BeginInvoke((Action)delegate
                {
                    busy = false;
                    installBtn.Visible = false;
                    launchBtn.Visible = true;
                    try { launchBtn.BringToFront(); } catch { }
                    if (launch)
                    {
                        try { if (File.Exists(exe)) System.Diagnostics.Process.Start(exe); } catch { }
                    }
                });
                if (launch)
                {
                    Thread.Sleep(600);
                    try { BeginInvoke((Action)delegate { Close(); }); } catch { }
                }
            }
            catch (Exception ex)
            {
                FinishWithError(ex.Message);
            }
            finally
            {
                try { if (tempZip != "" && File.Exists(tempZip)) File.Delete(tempZip); } catch { }
            }
        }

        private void DownloadFile(string url, string dest)
        {
            ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.UserAgent = "KleverSetup/1.0 (Windows)";
            req.AllowAutoRedirect = true;
            req.Timeout = 30000;
            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            using (Stream input = resp.GetResponseStream())
            using (FileStream output = new FileStream(dest, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                long total = resp.ContentLength;
                byte[] buf = new byte[65536];
                long read = 0;
                int n;
                while ((n = input.Read(buf, 0, buf.Length)) > 0)
                {
                    output.Write(buf, 0, n);
                    read += n;
                    int pct = total > 0 ? (int)(5 + 45.0 * read / total) : 25;
                    Report("Скачивание Клевера… " + (read / (1024 * 1024)) + " МБ", pct);
                }
            }
        }

        private void ExtractKlever(string zipPath, string destDir)
        {
            using (ZipArchive zip = ZipFile.OpenRead(zipPath))
            {
                int total = zip.Entries.Count;
                int idx = 0;
                string destRoot = Path.GetFullPath(destDir);
                if (!destRoot.EndsWith(Path.DirectorySeparatorChar.ToString())) destRoot += Path.DirectorySeparatorChar;
                foreach (ZipArchiveEntry entry in zip.Entries)
                {
                    idx++;
                    string name = entry.FullName.Replace('/', Path.DirectorySeparatorChar).Replace('\\', Path.DirectorySeparatorChar);
                    if (name.StartsWith("Klever" + Path.DirectorySeparatorChar)) name = name.Substring(("Klever" + Path.DirectorySeparatorChar).Length);
                    if (name == "" || name.EndsWith(Path.DirectorySeparatorChar.ToString())) continue;
                    string target = Path.GetFullPath(Path.Combine(destDir, name));
                    if (!target.StartsWith(destRoot, StringComparison.OrdinalIgnoreCase)) continue;
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    using (Stream src = entry.Open())
                    using (FileStream dst = new FileStream(target, FileMode.Create, FileAccess.Write, FileShare.None))
                    {
                        src.CopyTo(dst);
                    }
                    if (idx % 25 == 0 || idx == total)
                    {
                        int pct = 62 + (int)(33.0 * idx / Math.Max(1, total));
                        Report("Распаковка Клевера…", pct);
                    }
                }
            }
        }

        private static void CreateShortcut(string lnkPath, string targetPath, string workDir)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(lnkPath));
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            object shell = Activator.CreateInstance(shellType);
            object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
            Type scType = shortcut.GetType();
            scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath });
            scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workDir });
            scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath + ",0" });
            scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "Браузер Клевер" });
            scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool ReleaseCapture();
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);

        [STAThread]
        public static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm());
        }
    }
}
