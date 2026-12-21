using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

namespace BrowserBar
{
    internal sealed class BrowserWindow
    {
        public string Browser, Title, LocalId;
        public int ProcessId;
    }

    internal static class BrowserScanner
    {
        private delegate bool WindowCallback(IntPtr handle, IntPtr data);
        [DllImport("user32.dll")] private static extern bool EnumWindows(WindowCallback callback, IntPtr data);
        [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr handle);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr handle, StringBuilder text, int count);
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr handle, out uint processId);

        public static List<BrowserWindow> Scan()
        {
            var result = new List<BrowserWindow>();
            EnumWindows(delegate(IntPtr handle, IntPtr data)
            {
                if (!IsWindowVisible(handle)) return true;
                var title = new StringBuilder(2048);
                if (GetWindowText(handle, title, title.Capacity) == 0) return true;
                uint pid;
                GetWindowThreadProcessId(handle, out pid);
                try
                {
                    using (var process = Process.GetProcessById((int)pid))
                    {
                        string name;
                        switch (process.ProcessName.ToLowerInvariant())
                        {
                            case "chrome": name = "Google Chrome"; break;
                            case "msedge": name = "Microsoft Edge"; break;
                            case "firefox": name = "Mozilla Firefox"; break;
                            case "brave": name = "Brave"; break;
                            case "opera": name = "Opera"; break;
                            case "vivaldi": name = "Vivaldi"; break;
                            default: return true;
                        }
                        string start;
                        try { start = process.StartTime.ToUniversalTime().Ticks.ToString(); }
                        catch { start = "unknown"; }
                        string key = Environment.MachineName + "|" + pid + "|" + start + "|" + handle.ToInt64();
                        byte[] hash;
                        using (var sha = SHA256.Create()) hash = sha.ComputeHash(Encoding.UTF8.GetBytes(key));
                        var id = new byte[16];
                        Array.Copy(hash, id, 16);
                        result.Add(new BrowserWindow { Browser = name, Title = title.ToString(), ProcessId = (int)pid, LocalId = new Guid(id).ToString() });
                    }
                }
                catch (ArgumentException) { }
                catch (System.ComponentModel.Win32Exception) { }
                catch (InvalidOperationException) { }
                return true;
            }, IntPtr.Zero);
            result.Sort(delegate(BrowserWindow a, BrowserWindow b) { return string.Compare(a.Browser + a.Title, b.Browser + b.Title, StringComparison.CurrentCultureIgnoreCase); });
            return result;
        }
    }

    internal sealed class MainWindow : Form
    {
        private readonly ListView list = new ListView();
        private readonly Label status = new Label();
        private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        private readonly NotifyIcon tray = new NotifyIcon();
        private List<BrowserWindow> windows = new List<BrowserWindow>();
        private bool quitting;

        public MainWindow()
        {
            Text = "Browser Bar";
            Icon = SystemIcons.Application;
            Size = new Size(1050, 470);
            MinimumSize = new Size(720, 330);
            StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Segoe UI", 10);
            BackColor = Color.White;
            var header = new Label { Text = "Your browser windows", Dock = DockStyle.Top, Height = 55, Padding = new Padding(16, 14, 0, 0), Font = new Font("Segoe UI", 16, FontStyle.Bold) };
            var footer = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 46, Padding = new Padding(10, 5, 0, 0) };
            var refresh = new Button { Text = "Refresh", AutoSize = true };
            refresh.Click += delegate { RefreshWindows(); };
            var copy = new Button { Text = "Copy selected", AutoSize = true };
            copy.Click += delegate { CopySelected(); };
            var hide = new Button { Text = "Hide to tray", AutoSize = true };
            hide.Click += delegate { Hide(); };
            var quit = new Button { Text = "Quit", AutoSize = true };
            quit.Click += delegate { ExitApp(); };
            footer.Controls.AddRange(new Control[] { refresh, copy, hide, quit });
            status.Dock = DockStyle.Bottom;
            status.Height = 44;
            status.Padding = new Padding(14, 4, 0, 0);
            status.ForeColor = Color.DimGray;
            list.Dock = DockStyle.Fill;
            list.View = View.Details;
            list.FullRowSelect = true;
            list.HideSelection = false;
            list.MultiSelect = false;
            list.Columns.Add("Browser", 155);
            list.Columns.Add("Active tab / window title", 330);
            list.Columns.Add("System", 85);
            list.Columns.Add("Process ID", 90);
            list.Columns.Add("Local window ID", 290);
            Controls.Add(list);
            Controls.Add(status);
            Controls.Add(footer);
            Controls.Add(header);
            var menu = new ContextMenuStrip();
            menu.Items.Add("Open browser list", null, delegate { ShowList(); });
            menu.Items.Add("Quit", null, delegate { ExitApp(); });
            tray.Icon = Icon;
            tray.Text = "Browser Bar - open browser list";
            tray.ContextMenuStrip = menu;
            tray.Visible = true;
            tray.MouseClick += delegate(object sender, MouseEventArgs e) { if (e.Button == MouseButtons.Left) ShowList(); };
            FormClosing += delegate(object sender, FormClosingEventArgs e)
            {
                if (!quitting && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); }
            };
            timer.Interval = 3000;
            timer.Tick += delegate { if (Visible && WindowState != FormWindowState.Minimized) RefreshWindows(); };
            timer.Start();
            Shown += delegate { RefreshWindows(); };
        }

        private void ShowList() { Show(); WindowState = FormWindowState.Normal; Activate(); RefreshWindows(); }
        private void ExitApp() { quitting = true; Close(); }
        private void RefreshWindows()
        {
            string selected = list.SelectedItems.Count > 0 ? (string)list.SelectedItems[0].Tag : null;
            windows = BrowserScanner.Scan();
            list.BeginUpdate();
            try
            {
                list.Items.Clear();
                foreach (var window in windows)
                {
                    var row = new ListViewItem(new string[] { window.Browser, window.Title, "Windows", window.ProcessId.ToString(), window.LocalId });
                    row.Tag = window.LocalId;
                    list.Items.Add(row);
                    row.Selected = window.LocalId == selected;
                }
            }
            finally { list.EndUpdate(); }
            status.Text = (windows.Count == 0 ? "No supported browser windows open." : windows.Count + " browser window(s) - updated " + DateTime.Now.ToString("HH:mm:ss"))
                + "\nLocal IDs last for this window's lifetime; they are not browser-extension IDs. Updates every 3 seconds.";
        }

        private void CopySelected()
        {
            if (list.SelectedItems.Count == 0) { MessageBox.Show(this, "Select a browser window first.", "Browser Bar"); return; }
            var cells = new List<string>();
            foreach (ListViewItem.ListViewSubItem cell in list.SelectedItems[0].SubItems) cells.Add(cell.Text);
            try { Clipboard.SetText(string.Join("\t", cells.ToArray())); }
            catch (ExternalException) { MessageBox.Show(this, "The clipboard is busy. Please try again.", "Browser Bar"); }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) { timer.Dispose(); tray.Visible = false; tray.Dispose(); }
            base.Dispose(disposing);
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            if (Array.IndexOf(args, "--scan") >= 0)
            {
                var lines = new List<string> { "Browser\tWindow title\tSystem\tProcess ID\tLocal window ID" };
                foreach (var w in BrowserScanner.Scan()) lines.Add(w.Browser + "\t" + w.Title.Replace('\t', ' ') + "\tWindows\t" + w.ProcessId + "\t" + w.LocalId);
                File.WriteAllLines(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "scan-check.tsv"), lines.ToArray(), Encoding.UTF8);
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainWindow());
        }
    }
}
