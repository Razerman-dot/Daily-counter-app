// Daily Counter – click helper for Windows.
//
// Watches your mouse clicks (a standard Windows low-level mouse hook) and, after
// each click, asks Windows UI Automation – the accessibility API screen readers
// use – for the label of the element under the cursor. If it's the button you
// chose (e.g. "Mark as Applied") inside Chrome/Edge, it adds +1 to your Daily
// Counter through its counting-key API.
//
// It never sends input to, changes, or talks to any other app; it only reads
// button labels, and only sends data to your own Daily Counter.
//
// Written for C# 5 so Windows PowerShell 5.1 can compile it with Add-Type
// (nothing to install).

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

namespace DailyCounterClicks
{
    public class Config
    {
        public string ApiBase = "https://daily-counter-app.vercel.app";
        public string Key = "";
        public string CountText = "Mark as Applied";
        public string UndoText = "";
        public string[] Processes = new[] { "chrome", "msedge", "brave" };
        public string IconPath = "";
        public string SetupCommand = "";
        /// <summary>Optional diagnostics file. Empty = no logging (the default).</summary>
        public string LogPath = "";

        /// <summary>Show the floating button that clicks the target for you and counts.</summary>
        public bool ShowButton = true;
        public string ButtonCaption = "+1 Applied";
        /// <summary>Where the floating button was last dropped (int.MinValue = default corner).</summary>
        public int ButtonX = int.MinValue;
        public int ButtonY = int.MinValue;
        /// <summary>File that remembers the floating button's position.</summary>
        public string PositionPath = "";
        /// <summary>Also count when you click the target button yourself.</summary>
        public bool WatchClicks = true;
    }

    /// <summary>Optional troubleshooting log (off unless Config.LogPath is set).</summary>
    public static class Log
    {
        static readonly object gate = new object();

        public static void Write(Config c, string message)
        {
            if (c == null || string.IsNullOrEmpty(c.LogPath)) return;
            try
            {
                lock (gate) File.AppendAllText(c.LogPath, DateTime.Now.ToString("HH:mm:ss.fff") + "  " + message + Environment.NewLine, Encoding.UTF8);
            }
            catch { }
        }
    }

    public class ApiResult
    {
        public bool Ok;
        public int Count;
        public string Counter = "";
        public bool Applied = true;
        public string Error = "";
        public bool KeyRejected;
    }

    /// <summary>Talks to the Daily Counter counting-key API.</summary>
    public static class Api
    {
        static string JsonString(string json, string field)
        {
            var m = Regex.Match(json, "\"" + field + "\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
            return m.Success ? Regex.Unescape(m.Groups[1].Value) : "";
        }

        public static ApiResult Send(Config c, string path, string method, string body)
        {
            var r = new ApiResult();
            try
            {
                ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
                var req = (HttpWebRequest)WebRequest.Create(c.ApiBase.TrimEnd('/') + path);
                req.Method = method;
                // Render's free plan can take ~50 s to wake up.
                req.Timeout = 90000;
                req.ReadWriteTimeout = 90000;
                req.UserAgent = "DailyCounterClicks/1.0";
                req.Headers["Authorization"] = "Bearer " + c.Key;
                if (body != null)
                {
                    var bytes = Encoding.UTF8.GetBytes(body);
                    req.ContentType = "application/json";
                    req.ContentLength = bytes.Length;
                    using (var s = req.GetRequestStream()) s.Write(bytes, 0, bytes.Length);
                }

                int status;
                string text;
                try
                {
                    using (var resp = (HttpWebResponse)req.GetResponse())
                    using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    {
                        status = (int)resp.StatusCode;
                        text = sr.ReadToEnd();
                    }
                }
                catch (WebException we)
                {
                    var er = we.Response as HttpWebResponse;
                    if (er == null)
                    {
                        r.Error = we.Status == WebExceptionStatus.Timeout
                            ? "Daily Counter took too long to answer."
                            : "couldn't reach Daily Counter - check your internet.";
                        return r;
                    }
                    status = (int)er.StatusCode;
                    using (var sr = new StreamReader(er.GetResponseStream(), Encoding.UTF8)) text = sr.ReadToEnd();
                }

                if (status >= 200 && status < 300)
                {
                    r.Ok = true;
                    var m = Regex.Match(text, "\"count\"\\s*:\\s*(\\d+)");
                    if (m.Success) r.Count = int.Parse(m.Groups[1].Value);
                    r.Counter = JsonString(text, "counter");
                    r.Applied = !Regex.IsMatch(text, "\"applied\"\\s*:\\s*false");
                }
                else if (status == 401)
                {
                    r.KeyRejected = true;
                    r.Error = "the counting key was turned off or replaced. Open Settings and paste a new one.";
                }
                else
                {
                    var e = JsonString(text, "error");
                    r.Error = e.Length > 0 ? e : ("Daily Counter answered with error " + status + ".");
                }
            }
            catch (Exception ex)
            {
                r.Error = ex.Message;
            }
            return r;
        }

        public static ApiResult Count(Config c, int amount)
        {
            return Send(c, "/api/hook/count", "POST", amount < 0 ? "{\"amount\":-1}" : "{\"amount\":1}");
        }

        public static ApiResult Status(Config c)
        {
            return Send(c, "/api/hook/status", "GET", null);
        }
    }

    /// <summary>Decides whether a clicked element is the button we count.</summary>
    public static class Matcher
    {
        public static string Norm(string s)
        {
            return Regex.Replace(s ?? "", "\\s+", " ").Trim().ToLowerInvariant();
        }

        /// <summary>
        /// 1 = count, -1 = undo, 0 = ignore. Real buttons may *contain* the text
        /// (e.g. an icon + "Mark as Applied"); plain text must match exactly, so
        /// clicking a sentence that merely mentions the button never counts.
        /// </summary>
        public static int AmountFor(string name, bool isButtonLike, string countText, string undoText)
        {
            var t = Norm(name);
            if (t.Length == 0 || t.Length > 80) return 0;
            var u = Norm(undoText);
            var c = Norm(countText);
            if (u.Length > 0 && (t == u || (isButtonLike && t.Contains(u)))) return -1;
            if (c.Length > 0 && (t == c || (isButtonLike && t.Contains(c)))) return 1;
            return 0;
        }
    }

    /// <summary>Reads what's under a screen point through UI Automation.</summary>
    public static class Inspector
    {
        static readonly Dictionary<int, string> ProcessNames = new Dictionary<int, string>();

        static string ProcessName(int pid)
        {
            lock (ProcessNames)
            {
                string name;
                if (ProcessNames.TryGetValue(pid, out name)) return name;
                try { name = Process.GetProcessById(pid).ProcessName.ToLowerInvariant(); }
                catch { name = ""; }
                if (ProcessNames.Count > 200) ProcessNames.Clear();
                ProcessNames[pid] = name;
                return name;
            }
        }

        static bool IsButtonLike(ControlType ct)
        {
            return ct == ControlType.Button || ct == ControlType.Hyperlink || ct == ControlType.MenuItem
                || ct == ControlType.SplitButton || ct == ControlType.CheckBox || ct == ControlType.ListItem;
        }

        /// <summary>Returns 1/-1/0 for a click at physical screen point (x, y).</summary>
        public static int AmountAt(Config c, int x, int y, out string label)
        {
            label = null;
            AutomationElement el;
            try { el = AutomationElement.FromPoint(new System.Windows.Point(x, y)); }
            catch (Exception ex) { Log.Write(c, "click " + x + "," + y + ": FromPoint failed: " + ex.Message); return 0; }
            if (el == null) return 0;

            try
            {
                var proc = ProcessName(el.Current.ProcessId);
                if (Array.IndexOf(c.Processes, proc) < 0) return 0; // not a browser: never logged
                Log.Write(c, "click " + x + "," + y + " in " + proc + ": " + el.Current.ControlType.ProgrammaticName + " \"" + el.Current.Name + "\"");

                // The element under the cursor is often the text or icon INSIDE the
                // button, so look at it and a few of its parents.
                var walker = TreeWalker.ControlViewWalker;
                for (int depth = 0; depth < 4 && el != null; depth++)
                {
                    var info = el.Current;
                    var ct = info.ControlType;
                    if (ct == ControlType.Window || ct == ControlType.Document) break;
                    var amount = Matcher.AmountFor(info.Name, IsButtonLike(ct), c.CountText, c.UndoText);
                    if (amount != 0)
                    {
                        label = info.Name;
                        return amount;
                    }
                    el = walker.GetParent(el);
                }
            }
            catch (ElementNotAvailableException) { Log.Write(c, "  element went away before it could be read"); }
            catch (Exception ex) { Log.Write(c, "  error reading element: " + ex.Message); }
            return 0;
        }

        /// <summary>
        /// Chrome only builds its accessibility tree once an assistive app asks
        /// for it. Touch each browser window so the first real click is seen.
        /// </summary>
        public static void WarmUp(Config c)
        {
            foreach (var name in c.Processes)
            {
                Process[] procs;
                try { procs = Process.GetProcessesByName(name); }
                catch { continue; }
                foreach (var p in procs)
                {
                    try
                    {
                        if (p.MainWindowHandle == IntPtr.Zero) continue;
                        var root = AutomationElement.FromHandle(p.MainWindowHandle);
                        root.FindFirst(TreeScope.Descendants,
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
                    }
                    catch { }
                }
            }
        }
    }

    /// <summary>Finds the target button on screen and clicks it for you.</summary>
    public static class Clicker
    {
        [DllImport("user32.dll")]
        static extern bool SetCursorPos(int x, int y);
        [DllImport("user32.dll")]
        static extern bool GetCursorPos(out POINT p);
        [DllImport("user32.dll")]
        static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
        [DllImport("user32.dll")]
        static extern IntPtr GetForegroundWindow();

        [StructLayout(LayoutKind.Sequential)]
        struct POINT { public int X; public int Y; }

        const uint LEFTDOWN = 0x0002, LEFTUP = 0x0004;

        delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);
        [DllImport("user32.dll")]
        static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
        [DllImport("user32.dll")]
        static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("user32.dll")]
        static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll")]
        static extern bool IsIconic(IntPtr hwnd);

        /// <summary>
        /// The visible browser windows, the one you're using first. Found with
        /// plain Win32 calls (instant) - never by asking every window on the PC
        /// through accessibility, which can take many seconds.
        /// </summary>
        static List<AutomationElement> BrowserWindows(Config c)
        {
            var pids = new HashSet<uint>();
            foreach (var name in c.Processes)
            {
                try { foreach (var p in Process.GetProcessesByName(name)) { pids.Add((uint)p.Id); p.Dispose(); } }
                catch { }
            }

            var handles = new List<IntPtr>();
            var fg = GetForegroundWindow();
            EnumWindows(delegate(IntPtr hwnd, IntPtr l)
            {
                uint pid;
                GetWindowThreadProcessId(hwnd, out pid);
                if (pids.Contains(pid) && IsWindowVisible(hwnd) && !IsIconic(hwnd))
                {
                    if (hwnd == fg) handles.Insert(0, hwnd);
                    else handles.Add(hwnd);
                }
                return true;
            }, IntPtr.Zero);

            var list = new List<AutomationElement>();
            foreach (var h in handles)
            {
                try { list.Add(AutomationElement.FromHandle(h)); }
                catch { }
            }
            return list;
        }

        /// <summary>Finds the button called Config.CountText (e.g. "Mark as Applied") in a browser window.</summary>
        public static AutomationElement FindTarget(Config c)
        {
            var wanted = Matcher.Norm(c.CountText);
            if (wanted.Length == 0) return null;
            var windows = BrowserWindows(c);

            // Fast path: the first element named exactly like the text that isn't
            // just the text inside the button (FindFirst stops at the first hit).
            var exact = new AndCondition(
                new PropertyCondition(AutomationElement.NameProperty, c.CountText.Trim(), PropertyConditionFlags.IgnoreCase),
                new NotCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text)));
            foreach (var w in windows)
            {
                try
                {
                    var el = w.FindFirst(TreeScope.Descendants, exact);
                    if (el != null) return el;
                }
                catch { }
            }

            // Slower path: a button whose name CONTAINS the text (icon + text, extra spaces...).
            var buttons = new OrCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Hyperlink),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem));
            var cache = new CacheRequest();
            cache.Add(AutomationElement.NameProperty);
            foreach (var w in windows)
            {
                try
                {
                    AutomationElementCollection found;
                    using (cache.Activate()) found = w.FindAll(TreeScope.Descendants, buttons);
                    foreach (AutomationElement el in found)
                    {
                        if (Matcher.AmountFor(el.Cached.Name, true, c.CountText, c.UndoText) == 1) return el;
                    }
                }
                catch { }
            }
            return null;
        }

        static bool OnScreen(AutomationElement el, out int x, out int y)
        {
            x = y = 0;
            try
            {
                var r = el.Current.BoundingRectangle;
                if (r.IsEmpty || r.Width < 2 || r.Height < 2 || el.Current.IsOffscreen) return false;
                x = (int)(r.X + r.Width / 2);
                y = (int)(r.Y + r.Height / 2);
                return true;
            }
            catch { return false; }
        }

        static void RealClick(int x, int y)
        {
            POINT saved;
            GetCursorPos(out saved);
            SetCursorPos(x, y);
            Thread.Sleep(70);
            mouse_event(LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(45);
            mouse_event(LEFTUP, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(70);
            SetCursorPos(saved.X, saved.Y); // put the pointer back where you had it
        }

        /// <summary>
        /// Clicks the target button. Returns false (with a reason for the user)
        /// if it isn't on screen. `uncover` is called if something of ours may be
        /// sitting on top of it; `restore` afterwards.
        /// </summary>
        public static bool ClickTarget(Config c, Action uncover, Action restore, out string why)
        {
            why = "";
            AutomationElement el;
            var timer = Stopwatch.StartNew();
            try { el = FindTarget(c); }
            catch (Exception ex) { why = ex.Message; return false; }
            Log.Write(c, "press: search took " + timer.ElapsedMilliseconds + " ms");
            if (el == null)
            {
                why = "I can't see a \"" + c.CountText + "\" button in Chrome. Open the panel that has it and try again.";
                Log.Write(c, "press: target not found");
                return false;
            }

            int x, y;
            if (!OnScreen(el, out x, out y))
            {
                // Scrolled out of view inside its panel: bring it into view first.
                try
                {
                    object sp;
                    if (el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out sp)) { ((ScrollItemPattern)sp).ScrollIntoView(); Thread.Sleep(300); }
                }
                catch { }
            }

            if (OnScreen(el, out x, out y))
            {
                string label;
                var hits = Inspector.AmountAt(c, x, y, out label) == 1;
                if (!hits && uncover != null)
                {
                    // Something is on top of the button - maybe our own floating button.
                    uncover();
                    Thread.Sleep(120);
                    try { hits = Inspector.AmountAt(c, x, y, out label) == 1; }
                    finally { if (!hits && restore != null) restore(); }
                    if (hits)
                    {
                        try { RealClick(x, y); } finally { if (restore != null) restore(); }
                        Log.Write(c, "press: clicked at " + x + "," + y + " (after uncovering)");
                        return true;
                    }
                }
                else if (hits)
                {
                    RealClick(x, y);
                    Log.Write(c, "press: clicked at " + x + "," + y);
                    return true;
                }
            }

            // Covered by another window or still out of view: press it through
            // accessibility instead (no mouse movement needed).
            try
            {
                object ip;
                if (el.TryGetCurrentPattern(InvokePattern.Pattern, out ip))
                {
                    ((InvokePattern)ip).Invoke();
                    Log.Write(c, "press: invoked without the mouse");
                    return true;
                }
            }
            catch (Exception ex) { Log.Write(c, "press: invoke failed: " + ex.Message); }

            why = "The \"" + c.CountText + "\" button is hidden behind something. Bring Chrome to the front and try again.";
            return false;
        }
    }

    /// <summary>
    /// The floating, always-on-top, draggable button. Pressing it never takes
    /// keyboard focus away from the window you're working in.
    /// </summary>
    public class FloatingButton : Form
    {
        public event Action Pressed;
        public event Action<Point> Dropped;

        readonly string caption;
        string countText = "";
        bool busy, hover, down, dragging;
        Point downCursor, downLocation;
        readonly float scale;

        public FloatingButton(string caption, Point? location)
        {
            this.caption = caption;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            DoubleBuffered = true;
            Cursor = Cursors.Hand;
            BackColor = Color.FromArgb(79, 70, 229);
            Font = new Font("Segoe UI", 10.5f, FontStyle.Bold);
            using (var g = CreateGraphics()) scale = g.DpiX / 96f;
            Size = MeasureSize();

            var area = Screen.PrimaryScreen.WorkingArea;
            // Default: middle of the right edge - clear of the bottom-right corner,
            // where Windows shows its notifications (they would cover the button).
            var wanted = location.HasValue ? location.Value : new Point(area.Right - Width - (int)(24 * scale), area.Top + (int)(area.Height * 0.42));
            Location = KeepOnScreen(wanted);
            ApplyShape();
        }

        const int WS_EX_NOACTIVATE = 0x08000000, WS_EX_TOOLWINDOW = 0x00000080, WS_EX_TOPMOST = 0x00000008;

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ExStyle |= WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
                return cp;
            }
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        string Label { get { return countText.Length > 0 ? caption + "  ·  " + countText : caption; } }

        Size MeasureSize()
        {
            var text = TextRenderer.MeasureText(Label, Font);
            return new Size(text.Width + (int)(34 * scale), Math.Max(text.Height + (int)(18 * scale), (int)(40 * scale)));
        }

        Point KeepOnScreen(Point p)
        {
            var area = Screen.FromPoint(p).WorkingArea;
            return new Point(Math.Max(area.Left, Math.Min(p.X, area.Right - Width)), Math.Max(area.Top, Math.Min(p.Y, area.Bottom - Height)));
        }

        void ApplyShape()
        {
            using (var path = RoundedRect(new Rectangle(0, 0, Width, Height), Height / 2))
                Region = new Region(path);
        }

        static System.Drawing.Drawing2D.GraphicsPath RoundedRect(Rectangle r, int radius)
        {
            int d = radius * 2;
            var path = new System.Drawing.Drawing2D.GraphicsPath();
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        public void SetCount(int count)
        {
            countText = count.ToString();
            var right = Right;
            Size = MeasureSize();
            Left = right - Width; // grow to the left so it doesn't jump under the pointer
            Location = KeepOnScreen(Location);
            ApplyShape();
            Invalidate();
        }

        public void SetBusy(bool value)
        {
            busy = value;
            Invalidate();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var color = busy ? Color.FromArgb(51, 65, 85) : (down ? Color.FromArgb(55, 48, 163) : (hover ? Color.FromArgb(67, 56, 202) : Color.FromArgb(79, 70, 229)));
            using (var b = new SolidBrush(color)) e.Graphics.FillRectangle(b, ClientRectangle);
            TextRenderer.DrawText(e.Graphics, busy ? "..." : Label, Font, ClientRectangle, Color.White,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine);
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left)
            {
                down = true;
                dragging = false;
                downCursor = Cursor.Position;
                downLocation = Location;
                Invalidate();
            }
            base.OnMouseDown(e);
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            if (down)
            {
                var now = Cursor.Position;
                int dx = now.X - downCursor.X, dy = now.Y - downCursor.Y;
                if (!dragging && (Math.Abs(dx) > 5 * scale || Math.Abs(dy) > 5 * scale)) dragging = true;
                if (dragging) Location = KeepOnScreen(new Point(downLocation.X + dx, downLocation.Y + dy));
            }
            base.OnMouseMove(e);
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left && down)
            {
                down = false;
                Invalidate();
                if (dragging)
                {
                    dragging = false;
                    if (Dropped != null) Dropped(Location); // moved, not pressed
                }
                else if (!busy && ClientRectangle.Contains(e.Location) && Pressed != null)
                {
                    Pressed();
                }
            }
            base.OnMouseUp(e);
        }
    }

    /// <summary>The tray app: mouse hook + tray icon + notifications.</summary>
    public class TrayApp : ApplicationContext
    {
        delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll", SetLastError = true)]
        static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc fn, IntPtr hMod, uint threadId);
        [DllImport("user32.dll")]
        static extern bool UnhookWindowsHookEx(IntPtr hook);
        [DllImport("user32.dll")]
        static extern IntPtr CallNextHookEx(IntPtr hook, int nCode, IntPtr wParam, IntPtr lParam);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        static extern IntPtr GetModuleHandle(string name);
        [DllImport("user32.dll")]
        static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")]
        static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        [StructLayout(LayoutKind.Sequential)]
        struct MSLLHOOKSTRUCT { public int x; public int y; public uint mouseData; public uint flags; public uint time; public IntPtr extra; }

        const int WH_MOUSE_LL = 14;
        const int WM_LBUTTONUP = 0x0202;
        const int DOUBLE_CLICK_MS = 2500;

        readonly Config config;
        readonly NotifyIcon tray;
        readonly Control ui;
        readonly LowLevelMouseProc hookProc; // keep a reference so it isn't garbage-collected
        readonly ToolStripMenuItem pauseItem;
        readonly System.Threading.Timer warmUpTimer;
        IntPtr hook = IntPtr.Zero;
        volatile bool paused;
        int lastAmount;
        DateTime lastAt = DateTime.MinValue;
        readonly object gate = new object();
        FloatingButton button;
        ToolStripMenuItem buttonItem;
        volatile bool pressing;
        // While we click the target ourselves, the click watcher must not count it a second time.
        long ignoreClicksUntilTicks;

        /// <summary>Call before creating any window, so hook and UI Automation use the same pixels.</summary>
        public static void UsePhysicalPixels()
        {
            try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch { }
            try { SetProcessDPIAware(); } catch { }
        }

        public TrayApp(Config config)
        {
            this.config = config;
            ui = new Control();
            ui.CreateControl();

            var menu = new ContextMenuStrip();
            menu.Items.Add("Count +1 now", null, delegate { CountAsync(1, "menu"); });
            menu.Items.Add("Undo last count (-1)", null, delegate { CountAsync(-1, "menu"); });
            menu.Items.Add("Today's count", null, delegate { ShowStatusAsync(); });
            menu.Items.Add(new ToolStripSeparator());
            buttonItem = new ToolStripMenuItem("Show floating button", null, delegate { ToggleButton(); });
            buttonItem.Checked = config.ShowButton;
            menu.Items.Add(buttonItem);
            pauseItem = new ToolStripMenuItem("Pause watching my own clicks", null, delegate { TogglePause(); });
            pauseItem.Enabled = config.WatchClicks;
            menu.Items.Add(pauseItem);
            menu.Items.Add("Settings...", null, delegate { OpenSettings(); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Exit", null, delegate { ExitThread(); });

            tray = new NotifyIcon
            {
                Icon = LoadIcon(config.IconPath),
                Text = "Daily Counter - watching for \"" + Shorten(config.CountText, 30) + "\"",
                ContextMenuStrip = menu,
                Visible = true,
            };
            tray.DoubleClick += delegate { ShowStatusAsync(); };

            hookProc = HookCallback;
            using (var p = Process.GetCurrentProcess())
            using (var m = p.MainModule)
            {
                hook = SetWindowsHookEx(WH_MOUSE_LL, hookProc, GetModuleHandle(m.ModuleName), 0);
            }
            if (hook == IntPtr.Zero)
                Notify("Couldn't start watching clicks (error " + Marshal.GetLastWin32Error() + ").", ToolTipIcon.Error);

            warmUpTimer = new System.Threading.Timer(delegate { Inspector.WarmUp(config); }, null, 0, 60000);
            if (config.ShowButton) CreateButton(menu);
            // With the floating button on screen there's nothing to announce (and a
            // notification could sit on top of it); otherwise say we're running.
            if (!config.ShowButton)
                Notify("Watching for \"" + config.CountText + "\" clicks. Right-click this icon for options.", ToolTipIcon.Info);
            ShowStatusAsync(true);
        }

        void CreateButton(ContextMenuStrip menu)
        {
            Point? where = null;
            if (config.ButtonX != int.MinValue && config.ButtonY != int.MinValue) where = new Point(config.ButtonX, config.ButtonY);
            button = new FloatingButton(config.ButtonCaption, where);
            button.ContextMenuStrip = menu; // right-click the button for the same menu
            button.Pressed += OnButtonPressed;
            button.Dropped += delegate(Point p)
            {
                config.ButtonX = p.X;
                config.ButtonY = p.Y;
                try { if (!string.IsNullOrEmpty(config.PositionPath)) File.WriteAllText(config.PositionPath, p.X + "," + p.Y); }
                catch { }
            };
            button.Show();
        }

        void ToggleButton()
        {
            if (button == null) CreateButton(tray.ContextMenuStrip);
            else button.Visible = !button.Visible;
            buttonItem.Checked = button.Visible;
        }

        /// <summary>The floating button was pressed: click the target for the user, then count it.</summary>
        void OnButtonPressed()
        {
            if (pressing) return;
            pressing = true;
            Log.Write(config, "press: floating button pressed");
            button.SetBusy(true);
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    Interlocked.Exchange(ref ignoreClicksUntilTicks, DateTime.UtcNow.AddSeconds(3).Ticks);
                    string why;
                    var clicked = Clicker.ClickTarget(config,
                        delegate { ui.Invoke((Action)delegate { if (button != null) button.Visible = false; }); },
                        delegate { ui.Invoke((Action)delegate { if (button != null) button.Visible = true; }); },
                        out why);
                    // Keep ignoring for a moment so the click we just sent isn't counted twice.
                    Interlocked.Exchange(ref ignoreClicksUntilTicks, DateTime.UtcNow.AddMilliseconds(1200).Ticks);
                    if (!clicked)
                    {
                        Notify("Not counted. " + why, ToolTipIcon.Warning);
                        return;
                    }
                    CountNow(1, "button");
                }
                catch (Exception ex)
                {
                    Log.Write(config, "press failed: " + ex.Message);
                    Notify("Not counted: " + ex.Message, ToolTipIcon.Error);
                }
                finally
                {
                    pressing = false;
                    OnUi(delegate { if (button != null) button.SetBusy(false); });
                }
            });
        }

        static string Shorten(string s, int max)
        {
            s = s ?? "";
            return s.Length <= max ? s : s.Substring(0, max - 1) + "…";
        }

        static Icon LoadIcon(string path)
        {
            try
            {
                if (!string.IsNullOrEmpty(path) && File.Exists(path))
                    using (var bmp = new Bitmap(path)) return Icon.FromHandle(bmp.GetHicon());
            }
            catch { }
            return SystemIcons.Information;
        }

        IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            // Must return quickly: do the actual work on a background thread.
            if (nCode >= 0 && !paused && config.WatchClicks && wParam == (IntPtr)WM_LBUTTONUP
                && DateTime.UtcNow.Ticks > Interlocked.Read(ref ignoreClicksUntilTicks))
            {
                var data = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
                int x = data.x, y = data.y;
                ThreadPool.QueueUserWorkItem(delegate { OnClick(x, y); });
            }
            return CallNextHookEx(hook, nCode, wParam, lParam);
        }

        void OnClick(int x, int y)
        {
            string label;
            var amount = Inspector.AmountAt(config, x, y, out label);
            if (amount == 0) return;
            lock (gate)
            {
                // A double-click (or two quick clicks) on the button counts once.
                if (amount == lastAmount && (DateTime.UtcNow - lastAt).TotalMilliseconds < DOUBLE_CLICK_MS)
                {
                    Log.Write(config, "  matched \"" + label + "\" but ignored as a double-click");
                    return;
                }
                lastAmount = amount;
                lastAt = DateTime.UtcNow;
            }
            Log.Write(config, "  matched \"" + label + "\" -> " + (amount > 0 ? "+1" : "-1"));
            CountAsync(amount, "click");
        }

        public void CountAsync(int amount, string source)
        {
            ThreadPool.QueueUserWorkItem(delegate { CountNow(amount, source); });
        }

        /// <summary>Send +1/-1 to Daily Counter and show the result. Blocks until answered.</summary>
        void CountNow(int amount, string source)
        {
            var slow = new System.Threading.Timer(delegate { Notify("Daily Counter is waking up... still counting.", ToolTipIcon.Info); },
                null, 4000, Timeout.Infinite);
            var r = Api.Count(config, amount);
            slow.Dispose();
            Log.Write(config, "  " + source + " " + (amount > 0 ? "+1" : "-1") + " -> " + (r.Ok ? "ok, " + r.Count + " today" : "FAILED: " + r.Error));
            if (!r.Ok)
            {
                Notify("Not counted: " + r.Error, ToolTipIcon.Error);
                if (r.KeyRejected) SetTooltip("Daily Counter - key needs updating");
                return;
            }
            ShowCount(r);
            // With the floating button on screen the number on it is the confirmation;
            // only pop a notification for things you can't see there.
            if (amount > 0) { if (button == null || !button.Visible) Notify("✓ Counted · " + r.Count + " today (" + r.Counter + ")", ToolTipIcon.None); }
            else if (!r.Applied) Notify("Nothing to undo · " + r.Counter + " is at 0 today", ToolTipIcon.None);
            else Notify("↩ Undone · " + r.Count + " today (" + r.Counter + ")", ToolTipIcon.None);
        }

        void ShowCount(ApiResult r)
        {
            SetTooltip("Daily Counter - " + r.Count + " today (" + Shorten(r.Counter, 25) + ")");
            OnUi(delegate { if (button != null) button.SetCount(r.Count); });
        }

        void ShowStatusAsync(bool quiet = false)
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                var r = Api.Status(config);
                if (r.Ok)
                {
                    ShowCount(r);
                    if (!quiet) Notify(r.Counter + ": " + r.Count + " today", ToolTipIcon.None);
                }
                else if (!quiet || r.KeyRejected)
                {
                    Notify("Couldn't check: " + r.Error, ToolTipIcon.Error);
                }
            });
        }

        void TogglePause()
        {
            paused = !paused;
            pauseItem.Checked = paused;
            Notify(paused ? "Paused - clicks are not being counted." : "Watching clicks again.", ToolTipIcon.Info);
        }

        void OpenSettings()
        {
            if (string.IsNullOrEmpty(config.SetupCommand)) return;
            try
            {
                Process.Start(new ProcessStartInfo("powershell.exe", config.SetupCommand) { UseShellExecute = false, CreateNoWindow = true });
            }
            catch (Exception ex)
            {
                Notify("Couldn't open settings: " + ex.Message, ToolTipIcon.Error);
            }
        }

        void OnUi(Action a)
        {
            try
            {
                if (ui.InvokeRequired) ui.BeginInvoke(a);
                else a();
            }
            catch { }
        }

        void Notify(string text, ToolTipIcon icon)
        {
            OnUi(delegate { tray.ShowBalloonTip(3000, "Daily Counter", text, icon); });
        }

        void SetTooltip(string text)
        {
            OnUi(delegate { tray.Text = Shorten(text, 63); });
        }

        protected override void ExitThreadCore()
        {
            if (hook != IntPtr.Zero) UnhookWindowsHookEx(hook);
            hook = IntPtr.Zero;
            warmUpTimer.Dispose();
            if (button != null) { button.Close(); button = null; }
            tray.Visible = false;
            tray.Dispose();
            base.ExitThreadCore();
        }
    }
}
