"""PC Commands tool — open folders, apps, and run commands on Windows."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

from openjarvis.core.registry import ToolRegistry
from openjarvis.core.types import ToolResult
from openjarvis.tools._stubs import BaseTool, ToolSpec


# Common Windows paths and their SpecialFolder enum names
SHELL_FOLDERS = {
    "documents": "Personal",          # MyDocuments
    "downloads": "UserProfile",       # No direct Downloads enum, use UserProfile + Downloads
    "desktop": "Desktop",
    "music": "MyMusic",
    "pictures": "MyPictures",
    "videos": "MyVideo",
    "onedrive": "UserProfile",        # Will append OneDrive
    "appdata": "ApplicationData",
    "localappdata": "LocalApplicationData",
    "programs": "Programs",
    "startup": "Startup",
    "sendto": "SendTo",
    "recent": "Recent",
    "fonts": "Fonts",
    "control_panel": "",              # Special handling
    "printers": "",                   # Special handling
    "network": "NetworkShortcuts",
    "my_computer": "MyComputer",
    "recycle_bin": "",                # Special handling
}

# Known executable paths for fast resolution (avoids filesystem walks).
# Each entry is a list of candidate paths (env vars expanded at runtime).
_KNOWN_EXE_PATHS = {
    "chrome.exe": [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ],
    "msedge.exe": [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ],
    "firefox.exe": [
        r"C:\Program Files\Mozilla Firefox\firefox.exe",
        r"C:\Program Files (x86)\Mozilla Firefox\firefox.exe",
    ],
    "vlc.exe": [
        r"C:\Program Files\VideoLAN\VLC\vlc.exe",
        r"C:\Program Files (x86)\VideoLAN\VLC\vlc.exe",
    ],
    "virtualbox.exe": [
        r"C:\Program Files\Oracle\VirtualBox\VirtualBox.exe",
    ],
    "code.exe": [
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "Microsoft VS Code", "Code.exe"),
        r"C:\Program Files\Microsoft VS Code\Code.exe",
    ],
    "obs64.exe": [
        r"C:\Program Files\obs-studio\bin\64bit\obs64.exe",
    ],
    "capcut.exe": [
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "CapCut", "Apps", "CapCut.exe"),
    ],
    "openvpnconnect.exe": [
        r"C:\Program Files\OpenVPN Connect\OpenVPNConnect.exe",
    ],
    "ibgateway.exe": [
        r"C:\Jts\ibgateway\1050\ibgateway.exe",
        r"C:\Jts\ibgateway\ibgateway.exe",
    ],
    "spotify.exe": [
        os.path.join(os.environ.get("APPDATA", ""), "Spotify", "Spotify.exe"),
    ],
    "steam.exe": [
        r"C:\Program Files (x86)\Steam\steam.exe",
        r"C:\Program Files\Steam\steam.exe",
    ],
    "robloxplayerbeta.exe": [
        r"C:\XboxGames\Roblox\Content\RobloxPlayerBeta.exe",
    ],
    "antigravity ide.exe": [
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "Antigravity IDE", "Antigravity IDE.exe"),
    ],
    "ts4_x64.exe": [
        r"C:\Program Files\EA Games\The Sims 4\Game\Bin\TS4_x64.exe",
    ],
}

# Cache for _find_exe_in_common_dirs results: exe_name_lower -> path or None
_EXE_CACHE: dict[str, str | None] = {}


def _expand_env(path: str) -> str:
    """Expand environment variables in a path."""
    return os.path.expandvars(os.path.expanduser(path))


def _known_exe_candidates(exe_name: str) -> list[str]:
    """Return expanded candidate paths for a known executable."""
    key = exe_name.lower()
    if key in _KNOWN_EXE_PATHS:
        return [_expand_env(p) for p in _KNOWN_EXE_PATHS[key]]
    return []


def _resolve_known_exe(exe_name: str) -> str | None:
    """Fast path: check known locations for the exe."""
    for cand in _known_exe_candidates(exe_name):
        if os.path.exists(cand):
            return cand
    return None


# Common applications that can be launched by name
# Values can be:
#   - a string: executable name, path, or protocol (e.g., "msedge.exe", "ms-settings:")
#   - a dict: {"exe": "...", "args": "..."} for apps that need launch arguments (e.g., URLs)
COMMON_APPS = {
    "notepad": "notepad.exe",
    "calculator": "calc.exe",
    "paint": "mspaint.exe",
    "wordpad": "write.exe",
    "cmd": "cmd.exe",
    "powershell": "powershell.exe",
    "terminal": "wt.exe",
    "explorer": "explorer.exe",
    "file_explorer": "explorer.exe",
    "regedit": "regedit.exe",
    "taskmgr": "taskmgr.exe",
    "task_manager": "taskmgr.exe",
    "control": "control.exe",
    "control_panel": "control.exe",
    "settings": "ms-settings:",
    "snipping_tool": "snippingtool.exe",
    "snip": "snippingtool.exe",
    "camera": "microsoft.windows.camera:",
    "photos": "ms-photos:",
    "maps": "bingmaps:",
    "weather": "bingweather:",
    "news": "bingnews:",
    "store": "ms-windows-store:",
    "edge": "msedge.exe",
    "microsoft_edge": "msedge.exe",
    "chrome": "chrome.exe",
    "google_chrome": "chrome.exe",
    "firefox": "firefox.exe",
    "brave": "brave.exe",
    "vscode": "code.exe",
    "code": "code.exe",
    "vs_code": "code.exe",
    "discord": "discord.exe",
    "spotify": "spotify.exe",
    "steam": "steam.exe",
    "obs": "obs64.exe",
    "obs_studio": "obs64.exe",
    "vlc": "vlc.exe",
    # Roblox uses a protocol handler to launch the versioned player
    "roblox": "roblox-player:",
    "roblox_studio": "roblox-studio:",
    "capcut": "capcut",
    "word": "winword.exe",
    "excel": "excel.exe",
    "powerpoint": "powerpnt.exe",
    "outlook": "outlook.exe",
    "teams": "teams.exe",
    "zoom": "zoom.exe",
    "whatsapp": "whatsapp.exe",
    "telegram": "telegram.exe",
    "media_player": "wmplayer.exe",
    "windows_media_player": "wmplayer.exe",
    # VPN / dev tools / virtualization
    "openvpn": "OpenVPNConnect.exe",
    "openvpn_connect": "OpenVPNConnect.exe",
    "ib_gateway": "ibgateway.exe",
    "ibgateway": "ibgateway.exe",
    "virtualbox": "VirtualBox.exe",
    "oracle_virtualbox": "VirtualBox.exe",
    # Social media — open in specific browsers (handled specially in _resolve_app_target)
    # Format: "site_browser" -> {"exe": "browser.exe", "args": "https://site.com"}
    "facebook_chrome": {"exe": "chrome.exe", "args": "https://facebook.com"},
    "facebook_edge": {"exe": "msedge.exe", "args": "https://facebook.com"},
    "facebook_firefox": {"exe": "firefox.exe", "args": "https://facebook.com"},
    "instagram_chrome": {"exe": "chrome.exe", "args": "https://instagram.com"},
    "instagram_edge": {"exe": "msedge.exe", "args": "https://instagram.com"},
    "instagram_firefox": {"exe": "firefox.exe", "args": "https://instagram.com"},
    "tiktok_chrome": {"exe": "chrome.exe", "args": "https://tiktok.com"},
    "tiktok_edge": {"exe": "msedge.exe", "args": "https://tiktok.com"},
    "tiktok_firefox": {"exe": "firefox.exe", "args": "https://tiktok.com"},
    "youtube_chrome": {"exe": "chrome.exe", "args": "https://youtube.com"},
    "youtube_edge": {"exe": "msedge.exe", "args": "https://youtube.com"},
    "youtube_firefox": {"exe": "firefox.exe", "args": "https://youtube.com"},
    # Generic shortcuts (open in default browser via protocol)
    "facebook": "https://facebook.com",
    "instagram": "https://instagram.com",
    "tiktok": "https://tiktok.com",
    "youtube": "https://youtube.com",
    "twitter": "https://twitter.com",
    "x_twitter": "https://x.com",
    "linkedin": "https://linkedin.com",
    "reddit": "https://reddit.com",
    "github": "https://github.com",
    "gmail": "https://mail.google.com",
    "outlook_web": "https://outlook.live.com",
    "netflix": "https://netflix.com",
    "twitch": "https://twitch.tv",
    "discord_web": "https://discord.com/app",
    "slack": "https://slack.com",
    "teams_web": "https://teams.microsoft.com",
    "zoom_web": "https://zoom.us",
    # Custom brand sites
    "bigpetetraining": "https://bigpetetraining.com",
    "big_pete_training": "https://bigpetetraining.com",
    "bigpetetraining_chrome": {"exe": "chrome.exe", "args": "https://bigpetetraining.com"},
    "big_pete_training_chrome": {"exe": "chrome.exe", "args": "https://bigpetetraining.com"},
    "monstahgymwear": "https://monstahgymwear.com",
    "monstah_gym_wear": "https://monstahgymwear.com",
    "monstah_gymwear": "https://monstahgymwear.com",
    "monstahgymwear_chrome": {"exe": "chrome.exe", "args": "https://monstahgymwear.com"},
    "monstah_gym_wear_chrome": {"exe": "chrome.exe", "args": "https://monstahgymwear.com"},
    # Additional apps
    "antigravity_ide": "Antigravity IDE.exe",
    "antigravity": "Antigravity IDE.exe",
    "sims4": "TS4_x64.exe",
    "the_sims_4": "TS4_x64.exe",
    "sims_4": "TS4_x64.exe",
    "openmausbot": "openmausbot.exe",
    # MONSTAH Trading (local) -> E:\tradingview\Start-MultiChart.bat
    "monstah_trading": {"exe": "cmd.exe", "args": "/c E:\\tradingview\\Start-MultiChart.bat"},
    "monstah_trading_local": {"exe": "cmd.exe", "args": "/c E:\\tradingview\\Start-MultiChart.bat"},
    "stop_monstah_trading": {"exe": "cmd.exe", "args": "/c E:\\tradingview\\Stop-MultiChart.bat"},
    # OpenMausBot (local) -> E:\OpenMausBot\Start-OpenMausBot.bat
    "openmausbot_local": {"exe": "cmd.exe", "args": "/c E:\\OpenMausBot\\Start-OpenMausBot.bat"},
    "stop_openmausbot": {"exe": "cmd.exe", "args": "/c E:\\OpenMausBot\\Stop-OpenMausBot.bat"},
    # MONSTAH AI (this app) -> uv run jarvis gui --frontend-port 5174
    "monstah": {"exe": "cmd.exe", "args": "/c cd /d \"C:\\Users\\PC\\Downloads\\Developer\\Monstah Jarvis\" && uv run jarvis gui --frontend-port 5174"},
    "monstah!!!": {"exe": "cmd.exe", "args": "/c cd /d \"C:\\Users\\PC\\Downloads\\Developer\\Monstah Jarvis\" && uv run jarvis gui --frontend-port 5174"},
    "machine_operating_network_system_task_ai_host": {"exe": "cmd.exe", "args": "/c cd /d \"C:\\Users\\PC\\Downloads\\Developer\\Monstah Jarvis\" && uv run jarvis gui --frontend-port 5174"},
    "machine_operating_network_system_&_task_ai_host": {"exe": "cmd.exe", "args": "/c cd /d \"C:\\Users\\PC\\Downloads\\Developer\\Monstah Jarvis\" && uv run jarvis gui --frontend-port 5174"},
    "monstah_ai": {"exe": "cmd.exe", "args": "/c cd /d \"C:\\Users\\PC\\Downloads\\Developer\\Monstah Jarvis\" && uv run jarvis gui --frontend-port 5174"},
    "monstah_jarvis": {"exe": "cmd.exe", "args": "/c cd /d \"C:\\Users\\PC\\Downloads\\Developer\\Monstah Jarvis\" && uv run jarvis gui --frontend-port 5174"},
    "jarvis_gui": {"exe": "cmd.exe", "args": "/c cd /d \"C:\\Users\\PC\\Downloads\\Developer\\Monstah Jarvis\" && uv run jarvis gui --frontend-port 5174"},
}


def _resolve_shell_folder(folder: str) -> str | None:
    """Resolve a shell folder name to its actual path."""
    folder = folder.lower().strip()
    
    # Special cases
    if folder == "downloads":
        # Downloads is not a direct SpecialFolder, construct from UserProfile
        try:
            result = subprocess.run(
                ["powershell", "-Command", "[Environment]::GetFolderPath('UserProfile')"],
                capture_output=True,
                text=True,
                timeout=10,
            )
            if result.returncode == 0 and result.stdout.strip():
                return os.path.join(result.stdout.strip(), "Downloads")
        except Exception:
            pass
        return None
    
    if folder == "onedrive":
        try:
            result = subprocess.run(
                ["powershell", "-Command", "[Environment]::GetFolderPath('UserProfile')"],
                capture_output=True,
                text=True,
                timeout=10,
            )
            if result.returncode == 0 and result.stdout.strip():
                onedrive = os.path.join(result.stdout.strip(), "OneDrive")
                if os.path.exists(onedrive):
                    return onedrive
        except Exception:
            pass
        return None
    
    if folder in ("control_panel", "printers", "recycle_bin"):
        # These don't have simple paths, open via shell
        shell_map = {
            "control_panel": "shell:ControlPanelFolder",
            "printers": "shell:PrintersFolder",
            "recycle_bin": "shell:RecycleBinFolder",
        }
        return shell_map[folder]
    
    special_folder = SHELL_FOLDERS.get(folder)
    if not special_folder:
        return None
    
    try:
        # Use PowerShell to resolve SpecialFolder
        result = subprocess.run(
            ["powershell", "-Command", f"[Environment]::GetFolderPath('{special_folder}')"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        if result.returncode == 0 and result.stdout.strip():
            return result.stdout.strip()
    except Exception:
        pass
    return None


def _focus_hwnd(hwnd: int) -> bool:
    """Restore and bring a window handle to foreground (Windows)."""
    if sys.platform != "win32":
        return False
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32

        SW_SHOW = 5
        SW_RESTORE = 9
        HWND_TOPMOST = -1
        HWND_NOTOPMOST = -2
        SWP_NOMOVE = 0x0002
        SWP_NOSIZE = 0x0001
        SWP_SHOWWINDOW = 0x0040
        VK_MENU = 0x12
        KEYEVENTF_KEYUP = 0x0002

        # Restore if minimized, otherwise ensure visible
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        else:
            user32.ShowWindow(hwnd, SW_SHOW)

        # Windows blocks SetForegroundWindow from hidden/background processes
        # unless we briefly attach thread input and tap Alt (VK_MENU).
        fg_hwnd = user32.GetForegroundWindow()
        fg_thread = user32.GetWindowThreadProcessId(fg_hwnd, None)
        cur_thread = kernel32.GetCurrentThreadId()
        attached = False
        try:
            if fg_thread and fg_thread != cur_thread:
                attached = bool(user32.AttachThreadInput(cur_thread, fg_thread, True))
            # Brief Alt tap satisfies Windows' foreground-lock check
            user32.keybd_event(VK_MENU, 0, 0, 0)
            user32.keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, 0)
            # Bounce TOPMOST -> NOTOPMOST to force the window above everything
            user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
            user32.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
            user32.SetForegroundWindow(hwnd)
            user32.BringWindowToTop(hwnd)
        finally:
            if attached:
                user32.AttachThreadInput(cur_thread, fg_thread, False)
        return True
    except Exception:
        return False


def _focus_first_match(process_name: str) -> bool:
    """Find the first visible window for a process and focus it."""
    if sys.platform != "win32":
        return False
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32

        target = process_name.lower()
        if not target.endswith(".exe"):
            target_exe = target + ".exe"
        else:
            target_exe = target

        EnumWindowsProc = ctypes.WINFUNCTYPE(
            ctypes.c_bool, wintypes.HWND, wintypes.LPARAM
        )
        found: list[int] = []

        def _callback(hwnd, lparam):
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length == 0:
                return True
            # Never hijack the standalone MONSTAH!!! app window when focusing Chrome/Edge
            title_buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, title_buf, length + 1)
            if title_buf.value.strip().upper().startswith("MONSTAH!!!"):
                return True
            pid = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if pid.value == 0:
                return True
            PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
            hproc = kernel32.OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value
            )
            if not hproc:
                return True
            try:
                buf = ctypes.create_unicode_buffer(260)
                size = wintypes.DWORD(260)
                if kernel32.QueryFullProcessImageNameW(
                    hproc, 0, buf, ctypes.byref(size)
                ):
                    exe_name = os.path.basename(buf.value).lower()
                    if exe_name == target_exe or exe_name == target:
                        found.append(hwnd)
            finally:
                kernel32.CloseHandle(hproc)
            return True

        user32.EnumWindows(EnumWindowsProc(_callback), 0)
        if found:
            _focus_hwnd(found[0])
            return True
        return False
    except Exception:
        return False


def _explorer_window_handles() -> set[int]:
    """Return HWNDs of all open File Explorer folder windows (CabinetWClass / ExploreWClass)."""
    if sys.platform != "win32":
        return set()
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        handles: set[int] = set()
        EnumWindowsProc = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)

        def _callback(hwnd, lparam):
            if not user32.IsWindowVisible(hwnd):
                return True
            cls = ctypes.create_unicode_buffer(256)
            user32.GetClassNameW(hwnd, cls, 256)
            if cls.value in ("CabinetWClass", "ExploreWClass"):
                handles.add(int(hwnd))
            return True

        user32.EnumWindows(EnumWindowsProc(_callback), 0)
        return handles
    except Exception:
        return set()


def _bring_window_to_front(process_name: str) -> bool:
    """Restore and focus the main window of a running process (Windows)."""
    if sys.platform != "win32":
        return False
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32

        # Find processes matching the name
        target = process_name.lower()
        if not target.endswith(".exe"):
            target_exe = target + ".exe"
        else:
            target_exe = target

        # Enumerate windows and match by owning process image name
        EnumWindowsProc = ctypes.WINFUNCTYPE(
            ctypes.c_bool, wintypes.HWND, wintypes.LPARAM
        )
        found: list[int] = []

        def _callback(hwnd, lparam):
            if not user32.IsWindowVisible(hwnd):
                return True
            # Get window title
            length = user32.GetWindowTextLengthW(hwnd)
            if length == 0:
                return True
            # Never hijack the standalone MONSTAH!!! app window when focusing Chrome/Edge
            title_buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, title_buf, length + 1)
            if title_buf.value.strip().upper().startswith("MONSTAH!!!"):
                return True
            pid = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if pid.value == 0:
                return True
            # Open process and get image name
            PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
            hproc = kernel32.OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value
            )
            if not hproc:
                return True
            try:
                buf = ctypes.create_unicode_buffer(260)
                size = wintypes.DWORD(260)
                if kernel32.QueryFullProcessImageNameW(
                    hproc, 0, buf, ctypes.byref(size)
                ):
                    exe_name = os.path.basename(buf.value).lower()
                    if exe_name == target_exe or exe_name == target:
                        found.append(hwnd)
            finally:
                kernel32.CloseHandle(hproc)
            return True

        user32.EnumWindows(EnumWindowsProc(_callback), 0)

        if not found:
            return False

        for hwnd in found:
            _focus_hwnd(hwnd)
        return True
    except Exception:
        return False


def _fuzzy_match(query: str, candidate: str) -> bool:
    """Loose match between an app query and a candidate name."""
    q = re.sub(r"[^a-z0-9]+", "", query.lower())
    c = re.sub(r"[^a-z0-9]+", "", candidate.lower())
    if not q or not c:
        return False
    return q in c or c in q


def _start_menu_dirs() -> list[str]:
    """Return all Start Menu program folders (per-user + all-users)."""
    dirs: list[str] = []
    for env in ("APPDATA", "PROGRAMDATA"):
        base = os.environ.get(env)
        if base:
            p = os.path.join(base, "Microsoft", "Windows", "Start Menu", "Programs")
            if os.path.isdir(p):
                dirs.append(p)
    return dirs


def _find_start_menu_shortcut(app_name: str) -> tuple[str, str] | None:
    """Find a Start Menu shortcut whose name matches *app_name*.

    Returns ``(target_path, arguments)`` or ``None``.  Prefers an exact
    (normalized) name match, then a fuzzy match.
    """
    if sys.platform != "win32":
        return None
    lnks: list[tuple[str, str]] = []  # (normalized_stem, full_path)
    for root in _start_menu_dirs():
        try:
            for dirpath, _dirnames, filenames in os.walk(root):
                for fn in filenames:
                    if not fn.lower().endswith(".lnk"):
                        continue
                    stem = fn[:-4]
                    lnks.append((re.sub(r"[^a-z0-9]+", "", stem.lower()), os.path.join(dirpath, fn)))
        except Exception:
            continue
    if not lnks:
        return None

    query = re.sub(r"[^a-z0-9]+", "", app_name.lower())
    exact = [p for norm, p in lnks if norm == query]
    fuzzy = [p for norm, p in lnks if query and (query in norm or norm in query)]
    matches = exact or fuzzy
    if not matches:
        return None

    # Resolve the first matching shortcut's target using WScript.Shell.
    path = matches[0]
    ps = (
        "$sh = New-Object -ComObject WScript.Shell; "
        f"$l = $sh.CreateShortcut('{path}'); "
        "Write-Output ($l.TargetPath); "
        "Write-Output ($l.Arguments)"
    )
    try:
        result = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps],
            capture_output=True,
            text=True,
            timeout=15,
        )
        if result.returncode == 0 and result.stdout.strip():
            lines = result.stdout.splitlines()
            target = lines[0].strip() if lines else ""
            args = lines[1].strip() if len(lines) > 1 else ""
            if target:
                return target, args
    except Exception:
        pass
    return None


def _find_exe_in_common_dirs(app_name: str) -> str | None:
    """Search common install locations for an executable matching *app_name*.

    Fast paths first: known install locations, PATH lookup, then a cached
    bounded-depth filesystem walk.
    """
    if sys.platform != "win32":
        return None
    exe_query = app_name.lower()
    if not exe_query.endswith(".exe"):
        exe_names = {exe_query + ".exe", exe_query}
        primary = exe_query + ".exe"
    else:
        exe_names = {exe_query}
        primary = exe_query

    # 1. Known install paths (fast, no walking)
    known = _resolve_known_exe(primary)
    if known:
        return known

    # 2. System PATH lookup (notepad.exe, calc.exe, etc.)
    found_on_path = shutil.which(primary)
    if found_on_path:
        return found_on_path

    # 3. Cached walk result
    if primary in _EXE_CACHE:
        return _EXE_CACHE[primary]

    roots: list[str] = []
    for env in ("LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)"):
        base = os.environ.get(env)
        if base:
            roots.append(base)
            roots.append(os.path.join(base, "Programs"))
    appdata = os.environ.get("APPDATA")
    if appdata:
        roots.append(appdata)
    for extra in (r"C:\XboxGames", r"C:\Jts"):
        if os.path.isdir(extra):
            roots.append(extra)

    # Bounded-depth walk to keep it fast.
    result: str | None = None
    for root in roots:
        if not os.path.isdir(root):
            continue
        root_depth = root.rstrip("\\/").count(os.sep)
        try:
            for dirpath, dirnames, filenames in os.walk(root):
                depth = dirpath.count(os.sep) - root_depth
                if depth >= 4:
                    dirnames[:] = []
                for fn in filenames:
                    if fn.lower() in exe_names:
                        result = os.path.join(dirpath, fn)
                        break
                if result:
                    break
        except Exception:
            continue
        if result:
            break

    _EXE_CACHE[primary] = result
    return result


def _find_roblox_exe(studio: bool = False) -> str | None:
    """Locate the installed Roblox player/studio executable, if present."""
    if sys.platform != "win32":
        return None
    if not studio:
        for candidate in (
            r"C:\XboxGames\Roblox\Content\RobloxPlayerBeta.exe",
            os.path.join(
                os.environ.get("LOCALAPPDATA", ""),
                "Roblox", "Versions",
            ),
        ):
            if candidate.lower().endswith(".exe") and os.path.exists(candidate):
                return candidate
    # Versioned installs: LocalAppData\Roblox\Versions\version-*\RobloxPlayerBeta.exe
    versions_root = os.path.join(
        os.environ.get("LOCALAPPDATA", ""), "Roblox", "Versions"
    )
    if os.path.isdir(versions_root):
        exe_name = "RobloxStudioBeta.exe" if studio else "RobloxPlayerBeta.exe"
        candidates: list[tuple[float, str]] = []
        try:
            for name in os.listdir(versions_root):
                exe = os.path.join(versions_root, name, exe_name)
                if os.path.exists(exe):
                    candidates.append((os.path.getmtime(exe), exe))
        except Exception:
            pass
        if candidates:
            candidates.sort(reverse=True)
            return candidates[0][1]
    return None


def _resolve_app_target(app_name: str) -> tuple[str, str]:
    """Resolve an app name to a launchable target.

    Returns a tuple ``(exe_or_protocol, args)``.  ``args`` is empty for simple
    launches; non-empty for dict entries in COMMON_APPS (e.g. browser + URL)
    or for Start Menu shortcuts that have arguments.
    """
    app_name = app_name.lower().strip()
    normalized = app_name.replace(" ", "_")

    # 0. Known special layouts (Roblox ships via MSIX/XboxGames or versioned dirs)
    # 0a. Split "browser https://url" (e.g. "chrome https://instagram.com") so
    #     the exe and URL are never treated as a single filename.
    url_match = re.match(r"^(?P<exe>.+?)\s+(?P<url>https?://\S+)$", app_name, re.IGNORECASE)
    if url_match:
        exe_part = url_match.group("exe").strip()
        url_part = url_match.group("url").strip()
        resolved_exe, _ = _resolve_app_target(exe_part)
        return resolved_exe, url_part

    if normalized in ("roblox", "roblox_player", "robloxplayer"):
        exe = _find_roblox_exe(studio=False)
        if exe:
            return exe, ""
    if normalized in ("roblox_studio", "robloxstudio", "roblox_studio_beta"):
        exe = _find_roblox_exe(studio=True)
        if exe:
            return exe, ""

    # 1. Explicit common-app table
    common = COMMON_APPS.get(normalized) or COMMON_APPS.get(app_name)
    if common:
        # Dict entry: {"exe": "...", "args": "..."}  (e.g. browser + URL)
        if isinstance(common, dict):
            exe = common.get("exe", "")
            args = common.get("args", "")
            if exe:
                # Resolve exe to real path if possible
                resolved_exe = _resolve_simple_exe(exe)
                return resolved_exe, args
            return exe, args

        # String entry: executable, protocol, or URL
        if isinstance(common, str):
            # URL (https://...) — launch via default browser or cmd start
            if common.startswith(("http://", "https://")):
                return common, ""
            # Protocol handler (ms-settings:, roblox-player:, etc.)
            if common.endswith(":"):
                # Try to find a real exe via shortcut or search
                shortcut = _find_start_menu_shortcut(app_name)
                if shortcut and os.path.exists(shortcut[0]):
                    return shortcut[0], shortcut[1]
                found = _find_exe_in_common_dirs(app_name)
                if found:
                    return found, ""
                return common, ""
            # Simple name or path — resolve to a full path when possible so
            # Start-Process doesn't fail for apps not in PATH (e.g. VirtualBox).
            if not os.path.isabs(common):
                resolved = _resolve_simple_exe(common)
                return resolved, ""
            return common, ""

    # 2. Direct URL passed in
    if app_name.startswith(("http://", "https://")):
        return app_name, ""

    # 3. Direct path or protocol value passed in
    if app_name.endswith(":") or os.path.isabs(app_name):
        return app_name, ""

    # 4. Start Menu shortcut
    shortcut = _find_start_menu_shortcut(app_name)
    if shortcut and os.path.exists(shortcut[0]):
        return shortcut[0], shortcut[1]

    # 5. Search common install directories for an exe
    found = _find_exe_in_common_dirs(app_name)
    if found:
        return found, ""

    # 6. Fall back to the raw name (PATH lookup / protocol error)
    return app_name, ""


def _resolve_simple_exe(exe_name: str) -> str:
    """Resolve a simple exe name to a full path if possible, else return as-is."""
    if os.path.isabs(exe_name) or exe_name.endswith(":") or exe_name.startswith(("http://", "https://")):
        return exe_name
    # Fast path: known install locations
    known = _resolve_known_exe(exe_name)
    if known:
        return known
    shortcut = _find_start_menu_shortcut(exe_name)
    if shortcut and os.path.exists(shortcut[0]):
        return shortcut[0]
    found = _find_exe_in_common_dirs(exe_name)
    if found:
        return found
    return exe_name


def _launch_app(app_name: str) -> bool:
    """Launch an application by name and bring its window to foreground.

    If an instance is already running, focuses its existing window instead of
    launching a duplicate.  Apps that aren't simple PATH executables (Roblox,
    CapCut, Store apps, etc.) are located via Start Menu shortcuts and common
    install directories.  Entries with arguments (e.g. browser + URL) always
    launch with those arguments so a new tab is opened instead of just focusing.
    """
    target, args = _resolve_app_target(app_name)
    # Base exe name used for focusing an existing window
    base_exe = os.path.basename(target).lower()

    def _try_bring_to_front(exe_name: str) -> bool:
        """Try to bring window to front with retries for slow-starting apps."""
        if exe_name.endswith(":") or exe_name.startswith("http"):
            return False
        # Initial delay for process to start and create window
        time.sleep(0.5)
        for _ in range(12):
            if _bring_window_to_front(exe_name):
                return True
            time.sleep(0.4)
        return False

    # If the app is already running and no arguments are needed, just focus its
    # window instead of spawning another instance (avoids duplicate Notepad
    # windows).  When args are present (e.g., a URL), always launch so the URL
    # opens in a new tab.
    if not args and _bring_window_to_front(base_exe):
        return True

    def _ps_start(what: str, launch_args: str = "") -> bool:
        # Quote paths/names safely for PowerShell single-quoted strings.
        safe = what.replace("'", "''")
        safe_args = launch_args.replace("'", "''")
        arg_part = f" -ArgumentList '{safe_args}'" if safe_args else ""
        # Always set WorkingDirectory to the executable's own folder when launching
        # by absolute path — required by apps like OBS Studio ("Failed to find locale").
        wd_part = ""
        if os.path.isabs(what) and os.path.isfile(what):
            safe_wd = os.path.dirname(what).replace("'", "''")
            wd_part = f" -WorkingDirectory '{safe_wd}'"
        ps_cmd = f"Start-Process '{safe}'{arg_part}{wd_part} -WindowStyle Normal"
        try:
            result = subprocess.run(
                ["powershell", "-NoProfile", "-Command", ps_cmd],
                capture_output=True,
                text=True,
                timeout=20,
            )
            return result.returncode == 0
        except Exception:
            return False

    # URLs (http/https) must go through the default browser via cmd start;
    # Start-Process on a URL also works but cmd start is more reliable.
    if target.startswith(("http://", "https://")):
        try:
            subprocess.Popen(["cmd", "/c", "start", "", target], shell=False)
            return True
        except Exception:
            pass

    # 1. Start the resolved target with any args (path, protocol, or exe name)
    if _ps_start(target, args):
        _try_bring_to_front(base_exe)
        return True

    # 2. If the shortcut had arguments, resolve and launch with them.
    shortcut = _find_start_menu_shortcut(app_name)
    if shortcut:
        sc_target, sc_args = shortcut
        if os.path.exists(sc_target) and _ps_start(sc_target, sc_args or args):
            _try_bring_to_front(os.path.basename(sc_target).lower())
            return True

    # 3. Fallback: try with .exe extension if not already present
    if not target.endswith((".exe", ":")) and not target.startswith(("http://", "https://")):
        if _ps_start(target + ".exe", args):
            _try_bring_to_front(base_exe)
            return True

    # 4. Fallback: cmd start (handles shell aliases and URL protocols)
    try:
        import shlex
        cmd = ["cmd", "/c", "start", "", target]
        if args:
            cmd.extend(shlex.split(args, posix=False))
        subprocess.Popen(cmd, shell=False)
        _try_bring_to_front(base_exe)
        return True
    except Exception:
        pass

    return False


def _open_path(path: str) -> bool:
    """Open a file or folder path in Windows Explorer and bring the window to foreground."""
    try:
        # Capture Explorer windows before launch
        before = _explorer_window_handles()

        # Handle shell: paths
        if path.startswith("shell:"):
            subprocess.Popen(["explorer", path])
        else:
            # Normalize path
            path = os.path.normpath(path)
            if not os.path.exists(path):
                return False
            subprocess.Popen(["explorer", path])

        # Poll for a new Explorer window to appear
        new_hwnd = None
        for _ in range(12):  # ~3 seconds max
            time.sleep(0.25)
            after = _explorer_window_handles()
            diff = after - before
            if diff:
                new_hwnd = next(iter(diff))
                break

        # If we found a new window, focus it
        if new_hwnd is not None:
            _focus_hwnd(new_hwnd)
        else:
            # Fallback: maybe Explorer reused an existing window;
            # try to match by folder title (basename of the path)
            title = os.path.basename(path.rstrip("\\/"))
            if title:
                _bring_window_to_front_by_title(title)

        return True
    except Exception:
        pass
    return False


def _bring_window_to_front_by_title(title_substring: str) -> bool:
    """Find a visible window whose title contains the substring and bring it to front."""
    if sys.platform != "win32":
        return False
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        target = title_substring.lower()
        EnumWindowsProc = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
        found: list[int] = []

        def _callback(hwnd, lparam):
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length == 0:
                return True
            # Never hijack the standalone MONSTAH!!! app window when focusing Chrome/Edge
            title_buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, title_buf, length + 1)
            if title_buf.value.strip().upper().startswith("MONSTAH!!!"):
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            if target in buf.value.lower():
                found.append(hwnd)
            return True

        user32.EnumWindows(EnumWindowsProc(_callback), 0)
        if found:
            for hwnd in found:
                _focus_hwnd(hwnd)
            return True
        return False
    except Exception:
        return False


def _run_command(command: str) -> tuple[bool, str]:
    """Run a shell command and return output."""
    try:
        result = subprocess.run(
            command,
            shell=True,
            capture_output=True,
            text=True,
            timeout=30,
        )
        output = result.stdout
        if result.stderr:
            output += "\n" + result.stderr
        return result.returncode == 0, output.strip() or "Command executed (no output)"
    except subprocess.TimeoutExpired:
        return False, "Command timed out after 30 seconds"
    except Exception as exc:
        return False, f"Error: {exc}"


def _close_folder(target: str) -> tuple[bool, int]:
    """Close open Windows Explorer window(s) matching a folder name or path.

    Uses Shell.Application COM so only the specific folder window is closed —
    never kills explorer.exe or the taskbar.
    """
    if sys.platform != "win32":
        return False, 0

    raw = target.strip().lower()
    if raw.endswith(" folder"):
        raw = raw[:-7].strip()

    alias_map = {
        "download": "downloads",
        "document": "documents",
        "picture": "pictures",
        "video": "videos",
        "music": "music",
        "desktop": "desktop",
    }
    normalized = alias_map.get(raw, raw)
    resolved = _resolve_shell_folder(normalized) or os.path.expandvars(os.path.expanduser(target.strip()))
    match_name = os.path.basename(resolved.rstrip("\\/")) or normalized

    safe_path = resolved.replace("'", "''")
    safe_name = match_name.replace("'", "''")

    ps_script = f"""
$targetPath = '{safe_path}'.TrimEnd('\\', '/').ToLowerInvariant()
$targetName = '{safe_name}'.ToLowerInvariant()
$shell = New-Object -ComObject Shell.Application
$closed = 0
foreach ($w in @($shell.Windows())) {{
    try {{
        $fullName = [string]$w.FullName
        if ($fullName -notmatch 'explorer\\.exe$') {{ continue }}
        $winPath = ''
        $locName = [string]$w.LocationName
        try {{
            if ($w.Document -and $w.Document.Folder -and $w.Document.Folder.Self) {{
                $winPath = [string]$w.Document.Folder.Self.Path
            }}
        }} catch {{}}
        $normWin = $winPath.TrimEnd('\\', '/').ToLowerInvariant()
        $normLoc = $locName.Trim().ToLowerInvariant()
        $isMatch = $false
        if ($targetPath -and $normWin -eq $targetPath) {{ $isMatch = $true }}
        elseif ($targetName -and $normLoc -eq $targetName) {{ $isMatch = $true }}
        elseif ($targetName -and $normWin.EndsWith('\\' + $targetName)) {{ $isMatch = $true }}
        if ($isMatch) {{
            $w.Quit()
            $closed++
        }}
    }} catch {{}}
}}
Write-Output $closed
"""
    try:
        result = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=15,
        )
        if result.returncode == 0:
            lines = [ln.strip() for ln in result.stdout.splitlines() if ln.strip().isdigit()]
            count = int(lines[-1]) if lines else 0
            return count > 0, count
    except Exception:
        pass
    return False, 0


def _close_app(app_name: str) -> tuple[bool, str]:
    """Close a running Windows application by name or executable.

    Resolves aliases (e.g. 'google chrome' -> 'chrome.exe') and protects
    critical Windows system processes from ever being terminated.
    """
    if sys.platform != "win32":
        return False, "Unsupported platform"

    raw = app_name.strip().lower()
    if raw.endswith(" app"):
        raw = raw[:-4].strip()

    target, _ = _resolve_app_target(raw)
    exe = os.path.basename(target).lower()
    if not exe.endswith(".exe"):
        # Check direct alias fallback
        norm = raw.replace(" ", "_")
        mapped = COMMON_APPS.get(norm)
        if isinstance(mapped, str) and mapped.lower().endswith(".exe"):
            exe = mapped.lower()
        elif not exe.endswith(":"):
            exe = f"{norm}.exe"

    # Never kill critical Windows shell / system processes
    protected = {
        "explorer.exe", "winlogon.exe", "csrss.exe", "lsass.exe",
        "services.exe", "svchost.exe", "smss.exe", "wininit.exe", "dwm.exe",
    }
    if exe in protected:
        return False, f"Refusing to close protected system process '{exe}'."

    try:
        # Protect the standalone MONSTAH!!! app window when closing Chrome/Edge
        if exe in ("chrome.exe", "msedge.exe"):
            ps_cmd = (
                f"$procs = Get-CimInstance Win32_Process -Filter \"Name = '{exe}'\" "
                f"| Where-Object {{ -not ($_.CommandLine -and $_.CommandLine -like '*scripts\\launcher\\app-profile*') }}; "
                f"$killed = 0; "
                f"foreach ($p in $procs) {{ "
                f"  try {{ Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop; $killed++ }} catch {{}} "
                f"}}; "
                f"Write-Output $killed"
            )
            res = subprocess.run(
                ["powershell", "-NoProfile", "-Command", ps_cmd],
                capture_output=True,
                text=True,
                timeout=15,
            )
            lines = [ln.strip() for ln in res.stdout.splitlines() if ln.strip().isdigit()]
            count = int(lines[-1]) if lines else 0
            if count > 0:
                return True, f"Closed {exe} (kept MONSTAH!!! app running)."
            return False, f"No separate {exe} window is currently running."

        # Try graceful close first, then force remaining hung processes
        res = subprocess.run(
            ["taskkill", "/IM", exe, "/T"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        if res.returncode != 0:
            res = subprocess.run(
                ["taskkill", "/F", "/IM", exe, "/T"],
                capture_output=True,
                text=True,
                timeout=10,
            )
        if res.returncode == 0:
            return True, f"Closed {exe}."
        return False, f"'{exe}' is not currently running."
    except Exception as exc:
        return False, f"Failed to close '{exe}': {exc}"


@ToolRegistry.register("pc_commands")
class PCCommandsTool(BaseTool):
    """Open or close folders and apps, and run commands on Windows PC."""

    tool_id = "pc_commands"

    @property
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="pc_commands",
            description=(
                "Control your Windows PC: open OR close specific folders "
                "(Documents, Downloads, Desktop, Pictures, Music, Videos, or any path), "
                "launch OR close applications (Google Chrome, Notepad, Calculator, VS Code, etc.), "
                "open any file/folder path, or run shell commands."
            ),
            parameters={
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["open_folder", "close_folder", "launch_app", "close_app", "open_path", "run_command", "list_folders", "list_apps"],
                        "description": "Action to perform",
                    },
                    "target": {
                        "type": "string",
                        "description": (
                            "Target for the action: folder name (documents, downloads, desktop, etc.), "
                            "app name (notepad, calculator, vscode, chrome, etc.), "
                            "file/folder path, or shell command"
                        ),
                    },
                },
                "required": ["action"],
            },
            category="system",
        )

    def execute(self, **params: Any) -> ToolResult:
        action = params.get("action", "")
        target = params.get("target", "").strip()

        if action == "list_folders":
            folders = sorted(SHELL_FOLDERS.keys())
            content = "Available shell folders:\n" + "\n".join(f"  - {f}" for f in folders)
            return ToolResult(tool_name="pc_commands", content=content, success=True)

        if action == "list_apps":
            apps = sorted(COMMON_APPS.keys())
            content = "Common applications:\n" + "\n".join(f"  - {a}" for a in apps)
            return ToolResult(tool_name="pc_commands", content=content, success=True)

        if action == "open_folder":
            if not target:
                return ToolResult(
                    tool_name="pc_commands",
                    content="No folder specified. Use 'list_folders' to see available folders.",
                    success=False,
                )
            resolved = _resolve_shell_folder(target)
            if not resolved:
                return ToolResult(
                    tool_name="pc_commands",
                    content=f"Unknown folder: '{target}'. Use 'list_folders' to see available folders.",
                    success=False,
                )
            if _open_path(resolved):
                return ToolResult(
                    tool_name="pc_commands",
                    content=f"Opened {target} folder: {resolved}",
                    success=True,
                )
            return ToolResult(
                tool_name="pc_commands",
                content=f"Failed to open {target} folder",
                success=False,
            )

        if action == "close_folder":
            if not target:
                return ToolResult(
                    tool_name="pc_commands",
                    content="No folder specified to close.",
                    success=False,
                )
            ok, count = _close_folder(target)
            if ok:
                return ToolResult(
                    tool_name="pc_commands",
                    content=f"Closed {count} '{target}' Explorer window(s).",
                    success=True,
                )
            return ToolResult(
                tool_name="pc_commands",
                content=f"No open Explorer window found matching '{target}'.",
                success=False,
            )

        if action == "launch_app":
            if not target:
                return ToolResult(
                    tool_name="pc_commands",
                    content="No app specified. Use 'list_apps' to see common applications.",
                    success=False,
                )
            if _launch_app(target):
                return ToolResult(
                    tool_name="pc_commands",
                    content=f"Launched {target}",
                    success=True,
                )
            return ToolResult(
                tool_name="pc_commands",
                content=f"Failed to launch {target}. Try the full executable name or path.",
                success=False,
            )

        if action == "close_app":
            if not target:
                return ToolResult(
                    tool_name="pc_commands",
                    content="No app specified to close.",
                    success=False,
                )
            ok, msg = _close_app(target)
            return ToolResult(tool_name="pc_commands", content=msg, success=ok)

        if action == "open_path":
            if not target:
                return ToolResult(
                    tool_name="pc_commands",
                    content="No path specified.",
                    success=False,
                )
            # Expand environment variables and user home
            expanded = os.path.expandvars(os.path.expanduser(target))
            if _open_path(expanded):
                return ToolResult(
                    tool_name="pc_commands",
                    content=f"Opened path: {expanded}",
                    success=True,
                )
            return ToolResult(
                tool_name="pc_commands",
                content=f"Path not found: {expanded}",
                success=False,
            )

        if action == "run_command":
            if not target:
                return ToolResult(
                    tool_name="pc_commands",
                    content="No command specified.",
                    success=False,
                )
            success, output = _run_command(target)
            return ToolResult(
                tool_name="pc_commands",
                content=output,
                success=success,
            )

        return ToolResult(
            tool_name="pc_commands",
            content=f"Unknown action: {action}",
            success=False,
        )


__all__ = ["PCCommandsTool"]