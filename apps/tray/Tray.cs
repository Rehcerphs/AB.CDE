using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Threading;
using System.Threading.Tasks;
using System.Diagnostics;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace AbCde {
    internal class Tray : ApplicationContext {
        const string Title="AB.CDE";
        const string Startup=@"Software\Microsoft\Windows\CurrentVersion\Run";
        readonly Releases releases;
        readonly Server server;
        readonly NotifyIcon icon;
        readonly ContextMenuStrip menu = new ContextMenuStrip();
        readonly ToolStripLabel status = new ToolStripLabel("Checking server…");
        readonly ToolStripLabel release = new ToolStripLabel();
        ToolStripMenuItem undo;
        bool busy;
        State last;

        ToolStripMenuItem Add(string label,Action command) {
            var item=new ToolStripMenuItem(label);
            item.Click+=(s,e)=>{if(!busy)try{command();}catch(Exception ex){Error(ex);}};
            menu.Items.Add(item);
            return item;
        }
        static void Error(Exception ex) {MessageBox.Show(ex.Message,Title,MessageBoxButtons.OK,MessageBoxIcon.Warning);}
        static bool Ask(string message) {
            return MessageBox.Show(message,Title,MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes;
        }
        void Display(State state) {
            last=state;
            status.Text=state==null?"Status unknown":state.Describe();
            if(state!=null && state.pid>0 && state.trayInstance==null) status.Text+="  ·  legacy";
            string id=releases.prefs.current;
            release.Text="Next start   "+(id==null?"Install a server ZIP":id.Split('-')[0]+"   ·   Port "+releases.prefs.port);
            undo.Enabled=releases.prefs.previous!=null;
            string tip=Title+"  ·  "+status.Text;
            icon.Text=tip.Substring(0,Math.Min(63,tip.Length));
        }
        async void Run(Func<State> action,string progress) {
            if(busy)return;
            busy=true;
            status.Text=progress;
            icon.Text=Title+"  ·  "+progress;
            try { Display(await Task.Run(action)); }
            catch(Exception e) { Display(null);Error(e); }
            finally {busy=false;}
        }
        void Refresh() {
            if(releases.prefs.current==null){Display(null);return;}
            Run(server.Status,"Checking server…");
        }
        void Open() {
            Run(()=>{server.Open();return server.Status();},"Opening dashboard…");
        }
        void Change(bool restart) {
            if(last==null||last.pid==0) {Refresh();return;}
            if(String.IsNullOrEmpty(last.trayInstance)) {
                Error(new InvalidOperationException("This server has no tray control support. Close it through the original host before starting the updated server."));
                return;
            }
            var expected=last;
            if(!Ask((restart?"Restart":"Stop")+" local server "+expected.version+" (PID "+expected.pid+")?\n\nClose dashboard tabs and disconnect agents first. Active work will block this action."))return;
            Run(()=>{if(restart)return server.Restart(expected);server.Stop(expected);return server.Status();},restart?"Restarting…":"Stopping…");
        }
        void Install() {
            using(var picker=new OpenFileDialog {Title="Select AB.CDE three-host release",Filter="AB.CDE ZIP (*.zip)|*.zip"}){
                if(picker.ShowDialog()!=DialogResult.OK)return;
                var file=picker.FileName;
                string check=file+".sha256";
                string digest=File.Exists(check)?File.ReadAllText(check).Trim().Split(' ')[0]:"";
                using(var form=Dialog("Install or update server",292)) {
                    form.Controls.Add(TextAt(Path.GetFileName(file),20,16,450,38));
                    form.Controls.Add(TextAt("Expected SHA-256 from the release",20,59,440,22));
                    var input=new TextBox{Text=digest,Location=new Point(20,86),Width=448,Height=54,Multiline=true,Font=new Font("Consolas",10)};
                    form.Controls.Add(input);
                    var trust=new CheckBox{Text="I trust the source of this ZIP and checksum.",Left=20,Top=148,Width=450,Height=32};
                    form.Controls.Add(trust);
                    form.Controls.Add(TextAt("Selects the server for its next start. Running sessions and host plugins stay unchanged.",20,185,448,48));
                    var ok=Buttons(form,"Install ZIP");
                    Action validate=()=>ok.Enabled=trust.Checked&&Regex.IsMatch(input.Text.Trim(),"^[a-fA-F0-9]{64}$");
                    input.TextChanged+=(s,e)=>validate();trust.CheckedChanged+=(s,e)=>validate();validate();
                    if(form.ShowDialog()!=DialogResult.OK)return;
                    digest=input.Text.Trim();
                }
                Run(()=>{releases.Install(file,digest);return server.Status();},"Verifying release…");
            }
        }
        static Label TextAt(string text,int x,int y,int width,int height) {
            return new Label{Text=text,Left=x,Top=y,Width=width,Height=height,UseMnemonic=false};
        }
        static Form Dialog(string title,int height) {
            return new Form{Text=Title+"  ·  "+title,Font=new Font("Segoe UI",10),StartPosition=FormStartPosition.CenterScreen,
                ClientSize=new Size(490,height),FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,MinimizeBox=false,
                AutoScaleMode=AutoScaleMode.Dpi,AutoScaleDimensions=new SizeF(96,96),Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath)};
        }
        static Button Buttons(Form form,string title) {
            var ok=new Button{Text=title,Left=332,Top=form.ClientSize.Height-50,Width=136,Height=34,DialogResult=DialogResult.OK};
            var cancel=new Button{Text="Cancel",Left=219,Top=ok.Top,Width=105,Height=34,DialogResult=DialogResult.Cancel};
            form.Controls.Add(cancel);form.Controls.Add(ok);form.CancelButton=cancel;form.AcceptButton=ok;return ok;
        }
        void Settings() {
            var prefs=releases.prefs;
            using(var form=Dialog("Local server settings",310))
            using(var key=Registry.CurrentUser.OpenSubKey(Startup)){
                form.Controls.Add(TextAt("Dashboard port on 127.0.0.1",20,21,288,28));
                var port=new NumericUpDown{Left=317,Top=18,Width=142,Minimum=1024,Maximum=65535,Value=prefs.port};
                form.Controls.Add(port);
                var login=new CheckBox{Text="Launch tray when I sign in to Windows",Left=20,Top=67,Width=447,Height=32,Checked=key!=null&&key.GetValue("AB.CDE Tray")!=null};
                var start=new CheckBox{Text="Start the server when the tray opens",Left=20,Top=105,Width=447,Height=32,Checked=prefs.startServer};
                form.Controls.Add(login);form.Controls.Add(start);
                form.Controls.Add(TextAt("Port changes apply on the next tray start of the server. A new port has separate browser storage, so saved groups and references may look empty. Use the original port to see them again.",20,155,448,99));
                Buttons(form,"Save settings");
                if(form.ShowDialog()!=DialogResult.OK)return;
                if((int)port.Value!=prefs.port && (last==null||last.port!=(int)port.Value))Server.CheckPort((int)port.Value);
                if(start.Checked && prefs.current==null)throw new InvalidOperationException("Install a release before enabling automatic start.");
                if(login.Checked!=(key!=null&&key.GetValue("AB.CDE Tray")!=null)){
                    using(var run=Registry.CurrentUser.CreateSubKey(Startup)){
                        if(login.Checked)run.SetValue("AB.CDE Tray","\""+Application.ExecutablePath+"\"");
                        else run.DeleteValue("AB.CDE Tray",false);
                    }
                }
                releases.Save(new Preferences{port=(int)port.Value,startServer=start.Checked,current=prefs.current,previous=prefs.previous});
                Display(last);
            }
        }

        internal Tray(Releases r) {
            releases=r;server=new Server(r);
            menu.Font=new Font("Segoe UI",10);
            menu.ShowImageMargin=false;
            menu.Items.Add(status);menu.Items.Add(release);
            menu.Items.Add(new ToolStripSeparator());
            Add("Open dashboard",Open).Font=new Font(menu.Font,FontStyle.Bold);
            Add("Refresh status",Refresh);
            menu.Items.Add(new ToolStripSeparator());
            Add("Start server",()=>Run(server.Start,"Starting…"));
            Add("Restart server",()=>Change(true));
            Add("Stop server",()=>Change(false));
            menu.Items.Add(new ToolStripSeparator());
            Add("Install or update from ZIP…",Install);
            undo=Add("Roll back on next start",()=>{
                if(Ask("Select "+releases.prefs.previous+" for the next start? This leaves the current server and data alone.")){
                    releases.Activate(releases.prefs.previous);Refresh();
                }
            });
            Add("Local settings…",Settings);
            Add("Open logs",()=>{var path=Directory.CreateDirectory(Path.Combine(r.home,"logs"));Process.Start("explorer.exe","\""+path.FullName+"\"");});
            menu.Items.Add(new ToolStripSeparator());
            Add("Exit tray (keep server running)",()=>ExitThread());
            icon=new NotifyIcon{Text=Title,Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath),ContextMenuStrip=menu,Visible=true};
            icon.MouseClick+=(s,e)=>{if(e.Button==MouseButtons.Left)Open();};
            Application.Idle+=First;
        }
        void First(object sender,EventArgs e){
            Application.Idle-=First;
            if(releases.prefs.startServer)Run(()=>{var s=server.Status();return s.pid==0?server.Start():s;},"Starting…");
            else Refresh();
        }
        protected override void ExitThreadCore(){icon.Visible=false;icon.Dispose();menu.Dispose();base.ExitThreadCore();}
        internal static void Bootstrap(Releases r) {
            if(r.prefs.current!=null)return;
            var assembly=typeof(Tray).Assembly;
            using(var bundle=assembly.GetManifestResourceStream("server.zip")){
                if(bundle==null)return;
                string temp=Path.Combine(r.root,Guid.NewGuid().ToString("N")+".zip");
                try {
                    using(var target=new FileStream(temp,FileMode.CreateNew,FileAccess.Write))bundle.CopyTo(target);
                    r.Install(temp,Releases.Digest(bundle));
                }finally{File.Delete(temp);}
            }
        }
        [STAThread] static void Main(){
            Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
            bool first;
            using(var mutex=new Mutex(true,@"Local\AB.CDE.Tray",out first)){
                if(!first)return;
                try{
                    string home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"AB-CDE");
                    var r=new Releases(home);
                    Bootstrap(r);
                    Application.Run(new Tray(r));
                }catch(Exception ex){Error(ex);}
            }
        }
    }
}
