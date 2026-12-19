// Клевер Setup — кастомный установщик браузера Клевер на C++ (Win32 + GDI+)
// Создано: swagraver-max · GPL-3.0-only
#define UNICODE
#define _UNICODE
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX

#include <windows.h>
#include <windowsx.h>
#include <objidl.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <shlwapi.h>
#include <shellapi.h>
#include <winhttp.h>
#include <gdiplus.h>
#include <thread>
#include <string>
#include <vector>
#include <fstream>
#include <sstream>
#include <functional>
#include <cstdio>
#include <cmath>

#pragma comment(lib, "gdiplus.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "uuid.lib")
#pragma comment(lib, "shlwapi.lib")
#pragma comment(lib, "winhttp.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "advapi32.lib")

using namespace Gdiplus;

#ifndef WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY
#define WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY 4
#endif
#ifndef DWMWA_WINDOW_CORNER_PREFERENCE
#define DWMWA_WINDOW_CORNER_PREFERENCE 33
#endif

#define WM_APP_PROGRESS (WM_APP + 1)
#define WM_APP_DONE     (WM_APP + 2)

static HWND g_hwnd = nullptr;
static HINSTANCE g_inst = nullptr;
static float g_dpi = 1.0f;
static int g_W = 600;
static int g_H = 476;
static ULONG_PTR g_gdipToken = 0;

static std::wstring g_path;
static std::wstring g_status = L"Готов к установке";
static std::wstring g_installedExe;
static int g_progress = 0;
static bool g_busy = false;
static bool g_done = false;
static bool g_error = false;
static bool g_desktopChk = true;
static bool g_launchChk = true;
static bool g_tracking = false;

enum HoverId { H_NONE = 0, H_INSTALL, H_BROWSE, H_CLOSE, H_DESKTOP, H_LAUNCHCHK };
static int g_hover = H_NONE;

static inline int S(int v) { return (int)std::lround(v * g_dpi); }
static inline float SF(float v) { return v * g_dpi; }

// Цвета
static const Color cBg1(255, 11, 7, 20);
static const Color cBg2(255, 27, 16, 48);
static const Color cAccent(255, 169, 112, 255);
static const Color cAccent2(255, 124, 77, 255);
static const Color cLavender(255, 226, 214, 255);
static const Color cText(255, 243, 236, 255);
static const Color cDim(255, 168, 157, 204);
static const Color cMuted(255, 118, 104, 160);
static const Color cPanel(255, 22, 15, 40);
static const Color cPanelBorder(255, 76, 54, 120);

// ---------- вспомогательные ----------
static std::wstring GetModuleDir()
{
    wchar_t buf[MAX_PATH] = L"";
    GetModuleFileNameW(nullptr, buf, MAX_PATH);
    std::wstring s(buf);
    size_t p = s.find_last_of(L"\\/");
    return p == std::wstring::npos ? L"." : s.substr(0, p);
}

static std::wstring ExpandEnv(const std::wstring& in)
{
    wchar_t buf[2048] = L"";
    DWORD n = ExpandEnvironmentStringsW(in.c_str(), buf, 2048);
    if (n == 0 || n > 2048) return in;
    return std::wstring(buf);
}

static std::wstring Trim(const std::wstring& s)
{
    size_t a = s.find_first_not_of(L" \t\r\n");
    if (a == std::wstring::npos) return L"";
    size_t b = s.find_last_not_of(L" \t\r\n");
    return s.substr(a, b - a + 1);
}

static bool FileExists(const std::wstring& p)
{
    DWORD a = GetFileAttributesW(p.c_str());
    return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY);
}

static void DeleteTree(const std::wstring& dir)
{
    wchar_t mask[MAX_PATH];
    swprintf(mask, MAX_PATH, L"%s\\*", dir.c_str());
    WIN32_FIND_DATAW fd;
    HANDLE h = FindFirstFileW(mask, &fd);
    if (h != INVALID_HANDLE_VALUE)
    {
        do
        {
            if (wcscmp(fd.cFileName, L".") == 0 || wcscmp(fd.cFileName, L"..") == 0) continue;
            std::wstring child = dir + L"\\" + fd.cFileName;
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)
            {
                SetFileAttributesW(child.c_str(), FILE_ATTRIBUTE_NORMAL);
                DeleteTree(child);
            }
            else
            {
                SetFileAttributesW(child.c_str(), FILE_ATTRIBUTE_NORMAL);
                DeleteFileW(child.c_str());
            }
        } while (FindNextFileW(h, &fd));
        FindClose(h);
    }
    RemoveDirectoryW(dir.c_str());
}

static std::wstring ReadConfigUrl()
{
    std::wstring cfg = GetModuleDir() + L"\\config.txt";
    std::ifstream f(cfg, std::ios::binary);
    if (!f) return L"";
    std::string line;
    while (std::getline(f, line))
    {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty() || line[0] == '#' || line[0] == ';') continue;
        size_t eq = line.find('=');
        if (eq == std::string::npos) continue;
        std::string key = line.substr(0, eq);
        while (!key.empty() && (key.back() == ' ' || key.back() == '\t')) key.pop_back();
        for (char& c : key) c = (char)tolower((unsigned char)c);
        if (key != "url" && key != "github_url" && key != "download_url") continue;
        std::string val = line.substr(eq + 1);
        size_t a = val.find_first_not_of(" \t");
        if (a == std::string::npos) continue;
        val = val.substr(a);
        if (val.rfind("http://", 0) != 0 && val.rfind("https://", 0) != 0) continue;
        int n = MultiByteToWideChar(CP_UTF8, 0, val.c_str(), (int)val.size(), nullptr, 0);
        std::wstring w(n, L'\0');
        MultiByteToWideChar(CP_UTF8, 0, val.c_str(), (int)val.size(), &w[0], n);
        return Trim(w);
    }
    return L"";
}

static void PostProgress(const std::wstring& text, int pct)
{
    if (!g_hwnd) return;
    std::wstring* copy = new std::wstring(text);
    PostMessageW(g_hwnd, WM_APP_PROGRESS, (WPARAM)pct, (LPARAM)copy);
}

static DWORD RunHidden(const std::wstring& cmd, const std::wstring& cwd = L"")
{
    STARTUPINFOW si;
    ZeroMemory(&si, sizeof(si));
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi;
    ZeroMemory(&pi, sizeof(pi));
    std::wstring mutableCmd = cmd;
    if (!CreateProcessW(nullptr, &mutableCmd[0], nullptr, nullptr, FALSE, CREATE_NO_WINDOW,
                        nullptr, cwd.empty() ? nullptr : cwd.c_str(), &si, &pi))
        return GetLastError();
    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD code = 1;
    GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return code;
}

static std::wstring UrlOrigin(const std::wstring& url)
{
    size_t scheme = url.find(L"://");
    if (scheme == std::wstring::npos) return L"";
    size_t hostStart = scheme + 3;
    size_t slash = url.find(L'/', hostStart);
    if (slash == std::wstring::npos) return url;
    return url.substr(0, slash);
}

static std::wstring ResolveUrl(const std::wstring& base, const std::wstring& loc)
{
    if (loc.rfind(L"http://", 0) == 0 || loc.rfind(L"https://", 0) == 0) return loc;
    std::wstring origin = UrlOrigin(base);
    if (loc.empty()) return base;
    if (loc[0] == L'/') return origin + loc;
    size_t scheme = base.find(L"://");
    size_t slash = base.rfind(L'/');
    if (slash == std::wstring::npos || (scheme != std::wstring::npos && slash < scheme + 3)) return origin + L"/" + loc;
    return base.substr(0, slash + 1) + loc;
}

struct ProgressCb
{
    std::function<void(long long, long long)> fn;
};

static bool DownloadFile(const std::wstring& url, const std::wstring& dest, const std::function<void(long long, long long)>& cb, std::wstring& err)
{
    HINTERNET hSession = WinHttpOpen(L"KleverSetup/2.0 (Windows)", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                                     WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!hSession)
        hSession = WinHttpOpen(L"KleverSetup/2.0 (Windows)", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                               WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!hSession) { err = L"Не удалось открыть WinHTTP."; return false; }
    WinHttpSetTimeouts(hSession, 20000, 20000, 60000, 60000);

    std::wstring cur = url;
    for (int hop = 0; hop < 8; hop++)
    {
        URL_COMPONENTS uc;
        ZeroMemory(&uc, sizeof(uc));
        uc.dwStructSize = sizeof(uc);
        wchar_t host[256] = L"", path[4096] = L"", extra[2048] = L"";
        uc.lpszHostName = host; uc.dwHostNameLength = 256;
        uc.lpszUrlPath = path; uc.dwUrlPathLength = 4096;
        uc.lpszExtraInfo = extra; uc.dwExtraInfoLength = 2048;
        if (!WinHttpCrackUrl(cur.c_str(), (DWORD)cur.size(), 0, &uc))
        {
            err = L"Некорректная ссылка: " + cur;
            WinHttpCloseHandle(hSession);
            return false;
        }
        bool https = cur.rfind(L"https://", 0) == 0;
        HINTERNET hConnect = WinHttpConnect(hSession, host, uc.nPort, 0);
        if (!hConnect) { err = L"Не удалось подключиться к серверу."; WinHttpCloseHandle(hSession); return false; }
        std::wstring reqPath = path;
        if (extra[0]) reqPath += extra;
        HINTERNET hReq = WinHttpOpenRequest(hConnect, L"GET", reqPath.c_str(), nullptr, WINHTTP_NO_REFERER,
                                            WINHTTP_DEFAULT_ACCEPT_TYPES, https ? WINHTTP_FLAG_SECURE : 0);
        if (!hReq) { err = L"Не удалось создать HTTP-запрос."; WinHttpCloseHandle(hConnect); WinHttpCloseHandle(hSession); return false; }
        BOOL ok = WinHttpSendRequest(hReq, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0);
        if (ok) ok = WinHttpReceiveResponse(hReq, nullptr);
        if (!ok)
        {
            DWORD e = GetLastError();
            wchar_t buf[128];
            swprintf(buf, 128, L"Ошибка сети (код %lu).", e);
            err = buf;
            WinHttpCloseHandle(hReq); WinHttpCloseHandle(hConnect); WinHttpCloseHandle(hSession);
            return false;
        }
        DWORD status = 0, sz = sizeof(status);
        WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX,
                            &status, &sz, WINHTTP_NO_HEADER_INDEX);
        if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308)
        {
            wchar_t loc[2048] = L"";
            DWORD lsz = sizeof(loc);
            if (WinHttpQueryHeaders(hReq, WINHTTP_QUERY_CUSTOM, L"Location", loc, &lsz, WINHTTP_NO_HEADER_INDEX))
            {
                cur = ResolveUrl(cur, loc);
                WinHttpCloseHandle(hReq); WinHttpCloseHandle(hConnect);
                continue;
            }
            err = L"Сервер прислал редирект без адреса.";
            WinHttpCloseHandle(hReq); WinHttpCloseHandle(hConnect); WinHttpCloseHandle(hSession);
            return false;
        }
        if (status != 200)
        {
            wchar_t buf[128];
            swprintf(buf, 128, L"Сервер вернул код %lu.", status);
            err = buf;
            WinHttpCloseHandle(hReq); WinHttpCloseHandle(hConnect); WinHttpCloseHandle(hSession);
            return false;
        }
        wchar_t lenBuf[64] = L"";
        DWORD lenSz = sizeof(lenBuf);
        long long total = 0;
        if (WinHttpQueryHeaders(hReq, WINHTTP_QUERY_CONTENT_LENGTH, WINHTTP_HEADER_NAME_BY_INDEX, lenBuf, &lenSz, WINHTTP_NO_HEADER_INDEX))
            total = _wtoi64(lenBuf);
        std::ofstream out(dest, std::ios::binary | std::ios::trunc);
        if (!out) { err = L"Не удалось создать временный файл."; WinHttpCloseHandle(hReq); WinHttpCloseHandle(hConnect); WinHttpCloseHandle(hSession); return false; }
        long long got = 0;
        std::vector<char> buf(65536);
        for (;;)
        {
            DWORD avail = 0;
            if (!WinHttpQueryDataAvailable(hReq, &avail) || avail == 0) break;
            DWORD toRead = avail > (DWORD)buf.size() ? (DWORD)buf.size() : avail;
            DWORD read = 0;
            if (!WinHttpReadData(hReq, buf.data(), toRead, &read) || read == 0) break;
            out.write(buf.data(), read);
            got += read;
            if (cb) cb(got, total);
        }
        out.close();
        WinHttpCloseHandle(hReq); WinHttpCloseHandle(hConnect);
        if (got <= 0) { err = L"Скачано 0 байт."; WinHttpCloseHandle(hSession); return false; }
        WinHttpCloseHandle(hSession);
        return true;
    }
    WinHttpCloseHandle(hSession);
    err = L"Слишком много перенаправлений.";
    return false;
}

static bool CreateShortcut(const std::wstring& lnk, const std::wstring& target, const std::wstring& workdir)
{
    IShellLinkW* sl = nullptr;
    if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&sl)))) return false;
    sl->SetPath(target.c_str());
    sl->SetWorkingDirectory(workdir.c_str());
    sl->SetIconLocation(target.c_str(), 0);
    sl->SetDescription(L"Браузер Клевер");
    IPersistFile* pf = nullptr;
    bool ok = false;
    if (SUCCEEDED(sl->QueryInterface(IID_PPV_ARGS(&pf))))
    {
        ok = SUCCEEDED(pf->Save(lnk.c_str(), TRUE));
        pf->Release();
    }
    sl->Release();
    return ok;
}

static std::wstring BrowseFolder(HWND owner, const std::wstring& initial)
{
    std::wstring result;
    IFileOpenDialog* dlg = nullptr;
    if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dlg)))) return result;
    DWORD opts = 0;
    dlg->GetOptions(&opts);
    dlg->SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
    if (dlg->Show(owner) == S_OK)
    {
        IShellItem* item = nullptr;
        if (SUCCEEDED(dlg->GetResult(&item)))
        {
            PWSTR p = nullptr;
            if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &p)) && p)
            {
                result = p;
                CoTaskMemFree(p);
            }
            item->Release();
        }
    }
    dlg->Release();
    return result;
}

static bool InstallFlow(const std::wstring& dir, std::wstring& err)
{
    std::wstring exeDir = GetModuleDir();
    std::wstring localZip = exeDir + L"\\Klever-win64.zip";
    std::wstring url = ReadConfigUrl();
    std::wstring tempRoot = L"";
    wchar_t tmp[MAX_PATH] = L"";
    GetTempPathW(MAX_PATH, tmp);
    tempRoot = std::wstring(tmp) + L"KleverSetup_" + std::to_wstring((unsigned long)GetCurrentProcessId());
    CreateDirectoryW(tempRoot.c_str(), nullptr);
    std::wstring tempZip = tempRoot + L"\\Klever-win64.zip";
    std::wstring archive;

    if (!url.empty())
    {
        PostProgress(L"Скачивание Клевера с GitHub…", 1);
        std::wstring dlErr;
        bool downOk = DownloadFile(url, tempZip, [](long long got, long long total) {
            if (total > 0)
            {
                int pct = 2 + (int)(53.0 * (double)got / (double)total);
                wchar_t buf[128];
                swprintf(buf, 128, L"Скачивание Клевера… %.1f МБ", (double)got / (1024.0 * 1024.0));
                PostProgress(buf, pct);
            }
            else
            {
                wchar_t buf[128];
                swprintf(buf, 128, L"Скачивание Клевера… %.1f МБ", (double)got / (1024.0 * 1024.0));
                PostProgress(buf, 30);
            }
        }, dlErr);
        if (downOk) archive = tempZip;
        else if (FileExists(localZip))
        {
            PostProgress(L"Не удалось скачать с GitHub — беру локальный архив…", 55);
            archive = localZip;
        }
        else
        {
            err = L"Не удалось скачать Клевер по ссылке:\n" + url + L"\n\n" + dlErr;
            DeleteTree(tempRoot);
            return false;
        }
    }
    else if (FileExists(localZip))
    {
        PostProgress(L"Найдена готовая сборка Клевера…", 50);
        archive = localZip;
    }
    else
    {
        err = L"Не настроена ссылка на скачивание (config.txt, параметр URL) и рядом с установщиком нет файла Klever-win64.zip.";
        DeleteTree(tempRoot);
        return false;
    }

    std::wstring unpackDir = tempRoot + L"\\unpack";
    CreateDirectoryW(unpackDir.c_str(), nullptr);
    wchar_t sysDir[MAX_PATH] = L"";
    GetSystemDirectoryW(sysDir, MAX_PATH);
    std::wstring tarExe = std::wstring(sysDir) + L"\\tar.exe";
    std::wstring robocopyExe = std::wstring(sysDir) + L"\\robocopy.exe";

    PostProgress(L"Распаковка Клевера…", 62);
    std::wstring tarCmd = L"\"" + tarExe + L"\" -xf \"" + archive + L"\" -C \"" + unpackDir + L"\"";
    DWORD tc = RunHidden(tarCmd);
    std::wstring unpacked = unpackDir + L"\\Klever";
    if (tc != 0 || !FileExists(unpacked + L"\\Klever.exe"))
    {
        err = L"Не удалось распаковать архив Клевера.";
        DeleteTree(tempRoot);
        return false;
    }

    PostProgress(L"Установка файлов Клевера…", 80);
    CreateDirectoryW(dir.c_str(), nullptr);
    std::wstring rcCmd = L"\"" + robocopyExe + L"\" \"" + unpacked + L"\" \"" + dir + L"\" /E /R:2 /W:1 /NFL /NDL /NJH /NJS /NP";
    DWORD rcode = RunHidden(rcCmd);
    if (rcode >= 8 || !FileExists(dir + L"\\Klever.exe"))
    {
        err = L"Не удалось скопировать файлы в папку установки.\nВозможно, Клевер сейчас запущен — закройте его и повторите.";
        DeleteTree(tempRoot);
        return false;
    }

    PostProgress(L"Создание ярлыков…", 96);
    std::wstring exePath = dir + L"\\Klever.exe";
    g_installedExe = exePath;
    wchar_t folder[MAX_PATH] = L"";
    if (g_desktopChk && SUCCEEDED(SHGetFolderPathW(nullptr, CSIDL_DESKTOPDIRECTORY, nullptr, 0, folder)))
        CreateShortcut(std::wstring(folder) + L"\\Клевер.lnk", exePath, dir);
    folder[0] = L'\0';
    if (SUCCEEDED(SHGetFolderPathW(nullptr, CSIDL_PROGRAMS, nullptr, 0, folder)))
        CreateShortcut(std::wstring(folder) + L"\\Клевер.lnk", exePath, dir);

    DeleteTree(tempRoot);
    PostProgress(L"Готово!", 100);
    return true;
}

static void WorkerThread(std::wstring dir)
{
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    std::wstring err;
    bool ok = InstallFlow(dir, err);
    if (ok)
    {
        PostMessageW(g_hwnd, WM_APP_DONE, 1, 0);
    }
    else
    {
        std::wstring* e = new std::wstring(err);
        PostMessageW(g_hwnd, WM_APP_DONE, 0, (LPARAM)e);
    }
    CoUninitialize();
}

// ---------- GDI+ рисование ----------
static void MakeRoundRect(GraphicsPath& p, const RectF& r, float rad)
{
    float d = rad * 2.0f;
    if (d > r.Width) d = r.Width;
    if (d > r.Height) d = r.Height;
    p.AddArc(r.X, r.Y, d, d, 180, 90);
    p.AddArc(r.X + r.Width - d, r.Y, d, d, 270, 90);
    p.AddArc(r.X + r.Width - d, r.Y + r.Height - d, d, d, 0, 90);
    p.AddArc(r.X, r.Y + r.Height - d, d, d, 90, 90);
    p.CloseFigure();
}

static void FillRound(Graphics& g, const RectF& r, float rad, Brush& b)
{
    GraphicsPath p(FillModeAlternate);
    MakeRoundRect(p, r, rad);
    g.FillPath(&b, &p);
}

static void DrawRound(Graphics& g, const RectF& r, float rad, Pen& pen)
{
    GraphicsPath p(FillModeAlternate);
    MakeRoundRect(p, r, rad);
    g.DrawPath(&pen, &p);
}

static void DrawTextA(Graphics& g, const std::wstring& text, float x, float y, float w, float h, Font& font, Color color,
                      StringAlignment hAlign = StringAlignmentNear, bool ellipsis = false)
{
    SolidBrush br(color);
    StringFormat fmt;
    fmt.SetAlignment(hAlign);
    fmt.SetLineAlignment(StringAlignmentCenter);
    fmt.SetFormatFlags(StringFormatFlagsNoWrap);
    if (ellipsis) fmt.SetTrimming(StringTrimmingEllipsisCharacter);
    RectF r(x, y, w, h);
    g.DrawString(text.c_str(), -1, &font, r, &fmt, &br);
}

static void DrawClover(Graphics& g, float x, float y, float size)
{
    // мягкое свечение
    for (int i = 5; i >= 1; i--)
    {
        float pad = size * 0.12f * i;
        SolidBrush glow(Color((BYTE)(10 + (6 - i) * 7), 138, 80, 255));
        g.FillEllipse(&glow, x - pad, y - pad, size + pad * 2, size + pad * 2);
    }
    float r = size * 0.235f;
    float cx = x + size / 2.0f;
    float cy = y + size / 2.0f;
    float off = size * 0.195f;
    SolidBrush b1(Color(255, 232, 222, 255));
    SolidBrush b2(cAccent);
    SolidBrush b3(cAccent2);
    g.FillEllipse(&b1, cx - off - r, cy - off - r, r * 2, r * 2);
    g.FillEllipse(&b2, cx + off - r, cy - off - r, r * 2, r * 2);
    g.FillEllipse(&b2, cx - off - r, cy + off - r, r * 2, r * 2);
    g.FillEllipse(&b3, cx + off - r, cy + off - r, r * 2, r * 2);
    Pen stem(cAccent2, size * 0.085f);
    stem.SetStartCap(LineCapRound);
    stem.SetEndCap(LineCapRound);
    g.DrawLine(&stem, cx, cy + off, cx, y + size + size * 0.02f);
}

static RectF RInstall() { return RectF(SF(36), SF(366), SF(528), SF(54)); }
static RectF RBrowse()  { return RectF(SF(474), SF(164), SF(90), SF(42)); }
static RectF RClose()   { return RectF(SF(550), SF(16), SF(34), SF(34)); }
static RectF RDesktop() { return RectF(SF(36), SF(226), SF(22), SF(22)); }
static RectF RLaunch()  { return RectF(SF(36), SF(258), SF(22), SF(22)); }

static int HitTest(POINT pt)
{
    RectF r;
    r = RClose();   if (pt.x >= r.X && pt.x <= r.X + r.Width && pt.y >= r.Y && pt.y <= r.Y + r.Height) return H_CLOSE;
    r = RInstall(); if (pt.x >= r.X && pt.x <= r.X + r.Width && pt.y >= r.Y && pt.y <= r.Y + r.Height) return H_INSTALL;
    r = RBrowse();  if (pt.x >= r.X && pt.x <= r.X + r.Width && pt.y >= r.Y && pt.y <= r.Y + r.Height) return H_BROWSE;
    r = RDesktop(); if (pt.x >= r.X - S(6) && pt.x <= SF(420) && pt.y >= r.Y - S(6) && pt.y <= r.Y + r.Height + S(6)) return H_DESKTOP;
    r = RLaunch();  if (pt.x >= r.X - S(6) && pt.x <= SF(420) && pt.y >= r.Y - S(6) && pt.y <= r.Y + r.Height + S(6)) return H_LAUNCHCHK;
    return H_NONE;
}

static void PaintWindow(HDC hdc)
{
    RECT rc;
    GetClientRect(g_hwnd, &rc);
    int w = rc.right, h = rc.bottom;
    HDC mem = CreateCompatibleDC(hdc);
    HBITMAP bmp = CreateCompatibleBitmap(hdc, w, h);
    HGDIOBJ oldBmp = SelectObject(mem, bmp);

    {
        Graphics g(mem);
        g.SetSmoothingMode(SmoothingModeAntiAlias);
        g.SetTextRenderingHint(TextRenderingHintClearTypeGridFit);
        g.SetInterpolationMode(InterpolationModeHighQualityBicubic);

        // фон
        LinearGradientBrush bg(PointF(0, 0), PointF((float)w, (float)h), cBg1, cBg2);
        g.FillRectangle(&bg, 0, 0, w, h);

        // фиолетовые блики
        {
            GraphicsPath glowPath(FillModeAlternate);
            glowPath.AddEllipse(SF(-120), SF(-150), SF(420), SF(360));
            PathGradientBrush pgb(&glowPath);
            Color center(75, 138, 80, 255);
            Color surround(0, 138, 80, 255);
            pgb.SetCenterColor(center);
            int count = 1;
            pgb.SetSurroundColors(&surround, &count);
            g.FillPath(&pgb, &glowPath);
        }
        {
            GraphicsPath glowPath2(FillModeAlternate);
            glowPath2.AddEllipse(SF(360), SF(300), SF(360), SF(300));
            PathGradientBrush pgb2(&glowPath2);
            Color center(45, 255, 110, 200);
            Color surround(0, 255, 110, 200);
            pgb2.SetCenterColor(center);
            int count = 1;
            pgb2.SetSurroundColors(&surround, &count);
            g.FillPath(&pgb2, &glowPath2);
        }
        // звёздочки
        static const float stars[][3] = {
            {560, 126, 1.5f}, {530, 64, 1.1f}, {480, 42, 1.4f}, {26, 210, 1.0f}, {568, 232, 1.2f},
            {72, 120, 1.1f}, {410, 22, 1.2f}, {584, 180, 1.0f}, {200, 148, 1.0f}
        };
        SolidBrush starBrush(Color(70, 226, 214, 255));
        for (auto& s : stars) g.FillEllipse(&starBrush, SF(s[0]) - SF(s[2]) * g_dpi, SF(s[1]) - SF(s[2]) * g_dpi, SF(s[2]) * 2 * g_dpi, SF(s[2]) * 2 * g_dpi);

        // рамка окна
        Pen borderPen(Color(95, 169, 112, 255), SF(1.2f));
        DrawRound(g, RectF(SF(0.6f), SF(0.6f), (float)w - SF(1.2f), (float)h - SF(1.2f)), SF(18), borderPen);

        // логотип и заголовок
        DrawClover(g, SF(36), SF(34), SF(60));
        {
            FontFamily ff(L"Segoe UI");
            Font fTitle(&ff, SF(28), FontStyleBold, UnitPixel);
            Font fSub(&ff, SF(10.5f), FontStyleRegular, UnitPixel);
            Font fTiny(&ff, SF(9.0f), FontStyleRegular, UnitPixel);
            Font fLabel(&ff, SF(10.0f), FontStyleRegular, UnitPixel);
            Font fPath(&ff, SF(10.5f), FontStyleRegular, UnitPixel);
            Font fBtn(&ff, SF(12.5f), FontStyleBold, UnitPixel);
            Font fSmallBtn(&ff, SF(10.5f), FontStyleRegular, UnitPixel);
            Font fChk(&ff, SF(11.0f), FontStyleRegular, UnitPixel);
            Font fPct(&ff, SF(10.5f), FontStyleBold, UnitPixel);
            Font fStatus(&ff, SF(10.0f), FontStyleRegular, UnitPixel);

            DrawTextA(g, L"Клевер", SF(114), SF(24), SF(260), SF(40), fTitle, cText);
            DrawTextA(g, L"Установка браузера на компьютер", SF(116), SF(66), SF(360), SF(22), fSub, cDim);
            DrawTextA(g, L"Создано: swagraver-max  ·  GPL-3.0", SF(116), SF(88), SF(360), SF(18), fTiny, cMuted);

            // разделитель
            Pen sep(Color(30, 255, 255, 255), SF(1));
            g.DrawLine(&sep, SF(36), SF(126), (float)w - SF(36), SF(126));

            // кнопка закрытия
            if (g_hover == H_CLOSE && !g_busy)
            {
                SolidBrush hov(Color(40, 255, 255, 255));
                FillRound(g, RClose(), SF(10), hov);
            }
            {
                Pen xp(g_hover == H_CLOSE && !g_busy ? cText : cDim, SF(2.0f));
                xp.SetStartCap(LineCapRound);
                xp.SetEndCap(LineCapRound);
                float cx = SF(550 + 17), cy = SF(16 + 17);
                g.DrawLine(&xp, cx - SF(5), cy - SF(5), cx + SF(5), cy + SF(5));
                g.DrawLine(&xp, cx + SF(5), cy - SF(5), cx - SF(5), cy + SF(5));
            }

            // папка установки
            DrawTextA(g, L"Папка установки", SF(36), SF(140), SF(240), SF(20), fLabel, cDim);
            {
                RectF pr = RectF(SF(36), SF(164), SF(426), SF(42));
                SolidBrush pb(cPanel);
                FillRound(g, pr, SF(14), pb);
                Pen pborder(g_done || g_busy ? Color(55, 76, 54, 120) : cPanelBorder, SF(1.2f));
                DrawRound(g, pr, SF(14), pborder);
                DrawTextA(g, g_path, pr.X + SF(16), pr.Y, pr.Width - SF(32), pr.Height, fPath, g_busy ? cDim : cText, StringAlignmentNear, true);
            }
            // кнопка Обзор
            {
                RectF br = RBrowse();
                SolidBrush bb(g_hover == H_BROWSE && !g_busy ? Color(255, 46, 32, 78) : Color(255, 30, 21, 52));
                FillRound(g, br, SF(14), bb);
                Pen bp(g_hover == H_BROWSE && !g_busy ? cAccent : cPanelBorder, SF(1.2f));
                DrawRound(g, br, SF(14), bp);
                DrawTextA(g, L"Обзор…", br.X, br.Y, br.Width, br.Height, fSmallBtn, g_busy ? cMuted : cText, StringAlignmentCenter);
            }

            // чекбоксы
            auto drawCheck = [&](RectF box, bool checked, const std::wstring& label, int hoverId)
            {
                SolidBrush boxBg(checked ? Color(255, 124, 77, 255) : Color(255, 26, 18, 44));
                FillRound(g, box, SF(7), boxBg);
                Pen boxPen(checked ? Color(255, 190, 160, 255) : cPanelBorder, SF(1.2f));
                DrawRound(g, box, SF(7), boxPen);
                if (checked)
                {
                    Pen ck(Color(255, 255, 255, 255), SF(2.4f));
                    ck.SetStartCap(LineCapRound);
                    ck.SetEndCap(LineCapRound);
                    ck.SetLineJoin(LineJoinRound);
                    PointF pts[3] = {
                        PointF(box.X + box.Width * 0.24f, box.Y + box.Height * 0.52f),
                        PointF(box.X + box.Width * 0.43f, box.Y + box.Height * 0.72f),
                        PointF(box.X + box.Width * 0.78f, box.Y + box.Height * 0.29f)
                    };
                    g.DrawLines(&ck, pts, 3);
                }
                DrawTextA(g, label, box.X + box.Width + SF(12), box.Y - SF(2), SF(420), box.Height + SF(4), fChk,
                          (hoverId == g_hover && !g_busy) ? cText : Color(232, 228, 218, 250));
            };
            drawCheck(RDesktop(), g_desktopChk, L"Создать ярлык на рабочем столе", H_DESKTOP);
            drawCheck(RLaunch(), g_launchChk, L"Запустить Клевер после установки", H_LAUNCHCHK);

            // прогресс-бар
            {
                RectF track = RectF(SF(36), SF(304), SF(528), SF(10));
                SolidBrush tb(Color(255, 38, 27, 62));
                FillRound(g, track, SF(5), tb);
                if (g_progress > 0)
                {
                    GraphicsPath clipPath(FillModeAlternate);
                    MakeRoundRect(clipPath, track, SF(5));
                    g.SetClip(&clipPath);
                    float fw = track.Width * (g_progress / 100.0f);
                    LinearGradientBrush fb(PointF(track.X, track.Y), PointF(track.X + track.Width, track.Y), Color(255, 157, 107, 255), Color(255, 106, 63, 245));
                    g.FillRectangle(&fb, track.X, track.Y, fw, track.Height);
                    g.ResetClip();
                }
                DrawTextA(g, g_status, SF(36), SF(318), SF(460), SF(22), fStatus,
                          g_error ? Color(255, 255, 140, 140) : (g_done ? Color(255, 157, 255, 214) : cDim));
                if (g_progress > 0 || g_busy)
                {
                    wchar_t pct[16];
                    swprintf(pct, 16, L"%d %%", g_progress);
                    DrawTextA(g, pct, SF(470), SF(318), SF(94), SF(22), fPct, cAccent, StringAlignmentFar);
                }
            }

            // главная кнопка
            {
                RectF br = RInstall();
                bool hover = (g_hover == H_INSTALL) && !g_busy;
                Color c1 = g_busy ? Color(255, 48, 36, 78) : (g_done ? Color(255, 62, 170, 120) : Color(255, 157, 107, 255));
                Color c2 = g_busy ? Color(255, 38, 28, 62) : (g_done ? Color(255, 30, 130, 92) : Color(255, 106, 63, 245));
                if (hover)
                {
                    c1 = g_done ? Color(255, 82, 196, 144) : Color(255, 180, 136, 255);
                    c2 = g_done ? Color(255, 40, 152, 108) : Color(255, 128, 84, 255);
                }
                GraphicsPath bp(FillModeAlternate);
                MakeRoundRect(bp, br, SF(27));
                LinearGradientBrush bbr(PointF(br.X, br.Y), PointF(br.X + br.Width, br.Y + br.Height), c1, c2);
                g.FillPath(&bbr, &bp);
                if (!g_busy)
                {
                    Pen glow(Color(110, 169, 112, 255), SF(1.6f));
                    DrawRound(g, br, SF(27), glow);
                }
                std::wstring label = g_busy ? L"Установка…" : (g_done ? L"Запустить Клевер" : L"Установить Клевер");
                Color tc = g_busy ? cMuted : Color(255, 255, 255, 255);
                DrawTextA(g, label, br.X, br.Y, br.Width, br.Height, fBtn, tc, StringAlignmentCenter);
            }

            // подпись
            DrawTextA(g, L"Клевер  ·  Установщик  ·  github.com/swagraver-max/klever", SF(36), SF(432), SF(528), SF(20), fTiny, cMuted, StringAlignmentCenter);
        }
    }

    BitBlt(hdc, 0, 0, w, h, mem, 0, 0, SRCCOPY);
    SelectObject(mem, oldBmp);
    DeleteObject(bmp);
    DeleteDC(mem);
}

static void ApplyRounded(HWND hwnd)
{
    HMODULE dwm = LoadLibraryW(L"dwmapi.dll");
    if (dwm)
    {
        typedef HRESULT(WINAPI* PFN)(HWND, DWORD, LPCVOID, DWORD);
        PFN fn = (PFN)GetProcAddress(dwm, "DwmSetWindowAttribute");
        if (fn)
        {
            int pref = 2; // DWMWCP_ROUND
            if (SUCCEEDED(fn(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &pref, sizeof(pref)))) return;
        }
    }
    int r = S(18);
    HRGN rgn = CreateRoundRectRgn(0, 0, g_W + 1, g_H + 1, r, r);
    SetWindowRgn(hwnd, rgn, TRUE);
}

static void StartInstall()
{
    if (g_busy) return;
    std::wstring dir = Trim(g_path);
    if (dir.empty())
    {
        MessageBoxW(g_hwnd, L"Укажите папку установки.", L"Установка Клевера", MB_OK | MB_ICONWARNING);
        return;
    }
    CreateDirectoryW(dir.c_str(), nullptr);
    std::wstring probe = dir + L"\\.klever_write_test";
    HANDLE h = CreateFileW(probe.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE)
    {
        MessageBoxW(g_hwnd, L"Нет доступа к папке установки. Выберите другую папку.", L"Установка Клевера", MB_OK | MB_ICONWARNING);
        return;
    }
    CloseHandle(h);
    DeleteFileW(probe.c_str());

    g_busy = true;
    g_done = false;
    g_error = false;
    g_progress = 0;
    g_status = L"Подготовка…";
    InvalidateRect(g_hwnd, nullptr, FALSE);
    std::thread(WorkerThread, dir).detach();
}

static void LaunchKlever()
{
    if (g_installedExe.empty() || !FileExists(g_installedExe)) return;
    std::wstring dir = g_installedExe.substr(0, g_installedExe.find_last_of(L"\\/"));
    ShellExecuteW(g_hwnd, L"open", g_installedExe.c_str(), nullptr, dir.c_str(), SW_SHOWNORMAL);
}

static void OnClick(POINT pt)
{
    int hit = HitTest(pt);
    if (hit == H_CLOSE)
    {
        if (!g_busy) DestroyWindow(g_hwnd);
        return;
    }
    if (g_busy) return;
    if (hit == H_BROWSE)
    {
        std::wstring picked = BrowseFolder(g_hwnd, g_path);
        if (!picked.empty()) { g_path = picked; InvalidateRect(g_hwnd, nullptr, FALSE); }
        return;
    }
    if (hit == H_DESKTOP) { g_desktopChk = !g_desktopChk; InvalidateRect(g_hwnd, nullptr, FALSE); return; }
    if (hit == H_LAUNCHCHK) { g_launchChk = !g_launchChk; InvalidateRect(g_hwnd, nullptr, FALSE); return; }
    if (hit == H_INSTALL)
    {
        if (g_done) { LaunchKlever(); DestroyWindow(g_hwnd); return; }
        StartInstall();
        return;
    }
}

static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam)
{
    switch (msg)
    {
    case WM_CREATE:
    {
        g_hwnd = hwnd;
        ApplyRounded(hwnd);
        return 0;
    }
    case WM_ERASEBKGND:
        return 1;
    case WM_PAINT:
    {
        PAINTSTRUCT ps;
        HDC hdc = BeginPaint(hwnd, &ps);
        PaintWindow(hdc);
        EndPaint(hwnd, &ps);
        return 0;
    }
    case WM_NCHITTEST:
    {
        POINT pt = { GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam) };
        ScreenToClient(hwnd, &pt);
        RectF cr = RClose();
        if (pt.x >= cr.X && pt.x <= cr.X + cr.Width && pt.y >= cr.Y && pt.y <= cr.Y + cr.Height) return HTCLIENT;
        if (pt.y < S(118)) return HTCAPTION;
        return HTCLIENT;
    }
    case WM_MOUSEMOVE:
    {
        if (!g_tracking)
        {
            TRACKMOUSEEVENT tme = { sizeof(tme), TME_LEAVE, hwnd, 0 };
            TrackMouseEvent(&tme);
            g_tracking = true;
        }
        POINT pt = { GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam) };
        int h = g_busy ? H_NONE : HitTest(pt);
        if (h != g_hover) { g_hover = h; InvalidateRect(hwnd, nullptr, FALSE); }
        SetCursor(LoadCursorW(nullptr, h != H_NONE ? IDC_HAND : IDC_ARROW));
        return 0;
    }
    case WM_MOUSELEAVE:
        g_tracking = false;
        if (g_hover != H_NONE) { g_hover = H_NONE; InvalidateRect(hwnd, nullptr, FALSE); }
        return 0;
    case WM_SETCURSOR:
        if (LOWORD(lParam) == HTCLIENT) { SetCursor(LoadCursorW(nullptr, g_hover != H_NONE ? IDC_HAND : IDC_ARROW)); return TRUE; }
        break;
    case WM_LBUTTONUP:
    {
        POINT pt = { GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam) };
        OnClick(pt);
        return 0;
    }
    case WM_LBUTTONDBLCLK:
        return 0;
    case WM_KEYDOWN:
        if (wParam == VK_ESCAPE && !g_busy) DestroyWindow(hwnd);
        return 0;
    case WM_APP_PROGRESS:
    {
        std::wstring* text = (std::wstring*)lParam;
        if (text) { g_status = *text; delete text; }
        int p = (int)wParam;
        if (p < 0) p = 0;
        if (p > 100) p = 100;
        if (p > g_progress || p == 1) g_progress = p;
        g_error = false;
        InvalidateRect(hwnd, nullptr, FALSE);
        return 0;
    }
    case WM_APP_DONE:
    {
        g_busy = false;
        if (wParam == 1)
        {
            g_done = true;
            g_error = false;
            g_progress = 100;
            g_status = L"Готово! Клевер установлен";
            InvalidateRect(hwnd, nullptr, FALSE);
            if (g_launchChk)
            {
                LaunchKlever();
                SetTimer(hwnd, 1, 900, nullptr);
            }
        }
        else
        {
            std::wstring* err = (std::wstring*)lParam;
            g_done = false;
            g_error = true;
            g_progress = 0;
            g_status = L"Ошибка установки";
            InvalidateRect(hwnd, nullptr, FALSE);
            std::wstring text = err ? *err : L"Неизвестная ошибка";
            delete err;
            MessageBoxW(hwnd, text.c_str(), L"Установка Клевера", MB_OK | MB_ICONERROR);
        }
        return 0;
    }
    case WM_TIMER:
        if (wParam == 1) { KillTimer(hwnd, 1); DestroyWindow(hwnd); }
        return 0;
    case WM_DESTROY:
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

int WINAPI wWinMain(HINSTANCE hInst, HINSTANCE, LPWSTR, int)
{
    g_inst = hInst;
    typedef BOOL(WINAPI* PFN_SetDpi)(DPI_AWARENESS_CONTEXT);
    HMODULE user32 = GetModuleHandleW(L"user32.dll");
    PFN_SetDpi setDpi = (PFN_SetDpi)GetProcAddress(user32, "SetProcessDpiAwarenessContext");
    if (setDpi) setDpi(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    else SetProcessDPIAware();

    HDC screen = GetDC(nullptr);
    int dpiX = GetDeviceCaps(screen, LOGPIXELSX);
    ReleaseDC(nullptr, screen);
    if (dpiX < 96) dpiX = 96;
    g_dpi = dpiX / 96.0f;
    g_W = S(600);
    g_H = S(476);

    g_path = ExpandEnv(L"%LOCALAPPDATA%\\Klever");

    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    GdiplusStartupInput gsi;
    GdiplusStartup(&g_gdipToken, &gsi, nullptr);

    WNDCLASSEXW wc;
    ZeroMemory(&wc, sizeof(wc));
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW | CS_DROPSHADOW;
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hInst;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hIcon = LoadIconW(hInst, MAKEINTRESOURCEW(1));
    wc.hIconSm = wc.hIcon;
    wc.lpszClassName = L"KleverSetupWindow";
    RegisterClassExW(&wc);

    int sw = GetSystemMetrics(SM_CXSCREEN);
    int sh = GetSystemMetrics(SM_CYSCREEN);
    int x = (sw - g_W) / 2;
    int y = (sh - g_H) / 2;
    g_hwnd = CreateWindowExW(0, wc.lpszClassName, L"Установка Клевера", WS_POPUP, x, y, g_W, g_H,
                             nullptr, nullptr, hInst, nullptr);
    if (!g_hwnd)
    {
        GdiplusShutdown(g_gdipToken);
        CoUninitialize();
        return 1;
    }
    ShowWindow(g_hwnd, SW_SHOW);
    UpdateWindow(g_hwnd);

    MSG msg;
    while (GetMessageW(&msg, nullptr, 0, 0) > 0)
    {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    GdiplusShutdown(g_gdipToken);
    CoUninitialize();
    return 0;
}
