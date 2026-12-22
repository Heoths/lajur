// The desktop side on Windows: the tray icon, the window, and the shortcuts. No extra program is built or
// installed. A PowerShell script draws the icon and the window, with the WebView2 that Windows 11 already has.
// The WebView2 library is optional: without a lib folder the window is a browser window without tabs.
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const isWindows = process.platform === "win32";

function appBrowser() {
  const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter(Boolean);
  for (const p of ["BraveSoftware/Brave-Browser/Application/brave.exe", "Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"])
    for (const r of roots) { const f = path.join(r, p); if (fs.existsSync(f)) return f; }
  return "";
}

const dataDir = () => { const d = path.join(process.env.LAJUR_HOME || path.join(os.homedir(), ".lajur"), "jendela"); fs.mkdirSync(d, { recursive: true }); return d; };

// Starts the icon next to the clock. It ends by itself when this process ends, because its stdin closes.
function startTray({ url, server, quit }) {
  const tray = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "tray.ps1"), "-Url", url, "-Browser", appBrowser(), "-Lib", path.join(__dirname, "lib"), "-Data", dataDir()],
    { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  tray.on("error", (e) => console.error("Ikon tray gagal: " + e.message));
  tray.stdin.on("error", () => {});
  let buf = "";
  tray.stdout.on("data", (d) => { buf += d; const lines = buf.split(/\r?\n/); buf = lines.pop(); if (lines.includes("quit")) quit(); });
  const open = () => { if (tray.exitCode == null && tray.stdin.writable) tray.stdin.write("open\n"); else openBrowser(url); };
  server.on("lajur-open", open);
  return open;
}
function openBrowser(url) {
  const [cmd, args] = isWindows ? ["cmd", ["/c", "start", "", url]] : [process.platform === "darwin" ? "open" : "xdg-open", [url]];
  spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }).on("error", () => {}).unref();
}

const programs = () => path.join(process.env.APPDATA, "Microsoft/Windows/Start Menu/Programs");
const LINKS = { menu: () => path.join(programs(), "Lajur.lnk"), autostart: () => path.join(programs(), "Startup/Lajur.lnk") };
// Windows ties the open window to its shortcut by this id, so pinning Lajur to the taskbar pins the right thing.
const TAG = `Add-Type -TypeDefinition '
using System; using System.Runtime.InteropServices;
public static class Tag {
  [StructLayout(LayoutKind.Sequential)] struct Key { public Guid f; public int p; }
  [StructLayout(LayoutKind.Sequential)] struct Val { public short t; public short a, b, c; public IntPtr s; public IntPtr x; }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IStore { void GetCount(out int n); void GetAt(int i, out Key k); void GetValue(ref Key k, out Val v); void SetValue(ref Key k, ref Val v); void Commit(); }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)] static extern void SHGetPropertyStoreFromParsingName(string f, IntPtr z, int g, ref Guid i, out IStore s);
  public static void Set(string file, string id) {
    var i = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"); IStore s; SHGetPropertyStoreFromParsingName(file, IntPtr.Zero, 2, ref i, out s);
    var k = new Key { f = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), p = 5 }; var v = new Val { t = 31, s = Marshal.StringToCoTaskMemUni(id) };
    s.SetValue(ref k, ref v); s.Commit(); Marshal.FreeCoTaskMem(v.s); Marshal.ReleaseComObject(s);
  }
}'; [Tag]::Set($env:LJ_LNK, 'Lajur.Router')`;
// conhost --headless keeps the console window away; both shortcuts start the same single Lajur.
function shortcut(which, on) {
  if (!isWindows) throw new Error("Pintasan hanya untuk Windows");
  const file = LINKS[which]();
  if (!on) return fs.rmSync(file, { force: true });
  const icon = path.join(__dirname, "lajur.ico");
  const script = "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:LJ_LNK);$s.TargetPath=$env:SystemRoot+'\\System32\\conhost.exe';$s.Arguments=$env:LJ_ARGS;$s.IconLocation=$env:LJ_ICON;$s.Description='Satu alamat buat semua AI kamu';$s.WindowStyle=7;$s.Save();" + TAG;
  execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { windowsHide: true, env: { ...process.env, LJ_LNK: file, LJ_ICON: icon + ",0", LJ_ARGS: `--headless "${process.execPath}" "${path.join(__dirname, "cli.js")}"${which === "autostart" ? " --no-open" : ""}` } });
  return file;
}

module.exports = { isWindows, startTray, openBrowser, shortcut };
