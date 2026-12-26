// Sonde.exe : la page Sonde.html dans sa propre fenêtre Windows.
// Un seul fichier : la page et WebView2 sont à l'intérieur. Se compile avec windows/build.py.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Sonde")]
[assembly: AssemblyProduct("Sonde")]
[assembly: AssemblyDescription("Lecteur de boardviews")]
[assembly: AssemblyCopyright("Licence MIT")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]
[assembly: TargetFramework(".NETFramework,Version=v4.7.2", FrameworkDisplayName = ".NET Framework 4.7.2")]

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        // Les bibliothèques sont dans le programme : elles sont lues d'ici, pas du dossier.
        AppDomain.CurrentDomain.AssemblyResolve += (s, e) =>
        {
            byte[] dll = Inside.Read(new AssemblyName(e.Name).Name + ".dll");
            return dll == null ? null : Assembly.Load(dll);
        };
        Start(args);
    }

    // À part, pour que WebView2 ne soit cherché qu'une fois la règle ci-dessus posée.
    [MethodImpl(MethodImplOptions.NoInlining)]
    static void Start(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            CoreWebView2Environment.SetLoaderDllFolderPath(Inside.Loader());
            CoreWebView2Environment.GetAvailableBrowserVersionString();
        }
        catch (WebView2RuntimeNotFoundException)
        {
            const string text = "Il manque à ce PC un composant gratuit de Microsoft, WebView2.\n\nOuvrir sa page de téléchargement ?";
            if (MessageBox.Show(text, "Sonde", MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes)
                Process.Start("https://developer.microsoft.com/microsoft-edge/webview2/consumer/");
            return;
        }
        catch (Exception e)
        {
            MessageBox.Show("Sonde n’a pas pu démarrer.\n\n" + e.Message, "Sonde", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        Application.Run(new SondeWindow(args.Where(File.Exists).ToArray()));
    }
}

// Ce qui est rangé dans le programme.
static class Inside
{
    // Réglages, mesures et notes restent ici, sur ce PC.
    public static readonly string Home = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Sonde");

    public static byte[] Read(string name)
    {
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
        {
            if (s == null) return null;
            using (MemoryStream m = new MemoryStream())
            {
                s.CopyTo(m);
                return m.ToArray();
            }
        }
    }

    // Windows ne sait charger cette petite bibliothèque que depuis un fichier.
    // Son contenu est comparé à chaque démarrage : un fichier modifié est remplacé.
    public static string Loader()
    {
        string arch = RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant();
        string folder = Path.Combine(Home, "programme", arch);
        Put(Path.Combine(folder, "WebView2Loader.dll"), Read("WebView2Loader." + arch + ".dll"));
        Put(Path.Combine(Home, "programme", "Licences.txt"), Read("Licences.txt"));
        return folder;
    }

    static void Put(string path, byte[] wanted)
    {
        if (wanted == null) throw new PlatformNotSupportedException("Ce type de processeur n’est pas pris en charge.");
        if (File.Exists(path) && File.ReadAllBytes(path).SequenceEqual(wanted)) return;
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        File.WriteAllBytes(path, wanted);
    }
}

// Cherche les boardviews dans Téléchargements, Bureau et Documents, sans rien modifier.
static class BoardFiles
{
    static readonly HashSet<string> Kinds = new HashSet<string>(
        new[] { ".brd", ".brd2", ".bvr", ".bdv", ".pcb", ".cad", ".fz", ".asc", ".kicad_pcb", ".ipc", ".d356", ".cae" }, StringComparer.OrdinalIgnoreCase);
    const int Deep = 4, MostFolders = 3000, MostFiles = 500;
    const long Biggest = 60L * 1024 * 1024;
    // Fichier resté sur OneDrive : l'ouvrir le téléchargerait.
    const FileAttributes Away = FileAttributes.Offline | (FileAttributes)0x00400000 | (FileAttributes)0x00040000;

    // Numéro gravé sur une carte Apple, sinon le nom du fichier sans sa ponctuation.
    // Mêmes règles que « goesWith » dans shelf.js.
    static readonly Regex Number = new Regex(@"(?<!\d)820[-_ ]?(\d{4,5})(?!\d)");
    static string NumberOf(FileInfo f)
    {
        Match m = Number.Match(Path.GetFileNameWithoutExtension(f.Name));
        return m.Success ? m.Groups[1].Value : "";
    }
    static string NameOf(FileInfo f)
    {
        return Regex.Replace(Path.GetFileNameWithoutExtension(f.Name), @"[_\-.\s]+", " ").Trim().ToLowerInvariant();
    }

    // Un PDF n'est signalé à la page que s'il porte le numéro ou le nom d'une carte trouvée :
    // les autres documents de l'utilisateur ne sont jamais ni lus, ni nommés.
    static bool IsPlan(FileInfo pdf, List<FileInfo> boards)
    {
        string number = NumberOf(pdf), name = NameOf(pdf) + " ";
        return boards.Any(b =>
        {
            string n = NumberOf(b), t = NameOf(b);
            return number != "" && n != "" ? n == number : t.Length >= 5 && name.StartsWith(t + " ", StringComparison.Ordinal);
        });
    }

    public static FileInfo[] Find()
    {
        List<FileInfo> files = new List<FileInfo>(), papers = new List<FileInfo>();
        HashSet<string> done = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        Queue<KeyValuePair<DirectoryInfo, int>> todo = new Queue<KeyValuePair<DirectoryInfo, int>>();
        foreach (string root in new[] { Downloads(), Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments) })
            if (!string.IsNullOrEmpty(root) && Directory.Exists(root)) todo.Enqueue(new KeyValuePair<DirectoryInfo, int>(new DirectoryInfo(root), 0));
        while (todo.Count > 0 && done.Count < MostFolders && files.Count < MostFiles)
        {
            KeyValuePair<DirectoryInfo, int> next = todo.Dequeue();
            if (!done.Add(next.Key.FullName)) continue;
            try
            {
                foreach (FileSystemInfo item in next.Key.EnumerateFileSystemInfos())
                {
                    if ((item.Attributes & (FileAttributes.Hidden | FileAttributes.System)) != 0) continue;
                    DirectoryInfo folder = item as DirectoryInfo;
                    if (folder != null)
                    {
                        // Un raccourci de dossier peut tourner en rond ; un dossier de programme n'a pas de cartes.
                        if (next.Value < Deep && (item.Attributes & FileAttributes.ReparsePoint) == 0 && item.Name != "node_modules")
                            todo.Enqueue(new KeyValuePair<DirectoryInfo, int>(folder, next.Value + 1));
                        continue;
                    }
                    FileInfo file = (FileInfo)item;
                    bool paper = file.Extension.Equals(".pdf", StringComparison.OrdinalIgnoreCase);
                    if ((paper || Kinds.Contains(file.Extension)) && (file.Attributes & Away) == 0 && file.Length > 0 && file.Length <= Biggest) (paper ? papers : files).Add(file);
                }
            }
            catch (Exception)
            {
                // Dossier interdit ou retiré pendant la recherche : on passe.
            }
        }
        return files.OrderByDescending(f => f.LastWriteTimeUtc).Take(MostFiles).Concat(papers.Where(p => IsPlan(p, files)).Take(MostFiles)).ToArray();
    }

    static string Downloads()
    {
        IntPtr p;
        if (SHGetKnownFolderPath(new Guid("374DE290-123F-4565-9164-39C4925E467B"), 0, IntPtr.Zero, out p) != 0) return null;
        try
        {
            return Marshal.PtrToStringUni(p);
        }
        finally
        {
            Marshal.FreeCoTaskMem(p);
        }
    }

    [DllImport("shell32.dll")]
    static extern int SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid id, uint flags, IntPtr token, out IntPtr path);
}

class SondeWindow : Form
{
    // Adresse interne, jamais demandée au réseau : « .invalid » n'existe pas sur Internet.
    const string Page = "https://sonde.invalid/";

    readonly WebView2 web = new WebView2();
    readonly byte[] html = Inside.Read("Sonde.html");
    readonly string place = Path.Combine(Inside.Home, "fenetre.txt");
    string[] files;
    bool saved;

    public SondeWindow(string[] files)
    {
        this.files = files;
        bool dark = Dark();
        Text = "Sonde";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.None;
        MinimumSize = new Size(480, 360);
        BackColor = dark ? Color.FromArgb(45, 45, 45) : Color.FromArgb(243, 243, 242);
        web.DefaultBackgroundColor = BackColor;
        web.Dock = DockStyle.Fill;
        Controls.Add(web);
        PutBack();
        if (dark)
        {
            int on = 1;
            DwmSetWindowAttribute(Handle, 20, ref on, 4);
        }
        Load += async (s, e) => await Open();
        FormClosing += Closing_;
    }

    async Task Open()
    {
        try
        {
            CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions();
            options.IsCustomCrashReportingEnabled = true; // un rapport de plantage reste sur ce PC
            CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Inside.Home, "donnees"), options);
            await web.EnsureCoreWebView2Async(env);
        }
        catch (Exception e)
        {
            MessageBox.Show(this, "Sonde n’a pas pu s’ouvrir.\n\n" + e.Message, "Sonde", MessageBoxButtons.OK, MessageBoxIcon.Error);
            saved = true;
            Close();
            return;
        }
        CoreWebView2 core = web.CoreWebView2;
        CoreWebView2Settings set = core.Settings;
        set.AreDevToolsEnabled = false;
        set.IsStatusBarEnabled = false;
        set.AreBrowserAcceleratorKeysEnabled = false; // F5 fermerait la carte ouverte
        set.IsSwipeNavigationEnabled = false;
        set.IsGeneralAutofillEnabled = false;
        set.IsPasswordAutosaveEnabled = false;
        set.IsReputationCheckingRequired = false; // aucune adresse envoyée à Microsoft : il n'y a que la page de Sonde

        // La fenêtre ne montre que la page de Sonde. Tout le reste est refusé.
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (s, e) =>
        {
            string uri = e.Request.Uri;
            if (uri == Page)
                e.Response = core.Environment.CreateWebResourceResponse(new MemoryStream(html), 200, "OK", "Content-Type: text/html; charset=utf-8");
            else if (!uri.StartsWith("data:") && !uri.StartsWith("blob:"))
                e.Response = core.Environment.CreateWebResourceResponse(null, 403, "Refuse", "");
        };
        core.NavigationStarting += (s, e) => e.Cancel = e.Uri != Page;
        core.NewWindowRequested += (s, e) => e.Handled = true;
        core.PermissionRequested += (s, e) => e.State = CoreWebView2PermissionState.Deny;
        // Clic droit : seulement pour copier ou coller du texte.
        core.ContextMenuRequested += (s, e) => e.Handled = !e.ContextMenuTarget.IsEditable && !e.ContextMenuTarget.HasSelection;
        core.DocumentTitleChanged += (s, e) => Text = core.DocumentTitle;
        core.ProcessFailed += (s, e) =>
        {
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) core.Reload();
        };
        core.WebMessageReceived += (s, e) =>
        {
            if (e.Source != Page) return;
            string ask = e.TryGetWebMessageAsString();
            int n;
            if (ask == "sonde:pret") SendFiles();
            else if (ask == "sonde:chercher") SendFound();
            else if (ask.StartsWith("sonde:lire:") && int.TryParse(ask.Substring(11), out n)) SendOne(n);
        };
        core.Navigate(Page);
        web.Focus();
    }

    // Les fichiers déposés sur l'icône de Sonde.exe, ou ouverts « avec » Sonde.
    void SendFiles()
    {
        if (files.Length == 0) return;
        try
        {
            List<object> list = new List<object>();
            foreach (string f in files)
                list.Add(new { name = Path.GetFileName(f), data = Convert.ToBase64String(File.ReadAllBytes(f)) });
            files = new string[0];
            Post(list);
        }
        catch (Exception e)
        {
            files = new string[0];
            MessageBox.Show(this, "Impossible de lire ce fichier.\n\n" + e.Message, "Sonde", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    void Post(object message)
    {
        JavaScriptSerializer json = new JavaScriptSerializer();
        json.MaxJsonLength = int.MaxValue;
        if (!IsDisposed && web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsJson(json.Serialize(message));
    }

    // ----------------------------------------------- les cartes déjà sur le PC

    // La page reçoit cette liste, puis demande les fichiers par leur rang : elle ne peut
    // donc lire aucun autre fichier du PC.
    FileInfo[] found = new FileInfo[0];

    async void SendFound()
    {
        FileInfo[] all = await Task.Run(() => BoardFiles.Find());
        found = all;
        Post(new
        {
            found = all.Select((f, n) => new { n, name = f.Name, folder = f.DirectoryName, size = f.Length, time = f.LastWriteTimeUtc.Ticks.ToString(CultureInfo.InvariantCulture) }).ToArray()
        });
    }

    async void SendOne(int n)
    {
        FileInfo[] all = found;
        string data = null;
        if (n >= 0 && n < all.Length)
        {
            try
            {
                data = await Task.Run(() => Convert.ToBase64String(File.ReadAllBytes(all[n].FullName)));
            }
            catch (Exception)
            {
                // Fichier déplacé ou protégé : la page passe au suivant.
            }
        }
        Post(new { n, data });
    }

    // Avant de fermer, la page enregistre la dernière mesure tapée.
    async void Closing_(object sender, FormClosingEventArgs e)
    {
        Remember();
        if (saved || web.CoreWebView2 == null) return;
        e.Cancel = true;
        saved = true;
        try
        {
            await Task.WhenAny(web.CoreWebView2.ExecuteScriptAsync("dispatchEvent(new Event('pagehide'))"), Task.Delay(1500));
        }
        catch (Exception)
        {
            // La page ne répond plus : on ferme quand même.
        }
        Close();
    }

    // --------------------------------------------------- place de la fenêtre

    void Remember()
    {
        try
        {
            Rectangle r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            Directory.CreateDirectory(Inside.Home);
            File.WriteAllText(place, string.Join(" ", new[] { r.X, r.Y, r.Width, r.Height, WindowState == FormWindowState.Maximized ? 1 : 0 }
                .Select(n => n.ToString(CultureInfo.InvariantCulture))));
        }
        catch (Exception)
        {
            // Sans importance : la fenêtre s'ouvrira à sa place habituelle.
        }
    }

    void PutBack()
    {
        Rectangle area = Screen.PrimaryScreen.WorkingArea;
        Size size = new Size(Math.Min(1500, area.Width * 9 / 10), Math.Min(940, area.Height * 9 / 10));
        Rectangle r = new Rectangle(area.X + (area.Width - size.Width) / 2, area.Y + (area.Height - size.Height) / 2, size.Width, size.Height);
        bool max = false;
        try
        {
            int[] n = File.ReadAllText(place).Split(' ').Select(t => int.Parse(t, CultureInfo.InvariantCulture)).ToArray();
            Rectangle old = new Rectangle(n[0], n[1], n[2], n[3]);
            // Un écran débranché ne doit pas rendre la fenêtre introuvable.
            Rectangle bar = new Rectangle(old.X + 40, old.Y + 4, Math.Max(1, old.Width - 80), 24);
            if (Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(bar)))
            {
                r = old;
                max = n[4] == 1;
            }
        }
        catch (Exception)
        {
            // Premier démarrage, ou fichier illisible : place habituelle.
        }
        StartPosition = FormStartPosition.Manual;
        Bounds = r;
        if (max) WindowState = FormWindowState.Maximized;
    }

    // Passage sur un écran d'une autre finesse : Windows propose la bonne taille.
    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x02E0)
        {
            int[] r = new int[4];
            Marshal.Copy(m.LParam, r, 0, 4);
            Bounds = Rectangle.FromLTRB(r[0], r[1], r[2], r[3]);
            return;
        }
        base.WndProc(ref m);
    }

    static bool Dark()
    {
        object v = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1);
        return v is int && (int)v == 0;
    }

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
}
